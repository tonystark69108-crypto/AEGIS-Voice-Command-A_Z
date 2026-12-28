import { useCallback, useEffect, useRef, useState } from 'react';
import { useAgentSkills } from '../context/SkillsContext';
import { WORLD_LANGUAGES } from '../data/languages';
import type {
  AudioArtifact,
  AutomationWorkflow,
  CodeArtifact,
  CommandMessage,
  ConnectedDevice,
  GeneratedImageItem,
  PcControlConfig,
  PcInputAction,
  PersonaConfig,
  PersonaId,
  ReferenceAttachment,
  SafeScript,
  SearchCitation,
} from '../types/assistant';
import {
  createSafeInputAudioContext,
  downsampleAndEncodePcm16k,
  PcmAudioPlayer,
} from '../utils/audioPcm';
import { resolveGeneratedImageUrl } from '../utils/clientImageRender';
import { safeReadJson } from '../utils/fileUpload';
import { runOfflineCommand } from '../utils/offlineEngine';
import { speakWithPersona, stopPersonaSpeech } from '../utils/personaVoice';
import { matchWakeWord } from '../utils/wakeMatcher';

export interface IslandControlPatchPayload {
  enabled?: boolean;
  position?: 'top_center' | 'draggable';
  pillExpanded?: boolean;
  overlayClickThrough?: boolean;
  clearOverlay?: boolean;
  stopTakeover?: boolean;
  resumeTakeover?: boolean;
}

interface UseBackgroundVoiceParams {
  personas: PersonaConfig[];
  activePersona: PersonaConfig;
  onSelectPersona: (id: PersonaId) => void;
  activeLanguageCode: string;
  customLanguageName?: string;
  devices: ConnectedDevice[];
  workflows: AutomationWorkflow[];
  roomId: string;
  effectiveOffline: boolean;
  onAddGeneratedScript: (script: SafeScript) => void;
  onLocalDeviceAction: (
    action: string,
    parameter: string,
    targetPlatform: string,
    alreadyDispatchedOnServer?: boolean
  ) => void;
  onRunWorkflow?: (wf: AutomationWorkflow) => void;
  onCodeArtifactReady?: (artifact: CodeArtifact, autoOpenRunner: boolean) => void;
  onAudioArtifactReady?: (artifact: AudioArtifact, autoOpenStudio: boolean) => void;
  onImageArtifactReady?: (artifact: GeneratedImageItem, autoOpenStudio: boolean) => void;
  onPcControlTool?: (
    payload: { action?: PcInputAction; configPatch?: Partial<PcControlConfig> },
    personaId?: PersonaId
  ) => void;
  onIslandControlTool?: (patch: IslandControlPatchPayload, personaId?: PersonaId) => void;
  onHandleNaturalPcOrIsland?: (
    rawText: string,
    persona: PersonaConfig
  ) => { handled: boolean; replyText?: string; switchPersonaTo?: PersonaId } | null;
}

