import React, { useEffect, useRef, useState } from 'react';
import { SkillMentionField } from './SkillMentionField';
import {
  AudioLines,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  Ear,
  EyeOff,
  ExternalLink,
  FileAudio,
  FileCode,
  FileText,
  FileVideo,
  Flame,
  Globe,
  Heart,
  Image as ImageIcon,
  Link2,
  Loader2,
  Mic,
  MicOff,
  Music,
  Paperclip,
  PictureInPicture2,
  Play,
  Send,
  ShieldAlert,
  Volume2,
  VolumeX,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import { TOTAL_LIVING_LANGUAGES, WORLD_LANGUAGES } from '../data/languages';
import type { useBackgroundVoice } from '../hooks/useBackgroundVoice';
import type {
  AudioArtifact,
  CodeArtifact,
  GeneratedImageItem,
  PersonaConfig,
  PersonaId,
  ReferenceAttachment,
} from '../types/assistant';
import { base64ToBlobUrl, downloadBase64AudioFile, playBase64WavWithDsp } from '../utils/audioPcm';
import {
  CHUNKED_UPLOAD_THRESHOLD_BYTES,
  MAX_CLIENT_UPLOAD_BYTES,
  inferClientMime,
  uploadFileInChunks,
} from '../utils/fileUpload';
import { speakWithPersona, stopPersonaSpeech } from '../utils/personaVoice';

const BlobAudioPlayer: React.FC<{ base64: string; mimeType: string; className?: string }> = ({
  base64,
  mimeType,
  className = 'w-full h-9',
}) => {
  const [src, setSrc] = useState('');
  useEffect(() => {
    const url = base64ToBlobUrl(base64, mimeType);
    setSrc(url);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [base64, mimeType]);
  if (!src) return null;
  return <audio controls src={src} className={className} />;
};

interface CommandDeckProps {
  personas: PersonaConfig[];
  activePersona: PersonaConfig;
  onSelectPersona: (id: PersonaId) => void;
  onUpdateWakeWord: (id: PersonaId, wakeWord: string) => void;
  activeLanguageCode: string;
  onChangeLanguage: (code: string) => void;
  customLanguageInput: string;
  onChangeCustomLanguageInput: (val: string) => void;
  offlinePrivacyMode: boolean;
  isNetworkOnline: boolean;
  adultMode: boolean;
  onToggleAdultMode: () => void;
  girlfriendMode: boolean;
  onToggleGirlfriendMode: () => void;
  godModeUnlocked: boolean;
  godModeTrigger: string;
  onChangeGodModeTrigger: (val: string) => void;
  godModeHideTrigger: string;
  onChangeGodModeHideTrigger: (val: string) => void;
  onHideGodMode: () => void;
  onCheckGodModeCommand?: (text: string) => boolean;
  voiceEngine: ReturnType<typeof useBackgroundVoice>;
  onRunCodeArtifact?: (artifact: CodeArtifact, autoFix?: boolean) => void;
  onOpenMusicStudio?: (artifact?: AudioArtifact) => void;
  onOpenImageStudio?: (image?: GeneratedImageItem) => void;
}

export const CommandDeck: React.FC<CommandDeckProps> = ({
  personas,
  activePersona,
  onSelectPersona,
  onUpdateWakeWord,
  activeLanguageCode,
  onChangeLanguage,
  customLanguageInput,
  onChangeCustomLanguageInput,
  offlinePrivacyMode,
  isNetworkOnline,
  adultMode,
  onToggleAdultMode,
  girlfriendMode,
  onToggleGirlfriendMode,
  godModeUnlocked,
  godModeTrigger,
  onChangeGodModeTrigger,
  godModeHideTrigger,
  onChangeGodModeHideTrigger,
  onHideGodMode,
  onCheckGodModeCommand,
  voiceEngine,
  onRunCodeArtifact,
  onOpenMusicStudio,
  onOpenImageStudio,
}) => {
  const effectiveOffline = offlinePrivacyMode || !isNetworkOnline;
  const activeLanguage = WORLD_LANGUAGES.find((l) => l.code === activeLanguageCode) || WORLD_LANGUAGES[0];

  const [inputText, setInputText] = useState('');
  const [liveTextInput, setLiveTextInput] = useState('');
  const [editingWakeWord, setEditingWakeWord] = useState(activePersona.wakeWord);
  const [editingGodTrigger, setEditingGodTrigger] = useState(godModeTrigger);
  const [triggerSaved, setTriggerSaved] = useState(false);
  const [editingGodHideTrigger, setEditingGodHideTrigger] = useState(godModeHideTrigger);
  const [hideTriggerSaved, setHideTriggerSaved] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [pendingAttachments, setPendingAttachments] = useState<ReferenceAttachment[]>([]);
  const [liveAttachments, setLiveAttachments] = useState<ReferenceAttachment[]>([]);
  const [showLiveLinkBox, setShowLiveLinkBox] = useState(false);
  const [liveLinkInput, setLiveLinkInput] = useState('');
  const [showConsoleLinkBox, setShowConsoleLinkBox] = useState(false);
  const [consoleLinkInput, setConsoleLinkInput] = useState('');
  const [attachError, setAttachError] = useState('');
  const [uploadProgressLabel, setUploadProgressLabel] = useState('');
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [isDraggingLiveFiles, setIsDraggingLiveFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const liveFileInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const inferMimeFromExt = (name: string, rawType: string): string => inferClientMime(name, rawType);

  const parseFilesToAttachments = async (
    fileList: FileList | File[],
    currentCount: number
  ): Promise<ReferenceAttachment[]> => {
    setAttachError('');
    const files = Array.from(fileList);
    if (files.length === 0) return [];

    const remainingSlots = 5 - currentCount;
    if (remainingSlots <= 0) {
      setAttachError('Maximum 5 reference files per message.');
      return [];
    }

    const TEXT_EXT_RE =
      /\.(txt|md|json|csv|tsv|html|htm|css|scss|sass|less|js|mjs|cjs|jsx|ts|tsx|py|sql|xml|svg|yaml|yml|toml|ini|log|sh|bash|zsh|ps1|bat|c|h|cpp|hpp|cs|java|kt|swift|go|rs|rb|php|r|lua|dart|vue|svelte)$/i;
    const DOC_MIMES = new Set([
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ]);

    const added: ReferenceAttachment[] = [];
    for (const file of files.slice(0, remainingSlots)) {
      if (file.size > MAX_CLIENT_UPLOAD_BYTES) {
        setAttachError(`"${file.name}" is over 200 MB. Please upload files up to 200 MB.`);
        continue;
      }

      const mime = inferMimeFromExt(file.name, file.type);
      const isTextLike =
        (mime.startsWith('text/') && mime !== 'text/html' && !mime.startsWith('image/')) ||
        mime === 'application/json' ||
        mime === 'application/javascript' ||
        TEXT_EXT_RE.test(file.name);

      try {
        if (isTextLike && file.size <= 2 * 1024 * 1024) {
          const textContent = await file.text();
          added.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            mimeType: mime || 'text/plain',
            size: file.size,
            kind: 'text',
            textContent,
          });
        } else if (
          mime.startsWith('image/') ||
          mime.startsWith('video/') ||
          mime.startsWith('audio/') ||
          DOC_MIMES.has(mime)
        ) {
          const kind: ReferenceAttachment['kind'] = mime.startsWith('image/')
            ? 'image'
            : mime.startsWith('video/')
              ? 'video'
              : mime.startsWith('audio/')
                ? 'audio'
                : 'document';

          if (file.size > CHUNKED_UPLOAD_THRESHOLD_BYTES) {
            setUploadProgressLabel(`Uploading "${file.name}" (0%)...`);
            const uploadId = await uploadFileInChunks(file, mime, (pct) => {
              setUploadProgressLabel(`Uploading "${file.name}" (${pct}%)...`);
            });
            setUploadProgressLabel('');
            const objectPreview =
              kind === 'image' || kind === 'video' ? URL.createObjectURL(file) : undefined;
            added.push({
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              name: file.name,
              mimeType: mime,
              size: file.size,
              kind,
              uploadId,
              previewUrl: objectPreview,
            });
          } else {
            const dataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
              reader.readAsDataURL(file);
            });
            const commaIdx = dataUrl.indexOf(',');
            const dataBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
            added.push({
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              name: file.name,
              mimeType: mime,
              size: file.size,
              kind,
              dataBase64,
              previewUrl: kind === 'image' || kind === 'video' ? dataUrl : undefined,
            });
          }
        } else {
          setAttachError(
            `Unsupported format for "${file.name}". Upload images, videos, audio/music, PDF/DOCX/XLSX/PPTX, or code/text files.`
          );
        }
      } catch (err) {
        setUploadProgressLabel('');
        setAttachError(err instanceof Error ? err.message : `Failed to load "${file.name}".`);
      }
    }
    return added;
  };

  const readReferenceFiles = async (fileList: FileList | File[]) => {
    const added = await parseFilesToAttachments(fileList, pendingAttachments.length);
    if (added.length > 0) {
      if (!inputText.trim() && !voiceEngine.isSending && pendingAttachments.length === 0) {
        voiceEngine.promptForUploadedReferences(added, true);
      } else {
        setPendingAttachments((prev) => [...prev, ...added].slice(0, 5));
      }
    }
  };

  const readLiveReferenceFiles = async (fileList: FileList | File[]) => {
    const added = await parseFilesToAttachments(fileList, liveAttachments.length);
    if (added.length > 0) {
      if (voiceEngine.liveStatus === 'streaming' && !voiceEngine.liveMediaBusy && !liveTextInput.trim()) {
        // Immediately analyze video/audio/music/image & load into active Live Voice so spoken commands work right away
        void voiceEngine.sendLiveMedia(added, '');
      } else {
        setLiveAttachments((prev) => [...prev, ...added].slice(0, 5));
      }
    }
  };

  const buildLinkAttachment = (rawUrl: string): ReferenceAttachment | null => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return {
        id: `link_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: parsed.hostname + (parsed.pathname !== '/' ? parsed.pathname.slice(0, 28) : ''),
        mimeType: 'text/uri-list',
        size: parsed.toString().length,
        kind: 'link',
        url: parsed.toString(),
      };
    } catch {
      setAttachError('Enter a valid website link (e.g. https://example.com or youtube.com/watch?v=...)');
      return null;
    }
  };

  const submitCommandWithAttachments = (overrideCmd?: string) => {
    const cmdText = (overrideCmd ?? inputText).trim();
    const hasAnyFiles = pendingAttachments.length > 0 || voiceEngine.stagedAttachments.length > 0;
    if ((!cmdText && !hasAnyFiles) || voiceEngine.isSending) return;
    if (!cmdText && pendingAttachments.length > 0) {
      const filesToStage = [...pendingAttachments];
      setPendingAttachments([]);
      setAttachError('');
      voiceEngine.promptForUploadedReferences(filesToStage, true);
      return;
    }
    const attachmentsToSend = [...pendingAttachments];
    if (overrideCmd === undefined) {
      setInputText('');
    }
    setPendingAttachments([]);
    setAttachError('');
    void voiceEngine.sendCommand(cmdText, undefined, attachmentsToSend);
  };

  const handleCopyCode = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleDownloadCode = (filename: string, code: string) => {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename || 'code.txt';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    setEditingWakeWord(activePersona.wakeWord);
  }, [activePersona.id, activePersona.wakeWord]);

  useEffect(() => {
    setEditingGodTrigger(godModeTrigger);
  }, [godModeTrigger]);

  useEffect(() => {
    setEditingGodHideTrigger(godModeHideTrigger);
  }, [godModeHideTrigger]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [voiceEngine.messages, voiceEngine.liveInputTranscript, voiceEngine.liveOutputTranscript]);

  const quickExamples = [
    { label: 'Make & run a game', cmd: 'Make a complete playable Neon Snake arcade game with keyboard and touch controls' },
    { label: 'Make a synthwave song', cmd: 'Make a high-energy synthwave cyberpunk song with lyrics about night driving' },
    { label: 'Is system working?', cmd: 'Is the AEGIS system working properly right now?' },
    { label: 'Search latest AI news', cmd: 'Search the web for latest major AI breakthroughs today' },
    { label: 'Build a calculator app', cmd: 'Build a complete modern HTML + CSS + JavaScript calculator app' },
    { label: 'Write Python script', cmd: 'Write a clean Python script to analyze numbers with mean, median, and chart output' },
    { label: 'Open YouTube on PC', cmd: 'Open https://www.youtube.com on my PC browser' },
  ];

  const supportsFloatingPip = typeof window !== 'undefined';

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* Persona Switcher & Voice Controls */}
      <section className="rounded-2xl lg:rounded-xl border border-slate-800/90 bg-[#111827] p-4 lg:p-5">
        {/* Desktop Header Controls */}
        <div className="hidden lg:flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">AI Voice Personas (All-AI Wake Active)</h2>
            <p className="text-xs text-slate-400">
              With Always Listen ON, say any AI&rsquo;s name (Jarvis, Friday, Edith, Karen, Ultron) even in background tabs or over other apps
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={voiceEngine.toggleAlwaysListen}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                voiceEngine.wakeListening
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                  : 'bg-slate-800/90 text-slate-200 border border-slate-700 hover:bg-slate-800'
              }`}
            >
              <Ear className="h-3.5 w-3.5" />
              {voiceEngine.wakeListening ? 'Always Listen: ON' : 'Always Listen: OFF'}
            </button>
            <button
              type="button"
              onClick={voiceEngine.toggleLiveVoice}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                voiceEngine.liveStatus === 'streaming'
                  ? 'bg-rose-500 text-white hover:bg-rose-400'
                  : voiceEngine.liveStatus === 'connecting'
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
              }`}
            >
              {voiceEngine.liveStatus === 'streaming' ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              {voiceEngine.liveStatus === 'streaming'
                ? 'Live Voice: ON'
                : voiceEngine.liveStatus === 'connecting'
                  ? 'Connecting Voice...'
                  : 'Live Voice: OFF'}
            </button>
            {supportsFloatingPip && (
              <button
                type="button"
                onClick={() => void voiceEngine.openFloatingOverlay()}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  voiceEngine.floatingActive
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                    : 'border-slate-700 bg-slate-800/90 text-slate-200 hover:bg-slate-700'
                }`}
              >
                <PictureInPicture2 className="h-3.5 w-3.5" />
                Float Window
              </button>
            )}
          </div>
        </div>

        {/* Android / Mobile Primary Voice Action Dock */}
        <div className="lg:hidden space-y-3 pb-3.5 border-b border-slate-800/80">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={voiceEngine.toggleAlwaysListen}
              className={`flex min-h-[54px] items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left transition-colors active:scale-[0.98] ${
                voiceEngine.wakeListening
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-800 bg-[#0B111E] text-slate-100'
              }`}
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  voiceEngine.wakeListening ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-300'
                }`}
              >
                <Ear className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs font-semibold">Always Listen</span>
                <span className="block truncate text-[11px] opacity-80">
                  {voiceEngine.wakeListening ? 'ON · All 5 AIs' : 'OFF · Tap to arm'}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={voiceEngine.toggleLiveVoice}
              className={`flex min-h-[54px] items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left transition-colors active:scale-[0.98] ${
                voiceEngine.liveStatus === 'streaming'
                  ? 'border-rose-400/60 bg-rose-500 text-white'
                  : voiceEngine.liveStatus === 'connecting'
                    ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
                    : 'border-sky-400/40 bg-sky-500 text-slate-950'
              }`}
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  voiceEngine.liveStatus === 'streaming'
                    ? 'bg-white/20 text-white'
                    : voiceEngine.liveStatus === 'connecting'
                      ? 'bg-amber-500/25 text-amber-200'
                      : 'bg-slate-950/15 text-slate-950'
                }`}
              >
                {voiceEngine.liveStatus === 'streaming' ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs font-bold">Live Voice</span>
                <span className="block truncate text-[11px] opacity-85">
                  {voiceEngine.liveStatus === 'streaming'
                    ? 'ON · Tap to stop'
                    : voiceEngine.liveStatus === 'connecting'
                      ? 'Connecting...'
                      : 'OFF · Real-time'}
                </span>
              </span>
            </button>
          </div>
        </div>

        {/* Android Horizontal Swipeable AI Persona Rail */}
        <div className="mt-3.5 flex lg:hidden gap-2.5 overflow-x-auto no-scrollbar snap-x pb-1">
          {personas.map((persona) => {
            const isSelected = persona.id === activePersona.id;
            const isArmed = voiceEngine.armedPersonaId === persona.id;
            return (
              <button
                key={persona.id}
                type="button"
                onClick={() => onSelectPersona(persona.id)}
                className={`snap-start min-w-[104px] flex flex-col items-center rounded-2xl border p-3 text-center transition-colors shrink-0 ${
                  isSelected
                    ? 'border-sky-500/70 bg-sky-500/10'
                    : 'border-slate-800/90 bg-[#0B111E]'
                }`}
              >
                <div
                  className={`relative h-12 w-12 overflow-hidden rounded-full border-2 ${
                    isArmed
                      ? 'border-emerald-400'
                      : isSelected
                        ? 'border-sky-400'
                        : 'border-slate-700'
                  } bg-slate-900`}
                >
                  {!failedImages[persona.id] ? (
                    <img
                      src={persona.imagePath}
                      alt={persona.name}
                      referrerPolicy="no-referrer"
                      onError={() => setFailedImages((prev) => ({ ...prev, [persona.id]: true }))}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-slate-800 text-slate-300">
                      <AudioLines className="h-5 w-5" />
                    </div>
                  )}
                </div>
                <div className="mt-2 w-full truncate text-xs font-semibold text-slate-100">{persona.name}</div>
                <div
                  className={`mt-0.5 w-full truncate text-[10px] ${
                    isArmed
                      ? 'text-emerald-400 font-semibold'
                      : godModeUnlocked && girlfriendMode && persona.offlineVoiceGender === 'female'
                        ? 'text-rose-300 font-medium'
                        : 'text-slate-400'
                  }`}
                >
                  {isArmed
                    ? 'Awake'
                    : godModeUnlocked && girlfriendMode && persona.offlineVoiceGender === 'female'
                      ? 'Girlfriend'
                      : persona.wakeWord}
                </div>
              </button>
            );
          })}
        </div>

        {/* Desktop 5-Column Persona Grid */}
        <div className="hidden lg:grid mt-4 grid-cols-5 gap-3">
          {personas.map((persona) => {
            const isSelected = persona.id === activePersona.id;
            const isArmed = voiceEngine.armedPersonaId === persona.id;
            return (
              <button
                key={persona.id}
                type="button"
                onClick={() => onSelectPersona(persona.id)}
                className={`group flex flex-col text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-sky-500/60 bg-slate-900/90'
                    : 'border-slate-800/80 bg-[#0D1320] hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-slate-700/70 bg-slate-900">
                    {!failedImages[persona.id] ? (
                      <img
                        src={persona.imagePath}
                        alt={persona.name}
                        referrerPolicy="no-referrer"
                        onError={() => setFailedImages((prev) => ({ ...prev, [persona.id]: true }))}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-slate-800 text-slate-300">
                        <AudioLines className="h-5 w-5" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-100">{persona.name}</div>
                    <div className="truncate text-xs text-slate-400">{persona.role}</div>
                  </div>
                </div>
                <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between gap-2 text-xs text-slate-400">
                  <span className="truncate">Wake: &ldquo;{persona.wakeWord}&rdquo;</span>
                  <span
                    className={`shrink-0 font-mono ${
                      isArmed
                        ? 'text-emerald-400'
                        : godModeUnlocked && girlfriendMode && persona.offlineVoiceGender === 'female'
                          ? 'text-rose-300'
                          : 'text-slate-300'
                    }`}
                  >
                    {isArmed
                      ? 'Awake'
                      : godModeUnlocked && girlfriendMode && persona.offlineVoiceGender === 'female'
                        ? 'Girlfriend'
                        : persona.ttsLanguage}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Active Persona Tuning & Multilingual Bar */}
        <div className="mt-4 grid grid-cols-1 gap-3 pt-4 border-t border-slate-800/80 md:grid-cols-3">
          <label className="block">
            <span className="block text-xs font-medium text-slate-400 mb-1.5">
              Custom Wake Word ({activePersona.name})
            </span>
            <div className="flex gap-2">
              <input
                type="text"
                value={editingWakeWord}
                onChange={(e) => setEditingWakeWord(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#090D16] px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
                placeholder="e.g. Hey Jarvis"
              />
              <button
                type="button"
                onClick={() => onUpdateWakeWord(activePersona.id, editingWakeWord.trim() || activePersona.wakeWord)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Save
              </button>
            </div>
          </label>

          <div>
            <span className="block text-xs font-medium text-slate-400 mb-1.5">
              Default Voice Profile (Locked)
            </span>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-700/80 bg-[#090D16] px-3 py-2 text-sm text-slate-200">
              <span className="truncate text-xs">{activePersona.voiceLockedLabel}</span>
              <button
                type="button"
                onClick={() => {
                  stopPersonaSpeech();
                  void speakWithPersona(activePersona.greeting, activePersona, {
                    languageCode: activeLanguage.code,
                    offline: effectiveOffline,
                  });
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Test Voice
              </button>
            </div>
          </div>

          <div>
            <span className="flex items-center justify-between text-xs font-medium text-slate-400 mb-1.5">
              <span className="inline-flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-sky-400" />
                Language ({TOTAL_LIVING_LANGUAGES.toLocaleString()} Supported)
              </span>
            </span>
            <div className="flex gap-2">
              <select
                value={activeLanguageCode}
                onChange={(e) => {
                  onChangeLanguage(e.target.value);
                  onChangeCustomLanguageInput('');
                }}
                className="w-1/2 rounded-lg border border-slate-700/80 bg-[#090D16] px-2.5 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                {WORLD_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.name} ({lang.nativeName})
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={customLanguageInput}
                onChange={(e) => onChangeCustomLanguageInput(e.target.value)}
                placeholder="Or any of 7,170 languages..."
                className="w-1/2 rounded-lg border border-slate-700/80 bg-[#090D16] px-2.5 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Hidden God Mode Layout: Adult Mode (18+) & Girlfriend Mode (All Girl AIs) + Custom Trigger */}
        {godModeUnlocked && (
          <div className="mt-4 pt-4 border-t border-slate-800/80 space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#090D16] px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-100">
                    Adult Mode (18+ · Grok Style)
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    Bold, candid, witty, unfiltered-style mature banter across all AIs
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onToggleAdultMode}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    adultMode
                      ? 'border-amber-500/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                      : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  <Flame className="h-3.5 w-3.5" />
                  {adultMode ? 'Adult 18+: ON' : 'Adult 18+: OFF'}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#090D16] px-3.5 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-slate-100">
                    Girlfriend Mode (All Girl AIs)
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    Affectionate romantic partner mode for F.R.I.D.A.Y., E.D.I.T.H. &amp; Karen
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {girlfriendMode && activePersona.offlineVoiceGender !== 'female' && (
                    <button
                      type="button"
                      onClick={() => onSelectPersona('friday')}
                      className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-500/20 whitespace-nowrap cursor-pointer"
                    >
                      Switch to F.R.I.D.A.Y.
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onToggleGirlfriendMode}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      girlfriendMode
                        ? 'border-rose-500/60 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                        : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    <Heart className="h-3.5 w-3.5" />
                    {girlfriendMode ? 'Girlfriend: ON' : 'Girlfriend: OFF'}
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="flex flex-col justify-between gap-2.5 rounded-lg border border-slate-800 bg-[#090D16] px-3.5 py-2.5">
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    Custom Unlock Command
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Say or type &ldquo;activate god mode&rdquo;, &ldquo;mode&rdquo;, or your custom phrase to show
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={editingGodTrigger}
                    onChange={(e) => setEditingGodTrigger(e.target.value)}
                    placeholder="e.g. secret mode"
                    className="flex-1 min-w-0 rounded-lg border border-slate-700/80 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onChangeGodModeTrigger(editingGodTrigger);
                      setTriggerSaved(true);
                      window.setTimeout(() => setTriggerSaved(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {triggerSaved ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : null}
                    {triggerSaved ? 'Saved' : 'Save'}
                  </button>
                </div>
              </div>

              <div className="flex flex-col justify-between gap-2.5 rounded-lg border border-slate-800 bg-[#090D16] px-3.5 py-2.5">
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    Custom Hide Command
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Say or type &ldquo;hide god mode&rdquo;, &ldquo;hide mode&rdquo;, or your custom phrase to hide
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={editingGodHideTrigger}
                    onChange={(e) => setEditingGodHideTrigger(e.target.value)}
                    placeholder="e.g. lock panel"
                    className="flex-1 min-w-[140px] rounded-lg border border-slate-700/80 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onChangeGodModeHideTrigger(editingGodHideTrigger);
                      setHideTriggerSaved(true);
                      window.setTimeout(() => setHideTriggerSaved(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {hideTriggerSaved ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : null}
                    {hideTriggerSaved ? 'Saved' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={onHideGodMode}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    Hide Layout
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Error Banner */}
      {voiceEngine.voiceError && (
        <div className="flex items-start justify-between gap-4 rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-sm text-rose-200">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{voiceEngine.voiceError}</span>
          </div>
          <button
            type="button"
            onClick={() => voiceEngine.setVoiceError('')}
            className="text-xs font-medium text-rose-300 hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Live Voice Streaming Transcript + Live Text, Upload & Website Link Channel */}
      {voiceEngine.liveStatus !== 'idle' && (
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingLiveFiles(true);
          }}
          onDragLeave={() => setIsDraggingLiveFiles(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingLiveFiles(false);
            if (e.dataTransfer?.files?.length) {
              void readLiveReferenceFiles(e.dataTransfer.files);
            }
          }}
          className={`rounded-xl border p-4 space-y-3 transition-colors ${
            isDraggingLiveFiles
              ? 'border-sky-400 bg-sky-950/30'
              : 'border-sky-500/40 bg-[#0E1729]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm font-medium text-sky-300">
              <span>
                Live Audio Channel · {activePersona.name} ({activePersona.voiceName}) · 16kHz In / 24kHz Out
                {voiceEngine.liveStatus === 'connecting' ? ' · Reconnecting...' : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => voiceEngine.stopLiveVoice()}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Turn Live Voice OFF
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-xs">
            <div className="rounded-lg border border-slate-800 bg-[#090D16] p-3">
              <div className="font-medium text-slate-400 mb-1">Your Voice &amp; Live Text Transcript</div>
              <div className="text-slate-200 min-h-[2rem] max-h-36 overflow-y-auto">
                {voiceEngine.liveInputTranscript || 'Speak into your mic, upload media/links, or type a live message below...'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-[#090D16] p-3">
              <div className="font-medium text-slate-400 mb-1">{activePersona.name} Spoken Output</div>
              <div className="text-sky-100 min-h-[2rem] max-h-36 overflow-y-auto">
                {voiceEngine.liveOutputTranscript || 'Awaiting assistant voice stream...'}
              </div>
            </div>
          </div>

          {(uploadProgressLabel || voiceEngine.liveMediaBusy || (voiceEngine.liveLoadedLabels && voiceEngine.liveLoadedLabels.length > 0)) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/30 bg-[#090D16] px-3 py-2 text-xs">
              <div className="flex items-center gap-2 text-sky-200 min-w-0">
                {uploadProgressLabel ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400 shrink-0" />
                    <span>{uploadProgressLabel}</span>
                  </>
                ) : voiceEngine.liveMediaBusy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400 shrink-0" />
                    <span>
                      Watching video frames, listening to audio/music &amp; reading files for {activePersona.name}...
                    </span>
                  </>
                ) : (
                  <span className="truncate">
                    Active in {activePersona.name} Live Memory:{' '}
                    <span className="text-emerald-300 font-medium">
                      {voiceEngine.liveLoadedLabels?.join(', ')}
                    </span>{' '}
                    — Speak or type your command now.
                  </span>
                )}
              </div>
            </div>
          )}

          {liveAttachments.length > 0 && (
            <div className="rounded-lg border border-slate-800 bg-[#090D16] p-2.5 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  {liveAttachments.length} attachment(s) staged for {activePersona.name} (images, video + sound, audio/music, files, or links)
                </span>
                <button
                  type="button"
                  onClick={() => setLiveAttachments([])}
                  className="text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {liveAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center gap-2 rounded-lg border border-slate-700/80 bg-[#111827] pl-2 pr-1.5 py-1 text-xs text-slate-200"
                  >
                    {att.kind === 'image' && att.previewUrl ? (
                      <img src={att.previewUrl} alt={att.name} className="h-7 w-7 rounded object-cover border border-slate-700 shrink-0" />
                    ) : att.kind === 'video' ? (
                      <FileVideo className="h-4 w-4 text-sky-400 shrink-0" />
                    ) : att.kind === 'audio' ? (
                      <FileAudio className="h-4 w-4 text-emerald-400 shrink-0" />
                    ) : att.kind === 'link' ? (
                      <Link2 className="h-4 w-4 text-sky-300 shrink-0" />
                    ) : att.kind === 'text' ? (
                      <FileCode className="h-4 w-4 text-amber-300 shrink-0" />
                    ) : (
                      <FileText className="h-4 w-4 text-sky-300 shrink-0" />
                    )}
                    <span className="truncate max-w-[160px] font-medium">{att.name}</span>
                    <button
                      type="button"
                      onClick={() => setLiveAttachments((prev) => prev.filter((item) => item.id !== att.id))}
                      className="flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                      aria-label={`Remove ${att.name}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {showLiveLinkBox && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-700/80 bg-[#090D16] p-2">
              <Link2 className="h-3.5 w-3.5 text-sky-400 shrink-0 ml-1" />
              <input
                type="url"
                value={liveLinkInput}
                onChange={(e) => setLiveLinkInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const item = buildLinkAttachment(liveLinkInput);
                    if (item) {
                      setLiveLinkInput('');
                      setShowLiveLinkBox(false);
                      if (voiceEngine.liveStatus === 'streaming' && !voiceEngine.liveMediaBusy && !liveTextInput.trim()) {
                        void voiceEngine.sendLiveMedia([item], '');
                      } else {
                        setLiveAttachments((prev) => [...prev, item].slice(0, 5));
                      }
                    }
                  }
                }}
                placeholder="Paste website, YouTube, docs, or code link (https://...)"
                className="flex-1 min-w-[200px] bg-transparent text-xs text-slate-100 placeholder-slate-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  const item = buildLinkAttachment(liveLinkInput);
                  if (item) {
                    setLiveLinkInput('');
                    setShowLiveLinkBox(false);
                    if (voiceEngine.liveStatus === 'streaming' && !voiceEngine.liveMediaBusy && !liveTextInput.trim()) {
                      void voiceEngine.sendLiveMedia([item], '');
                    } else {
                      setLiveAttachments((prev) => [...prev, item].slice(0, 5));
                    }
                  }
                }}
                className="rounded-md bg-sky-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Attach Link
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLiveLinkBox(false);
                  setLiveLinkInput('');
                }}
                className="rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (voiceEngine.liveStatus !== 'streaming' || voiceEngine.liveMediaBusy) return;
              const trimmed = liveTextInput.trim();
              if (liveAttachments.length > 0) {
                const payload = [...liveAttachments];
                setLiveAttachments([]);
                if (trimmed) {
                  onCheckGodModeCommand?.(trimmed);
                  setLiveTextInput('');
                }
                void voiceEngine.sendLiveMedia(payload, trimmed);
                return;
              }
              if (!trimmed) return;
              onCheckGodModeCommand?.(trimmed);
              if (voiceEngine.sendLiveText(trimmed)) {
                setLiveTextInput('');
              }
            }}
            className="flex flex-wrap items-center gap-2 pt-1"
          >
            <input
              ref={liveFileInputRef}
              type="file"
              multiple
              accept="image/*,video/*,audio/*,.pdf,.docx,.xlsx,.pptx,.txt,.md,.json,.csv,.html,.htm,.css,.scss,.js,.jsx,.ts,.tsx,.py,.sql,.xml,.svg,.yaml,.yml,.log,.sh,.ps1,.c,.cpp,.java,.go,.rs,.php,.rb"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void readLiveReferenceFiles(e.target.files);
                }
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => liveFileInputRef.current?.click()}
              disabled={voiceEngine.liveStatus !== 'streaming' || voiceEngine.liveMediaBusy}
              title="Upload picture, video (with audio), music/voice clip, PDF/DOCX, or code file to Live Audio Channel"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#090D16] px-3 py-2 text-xs font-medium text-slate-200 hover:border-sky-500/60 hover:text-white disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Paperclip className="h-3.5 w-3.5 text-sky-400" />
              Upload
            </button>
            <button
              type="button"
              onClick={() => setShowLiveLinkBox((v) => !v)}
              disabled={voiceEngine.liveStatus !== 'streaming' || voiceEngine.liveMediaBusy}
              title="Attach a website or video link for the AI to read"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#090D16] px-3 py-2 text-xs font-medium text-slate-200 hover:border-sky-500/60 hover:text-white disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Link2 className="h-3.5 w-3.5 text-sky-400" />
              Link
            </button>
            <SkillMentionField
              value={liveTextInput}
              onChangeValue={setLiveTextInput}
              dropdownPlacement="top"
              wrapperClassName="relative flex-1 min-w-[200px]"
              onPaste={(e) => {
                const items = e.clipboardData?.items;
                if (!items) return;
                const pasted: File[] = [];
                for (const it of Array.from(items)) {
                  if (it.kind === 'file') {
                    const f = it.getAsFile();
                    if (f) pasted.push(f);
                  }
                }
                if (pasted.length > 0) {
                  e.preventDefault();
                  void readLiveReferenceFiles(pasted);
                }
              }}
              disabled={voiceEngine.liveStatus !== 'streaming' || voiceEngine.liveMediaBusy}
              placeholder={
                voiceEngine.liveStatus === 'streaming'
                  ? `Ask ${activePersona.name}, type @Skill, paste a link, or describe uploads...`
                  : 'Waiting for Live Audio Channel connection...'
              }
              className="w-full rounded-lg border border-slate-700/80 bg-[#090D16] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={
                voiceEngine.liveStatus !== 'streaming' ||
                voiceEngine.liveMediaBusy ||
                (!liveTextInput.trim() && liveAttachments.length === 0)
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {voiceEngine.liveMediaBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              {voiceEngine.liveMediaBusy ? 'Inspecting...' : 'Send Live'}
            </button>
          </form>
        </section>
      )}

      {/* Command Conversation & Context Console */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingFiles(true);
        }}
        onDragLeave={() => setIsDraggingFiles(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingFiles(false);
          if (e.dataTransfer?.files?.length) {
            void readReferenceFiles(e.dataTransfer.files);
          }
        }}
        className={`rounded-xl border bg-[#111827] flex flex-col transition-colors ${
          isDraggingFiles ? 'border-sky-400 bg-sky-950/20' : 'border-slate-800/90'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800/80">
          <div className="text-sm font-medium text-slate-200">
            Context Console · {activePersona.name} · {effectiveOffline ? 'Offline Privacy Mode' : 'Cloud + Tool Calling'}
          </div>
          <button
            type="button"
            onClick={() => voiceEngine.setAutoSpeakReplies((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
          >
            {voiceEngine.autoSpeakReplies ? <Volume2 className="h-3.5 w-3.5 text-sky-400" /> : <VolumeX className="h-3.5 w-3.5 text-slate-500" />}
            {voiceEngine.autoSpeakReplies ? 'Auto-Speak On' : 'Auto-Speak Off'}
          </button>
        </div>

        <div className="h-[360px] overflow-y-auto p-5 space-y-4">
          {voiceEngine.messages.map((msg) => {
            const isUser = msg.role === 'user';
            const speaker = personas.find((p) => p.id === msg.personaId) ?? activePersona;
            return (
              <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                <div className="mb-1 flex items-center gap-2 text-xs text-slate-400 tabular-nums">
                  <span className="font-medium text-slate-300">{isUser ? 'You' : speaker.name}</span>
                  <span aria-hidden="true">·</span>
                  <span>{msg.timestamp}</span>
                  <span aria-hidden="true">·</span>
                  <span>{msg.mode === 'offline' ? 'Local' : msg.mode === 'live' ? 'Live' : 'Cloud'}</span>
                </div>
                <div
                  className={`max-w-3xl rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    isUser
                      ? 'bg-sky-500/15 border border-sky-500/30 text-slate-100'
                      : 'bg-[#090D16] border border-slate-800 text-slate-200'
                  }`}
                >
                  {msg.liveProcessing && (
                    <div className="mb-2.5 rounded-lg border border-slate-800 bg-[#0D1320] px-3 py-2 text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedTraces((prev) => ({
                            ...prev,
                            [msg.id]: !(prev[msg.id] ?? msg.liveProcessing?.isStreaming),
                          }))
                        }
                        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2 font-medium text-sky-300">
                          {msg.liveProcessing.isStreaming ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0 text-sky-400" />
                          ) : (
                            <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          )}
                          <span>{msg.liveProcessing.stageLabel}</span>
                        </span>
                        {(expandedTraces[msg.id] ?? msg.liveProcessing.isStreaming) ? (
                          <ChevronUp className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        )}
                      </button>

                      {(expandedTraces[msg.id] ?? msg.liveProcessing.isStreaming) && (
                        <div className="mt-2 pt-2 border-t border-slate-800/80 space-y-1.5 text-slate-400">
                          {msg.liveProcessing.steps.map((step, sIdx) => (
                            <div key={sIdx} className="flex items-start gap-2">
                              <span className="text-slate-500 font-mono">{sIdx + 1}.</span>
                              <span>{step}</span>
                            </div>
                          ))}
                          {msg.liveProcessing.thoughtText && (
                            <div className="mt-1.5 rounded border border-slate-800 bg-[#060911] p-2 font-mono text-[11px] text-slate-300 whitespace-pre-wrap max-h-36 overflow-y-auto">
                              {msg.liveProcessing.thoughtText}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="mb-2.5 flex flex-wrap gap-2">
                      {msg.attachments.map((att) => (
                        <div
                          key={att.id}
                          className="flex items-center gap-2 rounded-lg border border-slate-700/80 bg-[#0D1320] px-2.5 py-1.5 text-xs text-slate-200 max-w-full"
                        >
                          {att.kind === 'image' && att.previewUrl ? (
                            <img
                              src={att.previewUrl}
                              alt={att.name}
                              className="h-9 w-9 rounded object-cover border border-slate-700 shrink-0"
                            />
                          ) : att.kind === 'video' ? (
                            <FileVideo className="h-4 w-4 text-sky-400 shrink-0" />
                          ) : att.kind === 'audio' ? (
                            <FileAudio className="h-4 w-4 text-emerald-400 shrink-0" />
                          ) : att.kind === 'link' ? (
                            <Link2 className="h-4 w-4 text-sky-300 shrink-0" />
                          ) : att.kind === 'text' ? (
                            <FileCode className="h-4 w-4 text-amber-300 shrink-0" />
                          ) : (
                            <FileText className="h-4 w-4 text-sky-300 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="truncate max-w-[180px] font-medium">{att.name}</div>
                            <div className="text-[10px] text-slate-400">
                              {att.kind === 'link' ? 'Website Link' : formatFileSize(att.size)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {msg.text ? (
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                  ) : msg.liveProcessing?.isStreaming ? (
                    <p className="text-xs text-slate-400">Generating response...</p>
                  ) : null}

                  {msg.codeArtifacts && msg.codeArtifacts.length > 0 && (
                    <div className="mt-3 space-y-3">
                      {msg.codeArtifacts.map((artifact) => (
                        <div
                          key={artifact.id}
                          className="rounded-lg border border-slate-700/80 bg-[#050811] overflow-hidden"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2 bg-[#0B111E]">
                            <div className="flex items-center gap-2 text-xs text-slate-200 min-w-0">
                              <Code2 className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                              <span className="font-semibold truncate">{artifact.title}</span>
                              <span className="text-slate-400 font-mono truncate">
                                ({artifact.filename})
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {onRunCodeArtifact && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => onRunCodeArtifact(artifact, false)}
                                    className="inline-flex items-center gap-1 rounded bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-400 cursor-pointer"
                                  >
                                    <Play className="h-3 w-3" />
                                    Run Live
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onRunCodeArtifact(artifact, true)}
                                    className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                                  >
                                    <Wand2 className="h-3 w-3" />
                                    Test &amp; Fix
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleCopyCode(artifact.id, artifact.code)}
                                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
                              >
                                {copiedId === artifact.id ? (
                                  <>
                                    <Check className="h-3 w-3 text-emerald-400" />
                                    Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3" />
                                    Copy Code
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadCode(artifact.filename, artifact.code)}
                                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-sky-300 hover:bg-slate-700 cursor-pointer"
                              >
                                <Download className="h-3 w-3" />
                                Download
                              </button>
                            </div>
                          </div>
                          <pre className="max-h-72 overflow-auto p-3 text-xs font-mono text-emerald-200 leading-relaxed">
                            <code>{artifact.code}</code>
                          </pre>
                          {artifact.runInstructions && (
                            <div className="border-t border-slate-800/80 px-3 py-2 text-xs text-slate-400 bg-[#080D18]">
                              Run: {artifact.runInstructions}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {msg.audioArtifacts && msg.audioArtifacts.length > 0 && (
                    <div className="mt-3 space-y-2.5">
                      {msg.audioArtifacts.map((aud) => {
                        const safeName = `${aud.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36) || 'aegis-audio'}.${
                          aud.mimeType.includes('mpeg') ? 'mp3' : 'wav'
                        }`;
                        return (
                          <div
                            key={aud.id}
                            className="rounded-lg border border-slate-700/80 bg-[#050811] p-3 space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2 text-slate-100 min-w-0">
                                <Music className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                                <span className="font-semibold truncate">{aud.title}</span>
                                {aud.genre && <span className="text-slate-400 font-mono">({aud.genre})</span>}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => downloadBase64AudioFile(aud.audioBase64, aud.mimeType, safeName)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-sky-300 hover:bg-slate-700 cursor-pointer"
                                >
                                  <Download className="h-3 w-3" />
                                  Download
                                </button>
                                {onOpenMusicStudio && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenMusicStudio(aud)}
                                    className="inline-flex items-center gap-1 rounded bg-sky-500 px-2 py-1 text-xs font-semibold text-slate-950 hover:bg-sky-400 cursor-pointer"
                                  >
                                    Open Studio
                                  </button>
                                )}
                              </div>
                            </div>
                            <BlobAudioPlayer base64={aud.audioBase64} mimeType={aud.mimeType} />
                            {aud.lyrics && (
                              <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap text-xs text-slate-300 bg-[#090D16] rounded p-2 border border-slate-800/80">
                                {aud.lyrics}
                              </pre>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {msg.imageArtifacts && msg.imageArtifacts.length > 0 && (
                    <div className="mt-3 space-y-2.5">
                      {msg.imageArtifacts.map((img) => {
                        const previewUrl = img.imageUrl || img.clientRenderUrl || '';
                        const imageFailed = Boolean(failedImages[img.id]);
                        const ext = img.mimeType.includes('svg')
                          ? 'svg'
                          : img.mimeType.includes('png')
                            ? 'png'
                            : 'jpg';
                        const safeName = `${
                          img.prompt
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, '-')
                            .slice(0, 34) || 'aegis-photo'
                        }.${ext}`;
                        return (
                          <div
                            key={img.id}
                            className="rounded-lg border border-slate-700/80 bg-[#050811] p-3 space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2 text-slate-100 min-w-0">
                                <ImageIcon className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                                <span className="font-semibold truncate">Generated Photo</span>
                                <span className="text-slate-400 font-mono whitespace-nowrap">
                                  {img.aspectRatio} · {img.resolution}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {previewUrl && (
                                  <a
                                    href={previewUrl}
                                    download={safeName}
                                    className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-sky-300 hover:bg-slate-700 cursor-pointer"
                                  >
                                    <Download className="h-3 w-3" />
                                    Download
                                  </a>
                                )}
                                {onOpenImageStudio && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenImageStudio(img)}
                                    className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded bg-sky-500 px-2 py-1 text-xs font-semibold text-slate-950 hover:bg-sky-400 cursor-pointer"
                                  >
                                    Open Studio
                                  </button>
                                )}
                              </div>
                            </div>
                            {previewUrl && !imageFailed ? (
                              <img
                                src={previewUrl}
                                alt={img.prompt}
                                onError={() => setFailedImages((prev) => ({ ...prev, [img.id]: true }))}
                                className="max-h-96 w-full rounded-md border border-slate-800 bg-[#090D16] object-contain"
                              />
                            ) : (
                              <div className="flex items-center justify-center gap-2 rounded-md border border-slate-800 bg-[#090D16] py-8 text-xs text-slate-400">
                                {!imageFailed ? (
                                  <>
                                    <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                                    <span>Rendering photorealistic photograph...</span>
                                  </>
                                ) : (
                                  <span>Preview unavailable — use Open Studio or Download.</span>
                                )}
                              </div>
                            )}
                            <p className="text-xs text-slate-400 line-clamp-2">{img.prompt}</p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {msg.citations && msg.citations.length > 0 && (
                    <div className="mt-3 pt-2.5 border-t border-slate-800 space-y-1">
                      <div className="text-xs font-medium text-slate-400">Sources</div>
                      <div className="flex flex-col gap-1">
                        {msg.citations.map((cite, idx) => (
                          <a
                            key={`${cite.url}_${idx}`}
                            href={cite.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 hover:underline truncate"
                          >
                            <ExternalLink className="h-3 w-3 shrink-0" />
                            <span className="truncate">{cite.title || cite.url}</span>
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                  {msg.toolExecutions && msg.toolExecutions.length > 0 && (
                    <div className="mt-3 pt-2.5 border-t border-slate-800 space-y-1.5">
                      {msg.toolExecutions.map((tool, i) => {
                        const rawUrl =
                          tool.name === 'controlDevice' && tool.args?.action === 'open_url'
                            ? String(tool.args?.parameter || '')
                            : '';
                        let safeOpenUrl = '';
                        if (rawUrl) {
                          try {
                            const parsed = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
                            if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                              safeOpenUrl = parsed.toString();
                            }
                          } catch {
                            safeOpenUrl = '';
                          }
                        }
                        return (
                          <div key={i} className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-sky-300">
                            <div className="flex items-start gap-2 min-w-0">
                              <Wrench className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                              <span className="break-all">
                                {tool.name}({JSON.stringify(tool.args)})
                              </span>
                            </div>
                            {safeOpenUrl && (
                              <a
                                href={safeOpenUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 font-sans text-xs font-semibold text-sky-200 hover:bg-sky-500/25 shrink-0"
                              >
                                <ExternalLink className="h-3 w-3" />
                                Open Site
                              </a>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {msg.audioBase64 && (
                    <button
                      type="button"
                      onClick={() =>
                        playBase64WavWithDsp(msg.audioBase64!, {
                          dspPreset: speaker.dspPreset,
                        })
                      }
                      className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      Replay Voice
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          <div ref={chatEndRef} />
        </div>

        {/* Quick Command Prompts */}
        <div className="px-4 py-2.5 lg:px-5 border-t border-slate-800/70 flex lg:flex-wrap gap-2 overflow-x-auto no-scrollbar">
          {quickExamples.map((ex) => (
            <button
              key={ex.label}
              type="button"
              onClick={() => submitCommandWithAttachments(ex.cmd)}
              className="shrink-0 whitespace-nowrap rounded-xl lg:rounded-lg border border-slate-800 bg-[#0D1320] px-3 py-2 lg:px-2.5 lg:py-1.5 text-xs text-slate-300 transition-colors hover:border-slate-700 hover:text-white cursor-pointer"
            >
              {ex.label}
            </button>
          ))}
        </div>

        {/* Pending & Staged Reference Attachments Tray */}
        {(pendingAttachments.length > 0 ||
          voiceEngine.stagedAttachments.length > 0 ||
          attachError ||
          uploadProgressLabel ||
          isDraggingFiles) && (
          <div className="px-3 py-2.5 lg:px-4 border-t border-slate-800/70 bg-[#0B111E] space-y-2">
            {isDraggingFiles && (
              <div className="text-xs font-medium text-sky-300">
                Drop reference images, videos, audio, PDFs, or code files to attach...
              </div>
            )}
            {uploadProgressLabel && (
              <div className="flex items-center gap-2 text-xs text-sky-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                <span>{uploadProgressLabel}</span>
              </div>
            )}
            {attachError && <div className="text-xs text-rose-300">{attachError}</div>}
            {(pendingAttachments.length > 0 || voiceEngine.stagedAttachments.length > 0) && (
              <>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    {pendingAttachments.length + voiceEngine.stagedAttachments.length} uploaded file(s) ready — tell the AI what to do with them
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingAttachments([]);
                      voiceEngine.clearStagedAttachments();
                    }}
                    className="text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    Clear all
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    ...voiceEngine.stagedAttachments.map((att) => ({ att, staged: true })),
                    ...pendingAttachments.map((att) => ({ att, staged: false })),
                  ].map(({ att, staged }) => (
                    <div
                      key={att.id}
                      className="flex items-center gap-2 rounded-lg border border-slate-700/80 bg-[#111827] pl-2 pr-1.5 py-1.5 text-xs text-slate-200"
                    >
                      {att.kind === 'image' && att.previewUrl ? (
                        <img
                          src={att.previewUrl}
                          alt={att.name}
                          className="h-8 w-8 rounded object-cover border border-slate-700 shrink-0"
                        />
                      ) : att.kind === 'video' && att.previewUrl ? (
                        <video
                          src={att.previewUrl}
                          muted
                          playsInline
                          className="h-8 w-10 rounded object-cover border border-slate-700 shrink-0"
                        />
                      ) : att.kind === 'image' ? (
                        <ImageIcon className="h-4 w-4 text-sky-400 shrink-0" />
                      ) : att.kind === 'video' ? (
                        <FileVideo className="h-4 w-4 text-sky-400 shrink-0" />
                      ) : att.kind === 'audio' ? (
                        <FileAudio className="h-4 w-4 text-emerald-400 shrink-0" />
                      ) : att.kind === 'link' ? (
                        <Link2 className="h-4 w-4 text-sky-300 shrink-0" />
                      ) : att.kind === 'text' ? (
                        <FileCode className="h-4 w-4 text-amber-300 shrink-0" />
                      ) : (
                        <FileText className="h-4 w-4 text-sky-300 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="truncate max-w-[150px] font-medium text-slate-100">{att.name}</div>
                        <div className="text-[10px] text-slate-400">
                          {att.kind === 'link' ? 'Website Link' : formatFileSize(att.size)} ·{' '}
                          {staged ? 'Awaiting instruction' : 'Ready to send'}
                        </div>
                      </div>
                      {!staged && (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingAttachments((prev) => prev.filter((item) => item.id !== att.id))
                          }
                          className="flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                          aria-label={`Remove ${att.name}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {showConsoleLinkBox && (
          <div className="px-3 py-2 lg:px-4 border-t border-slate-800/70 bg-[#0B111E] flex flex-wrap items-center gap-2">
            <Link2 className="h-3.5 w-3.5 text-sky-400 shrink-0" />
            <input
              type="url"
              value={consoleLinkInput}
              onChange={(e) => setConsoleLinkInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const item = buildLinkAttachment(consoleLinkInput);
                  if (item) {
                    setConsoleLinkInput('');
                    setShowConsoleLinkBox(false);
                    if (!inputText.trim() && !voiceEngine.isSending && pendingAttachments.length === 0) {
                      voiceEngine.promptForUploadedReferences([item], true);
                    } else {
                      setPendingAttachments((prev) => [...prev, item].slice(0, 5));
                    }
                  }
                }
              }}
              placeholder="Paste website, YouTube, or docs link (https://...)"
              className="flex-1 min-w-[200px] rounded-lg border border-slate-700/80 bg-[#090D16] px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => {
                const item = buildLinkAttachment(consoleLinkInput);
                if (item) {
                  setConsoleLinkInput('');
                  setShowConsoleLinkBox(false);
                  if (!inputText.trim() && !voiceEngine.isSending && pendingAttachments.length === 0) {
                    voiceEngine.promptForUploadedReferences([item], true);
                  } else {
                    setPendingAttachments((prev) => [...prev, item].slice(0, 5));
                  }
                }
              }}
              className="rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Attach Link
            </button>
            <button
              type="button"
              onClick={() => {
                setShowConsoleLinkBox(false);
                setConsoleLinkInput('');
              }}
              className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitCommandWithAttachments();
          }}
          className="p-3 lg:p-4 border-t border-slate-800/80 flex items-center gap-2 lg:gap-2.5"
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,video/*,audio/*,.pdf,.docx,.xlsx,.pptx,.txt,.md,.json,.csv,.html,.htm,.css,.scss,.js,.jsx,.ts,.tsx,.py,.sql,.xml,.svg,.yaml,.yml,.log,.sh,.ps1,.c,.cpp,.java,.go,.rs,.php,.rb"
            onChange={(e) => {
              if (e.target.files?.length) {
                void readReferenceFiles(e.target.files);
              }
              e.target.value = '';
            }}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Upload pics, videos, audio/music, PDFs/Docs, or code files (drag & drop or paste screenshots too)"
            className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl lg:rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              pendingAttachments.length > 0
                ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                : 'border-slate-700/80 bg-[#0D1320] text-slate-300 hover:border-slate-600 hover:text-white'
            }`}
          >
            <Paperclip className="h-4 w-4 text-sky-400" />
            <span className="hidden sm:inline">
              {pendingAttachments.length > 0 ? `Refs (${pendingAttachments.length})` : 'Upload'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowConsoleLinkBox((v) => !v)}
            title="Attach a website or video link for the AI to read"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl lg:rounded-lg border border-slate-700/80 bg-[#0D1320] px-3 py-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Link2 className="h-4 w-4 text-sky-400" />
            <span className="hidden sm:inline">Link</span>
          </button>

          <SkillMentionField
            value={inputText}
            onChangeValue={setInputText}
            dropdownPlacement="top"
            wrapperClassName="relative min-w-0 flex-1"
            onPaste={(e) => {
              const items = e.clipboardData?.items;
              if (!items) return;
              const pastedFiles: File[] = [];
              for (const item of Array.from(items)) {
                if (item.kind === 'file') {
                  const file = item.getAsFile();
                  if (file) pastedFiles.push(file);
                }
              }
              if (pastedFiles.length > 0) {
                e.preventDefault();
                void readReferenceFiles(pastedFiles);
              }
            }}
            placeholder={`Command ${activePersona.name}, type @Skill, paste link, or attach files...`}
            className="w-full rounded-xl lg:rounded-lg border border-slate-700/80 bg-[#090D16] px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={voiceEngine.isSending || (!inputText.trim() && pendingAttachments.length === 0)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl lg:rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="h-4 w-4" />
            <span className="hidden sm:inline">{voiceEngine.isSending ? 'Processing...' : 'Send Command'}</span>
          </button>
        </form>
      </section>
    </div>
  );
};
