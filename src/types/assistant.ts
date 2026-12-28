export type PersonaId = 'jarvis' | 'friday' | 'edith' | 'karen' | 'ultron';

export type DevicePlatform = 'windows' | 'macos' | 'android' | 'ios' | 'linux';

export type DeviceControlPermission = 'full' | 'standard' | 'locked';

export interface PersonaConfig {
  id: PersonaId;
  name: string;
  role: string;
  wakeWord: string;
  voiceName: string;
  ttsLanguage: string;
  voiceLockedLabel: string;
  speechStyle: string;
  accentHex: string;
  imagePath: string;
  greeting: string;
  systemInstruction: string;
  offlinePitch: number;
  offlineRate: number;
  offlineVoiceGender: 'male' | 'female';
  offlineVoiceHints: string[];
  dspPreset?: 'jarvis_rp' | 'ultron_metallic';
}

export type SkillEngineStyle = 'gemini' | 'codex' | 'custom';

export interface AgentSkill {
  id: string;
  name: string;
  slug: string;
  style: SkillEngineStyle;
  category: string;
  description: string;
  instructions: string;
  triggerHint?: string;
  enabled: boolean;
  builtIn?: boolean;
  /** Empty or undefined = enabled automatically for EVERY AI assistant across all pages */
  assignedPersonas?: PersonaId[];
  sourceFileName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectedDevice {
  id: string;
  name: string;
  platform: DevicePlatform;
  status: 'online' | 'busy' | 'offline';
  capabilities: string[];
  controlPermission?: DeviceControlPermission;
  lastSeen: string;
  battery?: number;
  volume?: number;
  activeApp?: string;
  isCurrentSession?: boolean;
}

export interface WorkflowStep {
  id: string;
  targetPlatform: DevicePlatform | 'all';
  action: string;
  parameter: string;
}

export interface AutomationWorkflow {
  id: string;
  name: string;
  triggerPhrase: string;
  description: string;
  steps: WorkflowStep[];
  lastRun?: string;
}

export interface SafeScript {
  id: string;
  title: string;
  platform: DevicePlatform;
  shell: 'bash' | 'powershell' | 'applescript' | 'adb';
  code: string;
  riskLevel: 'safe' | 'elevated' | 'blocked';
  findings: string[];
  lastValidated?: string;
}

export interface CodeArtifact {
  id: string;
  title: string;
  language: string;
  filename: string;
  code: string;
  explanation: string;
  runInstructions?: string;
  riskLevel?: 'safe' | 'elevated' | 'blocked';
}

export interface AudioArtifact {
  id: string;
  kind: 'song' | 'music' | 'voice';
  title: string;
  prompt: string;
  lyrics?: string;
  genre?: string;
  voiceProfile?: string;
  engineUsed: string;
  audioBase64: string;
  mimeType: string;
  durationLabel?: string;
  interactionId?: string;
  personaId?: PersonaId;
  timestamp: string;
}

export interface VoiceCloneProfile {
  id: string;
  name: string;
  sampleName: string;
  baseVoice: 'Kore' | 'Charon' | 'Zephyr' | 'Puck' | 'Fenrir';
  stylePrompt: string;
  speakerSummary: string;
  createdAt: string;
}

export interface SearchCitation {
  url: string;
  title?: string;
}

export interface LiveProcessingTrace {
  isStreaming: boolean;
  stageLabel: string;
  thoughtText?: string;
  steps: string[];
}

export interface ReferenceAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'video' | 'audio' | 'document' | 'text' | 'link';
  dataBase64?: string;
  uploadId?: string;
  textContent?: string;
  url?: string;
  previewUrl?: string;
}

export interface CommandMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  personaId: PersonaId;
  text: string;
  language?: string;
  timestamp: string;
  mode: 'cloud' | 'live' | 'offline';
  attachments?: Array<Pick<ReferenceAttachment, 'id' | 'name' | 'mimeType' | 'size' | 'kind' | 'previewUrl' | 'url' | 'uploadId'>>;
  liveProcessing?: LiveProcessingTrace;
  toolExecutions?: Array<{
    name: string;
    args: Record<string, unknown>;
    result: string;
    codeArtifact?: CodeArtifact;
    audioArtifact?: AudioArtifact;
    imageArtifact?: GeneratedImageItem;
    citations?: SearchCitation[];
  }>;
  codeArtifacts?: CodeArtifact[];
  audioArtifacts?: AudioArtifact[];
  imageArtifacts?: GeneratedImageItem[];
  citations?: SearchCitation[];
  audioBase64?: string;
}

export interface SearchableItem {
  id: string;
  kind: 'workflow' | 'script' | 'command' | 'document' | 'device';
  title: string;
  content: string;
  tags: string[];
  imageBase64?: string;
  imageMimeType?: string;
  audioBase64?: string;
  audioMimeType?: string;
}