export function useBackgroundVoice({
  personas,
  activePersona,
  onSelectPersona,
  activeLanguageCode,
  customLanguageName = '',
  devices,
  workflows,
  roomId,
  effectiveOffline,
  onAddGeneratedScript,
  onLocalDeviceAction,
  onRunWorkflow,
  onCodeArtifactReady,
  onAudioArtifactReady,
  onImageArtifactReady,
  onPcControlTool,
  onIslandControlTool,
  onHandleNaturalPcOrIsland,
}: UseBackgroundVoiceParams) {
  const activeLanguage = WORLD_LANGUAGES.find((l) => l.code === activeLanguageCode) || WORLD_LANGUAGES[0];

  const [messages, setMessages] = useState<CommandMessage[]>([
    {
      id: 'init_1',
      role: 'assistant',
      personaId: activePersona.id,
      text: activePersona.greeting,
      language: activeLanguage.name,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      mode: effectiveOffline ? 'offline' : 'cloud',
    },
  ]);
  const [isSending, setIsSending] = useState(false);
  const [autoSpeakReplies, setAutoSpeakReplies] = useState(true);
  const [lastInteractionId, setLastInteractionId] = useState<string | undefined>(undefined);
  const [voiceError, setVoiceError] = useState('');
  const [stagedAttachments, setStagedAttachments] = useState<ReferenceAttachment[]>([]);
  const stagedAttachmentsRef = useRef<ReferenceAttachment[]>([]);
  stagedAttachmentsRef.current = stagedAttachments;

  // Always-Listen (Wake Word across all 5 AIs)
  const [alwaysListenEnabled, setAlwaysListenEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('aegis_always_listen') === 'true';
    } catch {
      return false;
    }
  });
  const [wakeListening, setWakeListening] = useState(false);
  const [wakeFeedback, setWakeFeedback] = useState('');
  const [armedPersonaId, setArmedPersonaId] = useState<PersonaId | null>(null);

  // Live Voice Streaming (gemini-4-live)
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'streaming'>('idle');
  const [liveInputTranscript, setLiveInputTranscript] = useState('');
  const [liveOutputTranscript, setLiveOutputTranscript] = useState('');
  const [liveMediaBusy, setLiveMediaBusy] = useState(false);
  const [liveLoadedLabels, setLiveLoadedLabels] = useState<string[]>([]);
  const [floatingActive, setFloatingActive] = useState(false);
  const [inAppFloatingOpen, setInAppFloatingOpen] = useState(false);

  // Latest-state refs so SpeechRecognition & WebSocket callbacks NEVER use stale closures
  const personasRef = useRef(personas);
  const activePersonaRef = useRef(activePersona);
  const activeLangRef = useRef(activeLanguage);
  const customLangRef = useRef(customLanguageName);
  const devicesRef = useRef(devices);
  const workflowsRef = useRef(workflows);
  const roomIdRef = useRef(roomId);
  const offlineRef = useRef(effectiveOffline);
  const autoSpeakRef = useRef(autoSpeakReplies);
  const lastInteractionRef = useRef(lastInteractionId);
  const { skills, getSkillsInstruction } = useAgentSkills();
  const getSkillsInstructionRef = useRef(getSkillsInstruction);
  getSkillsInstructionRef.current = getSkillsInstruction;
  const onPcControlToolRef = useRef(onPcControlTool);
  onPcControlToolRef.current = onPcControlTool;
  const onIslandControlToolRef = useRef(onIslandControlTool);
  onIslandControlToolRef.current = onIslandControlTool;
  const onHandleNaturalPcOrIslandRef = useRef(onHandleNaturalPcOrIsland);
  onHandleNaturalPcOrIslandRef.current = onHandleNaturalPcOrIsland;
  const armedPersonaRef = useRef<PersonaId | null>(null);
  const armedTimeoutRef = useRef<number | null>(null);
  const isSpeakingAiRef = useRef(false);
  const speakSafetyTimerRef = useRef<number | null>(null);

  personasRef.current = personas;
  activePersonaRef.current = activePersona;
  activeLangRef.current = activeLanguage;
  customLangRef.current = customLanguageName;
  devicesRef.current = devices;
  workflowsRef.current = workflows;
  roomIdRef.current = roomId;
  offlineRef.current = effectiveOffline;
  autoSpeakRef.current = autoSpeakReplies;
  lastInteractionRef.current = lastInteractionId;

  // Background Keep-Alive refs (silent AudioContext + WakeLock + MediaSession)
  const keepAliveCtxRef = useRef<AudioContext | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  // Wake listener refs (Always Listen persistence & clean re-creation on browser timeout)
  const wakeWantedRef = useRef(false);
  const resumeWakeAfterLiveRef = useRef(false);
  const wakeRestartTimerRef = useRef<number | null>(null);
  const wakeRecreateNeededRef = useRef(false);
  const wakeRetryCountRef = useRef(0);
  const recognitionActiveRef = useRef(false);
  const recognitionRef = useRef<{ stop: () => void; abort?: () => void; start: () => void } | null>(null);
  const processedResultKeysRef = useRef<Set<string>>(new Set());
  const startWakeListenerRef = useRef<(isRecovery?: boolean) => Promise<void>>(async () => {});

  // Live Voice refs (Live Voice persistence & auto-reconnect)
  const liveWantedRef = useRef(false);
  const liveWsRef = useRef<WebSocket | null>(null);
  const liveStatusRef = useRef<'idle' | 'connecting' | 'streaming'>('idle');
  const liveChunkBufferRef = useRef('');
  const liveReconnectTimerRef = useRef<number | null>(null);
  const liveReconnectCountRef = useRef(0);
  const liveKeepAliveTimerRef = useRef<number | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pcmPlayerRef = useRef<PcmAudioPlayer | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const renderMiniRef = useRef<(() => void) | null>(null);
  const startLiveVoiceRef = useRef<(overridePersona?: PersonaConfig, isReconnect?: boolean) => Promise<void>>(
    async () => {}
  );
  const sendLiveMediaRef = useRef<
    (
      attachments: ReferenceAttachment[],
      optionalPrompt?: string,
      options?: { silentSync?: boolean; skipLog?: boolean }
    ) => Promise<boolean>
  >(async () => false);
  const liveIngestCacheRef = useRef<
    Map<
      string,
      {
        perceptionSummary: string;
        mediaFrames: Array<{ data: string; mimeType: string }>;
        citations: SearchCitation[];
        itemLabels: string[];
      }
    >
  >(new Map());

  liveStatusRef.current = liveStatus;

  const markSpeakingStarted = useCallback(() => {
    isSpeakingAiRef.current = true;
    if (speakSafetyTimerRef.current) window.clearTimeout(speakSafetyTimerRef.current);
    // Guarantee SpeechRecognition is never permanently muted if TTS onEnd fails in background tab
    speakSafetyTimerRef.current = window.setTimeout(() => {
      isSpeakingAiRef.current = false;
      speakSafetyTimerRef.current = null;
    }, 14000);
  }, []);

  const markSpeakingEnded = useCallback((delayMs = 300) => {
    if (speakSafetyTimerRef.current) {
      window.clearTimeout(speakSafetyTimerRef.current);
      speakSafetyTimerRef.current = null;
    }
    window.setTimeout(() => {
      isSpeakingAiRef.current = false;
    }, delayMs);
  }, []);

  const armPersonaWindow = useCallback((id: PersonaId) => {
    armedPersonaRef.current = id;
    setArmedPersonaId(id);
    if (armedTimeoutRef.current) window.clearTimeout(armedTimeoutRef.current);
    armedTimeoutRef.current = window.setTimeout(() => {
      armedPersonaRef.current = null;
      setArmedPersonaId(null);
    }, 18000);
  }, []);

  // Maintain silent audio keep-alive & MediaSession so background tabs / minimized PWAs aren't throttled
  const updateBackgroundKeepAlive = useCallback(async (shouldKeepAlive: boolean) => {
    if (shouldKeepAlive) {
      try {
        if (!keepAliveCtxRef.current || keepAliveCtxRef.current.state === 'closed') {
          const ctx = new AudioContext();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          gain.gain.value = 0.00001; // inaudible silent keep-alive
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          keepAliveCtxRef.current = ctx;
        } else if (keepAliveCtxRef.current.state === 'suspended') {
          await keepAliveCtxRef.current.resume();
        }
      } catch {
        // ignore audio keepalive restriction
      }

      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: `${activePersonaRef.current.name} Voice Listening`,
            artist: 'AEGIS Cross-Platform Assistant',
            album: 'Always-On Background Voice Mesh',
          });
          navigator.mediaSession.playbackState = 'playing';
        } catch {
          // ignore
        }
      }

      try {
        const navAny = navigator as unknown as { wakeLock?: { request: (type: string) => Promise<{ release: () => Promise<void> }> } };
        if (navAny.wakeLock && !wakeLockRef.current && document.visibilityState === 'visible') {
          wakeLockRef.current = await navAny.wakeLock.request('screen');
        }
      } catch {
        // ignore wakeLock restriction
      }
    } else {
      if (keepAliveCtxRef.current && keepAliveCtxRef.current.state !== 'closed') {
        void keepAliveCtxRef.current.close();
        keepAliveCtxRef.current = null;
      }
      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.playbackState = 'none';
        } catch {
          // ignore
        }
      }
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    }
  }, []);

  const notifyIfBackground = useCallback((title: string, body: string) => {
    if (document.visibilityState === 'hidden' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(title, { body: body.slice(0, 140), icon: '/pwa-192x192.png' });
      } catch {
        // ignore
      }
    }
  }, []);

  const clearStagedAttachments = useCallback(() => {
    setStagedAttachments([]);
  }, []);

  const promptForUploadedReferences = useCallback(
    (uploaded: ReferenceAttachment[], appendMessages = true) => {
      if (uploaded.length === 0) return;
      const merged = [...stagedAttachmentsRef.current, ...uploaded].slice(0, 5);
      stagedAttachmentsRef.current = merged;
      setStagedAttachments(merged);

      const persona = activePersonaRef.current;
      const langObj = activeLangRef.current;
      const isOffline = offlineRef.current;
      const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const fileNames = uploaded.map((f) => `"${f.name}"`).join(', ');
      const askText =
        uploaded.length === 1
          ? `I've received ${fileNames}. What would you like me to do with it? You can ask me to analyze it, build a game or app from it, extract text/code, or edit it.`
          : `I've received ${uploaded.length} files (${fileNames}). What would you like me to do with them? Tell me whether to analyze them, build an app/game, extract details, or combine them.`;

      if (appendMessages) {
        const attachmentSummaries = uploaded.map((a) => ({
          id: a.id,
          name: a.name,
          mimeType: a.mimeType,
          size: a.size,
          kind: a.kind,
          url: a.url,
          previewUrl: a.kind === 'image' ? a.previewUrl : undefined,
        }));
        const uploadMsg: CommandMessage = {
          id: `usr_up_${Date.now()}`,
          role: 'user',
          personaId: persona.id,
          text: '',
          language: customLangRef.current.trim() || langObj.name,
          timestamp,
          mode: isOffline ? 'offline' : 'cloud',
          attachments: attachmentSummaries,
        };
        const askMsg: CommandMessage = {
          id: `ask_up_${Date.now() + 1}`,
          role: 'assistant',
          personaId: persona.id,
          text: askText,
          language: customLangRef.current.trim() || langObj.name,
          timestamp,
          mode: isOffline ? 'offline' : 'cloud',
        };
        setMessages((prev) => [...prev, uploadMsg, askMsg]);
      }

      if (liveWsRef.current?.readyState === WebSocket.OPEN) {
        void sendLiveMediaRef.current(uploaded, '', { silentSync: true, skipLog: true });
      }

      if (autoSpeakRef.current) {
        markSpeakingStarted();
        void speakWithPersona(askText, persona, {
          languageCode: langObj.code,
          offline: isOffline,
          onEnd: () => markSpeakingEnded(350),
        });
      }
    },
    [markSpeakingEnded, markSpeakingStarted]
  );

  const sendCommand = useCallback(
    async (
      overrideText: string,
      overridePersona?: PersonaConfig,
      explicitAttachments: ReferenceAttachment[] = []
    ) => {
      const trimmedText = overrideText.trim();
      const combinedAttachments =
        explicitAttachments.length > 0
          ? [...stagedAttachmentsRef.current, ...explicitAttachments].slice(0, 5)
          : [...stagedAttachmentsRef.current];
      const hasAttachments = combinedAttachments.length > 0;
      if (!trimmedText && !hasAttachments) return;

      // Never auto-work on uploaded files if the user hasn't told the AI what to do yet
      if (!trimmedText && hasAttachments) {
        promptForUploadedReferences(explicitAttachments, explicitAttachments.length > 0);
        return;
      }

      const attachments = combinedAttachments;
      const text = trimmedText;
      if (stagedAttachmentsRef.current.length > 0) {
        stagedAttachmentsRef.current = [];
        setStagedAttachments([]);
      }

      const persona = overridePersona ?? activePersonaRef.current;
      const langObj = activeLangRef.current;
      const resolvedLangName = customLangRef.current.trim() || langObj.name;
      const isOffline = offlineRef.current;

      setVoiceError('');
      if (persona.id !== activePersonaRef.current.id) {
        onSelectPersona(persona.id);
      }

      const attachmentSummaries = attachments.map((a) => ({
        id: a.id,
        name: a.name,
        mimeType: a.mimeType,
        size: a.size,
        kind: a.kind,
        url: a.url,
        previewUrl: a.kind === 'image' ? a.previewUrl : undefined,
      }));

      const userMsg: CommandMessage = {
        id: `usr_${Date.now()}`,
        role: 'user',
        personaId: persona.id,
        text,
        language: resolvedLangName,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        mode: isOffline ? 'offline' : 'cloud',
        attachments: attachmentSummaries.length > 0 ? attachmentSummaries : undefined,
      };
      setMessages((prev) => [...prev, userMsg]);

      const directHandled = !hasAttachments ? onHandleNaturalPcOrIslandRef.current?.(text, persona) : null;
      if (directHandled?.handled) {
        if (directHandled.switchPersonaTo) {
          onSelectPersona(directHandled.switchPersonaTo);
        }
        const replyPersona =
          (directHandled.switchPersonaTo &&
            personasRef.current.find((p) => p.id === directHandled.switchPersonaTo)) ||
          persona;
        const replyText = directHandled.replyText || `${replyPersona.name}: Updated Island and PC control.`;
        const replyMsg: CommandMessage = {
          id: `ctl_${Date.now()}`,
          role: 'assistant',
          personaId: replyPersona.id,
          text: replyText,
          language: resolvedLangName,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          mode: isOffline ? 'offline' : 'cloud',
        };
        setMessages((prev) => [...prev, replyMsg]);
        notifyIfBackground(replyPersona.name, replyText);
        if (autoSpeakRef.current && !/takeover stopped/i.test(replyText)) {
          markSpeakingStarted();
          void speakWithPersona(replyText, replyPersona, {
            languageCode: langObj.code,
            offline: isOffline,
            onEnd: () => markSpeakingEnded(250),
          });
        }
        return;
      }

      if (isOffline) {
        const offlineRes = runOfflineCommand(
          text,
          persona,
          personasRef.current,
          devicesRef.current,
          workflowsRef.current,
          langObj.code
        );
        if (hasAttachments && offlineRes.replyText) {
          offlineRes.replyText += ` (Note: ${attachments.length} reference file(s) attached — switch off Offline Privacy Mode for full multimodal AI inspection.)`;
        }
        if (offlineRes.switchPersonaTo) {
          onSelectPersona(offlineRes.switchPersonaTo);
        }
        if (offlineRes.triggeredWorkflow && onRunWorkflow) {
          onRunWorkflow(offlineRes.triggeredWorkflow);
        }
        if (offlineRes.actionTaken) {
          onLocalDeviceAction(
            offlineRes.actionTaken.action,
            offlineRes.actionTaken.parameter,
            offlineRes.actionTaken.targetPlatform
          );
        }
        const replyMsg: CommandMessage = {
          id: `off_${Date.now()}`,
          role: 'assistant',
          personaId: offlineRes.switchPersonaTo ?? persona.id,
          text: offlineRes.replyText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          mode: 'offline',
        };
        setMessages((prev) => [...prev, replyMsg]);
        notifyIfBackground(persona.name, offlineRes.replyText);
        if (autoSpeakRef.current) {
          markSpeakingStarted();
          void speakWithPersona(offlineRes.replyText, persona, {
            languageCode: langObj.code,
            offline: true,
            onEnd: () => markSpeakingEnded(250),
          });
        }
        return;
      }

      setIsSending(true);
      const streamMsgId = `ast_${Date.now()}`;
      const streamTimestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const initialStage = hasAttachments
        ? `Reading ${attachments.length} uploaded reference file(s)...`
        : 'Analyzing prompt...';
      const initialSteps = [initialStage];

      setMessages((prev) => [
        ...prev,
        {
          id: streamMsgId,
          role: 'assistant',
          personaId: persona.id,
          text: '',
          language: resolvedLangName,
          timestamp: streamTimestamp,
          mode: 'cloud',
          liveProcessing: {
            isStreaming: true,
            stageLabel: initialStage,
            thoughtText: '',
            steps: initialSteps,
          },
        },
      ]);

      try {
        let effectiveInputText = text;
        const lowerText = text.toLowerCase();
        const wantsAppRead =
          !hasAttachments &&
          (/\b(notepad|clipboard|active\s*window|current\s*code|what'?s\s*(?:open|in\s*notepad)|copied)\b/i.test(
            lowerText
          ) ||
            (/\b(fix|debug|edit|correct|rewrite|format|clean\s*up)\b/i.test(lowerText) &&
              /\b(notepad|editor|file|screen)\b/i.test(lowerText)));
        if (wantsAppRead) {
          try {
            const probeCtrl = new AbortController();
            const probeTimer = window.setTimeout(() => probeCtrl.abort(), 750);
            const appHint = /\bnotepad\b/i.test(lowerText)
              ? 'notepad'
              : /\bvs\s*code|vscode\b/i.test(lowerText)
                ? 'vscode'
                : /\bword\b/i.test(lowerText)
                  ? 'word'
                  : '';
            const endpoint = appHint ? 'http://127.0.0.1:47891/read-active' : 'http://127.0.0.1:47891/clipboard';
            const probeRes = await fetch(endpoint, {
              method: appHint ? 'POST' : 'GET',
              headers: appHint ? { 'Content-Type': 'application/json' } : undefined,
              body: appHint ? JSON.stringify({ app: appHint }) : undefined,
              signal: probeCtrl.signal,
            });
            window.clearTimeout(probeTimer);
            if (probeRes.ok) {
              const probeData = (await probeRes.json()) as { ok?: boolean; text?: string };
              const captured = String(probeData?.text || '').trim();
              if (captured && captured !== text.trim()) {
                effectiveInputText = `${text}\n\n[CURRENT ${appHint ? appHint.toUpperCase() : 'CLIPBOARD'} CONTENT]:\n${captured.slice(0, 24000)}`;
              }
            }
          } catch {
            // Local bridge unavailable or no clipboard content; fall back to browser clipboard if permitted
            try {
              const browserClip = (await navigator.clipboard?.readText?.())?.trim() || '';
              if (browserClip && browserClip !== text.trim()) {
                effectiveInputText = `${text}\n\n[CURRENT CLIPBOARD CONTENT]:\n${browserClip.slice(0, 24000)}`;
              }
            } catch {
              // Clipboard permission not granted; proceed cleanly
            }
          }
        }

        const serializedAttachments = attachments.map((a) => ({
          name: a.name,
          mimeType: a.mimeType,
          size: a.size,
          kind: a.kind,
          ...(a.uploadId ? { uploadId: a.uploadId } : {}),
          ...(a.dataBase64 ? { dataBase64: a.dataBase64 } : {}),
          ...(a.textContent ? { textContent: a.textContent } : {}),
          ...(a.url ? { url: a.url } : {}),
        }));

        const promptSkillsInstruction = getSkillsInstructionRef.current(persona.id, effectiveInputText);

        const res = await fetch('/api/command/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            input: effectiveInputText,
            attachments: serializedAttachments,
            personaId: persona.id,
            personaSystemInstruction: persona.systemInstruction,
            skillsInstruction: promptSkillsInstruction,
            languageName: resolvedLangName,
            roomId: roomIdRef.current,
            devices: devicesRef.current,
            workflows: workflowsRef.current,
            previousInteractionId: lastInteractionRef.current,
          }),
        });

        if (!res.ok || !res.body) {
          const fallbackErr = await safeReadJson<{ error?: string }>(res).catch((e) => ({
            error: e instanceof Error ? e.message : 'Command stream request failed.',
          }));
          throw new Error(fallbackErr.error || 'Command stream request failed.');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sseBuffer = '';

        interface StreamCompletePayload {
          text?: string;
          interactionId?: string;
          toolExecutions?: CommandMessage['toolExecutions'];
          citations?: SearchCitation[];
          codeArtifacts?: CodeArtifact[];
          audioArtifacts?: AudioArtifact[];
          imageArtifacts?: GeneratedImageItem[];
        }
        let finalPayload: StreamCompletePayload = {};

        const updateStreamMessage = (updater: (msg: CommandMessage) => CommandMessage) => {
          setMessages((prev) => prev.map((m) => (m.id === streamMsgId ? updater(m) : m)));
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });
          const frames = sseBuffer.split('\n\n');
          sseBuffer = frames.pop() ?? '';

          for (const frame of frames) {
            const line = frame
              .split('\n')
              .find((l) => l.startsWith('data:'));
            if (!line) continue;
            const rawJson = line.slice(5).trim();
            if (!rawJson) continue;

            let ev: Record<string, unknown>;
            try {
              ev = JSON.parse(rawJson) as Record<string, unknown>;
            } catch {
              continue;
            }

            if (ev.type === 'stage') {
              const label = String(ev.label || 'Processing...');
              updateStreamMessage((m) => {
                const prevSteps = m.liveProcessing?.steps ?? [];
                const nextSteps = prevSteps[prevSteps.length - 1] === label ? prevSteps : [...prevSteps, label];
                return {
                  ...m,
                  liveProcessing: {
                    isStreaming: ev.stage !== 'done',
                    stageLabel: label,
                    thoughtText: m.liveProcessing?.thoughtText ?? '',
                    steps: nextSteps,
                  },
                };
              });
            } else if (ev.type === 'thought_delta') {
              const chunk = String(ev.text || '');
              updateStreamMessage((m) => ({
                ...m,
                liveProcessing: {
                  isStreaming: true,
                  stageLabel: m.liveProcessing?.stageLabel || 'Reasoning...',
                  thoughtText: `${m.liveProcessing?.thoughtText ?? ''}${chunk}`,
                  steps: m.liveProcessing?.steps ?? [],
                },
              }));
            } else if (ev.type === 'text_delta') {
              const chunk = String(ev.text || '');
              updateStreamMessage((m) => ({
                ...m,
                text: `${m.text}${chunk}`,
              }));
            } else if (ev.type === 'tool_result') {
              const exec = ev.execution as NonNullable<CommandMessage['toolExecutions']>[number] & {
                scriptDraft?: SafeScript;
                workflowTriggered?: string;
              };
              if (exec) {
                if (exec.scriptDraft) onAddGeneratedScript(exec.scriptDraft);
                if ((exec.name === 'controlDevice' || exec.name === 'writeAndEditApp') && exec.args) {
                  onLocalDeviceAction(
                    String(exec.args.action || ''),
                    String(exec.args.parameter || ''),
                    String(exec.args.targetPlatform || 'all'),
                    true
                  );
                }
                if (exec.name === 'triggerWorkflow' && exec.workflowTriggered && onRunWorkflow) {
                  const matchedWf = workflowsRef.current.find(
                    (w) => w.name.toLowerCase() === String(exec.workflowTriggered).toLowerCase()
                  );
                  if (matchedWf) onRunWorkflow(matchedWf);
                }
                if (exec.name === 'pcControl') {
                  try {
                    const parsedOut = JSON.parse(String(exec.result || '{}')) as {
                      pcAction?: PcInputAction;
                      pcConfigPatch?: Partial<PcControlConfig>;
                    };
                    onPcControlToolRef.current?.(
                      { action: parsedOut.pcAction, configPatch: parsedOut.pcConfigPatch },
                      persona.id
                    );
                  } catch {
                    // ignore malformed tool result JSON
                  }
                }
                if (exec.name === 'islandControl') {
                  try {
                    const parsedOut = JSON.parse(String(exec.result || '{}')) as {
                      islandPatch?: IslandControlPatchPayload;
                    };
                    if (parsedOut.islandPatch) {
                      onIslandControlToolRef.current?.(parsedOut.islandPatch, persona.id);
                    }
                  } catch {
                    // ignore malformed tool result JSON
                  }
                }
                let readyImage = exec.imageArtifact;
                if (readyImage && !readyImage.imageUrl && readyImage.clientRenderUrl) {
                  try {
                    const resolvedImg = await resolveGeneratedImageUrl(readyImage);
                    readyImage = {
                      ...readyImage,
                      imageUrl: resolvedImg.imageUrl,
                      mimeType: resolvedImg.mimeType,
                    };
                  } catch {
                    // keep clientRenderUrl fallback
                  }
                }
                updateStreamMessage((m) => ({
                  ...m,
                  toolExecutions: [...(m.toolExecutions ?? []), exec],
                  codeArtifacts: exec.codeArtifact
                    ? [...(m.codeArtifacts ?? []), exec.codeArtifact]
                    : m.codeArtifacts,
                  audioArtifacts: exec.audioArtifact
                    ? [...(m.audioArtifacts ?? []), exec.audioArtifact]
                    : m.audioArtifacts,
                  imageArtifacts: readyImage
                    ? [...(m.imageArtifacts ?? []), readyImage]
                    : m.imageArtifacts,
                  citations:
                    exec.citations && exec.citations.length > 0
                      ? [...(m.citations ?? []), ...exec.citations]
                      : m.citations,
                }));
              }
            } else if (ev.type === 'complete') {
              finalPayload = ev as unknown as StreamCompletePayload;
            } else if (ev.type === 'error') {
              throw new Error(String(ev.message || 'Streaming command error.'));
            }
          }
        }

        const data = finalPayload;
        if (data.interactionId) {
          setLastInteractionId(data.interactionId);
        }

        const extractedArtifacts: CodeArtifact[] = Array.isArray(data.codeArtifacts)
          ? data.codeArtifacts
          : [];
        const extractedAudioArtifacts: AudioArtifact[] = Array.isArray(data.audioArtifacts)
          ? data.audioArtifacts
          : [];
        const rawImageArtifacts: GeneratedImageItem[] = Array.isArray(data.imageArtifacts)
          ? data.imageArtifacts
          : [];
        const extractedImageArtifacts: GeneratedImageItem[] = await Promise.all(
          rawImageArtifacts.map(async (img) => {
            if (img.imageUrl && img.imageUrl.startsWith('data:')) return img;
            try {
              const resolved = await resolveGeneratedImageUrl(img);
              return { ...img, imageUrl: resolved.imageUrl, mimeType: resolved.mimeType };
            } catch {
              return img;
            }
          })
        );
        const extractedCitations: SearchCitation[] = Array.isArray(data.citations)
          ? data.citations
          : [];

        const replyText = (data.text || '').trim() || 'Command completed.';
        notifyIfBackground(persona.name, replyText);

        let audioBase64: string | undefined;
        if (autoSpeakRef.current && replyText) {
          markSpeakingStarted();
          audioBase64 = await speakWithPersona(replyText, persona, {
            languageCode: langObj.code,
            offline: false,
            onEnd: () => markSpeakingEnded(350),
          });
        }

        updateStreamMessage((m) => ({
          ...m,
          text: replyText,
          liveProcessing: {
            isStreaming: false,
            stageLabel: 'Completed',
            thoughtText: m.liveProcessing?.thoughtText ?? '',
            steps: m.liveProcessing?.steps ?? ['Completed'],
          },
          toolExecutions: data.toolExecutions ?? m.toolExecutions,
          codeArtifacts: extractedArtifacts.length > 0 ? extractedArtifacts : m.codeArtifacts,
          audioArtifacts: extractedAudioArtifacts.length > 0 ? extractedAudioArtifacts : m.audioArtifacts,
          imageArtifacts: extractedImageArtifacts.length > 0 ? extractedImageArtifacts : m.imageArtifacts,
          citations: extractedCitations.length > 0 ? extractedCitations : m.citations,
          audioBase64,
        }));

        if (extractedArtifacts.length > 0 && onCodeArtifactReady) {
          const wantsRunOrGame = /\b(run|play|game|live|preview|launch|open|app|simulator|calculator|timer)\b/i.test(text);
          onCodeArtifactReady(extractedArtifacts[0], wantsRunOrGame);
        }
        if (extractedAudioArtifacts.length > 0 && onAudioArtifactReady) {
          const wantsOpenStudio = /\b(studio|open music|music studio|voice studio)\b/i.test(text);
          onAudioArtifactReady(extractedAudioArtifacts[0], wantsOpenStudio);
        }
        if (extractedImageArtifacts.length > 0 && onImageArtifactReady) {
          const wantsOpenImageStudio = /\b(image studio|open studio)\b/i.test(text);
          onImageArtifactReady(extractedImageArtifacts[0], wantsOpenImageStudio);
        }
      } catch (err) {
        isSpeakingAiRef.current = false;
        const errMessage = err instanceof Error ? err.message : 'Unable to execute cloud command.';
        setVoiceError(errMessage);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === streamMsgId
              ? {
                  ...m,
                  text: m.text || `Error: ${errMessage}`,
                  liveProcessing: {
                    isStreaming: false,
                    stageLabel: 'Failed',
                    thoughtText: m.liveProcessing?.thoughtText ?? '',
                    steps: [...(m.liveProcessing?.steps ?? []), `Error: ${errMessage}`],
                  },
                }
              : m
          )
        );
      } finally {
        setIsSending(false);
      }
    },
    [
      markSpeakingEnded,
      markSpeakingStarted,
      notifyIfBackground,
      onAddGeneratedScript,
      onAudioArtifactReady,
      onCodeArtifactReady,
      onImageArtifactReady,
      onLocalDeviceAction,
      onRunWorkflow,
      onSelectPersona,
      promptForUploadedReferences,
    ]
  );

  // Start / Stop Always-Listen Wake Word Listener (matches ALL 5 AIs regardless of selected AI!)
  const stopWakeListener = useCallback(() => {
    wakeWantedRef.current = false;
    wakeRecreateNeededRef.current = false;
    wakeRetryCountRef.current = 0;
    recognitionActiveRef.current = false;
    if (wakeRestartTimerRef.current) {
      window.clearTimeout(wakeRestartTimerRef.current);
      wakeRestartTimerRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    setWakeListening(false);
    setWakeFeedback('');
    setAlwaysListenEnabled(false);
    try {
      localStorage.setItem('aegis_always_listen', 'false');
    } catch {
      // ignore
    }
    if (!liveWantedRef.current && liveStatusRef.current === 'idle') {
      void updateBackgroundKeepAlive(false);
    }
  }, [updateBackgroundKeepAlive]);

  const startWakeListener = useCallback(
    async (isRecovery = false) => {
      const SpeechRec =
        (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
          .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

      if (!SpeechRec) {
        setVoiceError(
          'Always-Listen wake detection requires Chrome, Edge, or Safari SpeechRecognition. Use Live Voice ON instead.'
        );
        return;
      }

      if ('Notification' in window && Notification.permission === 'default' && !isRecovery) {
        void Notification.requestPermission().catch(() => {});
      }

      try {
        if (wakeRestartTimerRef.current) {
          window.clearTimeout(wakeRestartTimerRef.current);
          wakeRestartTimerRef.current = null;
        }
        if (recognitionRef.current) {
          try {
            recognitionRef.current.abort?.();
            recognitionRef.current.stop();
          } catch {
            // ignore
          }
          recognitionRef.current = null;
        }
        wakeRecreateNeededRef.current = false;

        const recognition = new SpeechRec() as {
          continuous: boolean;
          interimResults: boolean;
          lang: string;
          onstart?: () => void;
          onresult: (event: {
            resultIndex?: number;
            results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
          }) => void;
          onerror: (event: { error: string }) => void;
          onend: () => void;
          start: () => void;
          stop: () => void;
          abort?: () => void;
        };

        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = activeLangRef.current.code;

        recognition.onstart = () => {
          recognitionActiveRef.current = true;
          wakeRetryCountRef.current = 0;
          setWakeListening(true);
        };

        recognition.onresult = (event) => {
          wakeRetryCountRef.current = 0;
          // Ignore TTS self-echo while an AI is actively speaking
          if (isSpeakingAiRef.current) return;

          const startIdx = typeof event.resultIndex === 'number' ? event.resultIndex : 0;
          for (let i = startIdx; i < event.results.length; i++) {
            const result = event.results[i];
            const transcript = result?.[0]?.transcript?.trim() || '';
            if (!transcript) continue;

            setWakeFeedback(
              `Listening (${personasRef.current.map((p) => p.name.replace(/\./g, '')).join('/')}) · Heard: "${transcript}"`
            );

            if (!result.isFinal) continue;
            const dedupeKey = `${i}:${transcript.toLowerCase()}`;
            if (processedResultKeysRef.current.has(dedupeKey)) continue;
            processedResultKeysRef.current.add(dedupeKey);
            if (processedResultKeysRef.current.size > 80) {
              processedResultKeysRef.current.clear();
            }

            const wakeHit = matchWakeWord(transcript, personasRef.current);
            if (wakeHit) {
              onSelectPersona(wakeHit.persona.id);
              if (wakeHit.command.length > 1) {
                armedPersonaRef.current = null;
                setArmedPersonaId(null);
                void sendCommand(wakeHit.command, wakeHit.persona);
              } else {
                // Wake word only (e.g. "Hey Ultron" or "Jarvis") -> switch AI & arm 18s direct listening window
                armPersonaWindow(wakeHit.persona.id);
                const ack = `${wakeHit.persona.name} ready. Listening.`;
                setWakeFeedback(`${wakeHit.persona.name} awake — speak your command now...`);
                if (autoSpeakRef.current) {
                  markSpeakingStarted();
                  void speakWithPersona(ack, wakeHit.persona, {
                    languageCode: activeLangRef.current.code,
                    offline: offlineRef.current,
                    onEnd: () => markSpeakingEnded(350),
                  });
                }
              }
            } else if (armedPersonaRef.current) {
              // Follow-up command right after saying a wake word!
              const armed =
                personasRef.current.find((p) => p.id === armedPersonaRef.current) ?? activePersonaRef.current;
              armedPersonaRef.current = null;
              setArmedPersonaId(null);
              if (armedTimeoutRef.current) window.clearTimeout(armedTimeoutRef.current);
              void sendCommand(transcript, armed);
            }
          }
        };

        recognition.onerror = (ev) => {
          if (ev.error === 'no-speech' || ev.error === 'aborted') {
            return;
          }
          if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
            wakeWantedRef.current = false;
            recognitionActiveRef.current = false;
            setWakeListening(false);
            setAlwaysListenEnabled(false);
            setVoiceError(
              `Microphone permission denied (${ev.error}). Please allow microphone access to keep Always Listen ON.`
            );
            try {
              localStorage.setItem('aegis_always_listen', 'false');
            } catch {
              // ignore
            }
            return;
          }
          // Transient errors (network, audio-capture while device switches, etc.): force clean re-creation in onend
          wakeRecreateNeededRef.current = true;
          wakeRetryCountRef.current += 1;
          setWakeFeedback(`Keeping Always Listen alive (${ev.error} · reconnecting)...`);
        };

        recognition.onend = () => {
          recognitionActiveRef.current = false;
          processedResultKeysRef.current.clear();
          if (!wakeWantedRef.current) {
            setWakeListening(false);
            return;
          }
          // Pause wake-listener restarts cleanly if Live Voice intentionally holds the mic
          if (liveWantedRef.current) {
            return;
          }
          const delayMs = wakeRecreateNeededRef.current
            ? Math.min(2500, 450 * Math.max(1, wakeRetryCountRef.current))
            : 200;

          wakeRestartTimerRef.current = window.setTimeout(() => {
            if (!wakeWantedRef.current || liveWantedRef.current) return;
            if (wakeRecreateNeededRef.current || recognitionRef.current !== recognition) {
              void startWakeListenerRef.current(true);
              return;
            }
            try {
              recognition.lang = activeLangRef.current.code;
              recognition.start();
            } catch {
              // If browser won't reuse the old SpeechRecognition instance, recreate a fresh one!
              void startWakeListenerRef.current(true);
            }
          }, delayMs);
        };

        wakeWantedRef.current = true;
        recognition.start();
        recognitionRef.current = recognition;
        recognitionActiveRef.current = true;
        setWakeListening(true);
        setAlwaysListenEnabled(true);
        try {
          localStorage.setItem('aegis_always_listen', 'true');
        } catch {
          // ignore
        }
        if (!isRecovery) {
          setWakeFeedback('Always Listen ON — say any AI name (Jarvis, Friday, Edith, Karen, Ultron)...');
        }
        void updateBackgroundKeepAlive(true);
      } catch (err) {
        if (wakeWantedRef.current && wakeRetryCountRef.current < 5) {
          wakeRetryCountRef.current += 1;
          wakeRestartTimerRef.current = window.setTimeout(() => {
            if (wakeWantedRef.current) void startWakeListenerRef.current(true);
          }, 900);
          return;
        }
        wakeWantedRef.current = false;
        recognitionActiveRef.current = false;
        setWakeListening(false);
        setVoiceError(err instanceof Error ? err.message : 'Unable to start Always-Listen mode.');
      }
    },
    [armPersonaWindow, markSpeakingEnded, markSpeakingStarted, onSelectPersona, sendCommand, updateBackgroundKeepAlive]
  );

  startWakeListenerRef.current = startWakeListener;

  const toggleAlwaysListen = useCallback(() => {
    if (wakeListening || wakeWantedRef.current) {
      stopWakeListener();
    } else {
      wakeRetryCountRef.current = 0;
      void startWakeListener(false);
    }
  }, [startWakeListener, stopWakeListener, wakeListening]);

  // Helper to tear down Live Audio transport without resetting liveWantedRef during reconnects
  const teardownLiveTransport = useCallback(() => {
    if (liveKeepAliveTimerRef.current) {
      window.clearInterval(liveKeepAliveTimerRef.current);
      liveKeepAliveTimerRef.current = null;
    }
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (inputCtxRef.current && inputCtxRef.current.state !== 'closed') {
      void inputCtxRef.current.close();
      inputCtxRef.current = null;
    }
    if (liveWsRef.current) {
      const wsToClose = liveWsRef.current;
      liveWsRef.current = null;
      if (wsToClose.readyState === WebSocket.OPEN || wsToClose.readyState === WebSocket.CONNECTING) {
        wsToClose.close();
      }
    }
    if (pcmPlayerRef.current) {
      pcmPlayerRef.current.close();
      pcmPlayerRef.current = null;
    }
  }, []);

  // Live Voice Streaming (gemini-4-live)
  const stopLiveVoice = useCallback(
    (skipWakeResume = false) => {
      // Only explicit stop clears liveWantedRef so background drops auto-reconnect
      liveWantedRef.current = false;
      liveReconnectCountRef.current = 0;
      if (liveReconnectTimerRef.current) {
        window.clearTimeout(liveReconnectTimerRef.current);
        liveReconnectTimerRef.current = null;
      }
      teardownLiveTransport();
      liveChunkBufferRef.current = '';
      setLiveStatus('idle');
      setLiveLoadedLabels([]);

      if (!skipWakeResume && resumeWakeAfterLiveRef.current) {
        resumeWakeAfterLiveRef.current = false;
        window.setTimeout(() => {
          void startWakeListenerRef.current(false);
        }, 400);
      } else if (!wakeWantedRef.current) {
        void updateBackgroundKeepAlive(false);
      }
    },
    [teardownLiveTransport, updateBackgroundKeepAlive]
  );

  const startLiveVoice = useCallback(
    async (overridePersona?: PersonaConfig, isReconnect = false) => {
      if (offlineRef.current) {
        liveWantedRef.current = false;
        setVoiceError('Live Voice requires online mode. Disable Offline Privacy Mode to stream audio.');
        return;
      }
      if (liveReconnectTimerRef.current) {
        window.clearTimeout(liveReconnectTimerRef.current);
        liveReconnectTimerRef.current = null;
      }

      liveWantedRef.current = true;
      setVoiceError('');
      setLiveStatus('connecting');
      if (!isReconnect) {
        liveReconnectCountRef.current = 0;
        setLiveInputTranscript('');
        setLiveOutputTranscript('');
      }
      liveChunkBufferRef.current = '';

      // Pause SpeechRecognition mic capture while full-duplex Live Audio owns the mic cleanly
      if (wakeWantedRef.current) {
        resumeWakeAfterLiveRef.current = true;
        wakeWantedRef.current = false;
        recognitionActiveRef.current = false;
        try {
          recognitionRef.current?.stop();
        } catch {
          // ignore
        }
        setWakeListening(false);
      }

      teardownLiveTransport();

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Microphone capture is not supported in this browser context.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!liveWantedRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const inputCtx = createSafeInputAudioContext();
        inputCtxRef.current = inputCtx;
        pcmPlayerRef.current = new PcmAudioPlayer();

        void updateBackgroundKeepAlive(true);

        const persona = overridePersona ?? activePersonaRef.current;
        const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        // Keep WS URL query param compact (without huge skills block) and push full skills via WS message on ready
        const basePersonaInstruction = persona.systemInstruction.split('[ACTIVE AGENT SKILLS')[0].trim();
        const params = new URLSearchParams({
          voice: persona.voiceName,
          persona: persona.name,
          language: customLangRef.current.trim() || activeLangRef.current.name,
          room: roomIdRef.current,
          instruction: basePersonaInstruction.slice(0, 1800),
        });

        const ws = new WebSocket(`${protocol}//${location.host}/ws/live?${params.toString()}`);
        liveWsRef.current = ws;

        // Keep WebSocket & AudioContext awake continuously while Live Voice is ON
        liveKeepAliveTimerRef.current = window.setInterval(() => {
          if (inputCtxRef.current && inputCtxRef.current.state === 'suspended') {
            void inputCtxRef.current.resume().catch(() => {});
          }
          if (keepAliveCtxRef.current && keepAliveCtxRef.current.state === 'suspended') {
            void keepAliveCtxRef.current.resume().catch(() => {});
          }
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ ping: true }));
            } catch {
              // ignore
            }
          }
        }, 12000);

        const scheduleLiveReconnect = (reason: string) => {
          if (!liveWantedRef.current || offlineRef.current) {
            stopLiveVoice();
            return;
          }
          if (liveReconnectCountRef.current >= 8) {
            setVoiceError(`Live Voice stopped after repeated drops (${reason}). Press Live Voice: ON to retry.`);
            stopLiveVoice();
            return;
          }
          liveReconnectCountRef.current += 1;
          const backoffMs = Math.min(3500, 450 * liveReconnectCountRef.current);
          setLiveStatus('connecting');
          setWakeFeedback(`Live Voice reconnecting (${liveReconnectCountRef.current}/8)...`);
          teardownLiveTransport();
          liveReconnectTimerRef.current = window.setTimeout(() => {
            if (liveWantedRef.current) {
              void startLiveVoiceRef.current(activePersonaRef.current, true);
            }
          }, backoffMs);
        };

        ws.onmessage = (event) => {
          const msg = JSON.parse(event.data);
          if (msg.pong) return;
          if (msg.ready) {
            liveReconnectCountRef.current = 0;
            setLiveStatus('streaming');
            if (wakeWantedRef.current === false && resumeWakeAfterLiveRef.current) {
              setWakeFeedback('');
            }
            const source = inputCtx.createMediaStreamSource(stream);
            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;
            source.connect(processor);
            processor.connect(inputCtx.destination);
            processor.onaudioprocess = (e) => {
              if (ws.readyState === WebSocket.OPEN) {
                const b64 = downsampleAndEncodePcm16k(e.inputBuffer.getChannelData(0), inputCtx.sampleRate);
                ws.send(JSON.stringify({ audio: b64 }));
              }
            };
            if (stagedAttachmentsRef.current.length > 0) {
              void sendLiveMediaRef.current(stagedAttachmentsRef.current, '', { silentSync: true, skipLog: true });
            }
            const initialSkills = getSkillsInstructionRef.current(persona.id, '');
            if (initialSkills && ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify({ contextSkills: initialSkills }));
              } catch {
                // ignore
              }
            }
          } else if (msg.audio) {
            pcmPlayerRef.current?.playBase64Pcm24k(msg.audio);
          } else if (msg.interrupted) {
            pcmPlayerRef.current?.interrupt();
          } else if (msg.inputTranscript) {
            const chunk = String(msg.inputTranscript);
            setLiveInputTranscript((prev) => `${prev} ${chunk}`.trim());
            liveChunkBufferRef.current = `${liveChunkBufferRef.current} ${chunk}`.trim().slice(-120);
            // Allow switching AI persona mid-live-session via wake word across ALL 5 AIs
            const wakeHit = matchWakeWord(liveChunkBufferRef.current, personasRef.current);
            if (wakeHit && wakeHit.persona.id !== activePersonaRef.current.id) {
              liveChunkBufferRef.current = '';
              onSelectPersona(wakeHit.persona.id);
              setWakeFeedback(`Switched Live Voice to ${wakeHit.persona.name}`);
              teardownLiveTransport();
              window.setTimeout(() => {
                if (liveWantedRef.current) {
                  void startLiveVoiceRef.current(wakeHit.persona, true);
                }
              }, 150);
            }
          } else if (msg.outputTranscript) {
            setLiveOutputTranscript((prev) => `${prev} ${msg.outputTranscript}`.trim());
          } else if (msg.toolCall) {
            const toolName = String(msg.toolCall.name || '');
            const toolArgs = (msg.toolCall.args ?? {}) as Record<string, unknown>;
            const toolRes = (msg.toolCall.result ?? {}) as Record<string, unknown>;
            const codeArtifact = msg.toolCall.codeArtifact as CodeArtifact | undefined;
            const audioArtifact = msg.toolCall.audioArtifact as AudioArtifact | undefined;
            const rawImageArtifact = msg.toolCall.imageArtifact as GeneratedImageItem | undefined;
            const citations = Array.isArray(msg.toolCall.citations)
              ? (msg.toolCall.citations as SearchCitation[])
              : undefined;

            if (toolName === 'controlDevice' || toolName === 'writeAndEditApp') {
              onLocalDeviceAction(
                String(toolArgs.action || ''),
                String(toolArgs.parameter || ''),
                String(toolArgs.targetPlatform || 'all'),
                true
              );
            } else if (toolName === 'triggerWorkflow' && onRunWorkflow) {
              const wfName = String(toolArgs.workflowName || '');
              const matchedWf = workflowsRef.current.find(
                (w) => w.name.toLowerCase() === wfName.toLowerCase()
              );
              if (matchedWf) onRunWorkflow(matchedWf);
            }

            let readableText = `Executed ${toolName}`;
            if (toolName === 'webSearch') {
              readableText = `Web Search: "${String(toolArgs.query || '')}"\n\n${String(toolRes.answer || toolRes.error || '')}`;
            } else if (toolName === 'buildCodeOrApp') {
              readableText = String(toolRes.spokenSummary || `Built ${codeArtifact?.title || 'code'}.`);
            } else if (toolName === 'writeAndEditApp') {
              readableText = String(toolRes.spokenSummary || `Wrote content to ${String(toolRes.targetApp || 'app')}.`);
            } else if (toolName === 'generateImage') {
              readableText = String(toolRes.spokenSummary || 'Generated photorealistic photograph.');
            } else if (toolName === 'createMusicOrSong') {
              readableText = String(toolRes.spokenSummary || `Composed "${audioArtifact?.title || 'track'}".`);
            } else if (toolName === 'createCustomVoiceSpeech') {
              readableText = String(toolRes.spokenSummary || `Generated voice "${audioArtifact?.title || 'clip'}".`);
            } else if (toolName === 'checkSystemHealth') {
              readableText = String(toolRes.summary || 'System health verified.');
            } else if (toolRes.summary) {
              readableText = String(toolRes.summary);
            }

            const msgId = `live_tool_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
            setMessages((prev) => [
              ...prev,
              {
                id: msgId,
                role: 'assistant',
                personaId: activePersonaRef.current.id,
                text: readableText,
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                mode: 'live',
                toolExecutions: [
                  {
                    name: toolName,
                    args: toolArgs,
                    result: JSON.stringify(toolRes),
                    codeArtifact,
                    audioArtifact,
                    imageArtifact: rawImageArtifact,
                    citations,
                  },
                ],
                codeArtifacts: codeArtifact ? [codeArtifact] : undefined,
                audioArtifacts: audioArtifact ? [audioArtifact] : undefined,
                imageArtifacts: rawImageArtifact ? [rawImageArtifact] : undefined,
                citations: citations && citations.length > 0 ? citations : undefined,
              },
            ]);
            if (codeArtifact && onCodeArtifactReady) {
              onCodeArtifactReady(codeArtifact, toolName !== 'writeAndEditApp');
            }
            if (audioArtifact && onAudioArtifactReady) {
              onAudioArtifactReady(audioArtifact, false);
            }
            if (rawImageArtifact) {
              if (rawImageArtifact.imageUrl && rawImageArtifact.imageUrl.startsWith('data:')) {
                onImageArtifactReady?.(rawImageArtifact, false);
              } else if (rawImageArtifact.clientRenderUrl) {
                void resolveGeneratedImageUrl(rawImageArtifact)
                  .then((resolvedImg) => {
                    const updated: GeneratedImageItem = {
                      ...rawImageArtifact,
                      imageUrl: resolvedImg.imageUrl,
                      mimeType: resolvedImg.mimeType,
                    };
                    setMessages((prev) =>
                      prev.map((m) => (m.id === msgId ? { ...m, imageArtifacts: [updated] } : m))
                    );
                    onImageArtifactReady?.(updated, false);
                  })
                  .catch(() => {
                    onImageArtifactReady?.(rawImageArtifact, false);
                  });
              }
            }
          } else if (msg.closed) {
            if (liveWsRef.current === ws) {
              scheduleLiveReconnect('Session cycle');
            }
          } else if (msg.error) {
            if (liveWsRef.current === ws && liveWantedRef.current) {
              scheduleLiveReconnect(String(msg.error));
            } else {
              setVoiceError(msg.error);
              stopLiveVoice();
            }
          }
        };

        ws.onerror = () => {
          if (liveWsRef.current === ws && liveWantedRef.current) {
            scheduleLiveReconnect('WebSocket transport error');
          }
        };
        ws.onclose = () => {
          if (liveWsRef.current === ws) {
            if (liveWantedRef.current) {
              scheduleLiveReconnect('Connection closed');
            } else {
              stopLiveVoice();
            }
          }
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Microphone access denied or unavailable.';
        const isPermDenied = /permission|notallowed|denied/i.test(msg);
        if (!isPermDenied && liveWantedRef.current && liveReconnectCountRef.current < 5) {
          liveReconnectCountRef.current += 1;
          liveReconnectTimerRef.current = window.setTimeout(() => {
            if (liveWantedRef.current) void startLiveVoiceRef.current(overridePersona, true);
          }, 1200);
          return;
        }
        setVoiceError(msg);
        stopLiveVoice();
      }
    },
    [
      onAudioArtifactReady,
      onCodeArtifactReady,
      onImageArtifactReady,
      onLocalDeviceAction,
      onRunWorkflow,
      onSelectPersona,
      stopLiveVoice,
      teardownLiveTransport,
      updateBackgroundKeepAlive,
    ]
  );

  startLiveVoiceRef.current = startLiveVoice;

  const sendLiveMedia = useCallback(
    async (
      attachments: ReferenceAttachment[],
      optionalPrompt = '',
      options?: { silentSync?: boolean; skipLog?: boolean }
    ): Promise<boolean> => {
      const trimmedPrompt = optionalPrompt.trim();
      const urlOnlyMatch = trimmedPrompt.match(/https?:\/\/[^\s<>"'`)\]]+/i);
      if (attachments.length === 0 && !urlOnlyMatch) return false;

      const silentSync = Boolean(options?.silentSync);
      const skipLog = Boolean(options?.skipLog);

      const ws = liveWsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        if (!silentSync) {
          setVoiceError('Live Audio Channel is not connected yet. Turn Live Voice ON and wait for Streaming.');
        }
        return false;
      }

      if (!silentSync && attachments.length > 0) {
        const merged = [...stagedAttachmentsRef.current];
        for (const item of attachments) {
          if (!merged.some((existing) => existing.id === item.id)) {
            merged.push(item);
          }
        }
        const capped = merged.slice(-5);
        stagedAttachmentsRef.current = capped;
        setStagedAttachments(capped);
      }

      const cacheKey =
        attachments.length > 0 && !urlOnlyMatch
          ? attachments.map((a) => `${a.id}:${a.name}:${a.size}:${a.url || ''}`).join('|')
          : '';

      setVoiceError('');
      setLiveMediaBusy(true);
      try {
        let data: {
          perceptionSummary?: string;
          mediaFrames?: Array<{ data: string; mimeType: string }>;
          citations?: SearchCitation[];
          itemLabels?: string[];
          error?: string;
        };

        const cached = cacheKey ? liveIngestCacheRef.current.get(cacheKey) : undefined;
        if (cached) {
          data = cached;
        } else {
          const res = await fetch('/api/live/ingest', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: trimmedPrompt,
              attachments: attachments.map((a) => ({
                name: a.name,
                mimeType: a.mimeType,
                size: a.size,
                kind: a.kind,
                ...(a.uploadId ? { uploadId: a.uploadId } : {}),
                ...(a.dataBase64 ? { dataBase64: a.dataBase64 } : {}),
                ...(a.textContent ? { textContent: a.textContent } : {}),
                ...(a.url ? { url: a.url } : {}),
              })),
            }),
          });
          data = await safeReadJson<typeof data>(res);
          if (!res.ok) {
            throw new Error(data.error || 'Failed to inspect uploaded media/links for Live Audio.');
          }
          if (cacheKey) {
            liveIngestCacheRef.current.set(cacheKey, {
              perceptionSummary: String(data.perceptionSummary || ''),
              mediaFrames: Array.isArray(data.mediaFrames) ? data.mediaFrames : [],
              citations: Array.isArray(data.citations) ? data.citations : [],
              itemLabels: Array.isArray(data.itemLabels) ? data.itemLabels : [],
            });
            if (liveIngestCacheRef.current.size > 12) {
              const firstKey = liveIngestCacheRef.current.keys().next().value;
              if (firstKey) liveIngestCacheRef.current.delete(firstKey);
            }
          }
        }

        const activeSocket = liveWsRef.current;
        if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN) {
          throw new Error('Live Audio Channel disconnected while preparing media.');
        }

        const askWhatToDo = !silentSync && !trimmedPrompt && attachments.length > 0;
        activeSocket.send(
          JSON.stringify({
            mediaFrames: Array.isArray(data.mediaFrames) ? data.mediaFrames : [],
            mediaContext: String(data.perceptionSummary || ''),
            userPrompt: trimmedPrompt,
            askWhatToDo,
            silentSync,
          })
        );

        const nextLabels =
          data.itemLabels && data.itemLabels.length > 0
            ? data.itemLabels
            : attachments.map((a) => a.name);
        if (nextLabels.length > 0) {
          setLiveLoadedLabels((prev) => {
            const set = new Set([...prev, ...nextLabels]);
            return Array.from(set).slice(-6);
          });
        }

        if (!skipLog) {
          const labelSummary = nextLabels.join(', ');
          setLiveInputTranscript((prev) =>
            `${prev ? `${prev} · ` : ''}[Shared in Live: ${labelSummary}${trimmedPrompt ? ` — "${trimmedPrompt}"` : ''}]`.trim()
          );

          const persona = activePersonaRef.current;
          setMessages((prev) => [
            ...prev,
            {
              id: `live_media_${Date.now()}`,
              role: 'user',
              personaId: persona.id,
              text: trimmedPrompt || `Shared in Live Audio Channel: ${labelSummary}`,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              mode: 'live',
              attachments: attachments.map((a) => ({
                id: a.id,
                name: a.name,
                mimeType: a.mimeType,
                size: a.size,
                kind: a.kind,
                url: a.url,
                previewUrl: a.kind === 'image' ? a.previewUrl : undefined,
              })),
              citations: data.citations && data.citations.length > 0 ? data.citations : undefined,
            },
          ]);
        }

        return true;
      } catch (err) {
        if (!silentSync) {
          setVoiceError(err instanceof Error ? err.message : 'Unable to send media or link to Live Audio.');
        }
        return false;
      } finally {
        setLiveMediaBusy(false);
      }
    },
    []
  );

  sendLiveMediaRef.current = sendLiveMedia;

  const sendLiveText = useCallback(
    (rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed) return false;
      const ws = liveWsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        setVoiceError('Live Audio Channel is not connected yet. Wait for Streaming status or send in Command Deck.');
        return false;
      }

      // Support switching AI persona by typing "Jarvis ..." or "Ultron ..." inside Live Audio Channel
      const wakeHit = matchWakeWord(trimmed, personasRef.current);
      if (wakeHit && wakeHit.persona.id !== activePersonaRef.current.id) {
        onSelectPersona(wakeHit.persona.id);
        setWakeFeedback(`Switched Live Voice to ${wakeHit.persona.name}`);
      }

      if (trimmed.includes('@')) {
        const mentionedBlock = getSkillsInstructionRef.current(activePersonaRef.current.id, trimmed);
        if (mentionedBlock) {
          try {
            ws.send(JSON.stringify({ contextSkills: mentionedBlock }));
          } catch {
            // ignore
          }
        }
      }

      // If text contains any website URL, fetch webpage contents seamlessly before sending to Live AI
      if (/https?:\/\/[^\s<>"'`)\]]+/i.test(trimmed)) {
        void sendLiveMedia([], trimmed);
        return true;
      }

      ws.send(JSON.stringify({ text: trimmed }));
      setLiveInputTranscript((prev) => `${prev ? `${prev} · ` : ''}[Typed]: ${trimmed}`.trim());
      return true;
    },
    [onSelectPersona, sendLiveMedia]
  );

  const toggleLiveVoice = useCallback(() => {
    if (liveStatus === 'idle' && !liveWantedRef.current) {
      void startLiveVoice();
    } else {
      stopLiveVoice();
    }
  }, [liveStatus, startLiveVoice, stopLiveVoice]);

  const closeFloatingOverlay = useCallback(() => {
    try {
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.close();
      }
    } catch {
      // ignore
    }
    pipWindowRef.current = null;
    renderMiniRef.current = null;
    setInAppFloatingOpen(false);
    setFloatingActive(false);
  }, []);

  // Document Picture-in-Picture floating window (top-level Chrome/Edge) + automatic in-app draggable fallback (iframes/other browsers)
  const openFloatingOverlay = useCallback(async () => {
    setVoiceError('');

    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.focus();
      return;
    }

    if (inAppFloatingOpen) {
      setInAppFloatingOpen(false);
      setFloatingActive(false);
      return;
    }

    const isTopLevel = (() => {
      try {
        return typeof window !== 'undefined' && window.self === window.top;
      } catch {
        return false;
      }
    })();

    const dpip = (window as unknown as {
      documentPictureInPicture?: {
        requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
      };
    }).documentPictureInPicture;

    // Inside iframes (like embedded previews) or browsers without Document PiP, open the in-app floating dock instead of throwing
    if (!isTopLevel || !dpip?.requestWindow) {
      setInAppFloatingOpen(true);
      setFloatingActive(true);
      return;
    }

    try {
      const pipWin = await dpip.requestWindow({ width: 340, height: 240 });
      pipWindowRef.current = pipWin;
      setInAppFloatingOpen(false);
      setFloatingActive(true);

      const doc = pipWin.document;
      doc.body.style.margin = '0';
      doc.body.style.background = '#090D16';
      doc.body.style.color = '#F1F5F9';
      doc.body.style.fontFamily = 'system-ui, sans-serif';
      doc.body.style.padding = '14px';

      const renderMini = () => {
        const p = activePersonaRef.current;
        const isLive = liveStatusRef.current !== 'idle';
        doc.body.innerHTML = '';

        const header = doc.createElement('div');
        header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;';
        const title = doc.createElement('strong');
        title.textContent = `AEGIS · ${p.name}`;
        title.style.fontSize = '14px';
        header.appendChild(title);

        const stateSpan = doc.createElement('span');
        stateSpan.textContent = isLive
          ? 'Live Voice ON'
          : wakeWantedRef.current
            ? 'Always Listen ON'
            : 'Standby';
        stateSpan.style.cssText = `font-size:11px;color:${isLive ? '#FB7185' : wakeWantedRef.current ? '#34D399' : '#94A3B8'};`;
        header.appendChild(stateSpan);
        doc.body.appendChild(header);

        const subRow = doc.createElement('div');
        subRow.style.cssText = 'display:flex;gap:4px;margin-bottom:10px;flex-wrap:wrap;';
        for (const item of personasRef.current) {
          const pBtn = doc.createElement('button');
          pBtn.textContent = item.name.replace(/\./g, '');
          const isActive = item.id === p.id;
          pBtn.style.cssText = `padding:4px 7px;border-radius:6px;border:1px solid ${
            isActive ? '#38BDF8' : '#334155'
          };background:${isActive ? '#0C4A6E' : '#0F172A'};color:#F8FAFC;font-size:10px;cursor:pointer;`;
          pBtn.onclick = () => {
            onSelectPersona(item.id);
            setTimeout(renderMini, 60);
          };
          subRow.appendChild(pBtn);
        }
        doc.body.appendChild(subRow);

        const btnRow = doc.createElement('div');
        btnRow.style.cssText = 'display:flex;gap:8px;margin-bottom:10px;';

        const listenBtn = doc.createElement('button');
        listenBtn.textContent = wakeWantedRef.current ? 'Always Listen: ON' : 'Always Listen: OFF';
        listenBtn.style.cssText = `flex:1;padding:8px;border-radius:8px;border:1px solid #334155;background:${
          wakeWantedRef.current ? '#059669' : '#1E293B'
        };color:#F8FAFC;font-weight:600;font-size:11px;cursor:pointer;`;
        listenBtn.onclick = () => {
          toggleAlwaysListen();
          setTimeout(renderMini, 150);
        };

        const liveBtn = doc.createElement('button');
        liveBtn.textContent = isLive ? 'Live Voice: ON' : 'Live Voice: OFF';
        liveBtn.style.cssText = `flex:1;padding:8px;border-radius:8px;border:1px solid #334155;background:${
          isLive ? '#E11D48' : '#0EA5E9'
        };color:${isLive ? '#FFFFFF' : '#020617'};font-weight:600;font-size:11px;cursor:pointer;`;
        liveBtn.onclick = () => {
          toggleLiveVoice();
          setTimeout(renderMini, 250);
        };

        btnRow.appendChild(listenBtn);
        btnRow.appendChild(liveBtn);
        doc.body.appendChild(btnRow);

        const form = doc.createElement('form');
        form.style.cssText = 'display:flex;gap:6px;';
        const input = doc.createElement('input');
        input.placeholder = `Command ${p.name} across any app...`;
        input.style.cssText =
          'flex:1;padding:8px;border-radius:8px;border:1px solid #334155;background:#0F172A;color:#F8FAFC;font-size:12px;';
        const sendBtn = doc.createElement('button');
        sendBtn.type = 'submit';
        sendBtn.textContent = 'Run';
        sendBtn.style.cssText =
          'padding:8px 12px;border-radius:8px;border:none;background:#38BDF8;color:#020617;font-weight:600;font-size:12px;cursor:pointer;';
        form.onsubmit = (e) => {
          e.preventDefault();
          if (input.value.trim()) {
            void sendCommand(input.value);
            input.value = '';
          }
        };
        form.appendChild(input);
        form.appendChild(sendBtn);
        doc.body.appendChild(form);
      };

      renderMiniRef.current = renderMini;
      renderMini();
      pipWin.addEventListener('pagehide', () => {
        pipWindowRef.current = null;
        renderMiniRef.current = null;
        setFloatingActive(false);
      });
    } catch {
      // Seamless fallback if browser disallows Document PiP
      setInAppFloatingOpen(true);
      setFloatingActive(true);
    }
  }, [inAppFloatingOpen, onSelectPersona, sendCommand, toggleAlwaysListen, toggleLiveVoice]);

  useEffect(() => {
    renderMiniRef.current?.();
  }, [activePersona, wakeListening, liveStatus, armedPersonaId]);

  // Push updated skills dynamically into active Live Voice session without disconnecting audio
  useEffect(() => {
    const ws = liveWsRef.current;
    if (liveStatus === 'streaming' && ws && ws.readyState === WebSocket.OPEN) {
      const updatedSkills = getSkillsInstructionRef.current(activePersona.id, '');
      try {
        ws.send(JSON.stringify({ contextSkills: updatedSkills }));
      } catch {
        // ignore
      }
    }
  }, [skills, activePersona.id, liveStatus]);

  const prevLiveBaseIdRef = useRef(activePersona.id);
  useEffect(() => {
    if (prevLiveBaseIdRef.current === activePersona.id) return;
    prevLiveBaseIdRef.current = activePersona.id;
    if (liveWantedRef.current && liveWsRef.current && liveStatusRef.current === 'streaming') {
      setWakeFeedback(`Applying updated personality mode for ${activePersona.name}...`);
      teardownLiveTransport();
      window.setTimeout(() => {
        if (liveWantedRef.current) {
          void startLiveVoiceRef.current(activePersona, true);
        }
      }, 150);
    }
  }, [activePersona, teardownLiveTransport]);

  // Persistent Always Listen & Live Voice watchdog: prevents silent browser suspension or timeout disconnects
  useEffect(() => {
    const watchdog = window.setInterval(() => {
      if (wakeWantedRef.current || liveWantedRef.current || liveStatusRef.current !== 'idle') {
        void updateBackgroundKeepAlive(true);
      }
      if (wakeWantedRef.current && !liveWantedRef.current && !recognitionActiveRef.current) {
        void startWakeListenerRef.current(true);
      }
    }, 8000);

    const handleVisibility = () => {
      if (wakeWantedRef.current || liveWantedRef.current || liveStatus !== 'idle') {
        void updateBackgroundKeepAlive(true);
      }
      if (wakeWantedRef.current && !liveWantedRef.current && !recognitionActiveRef.current) {
        void startWakeListenerRef.current(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(watchdog);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [liveStatus, updateBackgroundKeepAlive]);

  // Auto-resume Always Listen on reload if user had it enabled previously
  useEffect(() => {
    if (alwaysListenEnabled && !wakeWantedRef.current) {
      void startWakeListener(false);
    }
    return () => {
      wakeWantedRef.current = false;
      liveWantedRef.current = false;
      if (wakeRestartTimerRef.current) window.clearTimeout(wakeRestartTimerRef.current);
      if (liveReconnectTimerRef.current) window.clearTimeout(liveReconnectTimerRef.current);
      if (armedTimeoutRef.current) window.clearTimeout(armedTimeoutRef.current);
      if (speakSafetyTimerRef.current) window.clearTimeout(speakSafetyTimerRef.current);
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      stopLiveVoice();
      stopPersonaSpeech();
      void updateBackgroundKeepAlive(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    messages,
    isSending,
    autoSpeakReplies,
    setAutoSpeakReplies,
    voiceError,
    setVoiceError,
    alwaysListenEnabled,
    wakeListening,
    wakeFeedback,
    armedPersonaId,
    toggleAlwaysListen,
    liveStatus,
    liveInputTranscript,
    liveOutputTranscript,
    liveMediaBusy,
    liveLoadedLabels,
    toggleLiveVoice,
    stopLiveVoice,
    sendLiveText,
    sendLiveMedia,
    sendCommand,
    stagedAttachments,
    promptForUploadedReferences,
    clearStagedAttachments,
    openFloatingOverlay,
    closeFloatingOverlay,
    floatingActive,
    inAppFloatingOpen,
  };
}
