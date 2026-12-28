import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Ear,
  ExternalLink,
  EyeOff,
  FileText,
  Flame,
  Heart,
  Languages,
  Laptop,
  Layers,
  LayoutGrid,
  Mic,
  MicOff,
  Music,
  Network,
  PanelTop,
  PictureInPicture2,
  Play,
  Search,
  Send,
  Shield,
  ShieldOff,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import { CodeRunnerPanel } from './components/CodeRunnerPanel';
import { CommandDeck } from './components/CommandDeck';
import { DeepResearchPanel } from './components/DeepResearchPanel';
import { DevicesAutomation } from './components/DevicesAutomation';
import { DocAnalyzerPanel } from './components/DocAnalyzerPanel';
import { DynamicIsland } from './components/DynamicIsland';
import { ImageStudioPanel } from './components/ImageStudioPanel';
import { LiveTranslationPanel } from './components/LiveTranslationPanel';
import { MusicVoiceStudioPanel } from './components/MusicVoiceStudioPanel';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ScreenAnnotationOverlay } from './components/ScreenAnnotationOverlay';
import { SkillMentionField } from './components/SkillMentionField';
import { SkillsStudioPanel } from './components/SkillsStudioPanel';
import { SmartSearchPanel } from './components/SmartSearchPanel';
import { SkillsProvider } from './context/SkillsContext';
import { buildActiveSkillsInstructionBlock, DEFAULT_AGENT_SKILLS, slugifySkillName } from './data/defaultSkills';
import { buildEffectivePersona, isFemalePersona, PERSONA_LIST } from './data/personas';
import { useBackgroundVoice, type IslandControlPatchPayload } from './hooks/useBackgroundVoice';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import type {
  AgentSkill,
  AudioArtifact,
  AutomationWorkflow,
  CodeArtifact,
  ConnectedDevice,
  DeviceControlPermission,
  DevicePlatform,
  GeneratedImageItem,
  IslandUiState,
  PcActionLogEntry,
  PcControlConfig,
  PcInputAction,
  PersonaConfig,
  PersonaId,
  SafeScript,
  SearchableItem,
} from './types/assistant';
import {
  buildAnnotationsFromPcAction,
  computeCursorDurationMs,
  DEFAULT_ISLAND_UI_STATE,
  DEFAULT_PC_CONTROL_CONFIG,
  formatPcActionSummary,
  parseNaturalPcOrIslandCommand,
  resolveIslandStatusIndicator,
  validatePcAction,
} from './utils/pcControlEngine';
import { stopPersonaSpeech } from './utils/personaVoice';

type WorkspaceTab = 'command' | 'skills' | 'code' | 'music' | 'images' | 'devices' | 'translate' | 'docs' | 'research' | 'search';

function detectPlatform(): DevicePlatform {
  if (typeof navigator === 'undefined') return 'windows';
  const ua = navigator.userAgent.toLowerCase();
  if (/android/.test(ua)) return 'android';
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/mac os|macintosh/.test(ua)) return 'macos';
  if (/linux/.test(ua)) return 'linux';
  return 'windows';
}