export interface SearchMatchResult {
  id: string;
  kind: SearchableItem['kind'];
  title: string;
  content: string;
  similarity: number;
  tags: string[];
}

export type ImageStudioMode = 'text2img' | 'img2img' | 'faceswap';

export interface GeneratedImageItem {
  id: string;
  mode: ImageStudioMode;
  prompt: string;
  enhancedPrompt?: string;
  imageUrl: string;
  clientRenderUrl?: string;
  targetWidth?: number;
  targetHeight?: number;
  mimeType: string;
  aspectRatio: string;
  resolution: string;
  model: string;
  stylePreset: string;
  cameraPreset: string;
  lightingPreset: string;
  interactionId?: string;
  timestamp: string;
}

export interface AegisDesktopCommand {
  id?: string;
  targetPlatform?: string;
  action: string;
  parameter?: string;
  sourcePersona?: string;
}

export interface AegisDesktopBridge {
  isElectron: boolean;
  platform: string;
  executeCommand: (cmd: AegisDesktopCommand) => Promise<{ ok: boolean; error?: string; deduplicated?: boolean }>;
  readActiveApp?: (appName?: string) => Promise<string>;
  askAi?: (payload: { prompt: string; persona?: string; editorText?: string }) => Promise<{ reply?: string; code?: string; imageUrl?: string }>;
  generateImage?: (prompt: string) => Promise<{ ok: boolean; imageUrl?: string; error?: string }>;
  getBridgeStatus?: () => Promise<{ webRelayActive: boolean }>;
  getSkills?: () => Promise<AgentSkill[]>;
  toggleAlwaysOnTop?: (enabled: boolean) => Promise<{ ok: boolean; alwaysOnTop: boolean }>;
  captureScreen?: () => Promise<{ ok: boolean; imageBase64?: string; error?: string }>;
}

export type IslandPositionMode = 'top_center' | 'draggable';

export type IslandStatusIndicator =
  | 'idle'
  | 'listening'
  | 'acting'
  | 'paused'
  | 'confirm_required'
  | 'offline'
  | 'online';

export interface IslandHighlightBox {
  id: string;
  x: number; // percentage 0-100 of viewport width
  y: number; // percentage 0-100 of viewport height
  width: number; // percentage 0-100
  height: number; // percentage 0-100
  label?: string;
  color?: string;
  personaId?: PersonaId;
}

export interface IslandArrow {
  id: string;
  fromX: number; // percentage 0-100
  fromY: number; // percentage 0-100
  toX: number; // percentage 0-100
  toY: number; // percentage 0-100
  label?: string;
  color?: string;
}

export interface IslandGuidanceNote {
  id: string;
  x: number; // percentage 0-100
  y: number; // percentage 0-100
  title: string;
  note: string;
  stepNumber?: number;
  personaId?: PersonaId;
}

export interface IslandUiState {
  enabled: boolean;
  position: IslandPositionMode;
  dragCoords: { x: number; y: number } | null;
  pillExpanded: boolean;
  statusIndicator: IslandStatusIndicator;
  overlayClickThrough: boolean;
  highlightBoxes: IslandHighlightBox[];
  arrows: IslandArrow[];
  guidanceNotes: IslandGuidanceNote[];
  paused: boolean;
}

export type ScreenCaptureBackend = 'mss' | 'dxcam' | 'os_native';

export type CadenceMode = 'balanced' | 'fastest';

export type CursorSpeedMode = 'slow' | 'natural' | 'fast' | 'instant';

export type PcInputActionType =
  | 'move'
  | 'click'
  | 'double_click'
  | 'right_click'
  | 'drag'
  | 'type'
  | 'hotkey'
  | 'scroll'
  | 'wait'
  | 'open_app'
  | 'annotate';

export interface PcInputAction {
  id: string;
  type: PcInputActionType;
  x?: number; // percentage 0-100 (or pixel when pixelSpace=true)
  y?: number;
  toX?: number;
  toY?: number;
  text?: string;
  keys?: string;
  deltaY?: number;
  durationMs?: number;
  app?: string;
  label?: string;
  note?: string;
  boxWidth?: number;
  boxHeight?: number;
}

export interface PcControlConfig {
  screenCapture: ScreenCaptureBackend;
  fpsOrInterval: number; // FPS (e.g. 1, 2, 5, 10, 20)
  cadenceMode: CadenceMode;
  cursorSpeed: CursorSpeedMode;
  dryRunMode: boolean; // default true
  liveExecuteMode: boolean; // default false
}

export interface PcActionLogEntry {
  id: string;
  timestamp: string;
  personaId: PersonaId;
  personaName: string;
  actionType: PcInputActionType;
  summary: string;
  mode: 'dry_run' | 'live_execute';
  status: 'simulated' | 'executed' | 'awaiting_confirm' | 'cancelled' | 'error';
}

declare global {
  interface Window {
    aegisDesktop?: AegisDesktopBridge;
  }
}