function toSafeHttpUrl(raw: string): string | null {
  try {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return null;
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeTriggerPhrase(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/^(?:hey\s+|ok\s+|okay\s+|hi\s+)?(?:j\.?a\.?r\.?v\.?i\.?s\.?|f\.?r\.?i\.?d\.?a\.?y\.?|e\.?d\.?i\.?t\.?h\.?|karen|ultron)[,:\s]+/i, '')
    .replace(/[.,!?;:'"`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectGodModeCommand(
  rawText: string,
  customTrigger: string,
  customHideTrigger: string
): 'unlock' | 'lock' | null {
  const cleaned = normalizeTriggerPhrase(rawText);
  if (!cleaned) return null;

  const customNorm = normalizeTriggerPhrase(customTrigger);
  const hideNorm = normalizeTriggerPhrase(customHideTrigger);

  if (hideNorm) {
    if (cleaned === hideNorm) return 'lock';
    if (hideNorm.length >= 4 && new RegExp(`(?:^|\\s)${escapeRegExp(hideNorm)}(?:\\s|$)`, 'i').test(cleaned)) {
      return 'lock';
    }
  }

  if (
    /^(?:please\s+)?(?:hide|close|lock|deactivate|disable|turn\s+off)\s+(?:god\s*mode|secret\s*mode|hidden\s*mode|the\s*mode|modes?|hidden\s*layout)\b/i.test(
      cleaned
    ) ||
    (customNorm && cleaned === `hide ${customNorm}`)
  ) {
    return 'lock';
  }

  if (customNorm) {
    if (cleaned === customNorm) return 'unlock';
    if (customNorm.length >= 4 && new RegExp(`(?:^|\\s)${escapeRegExp(customNorm)}(?:\\s|$)`, 'i').test(cleaned)) {
      return 'unlock';
    }
  }

  if (
    cleaned === 'mode' ||
    cleaned === 'god mode' ||
    /\b(?:activate|enable|open|show|unlock|reveal|turn\s+on)\s+(?:god\s*mode|secret\s*mode|hidden\s*mode|the\s*mode|mode)\b/i.test(
      cleaned
    )
  ) {
    return 'unlock';
  }

  return null;
}

const DEFAULT_WORKFLOWS: AutomationWorkflow[] = [
  {
    id: 'wf_morning',
    name: 'Morning Sync Across Devices',
    triggerPhrase: 'start morning routine',
    description: 'Sets desktop volume to 65%, opens calendar on Mac/PC, and silences phone notifications',
    steps: [
      { id: 's1', targetPlatform: 'all', action: 'set_volume', parameter: '65' },
      { id: 's2', targetPlatform: 'android', action: 'toggle_focus', parameter: 'on' },
    ],
  },
  {
    id: 'wf_focus',
    name: 'Deep Focus Lock',
    triggerPhrase: 'enable focus lock',
    description: 'Mutes alerts on Android & iOS while launching coding focus mode on PC & Mac',
    steps: [
      { id: 's3', targetPlatform: 'all', action: 'toggle_focus', parameter: 'on' },
      { id: 's4', targetPlatform: 'all', action: 'set_volume', parameter: '0' },
    ],
  },
];

const DEFAULT_SCRIPTS: SafeScript[] = [
  {
    id: 'scr_sysinfo',
    title: 'Cross-Platform Disk & Memory Snapshot',
    platform: 'macos',
    shell: 'bash',
    code: 'uname -a && df -h / && vm_stat | head -n 8',
    riskLevel: 'safe',
    findings: ['Verified read-only local diagnostics'],
  },
  {
    id: 'scr_win_procs',
    title: 'Windows Top Memory Consumers',
    platform: 'windows',
    shell: 'powershell',
    code: 'Get-Process | Sort-Object WorkingSet -Descending | Select-Object -First 5 Name, CPU, WorkingSet',
    riskLevel: 'safe',
    findings: ['Verified read-only process telemetry'],
  },
];

export default function App() {
  const isNetworkOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('command');
  const [mobileToolsSheetOpen, setMobileToolsSheetOpen] = useState(false);
  const [imageDraftPrompt, setImageDraftPrompt] = useState('');
  const [floatingDockCmd, setFloatingDockCmd] = useState('');
  const [autoClearOldCode, setAutoClearOldCode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('aegis_autoclear_code') !== 'false';
    } catch {
      return true;
    }
  });
  const [codeArtifacts, setCodeArtifacts] = useState<CodeArtifact[]>(() => {
    try {
      const saved = localStorage.getItem('aegis_code_artifacts');
      if (saved) {
        const parsed = JSON.parse(saved) as CodeArtifact[];
        if (Array.isArray(parsed)) return parsed.slice(0, 20);
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [activeCodeArtifact, setActiveCodeArtifact] = useState<CodeArtifact | null>(null);
  const [codeAutoRunSignal, setCodeAutoRunSignal] = useState<{ id: string; autoFix?: boolean } | null>(null);

  const [audioArtifacts, setAudioArtifacts] = useState<AudioArtifact[]>(() => {
    try {
      const saved = localStorage.getItem('aegis_audio_artifacts');
      if (saved) {
        const parsed = JSON.parse(saved) as AudioArtifact[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [generatedImages, setGeneratedImages] = useState<GeneratedImageItem[]>([]);

  const [deviceControlMode, setDeviceControlMode] = useState<DeviceControlPermission>(() => {
    try {
      const saved = localStorage.getItem('aegis_device_control_mode');
      if (saved === 'full' || saved === 'standard' || saved === 'locked') return saved;
    } catch {
      // ignore
    }
    return 'full';
  });

  // Offline privacy mode persisted locally
  const [offlinePrivacyMode, setOfflinePrivacyMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('aegis_offline_privacy') === 'true';
    } catch {
      return false;
    }
  });

  // Dynamic Island UI state (persisted preferences, clean transient annotations)
  const [islandState, setIslandState] = useState<IslandUiState>(() => {
    try {
      const saved = localStorage.getItem('aegis_island_ui');
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<IslandUiState>;
        return {
          ...DEFAULT_ISLAND_UI_STATE,
          enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_ISLAND_UI_STATE.enabled,
          position: parsed.position === 'draggable' ? 'draggable' : 'top_center',
          dragCoords: parsed.dragCoords ?? null,
          pillExpanded: false,
          overlayClickThrough:
            typeof parsed.overlayClickThrough === 'boolean'
              ? parsed.overlayClickThrough
              : DEFAULT_ISLAND_UI_STATE.overlayClickThrough,
          highlightBoxes: [],
          arrows: [],
          guidanceNotes: [],
          paused: false,
        };
      }
    } catch {
      // ignore
    }
    return DEFAULT_ISLAND_UI_STATE;
  });

  // PC Control configuration (dryRunMode defaults to true for safety)
  const [pcConfig, setPcConfig] = useState<PcControlConfig>(() => {
    try {
      const saved = localStorage.getItem('aegis_pc_control_config');
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<PcControlConfig>;
        return {
          ...DEFAULT_PC_CONTROL_CONFIG,
          ...parsed,
          dryRunMode: typeof parsed.dryRunMode === 'boolean' ? parsed.dryRunMode : true,
          liveExecuteMode: typeof parsed.liveExecuteMode === 'boolean' ? parsed.liveExecuteMode : false,
        };
      }
    } catch {
      // ignore
    }
    return DEFAULT_PC_CONTROL_CONFIG;
  });

  const [pcActionLog, setPcActionLog] = useState<PcActionLogEntry[]>([]);
  const [pendingConfirmAction, setPendingConfirmAction] = useState<{
    action: PcInputAction;
    persona: PersonaConfig;
  } | null>(null);
  const [isPcActing, setIsPcActing] = useState(false);
  const [virtualCursor, setVirtualCursor] = useState<{
    x: number;
    y: number;
    visible: boolean;
    actionLabel?: string;
    durationMs?: number;
  }>({ x: 50, y: 50, visible: false });

  const virtualCursorRef = useRef(virtualCursor);
  virtualCursorRef.current = virtualCursor;
  const islandStateRef = useRef(islandState);
  islandStateRef.current = islandState;
  const pcConfigRef = useRef(pcConfig);
  pcConfigRef.current = pcConfig;
  const pcTimersRef = useRef<number[]>([]);
  const pcStepCounterRef = useRef(1);

  const [adultMode, setAdultMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('aegis_adult_mode') === 'true';
    } catch {
      return false;
    }
  });

  const [girlfriendMode, setGirlfriendMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('aegis_girlfriend_mode') === 'true';
    } catch {
      return false;
    }
  });

  const [adultAgeConfirmOpen, setAdultAgeConfirmOpen] = useState(false);

  const [godModeUnlocked, setGodModeUnlocked] = useState<boolean>(() => {
    try {
      return localStorage.getItem('aegis_god_mode_unlocked') === 'true';
    } catch {
      return false;
    }
  });

  const [godModeTrigger, setGodModeTrigger] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('aegis_god_mode_trigger');
      return saved && saved.trim() ? saved.trim() : 'activate god mode';
    } catch {
      return 'activate god mode';
    }
  });

  const [godModeHideTrigger, setGodModeHideTrigger] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('aegis_god_mode_hide_trigger');
      return saved && saved.trim() ? saved.trim() : 'hide god mode';
    } catch {
      return 'hide god mode';
    }
  });

  // Persisted Persona customizations (wake words only; tuned voices stay locked)
  const [personas, setPersonas] = useState<PersonaConfig[]>(() => {
    try {
      const saved = localStorage.getItem('aegis_personas');
      if (saved) {
        const parsed = JSON.parse(saved) as Array<Partial<PersonaConfig> & { id?: PersonaId }>;
        return PERSONA_LIST.map((base) => {
          const match = parsed.find((item) => item.id === base.id);
          return match?.wakeWord ? { ...base, wakeWord: match.wakeWord } : base;
        });
      }
    } catch {
      // ignore parse errors
    }
    return PERSONA_LIST;
  });

  const [activePersonaId, setActivePersonaId] = useState<PersonaId>(() => {
    try {
      return (localStorage.getItem('aegis_active_persona') as PersonaId) || 'jarvis';
    } catch {
      return 'jarvis';
    }
  });

  const [activeLanguageCode, setActiveLanguageCode] = useState<string>(() => {
    try {
      return localStorage.getItem('aegis_language') || 'en';
    } catch {
      return 'en';
    }
  });
  const [customLanguageInput, setCustomLanguageInput] = useState('');

  // Pairing room code (from URL ?room=... or localStorage)
  const [roomId, setRoomId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const qRoom = new URLSearchParams(window.location.search).get('room');
      if (qRoom) return qRoom;
    }
    try {
      return localStorage.getItem('aegis_room') || 'stark-mesh';
    } catch {
      return 'stark-mesh';
    }
  });

  const [workflows, setWorkflows] = useState<AutomationWorkflow[]>(() => {
    try {
      const saved = localStorage.getItem('aegis_workflows');
      if (saved) return JSON.parse(saved) as AutomationWorkflow[];
    } catch {
      // ignore
    }
    return DEFAULT_WORKFLOWS;
  });

  const [scripts, setScripts] = useState<SafeScript[]>(() => {
    try {
      const saved = localStorage.getItem('aegis_scripts');
      if (saved) return JSON.parse(saved) as SafeScript[];
    } catch {
      // ignore
    }
    return DEFAULT_SCRIPTS;
  });

  const [skills, setSkills] = useState<AgentSkill[]>(() => {
    try {
      const saved = localStorage.getItem('aegis_skills');
      if (saved) {
        const parsed = JSON.parse(saved) as AgentSkill[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return DEFAULT_AGENT_SKILLS;
  });

  const [customSearchItems, setCustomSearchItems] = useState<SearchableItem[]>([]);
  const [recentDispatches, setRecentDispatches] = useState<Array<{ id: string; summary: string; timestamp: string }>>([]);
  const [deviceToast, setDeviceToast] = useState<string>('');

  const deviceWsRef = useRef<WebSocket | null>(null);
  const currentDeviceIdRef = useRef<string>(
    `node_${Math.random().toString(36).slice(2, 8)}`
  );
  const currentPlatform = useMemo(() => detectPlatform(), []);
  const [devices, setDevices] = useState<ConnectedDevice[]>([
    {
      id: currentDeviceIdRef.current,
      name: `Browser (${currentPlatform.toUpperCase()} Tab)`,
      platform: currentPlatform,
      status: 'online',
      capabilities: ['voice', 'workflows', 'scripts'],
      lastSeen: new Date().toISOString(),
      volume: 70,
      controlPermission: deviceControlMode,
      isCurrentSession: true,
    },
  ]);

  const effectivePersonas = useMemo(
    () =>
      personas.map((p) => {
        const built = buildEffectivePersona(p, { adultMode, girlfriendMode });
        const personaSkillsBlock = buildActiveSkillsInstructionBlock(skills, built.id);
        return personaSkillsBlock
          ? { ...built, systemInstruction: `${built.systemInstruction}${personaSkillsBlock}` }
          : built;
      }),
    [personas, adultMode, girlfriendMode, skills]
  );

  const skillsRef = useRef(skills);
  skillsRef.current = skills;
  const effectivePersonasRef = useRef(effectivePersonas);
  effectivePersonasRef.current = effectivePersonas;
  const workflowsRefForRelay = useRef(workflows);
  workflowsRefForRelay.current = workflows;
  const devicesRefForRelay = useRef(devices);
  devicesRefForRelay.current = devices;

  const activePersona =
    effectivePersonas.find((p) => p.id === activePersonaId) ?? effectivePersonas[0];

  const handleToggleAdultMode = useCallback(() => {
    setAdultMode((prev) => {
      if (!prev) {
        try {
          if (localStorage.getItem('aegis_adult_confirmed') !== 'true') {
            setAdultAgeConfirmOpen(true);
            return prev;
          }
        } catch {
          setAdultAgeConfirmOpen(true);
          return prev;
        }
      }
      return !prev;
    });
  }, []);

  const handleConfirmAdultAge = useCallback(() => {
    try {
      localStorage.setItem('aegis_adult_confirmed', 'true');
    } catch {
      // ignore
    }
    setAdultAgeConfirmOpen(false);
    setAdultMode(true);
  }, []);

  const handleToggleGirlfriendMode = useCallback(() => {
    setGirlfriendMode((prev) => {
      const next = !prev;
      if (next) {
        const currentRaw = personas.find((p) => p.id === activePersonaId) ?? personas[0];
        if (!isFemalePersona(currentRaw)) {
          setActivePersonaId('friday');
        }
      }
      return next;
    });
  }, [activePersonaId, personas]);

  // Persist user preferences locally
  useEffect(() => {
    try {
      localStorage.setItem('aegis_offline_privacy', String(offlinePrivacyMode));
      localStorage.setItem('aegis_adult_mode', String(adultMode));
      localStorage.setItem('aegis_girlfriend_mode', String(girlfriendMode));
      localStorage.setItem('aegis_personas', JSON.stringify(personas));
      localStorage.setItem('aegis_active_persona', activePersonaId);
      localStorage.setItem('aegis_language', activeLanguageCode);
      localStorage.setItem('aegis_room', roomId);
      localStorage.setItem('aegis_workflows', JSON.stringify(workflows));
      localStorage.setItem('aegis_scripts', JSON.stringify(scripts));
      localStorage.setItem('aegis_skills', JSON.stringify(skills));
      localStorage.setItem('aegis_autoclear_code', String(autoClearOldCode));
      localStorage.setItem('aegis_code_artifacts', JSON.stringify(codeArtifacts.slice(0, 20)));
      localStorage.setItem('aegis_device_control_mode', deviceControlMode);
      localStorage.setItem('aegis_god_mode_unlocked', String(godModeUnlocked));
      localStorage.setItem('aegis_god_mode_trigger', godModeTrigger);
      localStorage.setItem('aegis_god_mode_hide_trigger', godModeHideTrigger);
      localStorage.setItem(
        'aegis_island_ui',
        JSON.stringify({
          enabled: islandState.enabled,
          position: islandState.position,
          dragCoords: islandState.dragCoords,
          overlayClickThrough: islandState.overlayClickThrough,
        })
      );
      localStorage.setItem('aegis_pc_control_config', JSON.stringify(pcConfig));
    } catch {
      // ignore storage quota
    }
  }, [
    offlinePrivacyMode,
    adultMode,
    girlfriendMode,
    personas,
    activePersonaId,
    activeLanguageCode,
    roomId,
    workflows,
    scripts,
    skills,
    autoClearOldCode,
    codeArtifacts,
    deviceControlMode,
    godModeUnlocked,
    godModeTrigger,
    godModeHideTrigger,
    islandState.enabled,
    islandState.position,
    islandState.dragCoords,
    islandState.overlayClickThrough,
    pcConfig,
  ]);

  useEffect(() => {
    try {
      const compact = audioArtifacts
        .slice(0, 3)
        .filter((a) => (a.audioBase64?.length || 0) < 2_200_000);
      localStorage.setItem('aegis_audio_artifacts', JSON.stringify(compact));
    } catch {
      // ignore audio storage quota cleanly
    }
  }, [audioArtifacts]);

  const executedLocalCmdIdsRef = useRef<Set<string>>(new Set());
  const recentLocalActionRef = useRef<Map<string, number>>(new Map());

  const executeCommandOnThisDevice = useCallback(
    async (cmd: { id?: string; targetPlatform?: string; action: string; parameter?: string }) => {
      if (deviceControlMode === 'locked') {
        setDeviceToast('Device control is locked in Devices & Automation.');
        window.setTimeout(() => setDeviceToast(''), 3000);
        return;
      }
      if (
        deviceControlMode === 'standard' &&
        cmd.action !== 'open_url' &&
        cmd.action !== 'send_clipboard' &&
        cmd.action !== 'toggle_focus'
      ) {
        setDeviceToast(`Action "${cmd.action}" requires Full Control permission in Devices & Automation.`);
        window.setTimeout(() => setDeviceToast(''), 4000);
        return;
      }

      if (cmd.id) {
        if (executedLocalCmdIdsRef.current.has(cmd.id)) return;
        executedLocalCmdIdsRef.current.add(cmd.id);
        if (executedLocalCmdIdsRef.current.size > 200) {
          const oldest = executedLocalCmdIdsRef.current.values().next().value;
          if (oldest) executedLocalCmdIdsRef.current.delete(oldest);
        }
      }

      const target = String(cmd.targetPlatform || 'all');
      if (target !== 'all' && target !== currentPlatform) return;

      const param = String(cmd.parameter || '');
      const dedupeKey = `${cmd.action}:${param.trim().toLowerCase()}`;
      const now = Date.now();
      if (now - (recentLocalActionRef.current.get(dedupeKey) ?? 0) < 1500) {
        return;
      }
      recentLocalActionRef.current.set(dedupeKey, now);

      if (cmd.action === 'set_volume') {
        const vol = Number(param);
        if (!Number.isNaN(vol)) {
          setDevices((prev) =>
            prev.map((d) => (target === 'all' || d.platform === target ? { ...d, volume: vol } : d))
          );
        }
      } else if (cmd.action === 'send_clipboard' && param) {
        void navigator.clipboard?.writeText(param).catch(() => {});
      }

      if (typeof window === 'undefined') return;

      // 1) Direct Electron Desktop IPC bridge
      if (window.aegisDesktop?.executeCommand) {
        try {
          const ipcRes = (await window.aegisDesktop.executeCommand({
            id: cmd.id,
            targetPlatform: target,
            action: cmd.action,
            parameter: param,
          })) as { ok?: boolean; ignored?: boolean } | undefined;
          if (ipcRes?.ok && !ipcRes?.ignored) return;
        } catch {
          // fall through to loopback / browser fallback
        }
      }

      // 2) Local Windows/OS Companion Loopback Bridge (works even from Chrome/Edge/AI Studio Preview!)
      let handledByLoopback = false;
      try {
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 900);
        const res = await fetch('http://127.0.0.1:47891/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: cmd.id,
            targetPlatform: target,
            action: cmd.action,
            parameter: param,
          }),
          signal: ctrl.signal,
        });
        window.clearTimeout(timer);
        if (res.ok) {
          const data = (await res.json()) as { ok?: boolean; ignored?: boolean; handled?: boolean };
          if (data?.ok && !data?.ignored && data?.handled !== false) {
            handledByLoopback = true;
          }
        }
      } catch {
        // Loopback agent not running locally on this PC
      }

      if (handledByLoopback) return;

      // 3) Direct browser & legacy Electron fallback
      if (cmd.action === 'open_url') {
        const safeUrl = toSafeHttpUrl(param);
        if (safeUrl) {
          const anchor = document.createElement('a');
          anchor.href = safeUrl;
          anchor.target = '_blank';
          anchor.rel = 'noopener noreferrer';
          anchor.className = 'sr-only';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
        }
      } else if (
        cmd.action === 'write_to_app' ||
        cmd.action === 'type_text' ||
        cmd.action === 'replace_active_text'
      ) {
        let clipText = param;
        let appLabel = 'Notepad';
        try {
          const parsed = JSON.parse(param) as { text?: string; app?: string };
          if (parsed && typeof parsed.text === 'string') clipText = parsed.text;
          if (parsed?.app) appLabel = parsed.app;
        } catch {
          // keep raw param
        }
        if (clipText) {
          void navigator.clipboard?.writeText(clipText).catch(() => {});
        }
        setDeviceToast(
          `Content copied to clipboard! Run the updated Agent (Devices tab) for automatic typing in ${appLabel}.`
        );
        window.setTimeout(() => setDeviceToast(''), 5500);
      } else if (cmd.action === 'launch_app' && currentPlatform === 'windows') {
        setDeviceToast('To launch Windows desktop apps automatically, keep the updated AEGIS .exe or Bridge running.');
        window.setTimeout(() => setDeviceToast(''), 5000);
      }
    },
    [currentPlatform, deviceControlMode]
  );

  // Sync installed/enabled skills directly to local Windows Desktop/Bridge loopback (127.0.0.1:47891)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const compactSkills = skills.map((s) => ({
      id: s.id,
      name: s.name,
      slug: s.slug || slugifySkillName(s.name),
      style: s.style,
      category: s.category,
      description: (s.description || '').slice(0, 180),
      triggerHint: (s.triggerHint || '').slice(0, 140),
      instructions: (s.instructions || '').slice(0, 2400),
      enabled: s.enabled,
      assignedPersonas: s.assignedPersonas,
    }));
    const syncOnce = () => {
      const ctrl = new AbortController();
      const t = window.setTimeout(() => ctrl.abort(), 900);
      void fetch('http://127.0.0.1:47891/skills-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skills: compactSkills }),
        signal: ctrl.signal,
      })
        .catch(() => {})
        .finally(() => window.clearTimeout(t));
    };
    syncOnce();
  }, [skills]);

  // Silent AI relay for standalone Windows Desktop App (eliminates Sign-In screen inside .exe)
  useEffect(() => {
    if (offlinePrivacyMode || !isNetworkOnline) return;
    let cancelled = false;
    let timer: number | undefined;
    let failCount = 0;

    const tick = async () => {
      if (cancelled) return;
      try {
        const ctrl = new AbortController();
        const t = window.setTimeout(() => ctrl.abort(), 900);
        const r = await fetch('http://127.0.0.1:47891/ai-poll', { signal: ctrl.signal });
        window.clearTimeout(t);
        if (r.ok) {
          failCount = 0;
          const { job } = (await r.json()) as { job?: { id: string; input: string; persona?: string } | null };
          if (job?.id && job.input) {
            const jobPersonaKey = String(job.persona || 'JARVIS').toLowerCase().replace(/\./g, '');
            const resolvedPersona =
              effectivePersonasRef.current.find(
                (p) => p.id === jobPersonaKey || p.name.toLowerCase().replace(/\./g, '') === jobPersonaKey
              ) ?? effectivePersonasRef.current[0];
            const promptSkillsBlock = buildActiveSkillsInstructionBlock(
              skillsRef.current,
              resolvedPersona.id,
              job.input
            );
            const cmdRes = await fetch('/api/command', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                input: job.input,
                personaId: resolvedPersona.id,
                personaSystemInstruction: resolvedPersona.systemInstruction,
                skillsInstruction: promptSkillsBlock,
                roomId,
                targetPlatform: currentPlatform,
                devices: devicesRefForRelay.current,
                workflows: workflowsRefForRelay.current,
              }),
            });
            const data = cmdRes.ok ? await cmdRes.json() : {};
            const execs = Array.isArray(data?.toolExecutions) ? data.toolExecutions : [];
            for (const ex of execs) {
              if ((ex?.name === 'writeAndEditApp' || ex?.name === 'controlDevice') && ex?.args?.action) {
                await executeCommandOnThisDevice({
                  id: `relay_${Date.now()}`,
                  action: ex.args.action,
                  parameter: String(ex.args.parameter || ''),
                  targetPlatform: currentPlatform,
                });
              }
            }
            const firstCode = data?.codeArtifacts?.[0]?.code;
            const firstImg = data?.imageArtifacts?.[0]?.url;
            await fetch('http://127.0.0.1:47891/ai-result', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: job.id,
                reply: data?.text || 'Done.',
                code: firstCode,
                imageUrl: firstImg,
              }),
            }).catch(() => {});
          }
        } else {
          failCount = Math.min(failCount + 1, 6);
        }
      } catch {
        failCount = Math.min(failCount + 1, 6);
      }
      if (!cancelled) {
        const delay = failCount === 0 ? 1500 : Math.min(10000, 2000 * failCount);
        timer = window.setTimeout(() => void tick(), delay);
      }
    };

    timer = window.setTimeout(() => void tick(), 2000);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [offlinePrivacyMode, isNetworkOnline, roomId, currentPlatform, executeCommandOnThisDevice]);

  // Real-time WebSocket multi-device sync (/ws/devices)
  useEffect(() => {
    if (offlinePrivacyMode || !isNetworkOnline) return;
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({
      room: roomId,
      deviceId: currentDeviceIdRef.current,
      name: `Browser (${currentPlatform.toUpperCase()} Tab)`,
      platform: currentPlatform,
    });
    const ws = new WebSocket(`${protocol}//${location.host}/ws/devices?${params.toString()}`);
    deviceWsRef.current = ws;

    ws.onopen = () => {
      try {
        ws.send(JSON.stringify({ type: 'device:update', patch: { controlPermission: deviceControlMode } }));
      } catch {
        // ignore
      }
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'devices:sync' && Array.isArray(msg.devices)) {
          setDevices(
            msg.devices.map((d: ConnectedDevice) => ({
              ...d,
              isCurrentSession: d.id === currentDeviceIdRef.current,
            }))
          );
        } else if (msg.type === 'device:command' && msg.command) {
          const cmd = msg.command;
          const summary = `${cmd.sourcePersona}: ${cmd.action}(${cmd.parameter}) -> ${cmd.targetPlatform}`;
          setDeviceToast(summary);
          setRecentDispatches((prev) => [
            { id: cmd.id, summary, timestamp: new Date().toLocaleTimeString() },
            ...prev,
          ]);
          executeCommandOnThisDevice(cmd);
          setTimeout(() => setDeviceToast(''), 4000);
        }
      } catch {
        // ignore
      }
    };

    return () => {
      if (deviceWsRef.current === ws) {
        deviceWsRef.current = null;
      }
      if (ws.readyState === WebSocket.OPEN) {
        ws.close();
      } else if (ws.readyState === WebSocket.CONNECTING) {
        ws.addEventListener('open', () => ws.close());
      }
    };
  }, [roomId, currentPlatform, offlinePrivacyMode, isNetworkOnline, executeCommandOnThisDevice, deviceControlMode]);

  const handleDispatchDeviceCommand = async (
    targetPlatform: DevicePlatform | 'all',
    action: string,
    parameter: string,
    alreadyDispatchedOnServer = false
  ) => {
    const summary = `${activePersona.name}: ${action}(${parameter}) -> ${targetPlatform}`;
    const localCmdId = `disp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setRecentDispatches((prev) => [
      { id: localCmdId, summary, timestamp: new Date().toLocaleTimeString() },
      ...prev,
    ]);
    executeCommandOnThisDevice({ id: localCmdId, targetPlatform, action, parameter });

    if (!alreadyDispatchedOnServer && !offlinePrivacyMode && isNetworkOnline) {
      try {
        await fetch('/api/devices/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roomId,
            targetPlatform,
            action,
            parameter,
            sourcePersona: activePersona.name,
          }),
        });
      } catch {
        // ignore offline fallback
      }
    }
  };

  const handleRunWorkflow = (wf: AutomationWorkflow) => {
    for (const step of wf.steps) {
      void handleDispatchDeviceCommand(step.targetPlatform, step.action, step.parameter);
    }
    setWorkflows((prev) =>
      prev.map((item) =>
        item.id === wf.id ? { ...item, lastRun: new Date().toLocaleTimeString() } : item
      )
    );
  };

  const handleChangeDeviceControlMode = useCallback(
    (mode: DeviceControlPermission) => {
      setDeviceControlMode(mode);
      setDevices((prev) => prev.map((d) => ({ ...d, controlPermission: mode })));
      const ws = deviceWsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          devices.forEach((d) => {
            ws.send(JSON.stringify({ type: 'device:update', targetDeviceId: d.id, patch: { controlPermission: mode } }));
          });
        } catch {
          // ignore
        }
      }
      setDeviceToast(
        mode === 'full'
          ? 'Full Device Control granted across Device Mesh.'
          : mode === 'standard'
            ? 'Device Mesh set to Standard (links & clipboard).'
            : 'Device Mesh locked.'
      );
      window.setTimeout(() => setDeviceToast(''), 3500);
    },
    [devices]
  );

  const handleSetDevicePermission = useCallback(
    (deviceId: string, mode: DeviceControlPermission) => {
      if (deviceId === currentDeviceIdRef.current) {
        setDeviceControlMode(mode);
      }
      setDevices((prev) => prev.map((d) => (d.id === deviceId ? { ...d, controlPermission: mode } : d)));
      const ws = deviceWsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'device:update', targetDeviceId: deviceId, patch: { controlPermission: mode } }));
        } catch {
          // ignore
        }
      }
    },
    []
  );

  const handleAddAudioArtifact = useCallback((artifact: AudioArtifact) => {
    setAudioArtifacts((prev) => {
      const filtered = prev.filter((item) => item.id !== artifact.id);
      return [artifact, ...filtered].slice(0, 8);
    });
  }, []);

  const handleAddGeneratedImage = useCallback((img: GeneratedImageItem) => {
    setGeneratedImages((prev) => {
      const filtered = prev.filter((item) => item.id !== img.id);
      return [img, ...filtered].slice(0, 24);
    });
  }, []);

  const handleOpenCodeArtifact = useCallback(
    (artifact: CodeArtifact, autoRun = true, autoFix = false) => {
      const limit = autoClearOldCode ? 5 : 20;
      setCodeArtifacts((prev) => {
        const filtered = prev.filter((item) => item.id !== artifact.id);
        return [artifact, ...filtered].slice(0, limit);
      });
      setActiveCodeArtifact(artifact);
      setCodeAutoRunSignal(autoRun || autoFix ? { id: artifact.id, autoFix } : null);
      setActiveTab('code');
    },
    [autoClearOldCode]
  );

  const appendPcLog = useCallback((entry: Omit<PcActionLogEntry, 'id' | 'timestamp'>) => {
    setPcActionLog((prev) => [
      {
        ...entry,
        id: `pclog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      },
      ...prev,
    ].slice(0, 40));
  }, []);

  const handleClearOverlay = useCallback(() => {
    setIslandState((prev) => ({
      ...prev,
      highlightBoxes: [],
      arrows: [],
      guidanceNotes: [],
    }));
    setVirtualCursor((prev) => ({ ...prev, visible: false }));
  }, []);

  const dispatchLivePcOsAction = useCallback(
    async (action: PcInputAction) => {
      const target: DevicePlatform | 'all' = currentPlatform === 'windows' ? 'windows' : 'all';
      const cfg = pcConfigRef.current;
      switch (action.type) {
        case 'move':
          await handleDispatchDeviceCommand(
            target,
            'pc_move',
            JSON.stringify({ xPct: action.x ?? 50, yPct: action.y ?? 50 })
          );
          break;
        case 'click':
          await handleDispatchDeviceCommand(
            target,
            'pc_click',
            JSON.stringify({ xPct: action.x ?? 50, yPct: action.y ?? 50 })
          );
          break;
        case 'double_click':
          await handleDispatchDeviceCommand(
            target,
            'pc_double_click',
            JSON.stringify({ xPct: action.x ?? 50, yPct: action.y ?? 50 })
          );
          break;
        case 'right_click':
          await handleDispatchDeviceCommand(
            target,
            'pc_right_click',
            JSON.stringify({ xPct: action.x ?? 50, yPct: action.y ?? 50 })
          );
          break;
        case 'drag':
          await handleDispatchDeviceCommand(
            target,
            'pc_drag',
            JSON.stringify({
              xPct: action.x ?? 30,
              yPct: action.y ?? 40,
              toXPct: action.toX ?? 65,
              toYPct: action.toY ?? 55,
            })
          );
          break;
        case 'scroll':
          await handleDispatchDeviceCommand(
            target,
            'pc_scroll',
            JSON.stringify({ xPct: action.x ?? 50, yPct: action.y ?? 50, deltaY: action.deltaY ?? -240 })
          );
          break;
        case 'type':
          await handleDispatchDeviceCommand(
            target,
            'write_to_app',
            JSON.stringify({
              app: action.app || '',
              text: action.text || '',
              instant: cfg.cursorSpeed === 'instant',
            })
          );
          break;
        case 'hotkey':
          await handleDispatchDeviceCommand(target, 'press_hotkey', action.keys || 'ctrl+s');
          break;
        case 'open_app': {
          const appName = String(action.app || '').trim();
          if (/^https?:\/\//i.test(appName)) {
            await handleDispatchDeviceCommand(target, 'open_url', appName);
          } else if (appName) {
            await handleDispatchDeviceCommand(target, 'launch_app', appName);
          }
          break;
        }
        case 'wait':
        case 'annotate':
          break;
      }
    },
    [currentPlatform]
  );

  const executePcInputAction = useCallback(
    (action: PcInputAction, overridePersona?: PersonaConfig, skipConfirm = false) => {
      const persona = overridePersona ?? activePersona;
      const cfg = pcConfigRef.current;
      const mode: 'dry_run' | 'live_execute' =
        cfg.dryRunMode || !cfg.liveExecuteMode ? 'dry_run' : 'live_execute';

      if (islandStateRef.current.paused) {
        appendPcLog({
          personaId: persona.id,
          personaName: persona.name,
          actionType: action.type,
          summary: `${formatPcActionSummary(action)} (paused)`,
          mode,
          status: 'cancelled',
        });
        setDeviceToast('PC Control is paused. Press Resume on Dynamic Island to continue.');
        window.setTimeout(() => setDeviceToast(''), 3000);
        return;
      }

      const check = validatePcAction(action);
      if (!check.valid) {
        appendPcLog({
          personaId: persona.id,
          personaName: persona.name,
          actionType: action.type,
          summary: check.reason || 'Invalid PC action',
          mode,
          status: 'error',
        });
        setDeviceToast(check.reason || 'Invalid PC action');
        window.setTimeout(() => setDeviceToast(''), 3500);
        return;
      }

      const stepNum = pcStepCounterRef.current++;
      const annotations = buildAnnotationsFromPcAction(
        action,
        persona,
        virtualCursorRef.current,
        stepNum
      );
      const dist = Math.hypot(
        annotations.nextCursor.x - virtualCursorRef.current.x,
        annotations.nextCursor.y - virtualCursorRef.current.y
      );
      const durationMs = computeCursorDurationMs(cfg.cursorSpeed, cfg.cadenceMode, dist);

      setIslandState((prev) => ({
        ...prev,
        enabled: true,
        highlightBoxes: [...prev.highlightBoxes, ...annotations.highlightBoxes].slice(-6),
        arrows: [...prev.arrows, ...annotations.arrows].slice(-6),
        guidanceNotes: [...prev.guidanceNotes, ...annotations.guidanceNotes].slice(-6),
      }));

      setVirtualCursor({
        x: annotations.nextCursor.x,
        y: annotations.nextCursor.y,
        visible: true,
        actionLabel: `${persona.name}: ${action.type.replace('_', ' ')}`,
        durationMs,
      });

      if (mode === 'dry_run') {
        setIsPcActing(true);
        const t = window.setTimeout(() => {
          setIsPcActing(false);
        }, Math.max(350, durationMs));
        pcTimersRef.current.push(t);
        appendPcLog({
          personaId: persona.id,
          personaName: persona.name,
          actionType: action.type,
          summary: `${formatPcActionSummary(action)} [Dry Run Preview]`,
          mode: 'dry_run',
          status: 'simulated',
        });
        return;
      }

      // Live Execute Mode: require confirmation unless already confirmed or non-destructive annotate/wait
      if (!skipConfirm && action.type !== 'annotate' && action.type !== 'wait') {
        setPendingConfirmAction({ action, persona });
        setIslandState((prev) => ({ ...prev, enabled: true, pillExpanded: true }));
        appendPcLog({
          personaId: persona.id,
          personaName: persona.name,
          actionType: action.type,
          summary: `${formatPcActionSummary(action)} [Awaiting Confirm]`,
          mode: 'live_execute',
          status: 'awaiting_confirm',
        });
        return;
      }

      setIsPcActing(true);
      void dispatchLivePcOsAction(action).finally(() => {
        const t = window.setTimeout(() => {
          setIsPcActing(false);
        }, Math.max(300, durationMs));
        pcTimersRef.current.push(t);
      });
      appendPcLog({
        personaId: persona.id,
        personaName: persona.name,
        actionType: action.type,
        summary: formatPcActionSummary(action),
        mode: 'live_execute',
        status: 'executed',
      });
    },
    [activePersona, appendPcLog, dispatchLivePcOsAction]
  );

  const handleConfirmPendingAction = useCallback(() => {
    if (!pendingConfirmAction) return;
    const { action, persona } = pendingConfirmAction;
    setPendingConfirmAction(null);
    executePcInputAction(action, persona, true);
  }, [pendingConfirmAction, executePcInputAction]);

  const handleCancelPendingAction = useCallback(() => {
    if (!pendingConfirmAction) return;
    appendPcLog({
      personaId: pendingConfirmAction.persona.id,
      personaName: pendingConfirmAction.persona.name,
      actionType: pendingConfirmAction.action.type,
      summary: `${formatPcActionSummary(pendingConfirmAction.action)} (cancelled)`,
      mode: 'live_execute',
      status: 'cancelled',
    });
    setPendingConfirmAction(null);
  }, [pendingConfirmAction, appendPcLog]);

  const voiceStopRef = useRef<() => void>(() => {});

  const handleStopTakeover = useCallback(() => {
    pcTimersRef.current.forEach((id) => window.clearTimeout(id));
    pcTimersRef.current = [];
    setIsPcActing(false);
    setPendingConfirmAction(null);
    setVirtualCursor((prev) => ({ ...prev, visible: false }));
    setIslandState((prev) => ({ ...prev, paused: true }));
    stopPersonaSpeech();
    voiceStopRef.current();
    setDeviceToast('Takeover stopped & PC Control paused.');
    window.setTimeout(() => setDeviceToast(''), 3500);
  }, []);

  const handleResumeTakeover = useCallback(() => {
    setIslandState((prev) => ({ ...prev, paused: false }));
    setDeviceToast('PC Control resumed.');
    window.setTimeout(() => setDeviceToast(''), 2500);
  }, []);

  const applyIslandControlPatch = useCallback(
    (patch: IslandControlPatchPayload) => {
      if (patch.stopTakeover) {
        handleStopTakeover();
        return;
      }
      if (patch.resumeTakeover) {
        handleResumeTakeover();
      }
      setIslandState((prev) => ({
        ...prev,
        ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
        ...(patch.position ? { position: patch.position, dragCoords: patch.position === 'top_center' ? null : prev.dragCoords } : {}),
        ...(typeof patch.pillExpanded === 'boolean' ? { pillExpanded: patch.pillExpanded } : {}),
        ...(typeof patch.overlayClickThrough === 'boolean'
          ? { overlayClickThrough: patch.overlayClickThrough }
          : {}),
        ...(patch.clearOverlay ? { highlightBoxes: [], arrows: [], guidanceNotes: [] } : {}),
      }));
      if (patch.clearOverlay) {
        setVirtualCursor((prev) => ({ ...prev, visible: false }));
      }
    },
    [handleStopTakeover, handleResumeTakeover]
  );

  const handleNaturalPcOrIslandDirective = useCallback(
    (rawText: string, persona: PersonaConfig) => {
      const parsed = parseNaturalPcOrIslandCommand(rawText, effectivePersonasRef.current);
      if (!parsed.directive) return null;
      const targetPersona =
        (parsed.targetPersonaId &&
          effectivePersonasRef.current.find((p) => p.id === parsed.targetPersonaId)) ||
        persona;
      const d = parsed.directive;
      if (d.kind === 'island_toggle') {
        applyIslandControlPatch({ enabled: d.enabled });
        return {
          handled: true,
          switchPersonaTo: parsed.targetPersonaId,
          replyText: `${targetPersona.name}: Dynamic Island ${d.enabled ? 'enabled' : 'hidden'}.`,
        };
      }
      if (d.kind === 'island_expand') {
        applyIslandControlPatch({ enabled: true, pillExpanded: d.expanded });
        return {
          handled: true,
          switchPersonaTo: parsed.targetPersonaId,
          replyText: `${targetPersona.name}: Dynamic Island ${d.expanded ? 'expanded' : 'collapsed'}.`,
        };
      }
      if (d.kind === 'island_position') {
        applyIslandControlPatch({ enabled: true, position: d.position });
        return {
          handled: true,
          switchPersonaTo: parsed.targetPersonaId,
          replyText: `${targetPersona.name}: Dynamic Island switched to ${d.position.replace('_', ' ')}.`,
        };
      }
      if (d.kind === 'island_click_through') {
        applyIslandControlPatch({ overlayClickThrough: d.enabled });
        return {
          handled: true,
          switchPersonaTo: parsed.targetPersonaId,
          replyText: `${targetPersona.name}: Overlay click-through ${d.enabled ? 'enabled' : 'disabled'}.`,
        };
      }
      if (d.kind === 'island_clear_overlay') {
        handleClearOverlay();
        return {
          handled: true,
          switchPersonaTo: parsed.targetPersonaId,
          replyText: `${targetPersona.name}: Screen annotations cleared.`,
        };
      }
      if (d.kind === 'island_stop_takeover') {
        handleStopTakeover();
        return {
          handled: true,
          switchPersonaTo: parsed.targetPersonaId,
          replyText: `${targetPersona.name}: Takeover stopped and PC control paused.`,
        };
      }
      if (d.kind === 'island_resume') {
        handleResumeTakeover();
        return {
          handled: true,
          switchPersonaTo: parsed.targetPersonaId,
          replyText: `${targetPersona.name}: PC control resumed.`,
        };
      }
      if (d.kind === 'pc_mode') {
        setPcConfig((prev) => ({
          ...prev,
          dryRunMode: d.dryRunMode,
          liveExecuteMode: !d.dryRunMode,
        }));
        return {
          handled: true,
          switchPersonaTo: parsed.targetPersonaId,
          replyText: `${targetPersona.name}: PC Control set to ${d.dryRunMode ? 'Dry Run (safe preview)' : 'Live Execute'} mode.`,
        };
      }
      if (d.kind === 'pc_action') {
        executePcInputAction(d.action, targetPersona);
        return {
          handled: true,
          switchPersonaTo: parsed.targetPersonaId,
          replyText: `${targetPersona.name}: ${formatPcActionSummary(d.action)}.`,
        };
      }
      return null;
    },
    [applyIslandControlPatch, handleClearOverlay, handleStopTakeover, handleResumeTakeover, executePcInputAction]
  );

  // Persistent Global Background Voice & Live Voice Engine (stays ON across tabs & background apps!)
  const voiceEngine = useBackgroundVoice({
    personas: effectivePersonas,
    activePersona,
    onSelectPersona: setActivePersonaId,
    activeLanguageCode,
    customLanguageName: customLanguageInput,
    devices,
    workflows,
    roomId,
    effectiveOffline: offlinePrivacyMode || !isNetworkOnline,
    onAddGeneratedScript: (scr) => setScripts((prev) => [scr, ...prev]),
    onCodeArtifactReady: (artifact, autoOpenRunner) => {
      const limit = autoClearOldCode ? 5 : 20;
      setCodeArtifacts((prev) => {
        const filtered = prev.filter((item) => item.id !== artifact.id);
        return [artifact, ...filtered].slice(0, limit);
      });
      setActiveCodeArtifact(artifact);
      if (autoOpenRunner) {
        setCodeAutoRunSignal({ id: artifact.id, autoFix: false });
        setActiveTab('code');
      }
    },
    onAudioArtifactReady: (artifact) => {
      handleAddAudioArtifact(artifact);
    },
    onImageArtifactReady: (img, autoOpenStudio) => {
      handleAddGeneratedImage(img);
      if (autoOpenStudio) {
        setActiveTab('images');
      }
    },
    onLocalDeviceAction: (action, param, plat, alreadyDispatchedOnServer) => {
      void handleDispatchDeviceCommand(
        plat as DevicePlatform | 'all',
        action,
        param,
        Boolean(alreadyDispatchedOnServer)
      );
    },
    onRunWorkflow: handleRunWorkflow,
    onPcControlTool: (payload, personaId) => {
      if (payload.configPatch) {
        setPcConfig((prev) => ({ ...prev, ...payload.configPatch }));
      }
      if (payload.action) {
        const targetPersona =
          effectivePersonasRef.current.find((p) => p.id === personaId) ?? activePersona;
        executePcInputAction(payload.action, targetPersona);
      }
    },
    onIslandControlTool: (patch) => {
      applyIslandControlPatch(patch);
    },
    onHandleNaturalPcOrIsland: handleNaturalPcOrIslandDirective,
  });

  voiceStopRef.current = () => {
    if (voiceEngine.liveStatus !== 'idle') voiceEngine.stopLiveVoice(true);
    if (voiceEngine.wakeListening) void voiceEngine.toggleAlwaysListen();
  };

  const computedIslandState = useMemo<IslandUiState>(
    () => ({
      ...islandState,
      statusIndicator: resolveIslandStatusIndicator({
        paused: islandState.paused,
        hasPendingConfirmation: Boolean(pendingConfirmAction),
        isActing: isPcActing || voiceEngine.isSending,
        isListening: voiceEngine.wakeListening || voiceEngine.liveStatus === 'streaming',
        isOffline: offlinePrivacyMode || !isNetworkOnline,
      }),
    }),
    [
      islandState,
      pendingConfirmAction,
      isPcActing,
      voiceEngine.isSending,
      voiceEngine.wakeListening,
      voiceEngine.liveStatus,
      offlinePrivacyMode,
      isNetworkOnline,
    ]
  );

  // Allow global voice commands to jump straight to AI Image Studio, Music Studio, Live Code Lab, or unlock/hide God Mode layout
  const lastVoiceMsgIdRef = useRef<string>('');
  const lastLiveTranscriptLenRef = useRef<number>(0);
  const lastWakeHeardRef = useRef<string>('');

  const applyGodModeResult = useCallback(
    (action: 'unlock' | 'lock' | null) => {
      if (action === 'unlock') {
        setGodModeUnlocked(true);
        setActiveTab('command');
        setDeviceToast('God Mode layout unlocked.');
        window.setTimeout(() => setDeviceToast(''), 3000);
        return true;
      }
      if (action === 'lock') {
        setGodModeUnlocked(false);
        setDeviceToast('God Mode layout hidden.');
        window.setTimeout(() => setDeviceToast(''), 3000);
        return true;
      }
      return false;
    },
    []
  );

  const handleCheckGodModeCommand = useCallback(
    (text: string) => applyGodModeResult(detectGodModeCommand(text, godModeTrigger, godModeHideTrigger)),
    [godModeTrigger, godModeHideTrigger, applyGodModeResult]
  );

  useEffect(() => {
    const latest = voiceEngine.messages[voiceEngine.messages.length - 1];
    if (!latest || latest.id === lastVoiceMsgIdRef.current) return;
    lastVoiceMsgIdRef.current = latest.id;
    if (latest.role === 'user') {
      const godAction = detectGodModeCommand(latest.text, godModeTrigger, godModeHideTrigger);
      applyGodModeResult(godAction);

      const lower = latest.text.toLowerCase();
      if (
        /\b(open|go to|switch to|show)\b.*\b(image generator|image studio|face swap)\b/.test(lower)
      ) {
        setActiveTab('images');
      } else if (
        /\b(open|go to|switch to|show)\b.*\b(code lab|code runner|sandbox|script runner)\b/.test(lower)
      ) {
        setActiveTab('code');
      } else if (
        /\b(open|go to|switch to|show)\b.*\b(music studio|song studio|voice clone|music lab)\b/.test(lower)
      ) {
        setActiveTab('music');
      } else if (/\b(turn on|enable|activate)\b.*\badult mode\b/.test(lower)) {
        if (!adultMode) handleToggleAdultMode();
      } else if (/\b(turn off|disable|exit)\b.*\badult mode\b/.test(lower)) {
        setAdultMode(false);
      } else if (/\b(turn on|enable|activate)\b.*\bgirlfriend mode\b/.test(lower)) {
        if (!girlfriendMode) handleToggleGirlfriendMode();
      } else if (/\b(turn off|disable|exit)\b.*\bgirlfriend mode\b/.test(lower)) {
        setGirlfriendMode(false);
      }
      const promptMatch = latest.text.match(
        /(?:image generator|image studio)\s+(?:and\s+)?(?:make|create|generate)\s+(.+)$/i
      );
      if (promptMatch?.[1]) {
        setImageDraftPrompt(promptMatch[1].trim());
        setActiveTab('images');
      }
    }
  }, [
    voiceEngine.messages,
    adultMode,
    girlfriendMode,
    godModeTrigger,
    godModeHideTrigger,
    handleToggleAdultMode,
    handleToggleGirlfriendMode,
    applyGodModeResult,
  ]);

  useEffect(() => {
    const transcript = voiceEngine.liveInputTranscript || '';
    if (transcript.length <= lastLiveTranscriptLenRef.current) {
      if (transcript.length === 0) lastLiveTranscriptLenRef.current = 0;
      return;
    }
    const delta = transcript.slice(lastLiveTranscriptLenRef.current).trim();
    lastLiveTranscriptLenRef.current = transcript.length;
    if (!delta) return;
    const recentTail = transcript.slice(Math.max(0, transcript.length - 120));
    const godAction =
      detectGodModeCommand(delta, godModeTrigger, godModeHideTrigger) ||
      detectGodModeCommand(recentTail, godModeTrigger, godModeHideTrigger);
    applyGodModeResult(godAction);
  }, [voiceEngine.liveInputTranscript, godModeTrigger, godModeHideTrigger, applyGodModeResult]);

  useEffect(() => {
    const match = voiceEngine.wakeFeedback.match(/Heard:\s*"([^"]+)"/i);
    const heard = match?.[1]?.trim() || '';
    if (!heard || heard === lastWakeHeardRef.current) return;
    lastWakeHeardRef.current = heard;
    const godAction = detectGodModeCommand(heard, godModeTrigger, godModeHideTrigger);
    applyGodModeResult(godAction);
  }, [voiceEngine.wakeFeedback, godModeTrigger, godModeHideTrigger, applyGodModeResult]);

  const searchableItems: SearchableItem[] = useMemo(() => {
    const wfItems: SearchableItem[] = workflows.map((w) => ({
      id: w.id,
      kind: 'workflow',
      title: w.name,
      content: `${w.description}. Trigger phrase: ${w.triggerPhrase}`,
      tags: ['workflow', 'automation'],
    }));
    const scrItems: SearchableItem[] = scripts.map((s) => ({
      id: s.id,
      kind: 'script',
      title: s.title,
      content: `${s.platform} ${s.shell} script: ${s.code}`,
      tags: [s.platform, s.shell, s.riskLevel],
    }));
    const devItems: SearchableItem[] = devices.map((d) => ({
      id: d.id,
      kind: 'device',
      title: d.name,
      content: `${d.platform} device node (${d.status}) supporting ${d.capabilities.join(', ')}`,
      tags: [d.platform, d.status],
    }));
    return [...wfItems, ...scrItems, ...devItems, ...customSearchItems];
  }, [workflows, scripts, devices, customSearchItems]);

  const navItems: Array<{ id: WorkspaceTab; label: string; icon: React.ReactNode }> = [
    { id: 'command', label: 'Command Deck', icon: <Mic className="h-4 w-4" /> },
    { id: 'skills', label: 'Agent Skills', icon: <Layers className="h-4 w-4" /> },
    { id: 'code', label: 'Live Code Lab', icon: <Play className="h-4 w-4" /> },
    { id: 'music', label: 'Music & Voice Studio', icon: <Music className="h-4 w-4" /> },
    { id: 'images', label: 'AI Image Studio', icon: <Sparkles className="h-4 w-4" /> },
    { id: 'devices', label: 'Devices & Automation', icon: <Laptop className="h-4 w-4" /> },
    { id: 'translate', label: 'Live Translation', icon: <Languages className="h-4 w-4" /> },
    { id: 'docs', label: 'Analyze Docs & Files', icon: <FileText className="h-4 w-4" /> },
    { id: 'research', label: 'Deep Research', icon: <Search className="h-4 w-4" /> },
    { id: 'search', label: 'Smart Search & Match', icon: <Network className="h-4 w-4" /> },
  ];

  const activeNavLabel = navItems.find((n) => n.id === activeTab)?.label || 'Command Deck';

  const handleEnableSkillFromMention = useCallback((skillId: string) => {
    setSkills((prev) => prev.map((s) => (s.id === skillId ? { ...s, enabled: true } : s)));
  }, []);

  return (
    <SkillsProvider skills={skills} onEnableSkill={handleEnableSkillFromMention}>
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex lg:h-screen lg:overflow-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-slate-800/80 bg-[#0D1320]">
        <div className="px-6 py-5 border-b border-slate-800/80">
          <div className="text-lg font-bold tracking-tight text-slate-100 font-display whitespace-nowrap">
            AEGIS Command
          </div>
          <div className="mt-1 text-xs text-slate-400">
            PC · Mac · Android · iOS
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                    : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 border border-transparent'
                }`}
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800/80 space-y-3">
          <button
            type="button"
            onClick={() => setOfflinePrivacyMode((v) => !v)}
            className={`w-full flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors cursor-pointer ${
              offlinePrivacyMode
                ? 'border-amber-500/50 bg-amber-950/30 text-amber-200'
                : 'border-slate-800 bg-[#090D16] text-slate-300 hover:border-slate-700'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              {offlinePrivacyMode ? <Shield className="h-3.5 w-3.5 text-amber-400" /> : <ShieldOff className="h-3.5 w-3.5 text-slate-400" />}
              Offline Privacy Mode
            </span>
            <span>{offlinePrivacyMode ? 'On' : 'Off'}</span>
          </button>

          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Network</span>
            <span className={isNetworkOnline ? 'text-emerald-400' : 'text-amber-400'}>
              {isNetworkOnline ? 'Connected' : 'Offline'}
            </span>
          </div>
        </div>
      </aside>

      {/* Android Material Bottom Sheet ("Tools & Settings") */}
      {mobileToolsSheetOpen && (
        <div className="fixed inset-0 z-50 flex items-end lg:hidden">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileToolsSheetOpen(false)}
          />
          <div className="relative z-10 w-full rounded-t-3xl border-t border-slate-800 bg-[#0D1320] px-5 pt-3 pb-8 shadow-2xl pb-safe">
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-700" />
            <div className="flex items-center justify-between pb-3 border-b border-slate-800/80">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="AEGIS"
                  className="h-9 w-9 rounded-xl border border-slate-700/80 object-cover"
                />
                <div>
                  <div className="text-sm font-semibold text-slate-100">AEGIS Tools &amp; Controls</div>
                  <div className="text-xs text-slate-400">
                    {activePersona.name} · {devices.length} Device(s)
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileToolsSheetOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-800/80 text-slate-300 active:scale-95"
                aria-label="Close tools sheet"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('music');
                  setMobileToolsSheetOpen(false);
                }}
                className={`w-full flex items-center justify-between rounded-2xl border px-4 py-3.5 text-left transition-colors ${
                  activeTab === 'music'
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-[#090D16] text-slate-200'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
                    <Music className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">Music &amp; Voice Clone Studio</div>
                    <div className="text-xs text-slate-400">Songs, beats &amp; cloned voices across all AIs</div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-500" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('skills');
                  setMobileToolsSheetOpen(false);
                }}
                className={`w-full flex items-center justify-between rounded-2xl border px-4 py-3.5 text-left transition-colors ${
                  activeTab === 'skills'
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-[#090D16] text-slate-200'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
                    <Layers className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">Agent Skills Studio</div>
                    <div className="text-xs text-slate-400">Upload, edit &amp; manage Gemini &amp; Codex skills</div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-500" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('code');
                  setMobileToolsSheetOpen(false);
                }}
                className={`w-full flex items-center justify-between rounded-2xl border px-4 py-3.5 text-left transition-colors ${
                  activeTab === 'code'
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-[#090D16] text-slate-200'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                    <Play className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">Live Code &amp; Game Lab</div>
                    <div className="text-xs text-slate-400">Run, test &amp; auto-fix games, JS, TS &amp; Python</div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-500" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('docs');
                  setMobileToolsSheetOpen(false);
                }}
                className={`w-full flex items-center justify-between rounded-2xl border px-4 py-3.5 text-left transition-colors ${
                  activeTab === 'docs'
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-[#090D16] text-slate-200'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
                    <FileText className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">Analyze Docs &amp; Files</div>
                    <div className="text-xs text-slate-400">PDF, Word, Excel, PowerPoint Q&amp;A</div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-500" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('research');
                  setMobileToolsSheetOpen(false);
                }}
                className={`w-full flex items-center justify-between rounded-2xl border px-4 py-3.5 text-left transition-colors ${
                  activeTab === 'research'
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-[#090D16] text-slate-200'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
                    <Search className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">Deep Research</div>
                    <div className="text-xs text-slate-400">Voice-commanded web synthesis</div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-500" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('search');
                  setMobileToolsSheetOpen(false);
                }}
                className={`w-full flex items-center justify-between rounded-2xl border px-4 py-3.5 text-left transition-colors ${
                  activeTab === 'search'
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-[#090D16] text-slate-200'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
                    <Network className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">Smart Search &amp; Match</div>
                    <div className="text-xs text-slate-400">Semantic match across routines &amp; notes</div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-500" />
              </button>

              {godModeUnlocked && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      handleToggleAdultMode();
                      setMobileToolsSheetOpen(false);
                    }}
                    className="w-full flex items-center justify-between rounded-2xl border border-slate-800 bg-[#090D16] px-4 py-3.5 text-left text-slate-200"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                          adultMode ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        <Flame className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="text-sm font-semibold">Adult Mode (18+ · Grok Style)</div>
                        <div className="text-xs text-slate-400">Bold, candid, witty mature conversation</div>
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-amber-300">{adultMode ? 'ON' : 'OFF'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      handleToggleGirlfriendMode();
                      setMobileToolsSheetOpen(false);
                    }}
                    className="w-full flex items-center justify-between rounded-2xl border border-slate-800 bg-[#090D16] px-4 py-3.5 text-left text-slate-200"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                          girlfriendMode ? 'bg-rose-500/20 text-rose-300' : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        <Heart className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="text-sm font-semibold">Girlfriend Mode (All Girl AIs)</div>
                        <div className="text-xs text-slate-400">F.R.I.D.A.Y., E.D.I.T.H. &amp; Karen companion mode</div>
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-rose-300">{girlfriendMode ? 'ON' : 'OFF'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setGodModeUnlocked(false);
                      setMobileToolsSheetOpen(false);
                    }}
                    className="w-full flex items-center justify-between rounded-2xl border border-slate-800 bg-[#090D16] px-4 py-3.5 text-left text-slate-200"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-800 text-slate-300">
                        <EyeOff className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="text-sm font-semibold">Hide God Mode Layout</div>
                        <div className="text-xs text-slate-400">Re-hide Adult &amp; Girlfriend controls</div>
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-slate-400">Hide</span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setOfflinePrivacyMode((v) => !v)}
                className="w-full flex items-center justify-between rounded-2xl border border-slate-800 bg-[#090D16] px-4 py-3.5 text-left text-slate-200"
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                      offlinePrivacyMode ? 'bg-amber-500/15 text-amber-400' : 'bg-emerald-500/15 text-emerald-400'
                    }`}
                  >
                    {offlinePrivacyMode ? <Shield className="h-4 w-4" /> : <ShieldOff className="h-4 w-4" />}
                  </div>
                  <div>
                    <div className="text-sm font-semibold">Offline Privacy Mode</div>
                    <div className="text-xs text-slate-400">
                      {offlinePrivacyMode ? 'Local voice only — cloud disabled' : 'Cloud AI & Live Voice ready'}
                    </div>
                  </div>
                </div>
                <span className="text-xs font-semibold text-sky-400">{offlinePrivacyMode ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIslandState((prev) => ({ ...prev, enabled: !prev.enabled }));
                  setMobileToolsSheetOpen(false);
                }}
                className="w-full flex items-center justify-between rounded-2xl border border-slate-800 bg-[#090D16] px-4 py-3.5 text-left text-slate-200"
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                      islandState.enabled ? 'bg-sky-500/15 text-sky-400' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">Dynamic Island HUD</div>
                    <div className="text-xs text-slate-400">
                      {islandState.enabled ? 'Floating command pill & screen overlay active' : 'Tap to re-enable Dynamic Island'}
                    </div>
                  </div>
                </div>
                <span className="text-xs font-semibold text-sky-400">{islandState.enabled ? 'ON' : 'OFF'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Android Compact Top App Bar (Mobile Only) */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-800/80 bg-[#090D16]/95 backdrop-blur-md px-4 lg:hidden">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/pwa-192x192.png"
              alt="AEGIS"
              className="h-8 w-8 shrink-0 rounded-xl border border-slate-700/80 object-cover"
            />
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-slate-100 font-display leading-tight">
                {activeNavLabel}
              </div>
              <div className="truncate text-[11px] text-slate-400 leading-tight">
                {activePersona.name} · {voiceEngine.wakeListening ? 'Wake ON' : voiceEngine.liveStatus === 'streaming' ? 'Live ON' : 'Standby'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setOfflinePrivacyMode((v) => !v)}
              aria-label="Toggle Offline Privacy Mode"
              className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-colors ${
                offlinePrivacyMode
                  ? 'border-amber-500/50 bg-amber-950/40 text-amber-300'
                  : 'border-slate-800 bg-[#111827] text-slate-300'
              }`}
            >
              {offlinePrivacyMode ? <Shield className="h-4 w-4" /> : <ShieldOff className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Desktop Global Top Bar (Windows / macOS / Linux >= lg) */}
        <header
          className={`hidden lg:flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 bg-[#090D16]/95 px-6 pb-3.5 ${
            islandState.enabled && islandState.position === 'top_center' ? 'pt-14' : 'pt-3.5'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="truncate text-base font-semibold text-slate-100">{activeNavLabel}</h1>
            <span className="hidden xl:inline text-xs text-slate-500 whitespace-nowrap">
              {activePersona.name} · {devices.length} Device(s)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={voiceEngine.toggleAlwaysListen}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                voiceEngine.wakeListening
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              <Ear className="h-3.5 w-3.5" />
              {voiceEngine.wakeListening ? 'Always Listen: ON' : 'Always Listen: OFF'}
            </button>

            <button
              type="button"
              onClick={voiceEngine.toggleLiveVoice}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                voiceEngine.liveStatus === 'streaming'
                  ? 'bg-rose-500 text-white hover:bg-rose-400'
                  : voiceEngine.liveStatus === 'connecting'
                    ? 'border border-amber-500/40 bg-amber-500/20 text-amber-300'
                    : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
              }`}
            >
              {voiceEngine.liveStatus === 'streaming' ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              {voiceEngine.liveStatus === 'streaming'
                ? 'Live Voice: ON'
                : voiceEngine.liveStatus === 'connecting'
                  ? 'Connecting...'
                  : 'Live Voice: OFF'}
            </button>

            <button
              type="button"
              onClick={() => setIslandState((prev) => ({ ...prev, enabled: !prev.enabled }))}
              title="Toggle Dynamic Island overlay bar"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                islandState.enabled
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              <PanelTop className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">{islandState.enabled ? 'Island: ON' : 'Island: OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => void voiceEngine.openFloatingOverlay()}
              title="Keep floating mini voice window on top of any website, app, or software"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                voiceEngine.floatingActive
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Float Over Apps</span>
            </button>

            <PWAInstallButton />

            <button
              type="button"
              onClick={() => setOfflinePrivacyMode((v) => !v)}
              className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                offlinePrivacyMode
                  ? 'border-amber-500/50 bg-amber-950/40 text-amber-200'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              {offlinePrivacyMode ? 'Privacy: Local Only' : 'Cloud Ready'}
            </button>
          </div>
        </header>

        {/* Global Persistent Wake / Live Feedback Strip */}
        {(voiceEngine.wakeListening || voiceEngine.wakeFeedback || voiceEngine.voiceError) && (
          <div className="border-b border-slate-800/80 bg-[#0D1320] px-4 py-2 lg:px-6 flex items-center justify-between gap-2 text-xs">
            <div className="truncate">
              {voiceEngine.voiceError ? (
                <span className="text-rose-300">{voiceEngine.voiceError}</span>
              ) : (
                <span className="font-mono text-emerald-300">
                  {voiceEngine.wakeFeedback || 'Always Listen ON across all 5 AIs in background...'}
                </span>
              )}
            </div>
            {voiceEngine.voiceError && (
              <button
                type="button"
                onClick={() => voiceEngine.setVoiceError('')}
                className="shrink-0 text-slate-400 hover:text-white cursor-pointer"
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        {/* Main Viewport */}
        <main
          className={`flex-1 overflow-y-auto p-3.5 pb-24 lg:p-6 lg:pb-6 ${
            islandState.enabled && islandState.position === 'top_center' ? 'pt-14 lg:pt-6' : ''
          }`}
        >
          <div className="mx-auto max-w-6xl">
            {activeTab === 'command' && (
              <CommandDeck
                personas={effectivePersonas}
                activePersona={activePersona}
                onSelectPersona={setActivePersonaId}
                onUpdateWakeWord={(id, wakeWord) =>
                  setPersonas((prev) => prev.map((p) => (p.id === id ? { ...p, wakeWord } : p)))
                }
                activeLanguageCode={activeLanguageCode}
                onChangeLanguage={setActiveLanguageCode}
                customLanguageInput={customLanguageInput}
                onChangeCustomLanguageInput={setCustomLanguageInput}
                offlinePrivacyMode={offlinePrivacyMode}
                isNetworkOnline={isNetworkOnline}
                adultMode={adultMode}
                onToggleAdultMode={handleToggleAdultMode}
                girlfriendMode={girlfriendMode}
                onToggleGirlfriendMode={handleToggleGirlfriendMode}
                godModeUnlocked={godModeUnlocked}
                godModeTrigger={godModeTrigger}
                onChangeGodModeTrigger={(val) => setGodModeTrigger(val.trim() || 'activate god mode')}
                godModeHideTrigger={godModeHideTrigger}
                onChangeGodModeHideTrigger={(val) => setGodModeHideTrigger(val.trim() || 'hide god mode')}
                onHideGodMode={() => setGodModeUnlocked(false)}
                onCheckGodModeCommand={handleCheckGodModeCommand}
                voiceEngine={voiceEngine}
                onRunCodeArtifact={(artifact, autoFix) =>
                  handleOpenCodeArtifact(artifact, true, Boolean(autoFix))
                }
                onOpenMusicStudio={(aud) => {
                  if (aud) handleAddAudioArtifact(aud);
                  setActiveTab('music');
                }}
                onOpenImageStudio={(img) => {
                  if (img) handleAddGeneratedImage(img);
                  setActiveTab('images');
                }}
              />
            )}

            {activeTab === 'code' && (
              <CodeRunnerPanel
                personas={effectivePersonas}
                activePersona={activePersona}
                onSelectPersona={setActivePersonaId}
                activeLanguageCode={activeLanguageCode}
                offlinePrivacyMode={offlinePrivacyMode}
                isNetworkOnline={isNetworkOnline}
                artifacts={codeArtifacts}
                activeArtifact={activeCodeArtifact}
                autoRunSignal={codeAutoRunSignal}
                onClearAutoRunSignal={() => setCodeAutoRunSignal(null)}
                onDeleteArtifact={(id) => {
                  setCodeArtifacts((prev) => {
                    const next = prev.filter((item) => item.id !== id);
                    if (activeCodeArtifact?.id === id) {
                      setActiveCodeArtifact(next[0] ?? null);
                    }
                    return next;
                  });
                }}
                onClearOldArtifacts={() => {
                  setCodeArtifacts([]);
                  setActiveCodeArtifact(null);
                }}
                autoClearOldCode={autoClearOldCode}
                onToggleAutoClearOldCode={() => {
                  setAutoClearOldCode((prev) => {
                    const next = !prev;
                    if (next) {
                      setCodeArtifacts((cur) => cur.slice(0, 5));
                    }
                    return next;
                  });
                }}
              />
            )}

            {activeTab === 'music' && (
              <MusicVoiceStudioPanel
                personas={effectivePersonas}
                activePersona={activePersona}
                onSelectPersona={setActivePersonaId}
                activeLanguageCode={activeLanguageCode}
                offlinePrivacyMode={offlinePrivacyMode}
                isNetworkOnline={isNetworkOnline}
                artifacts={audioArtifacts}
                onAddArtifact={handleAddAudioArtifact}
                onDeleteArtifact={(id) => setAudioArtifacts((prev) => prev.filter((a) => a.id !== id))}
                onClearAllArtifacts={() => setAudioArtifacts([])}
              />
            )}

            {activeTab === 'images' && (
              <ImageStudioPanel
                personas={effectivePersonas}
                activePersona={activePersona}
                onSelectPersona={setActivePersonaId}
                activeLanguageCode={activeLanguageCode}
                offlinePrivacyMode={offlinePrivacyMode}
                isNetworkOnline={isNetworkOnline}
                initialPromptDraft={imageDraftPrompt}
                externalImages={generatedImages}
              />
            )}

            {activeTab === 'devices' && (
              <DevicesAutomation
                personas={effectivePersonas}
                activePersona={activePersona}
                onSelectPersona={setActivePersonaId}
                activeLanguageCode={activeLanguageCode}
                roomId={roomId}
                onChangeRoomId={setRoomId}
                devices={devices}
                deviceControlMode={deviceControlMode}
                onChangeDeviceControlMode={handleChangeDeviceControlMode}
                onSetDevicePermission={handleSetDevicePermission}
                workflows={workflows}
                onRunWorkflow={handleRunWorkflow}
                onAddWorkflow={(wf) => setWorkflows((prev) => [wf, ...prev])}
                scripts={scripts}
                onAddScript={(scr) => setScripts((prev) => [scr, ...prev])}
                onDispatchDeviceCommand={handleDispatchDeviceCommand}
                recentDispatches={recentDispatches}
                offlinePrivacyMode={offlinePrivacyMode || !isNetworkOnline}
                island={computedIslandState}
                onUpdateIsland={setIslandState}
                pcConfig={pcConfig}
                onUpdatePcConfig={setPcConfig}
                onExecutePcAction={(act) => executePcInputAction(act, activePersona)}
                onStopTakeover={handleStopTakeover}
                onClearOverlay={handleClearOverlay}
                pcActionLog={pcActionLog}
              />
            )}

            {activeTab === 'translate' && (
              <LiveTranslationPanel
                offlinePrivacyMode={offlinePrivacyMode}
                isNetworkOnline={isNetworkOnline}
              />
            )}

            {activeTab === 'docs' && (
              <DocAnalyzerPanel
                personas={effectivePersonas}
                activePersona={activePersona}
                onSelectPersona={setActivePersonaId}
                activeLanguageCode={activeLanguageCode}
                offlinePrivacyMode={offlinePrivacyMode}
                isNetworkOnline={isNetworkOnline}
              />
            )}

            {activeTab === 'research' && (
              <DeepResearchPanel
                personas={effectivePersonas}
                activePersona={activePersona}
                onSelectPersona={setActivePersonaId}
                activeLanguageCode={activeLanguageCode}
                offlinePrivacyMode={offlinePrivacyMode}
                isNetworkOnline={isNetworkOnline}
              />
            )}

            {activeTab === 'skills' && (
              <SkillsStudioPanel
                skills={skills}
                personas={effectivePersonas}
                activePersona={activePersona}
                onSelectPersona={setActivePersonaId}
                onAddSkills={(newSkills) => setSkills((prev) => [...newSkills, ...prev])}
                onUpdateSkill={(updated) =>
                  setSkills((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
                }
                onToggleSkill={(id) =>
                  setSkills((prev) => prev.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s)))
                }
                onDeleteSkill={(id) => setSkills((prev) => prev.filter((s) => s.id !== id))}
                onEnableAllSkills={() =>
                  setSkills((prev) => prev.map((s) => ({ ...s, enabled: true })))
                }
                onDisableAllSkills={() =>
                  setSkills((prev) => prev.map((s) => ({ ...s, enabled: false })))
                }
                onDeleteUploadedSkills={() =>
                  setSkills((prev) => prev.filter((s) => s.builtIn))
                }
                onResetDefaultSkills={() => {
                  setSkills((prev) => {
                    const existingIds = new Set(prev.map((s) => s.id));
                    const missingDefaults = DEFAULT_AGENT_SKILLS.filter((d) => !existingIds.has(d.id));
                    return [...prev, ...missingDefaults];
                  });
                }}
                onTestWithAi={(prompt) => {
                  setActiveTab('command');
                  void voiceEngine.sendCommand(prompt);
                }}
              />
            )}

            {activeTab === 'search' && (
              <SmartSearchPanel
                personas={effectivePersonas}
                activePersona={activePersona}
                onSelectPersona={setActivePersonaId}
                activeLanguageCode={activeLanguageCode}
                items={searchableItems}
                onAddItem={(item) => setCustomSearchItems((prev) => [item, ...prev])}
                offlinePrivacyMode={offlinePrivacyMode}
                isNetworkOnline={isNetworkOnline}
              />
            )}
          </div>
        </main>
      </div>

      {/* Android Material 3 Bottom Navigation Bar (Mobile / Android Only) */}
      <nav
        aria-label="Mobile Navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-800/90 bg-[#0B111E]/95 backdrop-blur-lg pb-safe lg:hidden"
      >
        <div className="grid h-16 grid-cols-5 items-center px-1">
          {[
            { id: 'command' as const, label: 'Voice', icon: Mic },
            { id: 'images' as const, label: 'Images', icon: Sparkles },
            { id: 'devices' as const, label: 'Devices', icon: Smartphone },
            { id: 'translate' as const, label: 'Translate', icon: Languages },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id && !mobileToolsSheetOpen;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setMobileToolsSheetOpen(false);
                }}
                className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors"
              >
                <span
                  className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                    active ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400'
                  }`}
                >
                  <Icon className="h-5 w-5" />
                </span>
                <span className={active ? 'text-sky-300 font-semibold' : 'text-slate-400'}>{tab.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileToolsSheetOpen((v) => !v)}
            className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors"
          >
            <span
              className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                mobileToolsSheetOpen || activeTab === 'skills' || activeTab === 'code' || activeTab === 'music' || activeTab === 'docs' || activeTab === 'research' || activeTab === 'search'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400'
              }`}
            >
              <LayoutGrid className="h-5 w-5" />
            </span>
            <span
              className={
                mobileToolsSheetOpen || activeTab === 'skills' || activeTab === 'code' || activeTab === 'music' || activeTab === 'docs' || activeTab === 'research' || activeTab === 'search'
                  ? 'text-sky-300 font-semibold'
                  : 'text-slate-400'
              }
            >
              Tools
            </span>
          </button>
        </div>
      </nav>

      {/* 18+ Adult Mode Age Confirmation Modal */}
      {adultAgeConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setAdultAgeConfirmOpen(false)}
          />
          <div className="relative z-10 w-full max-w-md rounded-xl border border-slate-800 bg-[#111827] p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-500/20 text-amber-300 shrink-0">
                <Flame className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-100">Confirm Adult Mode (18+)</h2>
                <p className="text-xs text-slate-400">Mature, bold &amp; candid conversational persona</p>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-slate-300">
              Adult Mode switches all AI personas to a bold, witty, unfiltered-style mature conversational tone with sarcastic banter and adult humor (similar to Grok). You confirm you are 18+ years old to enable this mode.
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setAdultAgeConfirmOpen(false)}
                className="rounded-lg border border-slate-700 bg-[#090D16] px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmAdultAge}
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
              >
                I am 18+ · Enable Adult Mode
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating In-App Mini Voice Console (seamless fallback inside iframes & browsers without Document PiP) */}
      {voiceEngine.inAppFloatingOpen && (
        <aside
          aria-label="Floating AEGIS Mini Console"
          className="fixed bottom-20 right-3 lg:bottom-5 lg:right-5 z-50 w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border border-sky-500/40 bg-[#0D1320]/95 backdrop-blur-md p-3.5 shadow-2xl space-y-3"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-100 truncate">
                AEGIS · {activePersona.name}
              </div>
              <div className="text-[11px] font-mono text-slate-400">
                {voiceEngine.liveStatus === 'streaming'
                  ? 'Live Voice ON'
                  : voiceEngine.wakeListening
                    ? 'Always Listen ON'
                    : 'Standby'}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {typeof window !== 'undefined' && window.self !== window.top && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open in a full browser tab to enable OS-level Picture-in-Picture over other apps"
                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] font-medium text-sky-300 hover:bg-slate-700 whitespace-nowrap"
                >
                  <ExternalLink className="h-3 w-3" />
                  Pop Out
                </a>
              )}
              <button
                type="button"
                onClick={voiceEngine.closeFloatingOverlay}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                aria-label="Close floating mini console"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1">
            {effectivePersonas.map((p) => {
              const active = p.id === activePersona.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setActivePersonaId(p.id)}
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'border-sky-500/70 bg-sky-500/20 text-sky-200'
                      : 'border-slate-700 bg-[#090D16] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {p.name.replace(/\./g, '')}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={voiceEngine.toggleAlwaysListen}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] font-semibold cursor-pointer ${
                voiceEngine.wakeListening
                  ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                  : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Ear className="h-3.5 w-3.5" />
              {voiceEngine.wakeListening ? 'Wake: ON' : 'Wake: OFF'}
            </button>
            <button
              type="button"
              onClick={voiceEngine.toggleLiveVoice}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-[11px] font-semibold cursor-pointer ${
                voiceEngine.liveStatus === 'streaming'
                  ? 'bg-rose-500 text-white hover:bg-rose-400'
                  : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
              }`}
            >
              {voiceEngine.liveStatus === 'streaming' ? (
                <MicOff className="h-3.5 w-3.5" />
              ) : (
                <Mic className="h-3.5 w-3.5" />
              )}
              {voiceEngine.liveStatus === 'streaming'
                ? 'Live: ON'
                : voiceEngine.liveStatus === 'connecting'
                  ? 'Connecting...'
                  : 'Live: OFF'}
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cmd = floatingDockCmd.trim();
              if (!cmd || voiceEngine.isSending) return;
              setFloatingDockCmd('');
              void voiceEngine.sendCommand(cmd);
            }}
            className="flex items-center gap-1.5"
          >
            <SkillMentionField
              value={floatingDockCmd}
              onChangeValue={setFloatingDockCmd}
              dropdownPlacement="top"
              placeholder={`Command ${activePersona.name} or type @Skill...`}
              className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!floatingDockCmd.trim() || voiceEngine.isSending}
              className="inline-flex items-center justify-center rounded-lg bg-sky-500 p-2 text-slate-950 hover:bg-sky-400 disabled:opacity-40 cursor-pointer"
              aria-label="Send command"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </aside>
      )}

      {/* Global Screen Annotation & Dry-Run Virtual Cursor Overlay */}
      <ScreenAnnotationOverlay
        island={computedIslandState}
        activePersona={activePersona}
        virtualCursor={virtualCursor}
        onRemoveBox={(id) =>
          setIslandState((prev) => ({
            ...prev,
            highlightBoxes: prev.highlightBoxes.filter((b) => b.id !== id),
          }))
        }
        onRemoveNote={(id) =>
          setIslandState((prev) => ({
            ...prev,
            guidanceNotes: prev.guidanceNotes.filter((n) => n.id !== id),
          }))
        }
      />

      {/* Global Dynamic Island Pill (persists across all tabs & all 5 AI personas) */}
      <DynamicIsland
        island={computedIslandState}
        personas={effectivePersonas}
        activePersona={activePersona}
        onSelectPersona={setActivePersonaId}
        offlinePrivacyMode={offlinePrivacyMode}
        onToggleOfflineMode={() => setOfflinePrivacyMode((v) => !v)}
        wakeListening={voiceEngine.wakeListening}
        liveStatus={voiceEngine.liveStatus}
        onToggleWake={voiceEngine.toggleAlwaysListen}
        onToggleLiveVoice={voiceEngine.toggleLiveVoice}
        onSendTextCommand={(txt) => void voiceEngine.sendCommand(txt)}
        onToggleExpanded={() =>
          setIslandState((prev) => ({ ...prev, pillExpanded: !prev.pillExpanded }))
        }
        onChangePosition={(pos) =>
          setIslandState((prev) => ({
            ...prev,
            position: pos,
            dragCoords: pos === 'top_center' ? null : prev.dragCoords,
          }))
        }
        onUpdateDragCoords={(coords) =>
          setIslandState((prev) => ({ ...prev, dragCoords: coords }))
        }
        onToggleClickThrough={() =>
          setIslandState((prev) => ({ ...prev, overlayClickThrough: !prev.overlayClickThrough }))
        }
        onClearAnnotations={handleClearOverlay}
        onStopTakeover={handleStopTakeover}
        onResumeTakeover={handleResumeTakeover}
        onDisableIsland={() => setIslandState((prev) => ({ ...prev, enabled: false }))}
        pcConfig={pcConfig}
        pendingConfirmAction={pendingConfirmAction?.action ?? null}
        onConfirmPendingAction={handleConfirmPendingAction}
        onCancelPendingAction={handleCancelPendingAction}
        isBusy={voiceEngine.isSending || isPcActing}
      />

      {/* Offline / Device Action Toast */}
      {(!isNetworkOnline || deviceToast) && (
        <div className="fixed bottom-20 right-3 left-3 lg:left-auto lg:bottom-4 lg:right-4 z-40 rounded-xl border border-slate-700 bg-[#111827] px-4 py-2.5 text-xs text-slate-200 shadow-lg">
          {deviceToast || 'Offline Mode — Local voice fallback active.'}
        </div>
      )}
    </div>
    </SkillsProvider>
  );
}
