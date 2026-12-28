import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Keyboard,
  Laptop,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Smartphone,
  Terminal,
  Unlock,
  Workflow,
} from 'lucide-react';
import { PcControlPanel } from './PcControlPanel';
import { PersonaVoiceBar } from './PersonaVoiceBar';
import { SkillMentionField } from './SkillMentionField';
import { useAgentSkills } from '../context/SkillsContext';
import { WORLD_LANGUAGES } from '../data/languages';
import { safeReadJson } from '../utils/fileUpload';
import type {
  AutomationWorkflow,
  ConnectedDevice,
  DeviceControlPermission,
  DevicePlatform,
  IslandUiState,
  PcActionLogEntry,
  PcControlConfig,
  PcInputAction,
  PersonaConfig,
  PersonaId,
  SafeScript,
} from '../types/assistant';
import { runOfflineCommand } from '../utils/offlineEngine';
import { speakWithPersona } from '../utils/personaVoice';

interface DevicesAutomationProps {
  personas: PersonaConfig[];
  activePersona: PersonaConfig;
  onSelectPersona: (id: PersonaId) => void;
  activeLanguageCode: string;
  roomId: string;
  onChangeRoomId: (room: string) => void;
  devices: ConnectedDevice[];
  deviceControlMode: DeviceControlPermission;
  onChangeDeviceControlMode: (mode: DeviceControlPermission) => void;
  onSetDevicePermission: (deviceId: string, mode: DeviceControlPermission) => void;
  workflows: AutomationWorkflow[];
  onRunWorkflow: (workflow: AutomationWorkflow) => void;
  onAddWorkflow: (workflow: AutomationWorkflow) => void;
  scripts: SafeScript[];
  onAddScript: (script: SafeScript) => void;
  onDispatchDeviceCommand: (targetPlatform: DevicePlatform | 'all', action: string, parameter: string) => void;
  recentDispatches: Array<{ id: string; summary: string; timestamp: string }>;
  offlinePrivacyMode: boolean;
  island: IslandUiState;
  onUpdateIsland: React.Dispatch<React.SetStateAction<IslandUiState>>;
  pcConfig: PcControlConfig;
  onUpdatePcConfig: React.Dispatch<React.SetStateAction<PcControlConfig>>;
  onExecutePcAction: (action: PcInputAction) => void;
  onStopTakeover: () => void;
  onClearOverlay: () => void;
  pcActionLog: PcActionLogEntry[];
}

export const DevicesAutomation: React.FC<DevicesAutomationProps> = ({
  personas,
  activePersona,
  onSelectPersona,
  activeLanguageCode,
  roomId,
  onChangeRoomId,
  devices,
  deviceControlMode,
  onChangeDeviceControlMode,
  onSetDevicePermission,
  workflows,
  onRunWorkflow,
  onAddWorkflow,
  scripts,
  onAddScript,
  onDispatchDeviceCommand,
  recentDispatches,
  offlinePrivacyMode,
  island,
  onUpdateIsland,
  pcConfig,
  onUpdatePcConfig,
  onExecutePcAction,
  onStopTakeover,
  onClearOverlay,
  pcActionLog,
}) => {
  const [roomInput, setRoomInput] = useState(roomId);
  const [copiedLink, setCopiedLink] = useState(false);

  // Voice assistant integration
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isVoiceBusy, setIsVoiceBusy] = useState(false);
  const [voiceReplyStatus, setVoiceReplyStatus] = useState('');

  // Workflow creator
  const [wfName, setWfName] = useState('');
  const [wfTrigger, setWfTrigger] = useState('');
  const [wfPlatform, setWfPlatform] = useState<DevicePlatform | 'all'>('all');
  const [wfAction, setWfAction] = useState('toggle_focus');
  const [wfParam, setWfParam] = useState('on');

  // Script generator & safety sandbox
  const [scriptPrompt, setScriptPrompt] = useState('');
  const [scriptPlatform, setScriptPlatform] = useState<DevicePlatform>('macos');
  const [scriptShell, setScriptShell] = useState<SafeScript['shell']>('bash');
  const [isGeneratingScript, setIsGeneratingScript] = useState(false);
  const [customScriptCode, setCustomScriptCode] = useState('uname -a && df -h');
  const [auditOutput, setAuditOutput] = useState<{ riskLevel: string; findings: string[] } | null>(null);
  const [scriptError, setScriptError] = useState('');

  const { getSkillsInstruction } = useAgentSkills();
  const [loopbackStatus, setLoopbackStatus] = useState<{
    checked: boolean;
    connected: boolean;
    service: string;
    platform: string;
  }>({ checked: false, connected: false, service: '', platform: '' });
  const [loopbackTestMsg, setLoopbackTestMsg] = useState('');
  const [isTestingLoopback, setIsTestingLoopback] = useState(false);

  const checkLoopbackBridge = async () => {
    try {
      const resp = await fetch('http://127.0.0.1:47891/health', {
        signal: AbortSignal.timeout(1500),
      });
      if (!resp.ok) throw new Error('offline');
      const data = (await resp.json()) as { ok?: boolean; service?: string; platform?: string };
      setLoopbackStatus({
        checked: true,
        connected: Boolean(data?.ok),
        service: String(data?.service || 'aegis-local-bridge'),
        platform: String(data?.platform || 'windows'),
      });
    } catch {
      setLoopbackStatus({ checked: true, connected: false, service: '', platform: '' });
    }
  };

  useEffect(() => {
    void checkLoopbackBridge();
    const timer = setInterval(() => {
      void checkLoopbackBridge();
    }, 4000);
    return () => clearInterval(timer);
  }, []);

  const handleTestNotepadTyping = async () => {
    setIsTestingLoopback(true);
    setLoopbackTestMsg('');
    try {
      const resp = await fetch('http://127.0.0.1:47891/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: `test_notepad_${Date.now()}`,
          action: 'write_to_app',
          parameter: JSON.stringify({
            app: 'notepad',
            text: 'Hello from AEGIS! Native Windows control & human typing animation are working.',
            replaceAll: false,
            submit: false,
          }),
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (!resp.ok) throw new Error('Local bridge returned error ' + resp.status);
      setLoopbackTestMsg('Sent live typing test to Notepad via 127.0.0.1:47891.');
    } catch {
      setLoopbackTestMsg('Local Windows bridge not reachable on 127.0.0.1:47891. Start AEGIS-Bridge.ps1 or AEGIS Desktop (.exe) on this PC first.');
    } finally {
      setIsTestingLoopback(false);
    }
  };

  const activeLanguage = WORLD_LANGUAGES.find((l) => l.code === activeLanguageCode) || WORLD_LANGUAGES[0];

  const speakResponse = async (text: string, persona: PersonaConfig) => {
    setVoiceReplyStatus(`${persona.name}: ${text}`);
    if (!autoSpeak) return;
    await speakWithPersona(text, persona, {
      languageCode: activeLanguageCode,
      offline: offlinePrivacyMode,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
    });
  };

  const handleVoiceCommand = async (commandText: string, persona: PersonaConfig) => {
    if (offlinePrivacyMode) {
      const offlineRes = runOfflineCommand(commandText, persona, personas, devices, workflows, activeLanguageCode);
      if (offlineRes.switchPersonaTo) onSelectPersona(offlineRes.switchPersonaTo);
      if (offlineRes.triggeredWorkflow) onRunWorkflow(offlineRes.triggeredWorkflow);
      if (offlineRes.actionTaken) {
        onDispatchDeviceCommand(
          offlineRes.actionTaken.targetPlatform as DevicePlatform | 'all',
          offlineRes.actionTaken.action,
          offlineRes.actionTaken.parameter
        );
      }
      await speakResponse(offlineRes.replyText, persona);
      return;
    }

    setIsVoiceBusy(true);
    setScriptError('');
    try {
      const res = await fetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: commandText,
          personaId: persona.id,
          personaSystemInstruction: persona.systemInstruction,
          skillsInstruction: getSkillsInstruction(persona.id, commandText),
          languageName: activeLanguage.name,
          roomId,
          devices,
          workflows,
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        text?: string;
        toolExecutions?: Array<{
          name?: string;
          scriptDraft?: SafeScript;
          args?: Record<string, unknown>;
          workflowTriggered?: string;
        }>;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Voice automation command failed.');

      if (Array.isArray(data.toolExecutions)) {
        for (const t of data.toolExecutions) {
          if (t.scriptDraft) {
            const scr = t.scriptDraft as SafeScript;
            onAddScript(scr);
            setCustomScriptCode(scr.code);
            setAuditOutput({ riskLevel: scr.riskLevel, findings: scr.findings ?? [] });
          }
          if (t.name === 'controlDevice' && t.args) {
            onDispatchDeviceCommand(
              (t.args.targetPlatform || 'all') as DevicePlatform | 'all',
              String(t.args.action || ''),
              String(t.args.parameter || '')
            );
          }
          if (t.name === 'triggerWorkflow' && t.workflowTriggered) {
            const matchedWf = workflows.find(
              (w) => w.name.toLowerCase() === String(t.workflowTriggered).toLowerCase()
            );
            if (matchedWf) onRunWorkflow(matchedWf);
          }
        }
      }

      await speakResponse(data.text || 'Device command executed.', persona);
    } catch (err) {
      setScriptError(err instanceof Error ? err.message : 'Unable to run voice automation.');
    } finally {
      setIsVoiceBusy(false);
    }
  };

  const pairingUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/?room=${encodeURIComponent(roomId)}` : '';

  const copyPairingLink = async () => {
    try {
      await navigator.clipboard.writeText(pairingUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleCreateWorkflow = (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim()) return;
    onAddWorkflow({
      id: `wf_${Date.now()}`,
      name: wfName.trim(),
      triggerPhrase: wfTrigger.trim() || wfName.trim().toLowerCase(),
      description: `Automated ${wfAction} across ${wfPlatform} devices`,
      steps: [
        {
          id: `st_${Date.now()}`,
          targetPlatform: wfPlatform,
          action: wfAction,
          parameter: wfParam,
        },
      ],
    });
    setWfName('');
    setWfTrigger('');
  };

  const handleAuditCode = async () => {
    setScriptError('');
    try {
      const res = await fetch('/api/scripts/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: customScriptCode }),
      });
      const data = await safeReadJson<{ riskLevel: 'safe' | 'elevated' | 'blocked'; findings: string[] }>(res);
      setAuditOutput(data);
      void speakResponse(
        `Safety audit complete. Risk level is ${data.riskLevel}.`,
        activePersona
      );
    } catch {
      setScriptError('Unable to reach server safety auditor.');
    }
  };

  const handleGenerateSafeScript = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scriptPrompt.trim() || offlinePrivacyMode) return;
    setIsGeneratingScript(true);
    setScriptError('');
    try {
      const res = await fetch('/api/scripts/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: scriptPrompt.trim(),
          platform: scriptPlatform,
          shell: scriptShell,
          skillsInstruction: getSkillsInstruction(activePersona.id, scriptPrompt.trim()),
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        title: string;
        code: string;
        riskLevel: 'safe' | 'elevated' | 'blocked';
        findings?: string[];
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Failed to generate script.');
      onAddScript({
        id: `scr_${Date.now()}`,
        title: data.title,
        platform: scriptPlatform,
        shell: scriptShell,
        code: data.code,
        riskLevel: data.riskLevel,
        findings: data.findings ?? [],
        lastValidated: new Date().toLocaleTimeString(),
      });
      setCustomScriptCode(data.code);
      setAuditOutput({ riskLevel: data.riskLevel, findings: data.findings ?? [] });
      setScriptPrompt('');
      void speakResponse(
        `${data.title} generated for ${scriptPlatform} with ${data.riskLevel} safety rating.`,
        activePersona
      );
    } catch (err) {
      setScriptError(err instanceof Error ? err.message : 'Script generation error.');
    } finally {
      setIsGeneratingScript(false);
    }
  };

  const buildNodeAgentSource = (wsProtocol: string) => `#!/usr/bin/env node
// AEGIS Cross-Platform Background Companion Agent (Windows / macOS / Linux)
// Run with Node.js 22+: node aegis-agent.mjs
import os from 'node:os';
import http from 'node:http';
import { execFile, spawn } from 'node:child_process';

const ROOM = ${JSON.stringify(roomId)};
const HOST = ${JSON.stringify(location.host)};
const WS_URL = "${wsProtocol}//" + HOST + "/ws/devices?room=" + encodeURIComponent(ROOM) +
  "&platform=" + (process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux") +
  "&name=" + encodeURIComponent(os.hostname() + " Background Agent");

if (typeof WebSocket !== "function") {
  console.error("Node.js 22+ is required (built-in global WebSocket). Current:", process.version);
  process.exit(1);
}

const MY_PLATFORM = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
const WEB_SHORTCUTS = {
  youtube: "https://www.youtube.com",
  "youtube music": "https://music.youtube.com",
  google: "https://www.google.com",
  gmail: "https://mail.google.com",
  github: "https://github.com",
  chatgpt: "https://chatgpt.com",
  whatsapp: "https://web.whatsapp.com",
  netflix: "https://www.netflix.com",
  instagram: "https://www.instagram.com",
  reddit: "https://www.reddit.com",
  maps: "https://maps.google.com",
};
const recentActions = new Map();
let syncedSkills = [];

function safeUrl(raw) {
  const trimmed = String(raw || "").trim();
  const candidate = WEB_SHORTCUTS[trimmed.toLowerCase()] || trimmed;
  const withProto = /^https?:\\/\\//i.test(candidate) ? candidate : "https://" + candidate;
  const parsed = new URL(withProto);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Blocked non-HTTP(S) URL");
  }
  return parsed.toString();
}

async function resolvePlayableYoutubeUrl(rawQueryOrUrl) {
  const cleaned = String(rawQueryOrUrl || "").trim();
  if (/^https?:\\/\\/(www\\.)?(youtube\\.com\\/watch|youtu\\.be\\/)/i.test(cleaned)) {
    return cleaned.includes("autoplay=") ? cleaned : (cleaned + (cleaned.includes("?") ? "&" : "?") + "autoplay=1");
  }
  const query = cleaned
    .replace(/^(open|launch|go to)\\s+(youtube|yt)\\s+(and\\s+)?(play|search|watch)?\\s*/i, "")
    .replace(/\\b(on|in)\\s+youtube$/i, "")
    .trim();
  if (!query) return "https://www.youtube.com";
  const searchUrl = "https://www.youtube.com/results?search_query=" + encodeURIComponent(query);
  try {
    const resp = await fetch(searchUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(7000),
    });
    if (resp.ok) {
      const html = await resp.text();
      const match = html.match(/"videoId"\\s*:\\s*"([a-zA-Z0-9_-]{11})"/);
      if (match && match[1]) {
        return "https://www.youtube.com/watch?v=" + match[1] + "&autoplay=1";
      }
    }
  } catch {}
  return searchUrl;
}

async function runCommandAction(cmd) {
  const { action, parameter = "" } = cmd || {};
  const key = String(action || "") + ":" + String(parameter || "").trim().toLowerCase();
  const now = Date.now();
  if (now - (recentActions.get(key) || 0) < 1500) return { handled: true, deduplicated: true };
  recentActions.set(key, now);
  console.log("[AEGIS]", new Date().toLocaleTimeString(), action, parameter);
  try {
    if (action === "play_youtube") {
      const targetUrl = await resolvePlayableYoutubeUrl(parameter);
      if (process.platform === "win32") {
        spawn("cmd.exe", ["/c", "start", "", targetUrl], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      } else if (process.platform === "darwin") {
        spawn("open", [targetUrl], { detached: true, stdio: "ignore" }).unref();
      } else {
        spawn("xdg-open", [targetUrl], { detached: true, stdio: "ignore" }).unref();
      }
      return { handled: true, targetUrl };
    } else if (action === "open_url") {
      const rawParam = String(parameter || "").trim();
      const targetUrl = /\\byoutube\\b/i.test(rawParam) && /\\b(play|song|music|video|watch)\\b/i.test(rawParam)
        ? await resolvePlayableYoutubeUrl(rawParam)
        : safeUrl(rawParam);
      if (process.platform === "win32") {
        spawn("cmd.exe", ["/c", "start", "", targetUrl], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      } else if (process.platform === "darwin") {
        spawn("open", [targetUrl], { detached: true, stdio: "ignore" }).unref();
      } else {
        spawn("xdg-open", [targetUrl], { detached: true, stdio: "ignore" }).unref();
      }
    } else if (action === "launch_app") {
      const rawName = String(parameter).trim();
      if (/\\byoutube\\b/i.test(rawName) && /\\b(play|song|music|video|watch)\\b/i.test(rawName)) {
        return runCommandAction({ action: "play_youtube", parameter: rawName });
      }
      if (WEB_SHORTCUTS[rawName.toLowerCase()]) {
        return runCommandAction({ action: "open_url", parameter: WEB_SHORTCUTS[rawName.toLowerCase()] });
      }
      const appName = rawName.replace(/[^a-zA-Z0-9 ._+\\-/]/g, "").trim();
      if (!appName) return;
      if (process.platform === "win32") {
        spawn("cmd.exe", ["/c", "start", "", appName], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      } else if (process.platform === "darwin") {
        spawn("open", ["-a", appName], { detached: true, stdio: "ignore" }).unref();
      } else {
        spawn(appName, [], { detached: true, stdio: "ignore" }).unref();
      }
    } else if (action === "set_volume") {
      const vol = Math.max(0, Math.min(100, Number(parameter) || 0));
      if (process.platform === "darwin") {
        execFile("osascript", ["-e", "set volume output volume " + vol]);
      } else if (process.platform === "linux") {
        execFile("pactl", ["set-sink-volume", "@DEFAULT_SINK@", vol + "%"]);
      } else if (process.platform === "win32") {
        const steps = Math.round(vol / 2);
        const ps = "$w = New-Object -ComObject WScript.Shell; 1..50 | ForEach-Object { $w.SendKeys([char]174) }; if (" + vol + " -gt 0) { 1.." + steps + " | ForEach-Object { $w.SendKeys([char]175) } }";
        execFile("powershell", ["-NoProfile", "-Command", ps]);
      }
    } else if (action === "media_control") {
      const op = String(parameter).toLowerCase();
      if (process.platform === "win32") {
        const keyCode = op.includes("next") ? 176 : op.includes("prev") ? 177 : 179;
        execFile("powershell", ["-NoProfile", "-Command", "(New-Object -ComObject WScript.Shell).SendKeys([char]" + keyCode + ")"]);
      } else if (process.platform === "darwin") {
        const appleCmd = op.includes("next") ? "next track" : op.includes("prev") ? "previous track" : "playpause";
        execFile("osascript", ["-e", 'tell application "Music" to ' + appleCmd]);
      } else {
        const pctl = op.includes("next") ? "next" : op.includes("prev") ? "previous" : "play-pause";
        execFile("playerctl", [pctl]);
      }
    } else if (action === "send_clipboard") {
      const txt = String(parameter);
      if (process.platform === "darwin") {
        const p = spawn("pbcopy"); p.stdin.write(txt); p.stdin.end();
      } else if (process.platform === "win32") {
        const b64 = Buffer.from(txt, "utf8").toString("base64");
        const ps = "Add-Type -AssemblyName System.Windows.Forms; $t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64 + "')); [System.Windows.Forms.Clipboard]::SetText($t)";
        execFile("powershell", ["-NoProfile", "-STA", "-Command", ps]);
      } else {
        const p = spawn("xclip", ["-selection", "clipboard"]); p.stdin.write(txt); p.stdin.end();
      }
      return { handled: true };
    } else if (action === "write_to_app" || action === "type_text" || action === "replace_active_text") {
      let payload = { text: String(parameter || ""), app: action === "type_text" ? "" : "notepad", replaceAll: action === "replace_active_text", submit: false, instant: false };
      try {
        const parsed = JSON.parse(String(parameter || ""));
        if (parsed && typeof parsed === "object" && ("text" in parsed || "app" in parsed)) {
          payload = {
            text: String(parsed.text || ""),
            app: action === "type_text" ? String(parsed.app || "") : String(parsed.app || "notepad"),
            replaceAll: action === "replace_active_text" ? true : Boolean(parsed.replaceAll),
            submit: Boolean(parsed.submit),
            instant: Boolean(parsed.instant),
          };
        }
      } catch {}
      const textB64 = Buffer.from(payload.text, "utf8").toString("base64");
      const appLower = String(payload.app || "").trim().toLowerCase();
      if (process.platform === "win32") {
        const procMap = { notepad: "notepad", code: "Code", vscode: "Code", "vs code": "Code", word: "WINWORD", winword: "WINWORD", chrome: "chrome", edge: "msedge", terminal: "WindowsTerminal", cmd: "cmd", powershell: "powershell" };
        const launchMap = { notepad: "notepad.exe", code: "code", vscode: "code", "vs code": "code", word: "winword", chrome: "chrome", edge: "msedge", terminal: "wt", cmd: "cmd.exe", powershell: "powershell.exe" };
        const procName = appLower && appLower !== "active" ? (procMap[appLower] || appLower.replace(/[^a-zA-Z0-9_-]/g, "")) : "";
        const launchCmd = appLower && appLower !== "active" ? (launchMap[appLower] || appLower.replace(/[^a-zA-Z0-9 ._+\\-]/g, "")) : "";
        const psLines = [
          'Add-Type -AssemblyName System.Windows.Forms',
          "Add-Type -TypeDefinition @'",
          'using System;',
          'using System.Runtime.InteropServices;',
          'using System.Threading;',
          'public class AegisFocus { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); }',
          'public class AegisHumanTyper {',
          '  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }',
          '  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }',
          '  [StructLayout(LayoutKind.Sequential)] struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }',
          '  [StructLayout(LayoutKind.Explicit)] struct INPUT_UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public HARDWAREINPUT hi; }',
          '  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUT_UNION u; }',
          '  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);',
          '  static void SendVk(ushort vk) { INPUT[] a = new INPUT[2]; a[0].type = 1; a[0].u.ki.wVk = vk; a[1].type = 1; a[1].u.ki.wVk = vk; a[1].u.ki.dwFlags = 2; SendInput(2, a, Marshal.SizeOf(typeof(INPUT))); }',
          '  static void SendChar(char c) { INPUT[] a = new INPUT[2]; a[0].type = 1; a[0].u.ki.wScan = (ushort)c; a[0].u.ki.dwFlags = 4; a[1].type = 1; a[1].u.ki.wScan = (ushort)c; a[1].u.ki.dwFlags = 6; SendInput(2, a, Marshal.SizeOf(typeof(INPUT))); }',
          '  public static void TypeHuman(string text) { if (string.IsNullOrEmpty(text)) return; string n = text.Replace("\\\\r\\\\n", "\\\\n").Replace("\\\\r", "\\\\n"); int len = n.Length; int b = len <= 220 ? 15 : (len <= 1000 ? 7 : 3); for (int i = 0; i < len; i++) { char c = n[i]; int j = ((i * 37 + (int)c) & 7); if (c == \\'\\\\n\\') { SendVk(0x0D); Thread.Sleep(b + 28 + j); } else if (c == \\'\\\\t\\') { SendVk(0x09); Thread.Sleep(b + 8); } else { SendChar(c); int ex = (c == \\'.\\' || c == \\'!\\' || c == \\'?\\' || c == \\';\\') ? 16 : ((c == \\',\\' || c == \\' \\') ? 6 : 0); Thread.Sleep(b + j + ex); } } }',
          '}',
          "'@",
          '$raw = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("' + textB64 + '"))',
          procName ? ('$p = Get-Process -Name "' + procName + '" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if (-not $p) { Start-Process "' + launchCmd + '"; for ($i=0;$i-lt28;$i++) { Start-Sleep -Milliseconds 150; $p = Get-Process -Name "' + procName + '" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if ($p) { break } }; Start-Sleep -Milliseconds 450 }; if ($p -and $p.MainWindowHandle -ne 0) { [AegisFocus]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [AegisFocus]::SetForegroundWindow($p.MainWindowHandle) | Out-Null; Start-Sleep -Milliseconds 260 }') : '',
          'if ($raw.Length -gt 0) { ' + (payload.replaceAll ? '[System.Windows.Forms.SendKeys]::SendWait("^a"); Start-Sleep -Milliseconds 140; [System.Windows.Forms.SendKeys]::SendWait("{BACKSPACE}"); Start-Sleep -Milliseconds 100; ' : '') + (!payload.instant ? 'if ($raw.Length -le 5000) { [AegisHumanTyper]::TypeHuman($raw) } else { [System.Windows.Forms.Clipboard]::SetText($raw); Start-Sleep -Milliseconds 80; [System.Windows.Forms.SendKeys]::SendWait("^v") }' : '[System.Windows.Forms.Clipboard]::SetText($raw); Start-Sleep -Milliseconds 80; [System.Windows.Forms.SendKeys]::SendWait("^v")') + (payload.submit ? '; Start-Sleep -Milliseconds 150; [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")' : '') + ' }',
        ].filter(Boolean).join("\\n");
        const enc = Buffer.from(psLines, "utf16le").toString("base64");
        execFile("powershell", ["-NoProfile", "-STA", "-EncodedCommand", enc], { timeout: 120000 });
      } else if (process.platform === "darwin") {
        const p = spawn("pbcopy"); p.stdin.write(payload.text); p.stdin.end();
        const appCmd = appLower && appLower !== "active" ? ('tell application "' + payload.app.replace(/"/g, "") + '" to activate\\ndelay 0.4\\n') : "";
        const apple = appCmd + 'tell application "System Events"\\n' + (payload.replaceAll ? 'keystroke "a" using command down\\ndelay 0.1\\n' : '') + 'keystroke "v" using command down\\n' + (payload.submit ? 'delay 0.15\\nkey code 36\\n' : '') + 'end tell';
        execFile("osascript", ["-e", apple]);
      } else {
        const p = spawn("xclip", ["-selection", "clipboard"]); p.stdin.write(payload.text); p.stdin.end();
        if (appLower && appLower !== "active") spawn(appLower, [], { detached: true, stdio: "ignore" }).unref();
        setTimeout(() => {
          if (payload.replaceAll) execFile("xdotool", ["key", "ctrl+a"]);
          execFile("xdotool", ["key", "ctrl+v"]);
          if (payload.submit) execFile("xdotool", ["key", "Return"]);
        }, appLower ? 450 : 120);
      }
      return { handled: true };
    } else if (action === "press_hotkey") {
      const op = String(parameter || "").trim().toLowerCase();
      const map = { "ctrl+s": "^s", save: "^s", "ctrl+a": "^a", "ctrl+z": "^z", "ctrl+c": "^c", "ctrl+v": "^v", "ctrl+n": "^n", enter: "{ENTER}", tab: "{TAB}", esc: "{ESC}" };
      if (process.platform === "win32" && map[op]) {
        execFile("powershell", ["-NoProfile", "-STA", "-Command", 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait("' + map[op] + '")']);
        return { handled: true };
      }
    } else if (action === "pc_move" || action === "pc_click" || action === "pc_double_click" || action === "pc_right_click" || action === "pc_drag" || action === "pc_scroll") {
      let coords = { xPct: 50, yPct: 50, toXPct: 65, toYPct: 55, deltaY: -240 };
      try { coords = { ...coords, ...(JSON.parse(String(parameter || "{}")) || {}) }; } catch {}
      if (process.platform === "win32") {
        const ps = [
          'Add-Type -AssemblyName System.Windows.Forms',
          'Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class AegisMouse { [DllImport(\\"user32.dll\\")] public static extern bool SetCursorPos(int X, int Y); [DllImport(\\"user32.dll\\")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo); }"',
          '$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
          '$x = [int]($b.Left + ($b.Width * ' + (Math.max(0, Math.min(100, Number(coords.xPct) || 50)) / 100) + '))',
          '$y = [int]($b.Top + ($b.Height * ' + (Math.max(0, Math.min(100, Number(coords.yPct) || 50)) / 100) + '))',
          '[AegisMouse]::SetCursorPos($x, $y) | Out-Null',
          action === "pc_click" ? '[AegisMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [AegisMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero)' : '',
          action === "pc_double_click" ? '[AegisMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [AegisMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 70; [AegisMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [AegisMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero)' : '',
          action === "pc_right_click" ? '[AegisMouse]::mouse_event(8,0,0,0,[UIntPtr]::Zero); [AegisMouse]::mouse_event(16,0,0,0,[UIntPtr]::Zero)' : '',
          action === "pc_drag" ? ('$tx = [int]($b.Left + ($b.Width * ' + (Math.max(0, Math.min(100, Number(coords.toXPct) || 65)) / 100) + ')); $ty = [int]($b.Top + ($b.Height * ' + (Math.max(0, Math.min(100, Number(coords.toYPct) || 55)) / 100) + ')); [AegisMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 80; [AegisMouse]::SetCursorPos($tx, $ty) | Out-Null; Start-Sleep -Milliseconds 80; [AegisMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero)') : '',
          action === "pc_scroll" ? ('[AegisMouse]::mouse_event(2048,0,0,' + Math.round(Number(coords.deltaY) || -240) + ',[UIntPtr]::Zero)') : '',
        ].filter(Boolean).join("; ");
        execFile("powershell", ["-NoProfile", "-STA", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")]);
        return { handled: true };
      }
    }
  } catch (err) {
    console.error("[AEGIS] Action error:", err?.message || err);
  }
  return { handled: false };
}

function captureLocalScreenBase64(cb) {
  if (process.platform !== "win32") return cb("");
  const ps = 'Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height); $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $ms=New-Object System.IO.MemoryStream; $bmp.Save($ms,[System.Drawing.Imaging.ImageFormat]::Jpeg); $g.Dispose(); $bmp.Dispose(); Write-Output ([Convert]::ToBase64String($ms.ToArray()))';
  execFile("powershell", ["-NoProfile", "-STA", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")], { maxBuffer: 8 * 1024 * 1024, timeout: 6000 }, (err, out) => {
    cb(err ? "" : String(out || "").trim());
  });
}

function readLocalClipboardOrActive(appName, copyActive, cb) {
  if (process.platform === "win32") {
    const procMap = { notepad: "notepad", code: "Code", vscode: "Code", "vs code": "Code", word: "WINWORD", winword: "WINWORD" };
    const appLower = String(appName || "").trim().toLowerCase();
    const procName = appLower && appLower !== "active" ? (procMap[appLower] || appLower.replace(/[^a-zA-Z0-9_-]/g, "")) : "";
    const psLines = [
      "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
      "Add-Type -AssemblyName System.Windows.Forms",
      'Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class AegisReadFocus { [DllImport(\\"user32.dll\\")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport(\\"user32.dll\\")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); }"',
      procName ? ('$p = Get-Process -Name "' + procName + '" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if ($p -and $p.MainWindowHandle -ne 0) { [AegisReadFocus]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [AegisReadFocus]::SetForegroundWindow($p.MainWindowHandle) | Out-Null; Start-Sleep -Milliseconds 180 }') : "",
      copyActive ? '[System.Windows.Forms.SendKeys]::SendWait("^a"); Start-Sleep -Milliseconds 100; [System.Windows.Forms.SendKeys]::SendWait("^c"); Start-Sleep -Milliseconds 140' : "",
      "$clip = [System.Windows.Forms.Clipboard]::GetText()",
      "Write-Output ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$clip)))",
    ].filter(Boolean).join("; ");
    const enc = Buffer.from(psLines, "utf16le").toString("base64");
    execFile("powershell", ["-NoProfile", "-STA", "-EncodedCommand", enc], { timeout: 10000 }, (err, stdout) => {
      if (err) return cb("");
      try { cb(Buffer.from(String(stdout || "").trim(), "base64").toString("utf8")); } catch { cb(""); }
    });
  } else if (process.platform === "darwin") {
    execFile("pbpaste", [], (err, stdout) => cb(err ? "" : String(stdout || "")));
  } else {
    execFile("xclip", ["-o", "-selection", "clipboard"], (err, stdout) => cb(err ? "" : String(stdout || "")));
  }
}

const loopback = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "aegis-node-bridge", platform: MY_PLATFORM, capabilities: ["write_to_app", "type_text", "replace_active_text", "play_youtube", "press_hotkey", "pc_move", "pc_click", "pc_double_click", "pc_right_click", "pc_drag", "pc_scroll", "screen_capture", "read_active", "clipboard", "skills_sync"] }));
    return;
  }
  if (req.method === "GET" && String(req.url || "").startsWith("/screen-capture")) {
    captureLocalScreenBase64((imageBase64) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: Boolean(imageBase64), imageBase64 }));
    });
    return;
  }
  if (req.method === "GET" && req.url === "/skills") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, skills: syncedSkills }));
    return;
  }
  if (req.method === "POST" && req.url === "/skills-sync") {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 4194304) req.destroy(); });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(body || "{}");
        if (Array.isArray(parsed.skills)) syncedSkills = parsed.skills.slice(0, 120);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, count: syncedSkills.length }));
      } catch { res.writeHead(400); res.end(); }
    });
    return;
  }
  if (req.method === "GET" && req.url === "/clipboard") {
    readLocalClipboardOrActive("", false, (text) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, text }));
    });
    return;
  }
  if (req.method === "POST" && req.url === "/read-active") {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 65536) req.destroy(); });
    req.on("end", () => {
      let app = "";
      try { app = String(JSON.parse(body || "{}").app || ""); } catch {}
      readLocalClipboardOrActive(app, true, (text) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, text }));
      });
    });
    return;
  }
  if (req.method === "POST" && req.url === "/command") {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 1048576) req.destroy(); });
    req.on("end", () => {
      try {
        void Promise.resolve(runCommandAction(JSON.parse(body || "{}"))).then((result) => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, handled: result?.handled !== false }));
        });
      } catch {
        res.writeHead(400); res.end();
      }
    });
    return;
  }
  res.writeHead(404); res.end();
});
loopback.on("error", () => {});
loopback.listen(47891, "127.0.0.1");

function connect() {
  console.log("[AEGIS] Connecting background agent ->", WS_URL);
  const ws = new WebSocket(WS_URL);
  ws.addEventListener("open", () => {
    console.log("[AEGIS] Connected! Listening in background across sites, apps, and software.");
  });
  ws.addEventListener("message", (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === "device:command" && msg.command) {
        const tgt = msg.command.targetPlatform;
        if (tgt === "all" || tgt === MY_PLATFORM) {
          void runCommandAction(msg.command);
        }
      }
    } catch {}
  });
  ws.addEventListener("close", () => {
    console.log("[AEGIS] Reconnecting in 3s...");
    setTimeout(connect, 3000);
  });
  ws.addEventListener("error", () => {});
}

connect();
`;

  const buildWindowsPreloadCjs = () => `const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aegisDesktop', {
  isElectron: true,
  platform: process.platform,
  executeCommand: (cmd) => ipcRenderer.invoke('aegis:execute-command', cmd),
  readActiveApp: (appName) => ipcRenderer.invoke('aegis:read-active', appName),
  askAi: (payload) => ipcRenderer.invoke('aegis:ask-ai', payload),
  generateImage: (prompt) => ipcRenderer.invoke('aegis:generate-image', prompt),
  getBridgeStatus: () => ipcRenderer.invoke('aegis:bridge-status'),
  getSkills: () => ipcRenderer.invoke('aegis:get-skills'),
  toggleAlwaysOnTop: (enabled) => ipcRenderer.invoke('aegis:toggle-always-on-top', enabled),
  captureScreen: () => ipcRenderer.invoke('aegis:capture-screen'),
});
`;

  const buildWindowsDesktopHtml = () => String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AEGIS Voice Command — Desktop Edition</title>
  <style>
    :root { --bg:#090d16; --card:#111827; --border:#1e293b; --sky:#38bdf8; --sky-dim:rgba(56,189,248,0.14); --text:#f1f5f9; --muted:#94a3b8; --ok:#34d399; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; background:var(--bg); color:var(--text); min-height:100vh; display:flex; flex-direction:column; }
    header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; padding:14px 20px; border-bottom:1px solid var(--border); background:rgba(17,24,39,0.92); }
    .brand { display:flex; align-items:center; gap:10px; font-weight:700; font-size:16px; }
    .dot { width:10px; height:10px; border-radius:50%; background:var(--ok); box-shadow:0 0 10px var(--ok); }
    .personas { display:flex; flex-wrap:wrap; gap:6px; }
    .pbtn { border:1px solid var(--border); background:var(--bg); color:var(--muted); padding:6px 12px; border-radius:8px; font-size:12px; font-weight:600; cursor:pointer; }
    .pbtn.active { border-color:var(--sky); background:var(--sky-dim); color:#e0f2fe; }
    main { flex:1; max-width:1120px; width:100%; margin:0 auto; padding:20px; display:grid; grid-template-columns:1.4fr 1fr; gap:16px; }
    @media (max-width:860px) { main { grid-template-columns:1fr; } }
    .card { background:var(--card); border:1px solid var(--border); border-radius:12px; padding:16px; display:flex; flex-direction:column; gap:12px; }
    h2 { margin:0; font-size:14px; font-weight:600; color:#e2e8f0; }
    .cmd-row { display:flex; gap:8px; }
    .cmd-wrap { position:relative; flex:1; min-width:0; }
    .mention-pop { position:absolute; left:0; right:0; bottom:calc(100% + 6px); background:#0b1120; border:1px solid #334155; border-radius:10px; box-shadow:0 14px 30px rgba(0,0,0,0.6); max-height:240px; overflow-y:auto; display:none; z-index:40; padding:6px; }
    .mention-pop.open { display:block; }
    .mention-item { width:100%; text-align:left; background:transparent; border:none; color:var(--text); padding:7px 10px; border-radius:7px; cursor:pointer; display:flex; flex-direction:column; gap:2px; }
    .mention-item:hover, .mention-item.active { background:rgba(56,189,248,0.16); }
    .mention-top { display:flex; align-items:center; justify-content:space-between; font-size:12px; font-weight:600; color:#e0f2fe; }
    .mention-cat { font-size:10px; color:var(--sky); font-family:monospace; }
    .mention-desc { font-size:11px; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    input[type="text"], textarea { width:100%; background:var(--bg); border:1px solid #334155; color:var(--text); border-radius:9px; padding:10px 12px; font-size:13px; font-family:inherit; outline:none; }
    input[type="text"]:focus, textarea:focus { border-color:var(--sky); }
    textarea { min-height:150px; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:12px; resize:vertical; }
    .btn { border:1px solid #334155; background:#1e293b; color:var(--text); border-radius:8px; padding:8px 13px; font-size:12px; font-weight:600; cursor:pointer; white-space:nowrap; }
    .btn:hover { background:#334155; }
    .btn-primary { background:var(--sky); border-color:var(--sky); color:#082f49; }
    .btn-primary:hover { background:#7dd3fc; }
    .btn-mic.listening { background:#ef4444; border-color:#ef4444; color:#fff; }
    .chips { display:flex; flex-wrap:wrap; gap:6px; }
    .log { flex:1; min-height:220px; max-height:360px; overflow-y:auto; background:var(--bg); border:1px solid var(--border); border-radius:10px; padding:12px; font-size:13px; line-height:1.5; }
    .msg { margin-bottom:10px; padding-bottom:8px; border-bottom:1px solid rgba(30,41,59,0.6); }
    .msg:last-child { border-bottom:none; margin-bottom:0; }
    .msg .who { font-size:11px; font-weight:700; color:var(--sky); text-transform:uppercase; margin-bottom:3px; }
    .msg.user .who { color:var(--ok); }
    .status { font-size:12px; color:var(--muted); }
    img#previewImg { width:100%; max-height:260px; object-fit:contain; border-radius:8px; background:var(--bg); border:1px solid var(--border); display:none; }
  </style>
</head>
<body>
  <header>
    <div class="brand"><span class="dot"></span><span>AEGIS Voice Command · Windows Desktop</span></div>
    <div class="personas" id="personas"></div>
    <div class="chips">
      <button class="btn" id="islandTopBtn" type="button">Island Top: OFF</button>
      <button class="btn" id="execModeBtn" type="button">Dry Run Mode</button>
      <div class="status" id="bridgeStatus">Direct Mode · Zero Sign-In</div>
    </div>
  </header>
  <main>
    <section class="card">
      <h2>Voice &amp; Command Console</h2>
      <div class="cmd-row">
        <button class="btn btn-mic" id="micBtn" type="button">Speak</button>
        <div class="cmd-wrap">
          <div class="mention-pop" id="mentionPop"></div>
          <input id="cmdInput" type="text" placeholder="Ask or type @Skill to use installed skills, open Notepad &amp; write code, or play music on YouTube..." />
        </div>
        <button class="btn btn-primary" id="runBtn" type="button">Run</button>
      </div>
      <div class="chips">
        <button class="btn" type="button" data-quick="open notepad and write a Python calculator script">Write in Notepad</button>
        <button class="btn" type="button" data-quick="read and fix errors in notepad">Fix Notepad Code</button>
        <button class="btn" type="button" data-quick="open vs code">Open VS Code</button>
        <button class="btn" type="button" data-quick="open youtube">Open YouTube</button>
        <button class="btn" type="button" data-hotkey="ctrl+s">Save (Ctrl+S)</button>
        <button class="btn" id="annotateTargetBtn" type="button">Annotate Target</button>
        <button class="btn" id="captureScreenBtn" type="button">Capture Screen</button>
        <button class="btn" id="stopTakeoverBtn" type="button">Stop Takeover</button>
      </div>
      <div class="log" id="chatLog">
        <div class="msg"><div class="who">J.A.R.V.I.S.</div><div>AEGIS Desktop is online with no sign-in required. Speak or type any command to control Windows, write or fix code directly in Notepad, or generate visuals.</div></div>
      </div>
    </section>
    <section class="card">
      <h2>Notepad / Editor Pad &amp; Visual Studio</h2>
      <textarea id="editorPad" placeholder="Generated code, notes, or text read from Notepad appears here. Edit or click Write / Replace in Notepad anytime."></textarea>
      <div class="chips">
        <button class="btn" id="readNotepadBtn" type="button">Read Notepad</button>
        <button class="btn btn-primary" id="writeNotepadBtn" type="button">Write to Notepad</button>
        <button class="btn" id="replaceNotepadBtn" type="button">Replace Notepad</button>
        <button class="btn" id="fixPadBtn" type="button">Fix Code Errors</button>
      </div>
      <div class="cmd-row">
        <input id="imgPrompt" type="text" placeholder="Describe a photorealistic image to generate..." />
        <button class="btn btn-primary" id="imgBtn" type="button">Generate</button>
      </div>
      <img id="previewImg" alt="Generated visual" />
    </section>
  </main>
  <script>
    const PERSONAS = [
      { id:'jarvis', name:'J.A.R.V.I.S.', pitch:0.92, rate:1.0 },
      { id:'friday', name:'F.R.I.D.A.Y.', pitch:1.08, rate:1.03 },
      { id:'edith', name:'E.D.I.T.H.', pitch:1.15, rate:1.02 },
      { id:'karen', name:'Karen', pitch:1.12, rate:1.0 },
      { id:'ultron', name:'Ultron', pitch:0.78, rate:0.95 },
    ];
    let activePersona = PERSONAS[0];
    const desktop = window.aegisDesktop;
    const personasEl = document.getElementById('personas');
    const chatLog = document.getElementById('chatLog');
    const cmdInput = document.getElementById('cmdInput');
    const editorPad = document.getElementById('editorPad');
    const bridgeStatus = document.getElementById('bridgeStatus');
    const previewImg = document.getElementById('previewImg');
    const mentionPop = document.getElementById('mentionPop');
    let syncedSkills = [];
    let mentionMatches = [];
    let mentionActiveIdx = 0;
    let mentionRange = null;
    function renderPersonas() {
      personasEl.innerHTML = '';
      PERSONAS.forEach((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pbtn' + (p.id === activePersona.id ? ' active' : '');
        b.textContent = p.name;
        b.onclick = () => { activePersona = p; renderPersonas(); };
        personasEl.appendChild(b);
      });
    }
    renderPersonas();
    function appendLog(who, text, isUser = false) {
      const div = document.createElement('div');
      div.className = 'msg' + (isUser ? ' user' : '');
      const w = document.createElement('div'); w.className = 'who'; w.textContent = who;
      const body = document.createElement('div'); body.textContent = text;
      div.appendChild(w); div.appendChild(body);
      chatLog.appendChild(div); chatLog.scrollTop = chatLog.scrollHeight;
    }
    function speak(text) {
      if (!('speechSynthesis' in window) || !text) return;
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(String(text).slice(0, 320));
        u.pitch = activePersona.pitch; u.rate = activePersona.rate;
        window.speechSynthesis.speak(u);
      } catch {}
    }
    async function refreshStatus() {
      if (!desktop?.getBridgeStatus) return;
      try {
        const s = await desktop.getBridgeStatus();
        const sk = desktop.getSkills ? await desktop.getSkills() : [];
        if (Array.isArray(sk)) syncedSkills = sk;
        const activeCount = syncedSkills.filter((x) => x.enabled !== false).length;
        const skSuffix = activeCount > 0 ? (' · ' + activeCount + ' Skills Connected') : '';
        bridgeStatus.textContent = (s.webRelayActive ? 'Browser Gemini Relay Active · Zero Sign-In' : 'Standalone Windows Engine · Zero Sign-In') + skSuffix;
      } catch {}
    }
    setInterval(refreshStatus, 4000); refreshStatus();
    function hideMentionPop() { mentionPop.classList.remove('open'); mentionPop.innerHTML = ''; mentionMatches = []; mentionRange = null; }
    function applyMentionChoice(item) {
      if (!mentionRange || !item) return;
      const val = cmdInput.value;
      const before = val.slice(0, mentionRange.start);
      const after = val.slice(mentionRange.end);
      const token = '@' + item.slug + ' ';
      cmdInput.value = before + token + after;
      const pos = before.length + token.length;
      cmdInput.focus(); cmdInput.setSelectionRange(pos, pos);
      hideMentionPop();
    }
    function renderMentionMenu() {
      mentionPop.innerHTML = '';
      mentionMatches.forEach((item, idx) => {
        const b = document.createElement('button'); b.type = 'button';
        b.className = 'mention-item' + (idx === mentionActiveIdx ? ' active' : '');
        const top = document.createElement('div'); top.className = 'mention-top';
        const nm = document.createElement('span'); nm.textContent = '@' + item.slug + (item.name && item.name !== item.slug ? ' · ' + item.name : '');
        const cat = document.createElement('span'); cat.className = 'mention-cat'; cat.textContent = item.category || '';
        top.appendChild(nm); top.appendChild(cat);
        const desc = document.createElement('div'); desc.className = 'mention-desc'; desc.textContent = item.description || '';
        b.appendChild(top); b.appendChild(desc);
        b.onmousedown = (ev) => { ev.preventDefault(); applyMentionChoice(item); };
        mentionPop.appendChild(b);
      });
      mentionPop.classList.add('open');
    }
    function updateMentionMenu() {
      const caret = cmdInput.selectionStart ?? cmdInput.value.length;
      const prefix = cmdInput.value.slice(0, caret);
      const m = prefix.match(/(?:^|\s)@([a-zA-Z0-9._-]*)$/);
      if (!m) { hideMentionPop(); return; }
      const q = (m[1] || '').toLowerCase();
      mentionRange = { start: caret - m[1].length - 1, end: caret };
      const list = [];
      if (!q || 'skill'.startsWith(q) || q === 'skills') {
        list.push({ slug:'Skill', name:'All Active Skills (@Skill)', category:syncedSkills.length ? (syncedSkills.filter((s) => s.enabled !== false).length + ' active') : 'Skill Harness', description:'Apply installed and enabled AI agent skills to this prompt.' });
      }
      syncedSkills.filter((sk) => !q || q === 'skill' || q === 'skills' || (sk.slug || '').toLowerCase().includes(q) || (sk.name || '').toLowerCase().includes(q) || (sk.category || '').toLowerCase().includes(q)).slice(0, 12).forEach((sk) => {
        list.push({ slug:sk.slug || sk.name, name:sk.name, category:(sk.enabled === false ? 'Paused · ' : '') + (sk.category || 'Skill'), description:sk.description || '' });
      });
      if (!list.length) { hideMentionPop(); return; }
      mentionMatches = list; mentionActiveIdx = 0; renderMentionMenu();
    }
    async function handleCommand(raw) {
      const text = String(raw || cmdInput.value || '').trim();
      if (!text) return;
      cmdInput.value = ''; hideMentionPop();
      appendLog('You', text, true);
      if (!desktop?.askAi) { appendLog(activePersona.name, 'Desktop IPC unavailable.'); return; }
      try {
        const res = await desktop.askAi({ prompt: text, persona: activePersona.name, editorText: editorPad.value.trim() });
        if (res.code) editorPad.value = res.code;
        if (res.imageUrl) { previewImg.src = res.imageUrl; previewImg.style.display = 'block'; }
        const reply = res.reply || 'Command executed.';
        appendLog(activePersona.name, reply);
        speak(reply);
      } catch (err) { appendLog(activePersona.name, 'Error: ' + (err?.message || err)); }
    }
    document.getElementById('runBtn').onclick = () => handleCommand();
    cmdInput.addEventListener('input', updateMentionMenu);
    cmdInput.addEventListener('click', updateMentionMenu);
    cmdInput.addEventListener('blur', () => setTimeout(hideMentionPop, 150));
    cmdInput.addEventListener('keydown', (e) => {
      if (mentionPop.classList.contains('open') && mentionMatches.length > 0) {
        if (e.key === 'ArrowDown') { e.preventDefault(); mentionActiveIdx = (mentionActiveIdx + 1) % mentionMatches.length; renderMentionMenu(); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); mentionActiveIdx = (mentionActiveIdx - 1 + mentionMatches.length) % mentionMatches.length; renderMentionMenu(); return; }
        if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); applyMentionChoice(mentionMatches[mentionActiveIdx]); return; }
        if (e.key === 'Escape') { e.preventDefault(); hideMentionPop(); return; }
      }
      if (e.key === 'Enter') handleCommand();
    });
    document.querySelectorAll('[data-quick]').forEach((btn) => btn.addEventListener('click', () => handleCommand(btn.getAttribute('data-quick'))));
    document.querySelectorAll('[data-hotkey]').forEach((btn) => btn.addEventListener('click', async () => {
      const hk = btn.getAttribute('data-hotkey');
      await desktop?.executeCommand({ action:'press_hotkey', parameter:hk });
      appendLog(activePersona.name, 'Sent hotkey ' + hk + '.');
    }));
    document.getElementById('readNotepadBtn').onclick = async () => {
      const txt = await desktop?.readActiveApp('notepad');
      editorPad.value = txt || '';
      appendLog(activePersona.name, txt ? 'Loaded active Notepad content into Editor Pad.' : 'Notepad appears empty or minimized.');
    };
    document.getElementById('writeNotepadBtn').onclick = async () => {
      const txt = editorPad.value; if (!txt.trim()) return;
      await desktop?.executeCommand({ action:'write_to_app', parameter:JSON.stringify({ app:'notepad', text:txt, replaceAll:false }) });
      appendLog(activePersona.name, 'Wrote Editor Pad content into Notepad.');
    };
    document.getElementById('replaceNotepadBtn').onclick = async () => {
      const txt = editorPad.value; if (!txt.trim()) return;
      await desktop?.executeCommand({ action:'replace_active_text', parameter:JSON.stringify({ app:'notepad', text:txt, replaceAll:true }) });
      appendLog(activePersona.name, 'Replaced active Notepad content cleanly.');
    };
    document.getElementById('fixPadBtn').onclick = () => handleCommand('Fix every syntax, type, or logic error in the code/text inside Notepad and update Notepad with the clean fixed version.');
    document.getElementById('imgBtn').onclick = async () => {
      const p = document.getElementById('imgPrompt').value.trim(); if (!p) return;
      appendLog('You', 'Generate image: ' + p, true);
      const res = await desktop?.generateImage(p);
      if (res?.imageUrl) { previewImg.src = res.imageUrl; previewImg.style.display = 'block'; appendLog(activePersona.name, 'Generated photorealistic image.'); }
      else { appendLog(activePersona.name, res?.error || 'Could not generate image right now.'); }
    };
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const micBtn = document.getElementById('micBtn');
    if (SpeechRec) {
      const rec = new SpeechRec();
      rec.onresult = (e) => { const t = e.results?.[0]?.[0]?.transcript || ''; if (t) handleCommand(t); };
      rec.onend = () => { micBtn.classList.remove('listening'); micBtn.textContent = 'Speak'; };
      rec.onerror = () => { micBtn.classList.remove('listening'); micBtn.textContent = 'Speak'; };
      micBtn.onclick = () => { try { micBtn.classList.add('listening'); micBtn.textContent = 'Listening...'; rec.start(); } catch {} };
    } else { micBtn.disabled = true; }
    let islandOnTop = false;
    let liveExecuteMode = false;
    const islandTopBtn = document.getElementById('islandTopBtn');
    const execModeBtn = document.getElementById('execModeBtn');
    islandTopBtn.onclick = async () => {
      islandOnTop = !islandOnTop;
      const res = await desktop?.toggleAlwaysOnTop?.(islandOnTop);
      islandOnTop = Boolean(res?.alwaysOnTop ?? islandOnTop);
      islandTopBtn.textContent = islandOnTop ? 'Island Top: ON' : 'Island Top: OFF';
      islandTopBtn.className = islandOnTop ? 'btn btn-primary' : 'btn';
      appendLog(activePersona.name, islandOnTop ? 'Always-on-top Island window enabled.' : 'Always-on-top disabled.');
    };
    execModeBtn.onclick = () => {
      liveExecuteMode = !liveExecuteMode;
      execModeBtn.textContent = liveExecuteMode ? 'Live Execute Mode' : 'Dry Run Mode';
      execModeBtn.className = liveExecuteMode ? 'btn btn-primary' : 'btn';
      appendLog(activePersona.name, liveExecuteMode ? 'Switched to Live Execute Mode (OS input enabled).' : 'Switched to Dry Run Mode (safe preview only).');
    };
    document.getElementById('annotateTargetBtn').onclick = async () => {
      if (liveExecuteMode) {
        await desktop?.executeCommand?.({ action:'pc_move', parameter:JSON.stringify({ x:50, y:50 }) });
        appendLog(activePersona.name, 'Live Execute: moved cursor to target (50%, 50%).');
      } else {
        appendLog(activePersona.name, 'Dry Run Preview: annotated screen target at (50%, 50%) — OS unchanged.');
      }
    };
    document.getElementById('captureScreenBtn').onclick = async () => {
      const cap = await desktop?.captureScreen?.();
      const src = cap?.imageDataUrl || (cap?.imageBase64 ? ('data:image/jpeg;base64,' + cap.imageBase64) : '');
      if (cap?.ok && src) {
        previewImg.src = src; previewImg.style.display = 'block';
        appendLog(activePersona.name, 'Captured live desktop frame via OS-native screen capture.');
      } else {
        appendLog(activePersona.name, cap?.error || 'Screen capture unavailable.');
      }
    };
    document.getElementById('stopTakeoverBtn').onclick = () => {
      liveExecuteMode = false;
      execModeBtn.textContent = 'Dry Run Mode';
      execModeBtn.className = 'btn';
      appendLog(activePersona.name, 'Takeover stopped — returned safely to Dry Run Mode.');
    };
  </script>
</body>
</html>
`;

  const buildWindowsMainCjs = (appOrigin: string) => `const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, session, shell } = require('electron');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { execFile, spawn } = require('node:child_process');

const APP_URL = process.env.AEGIS_URL || ${JSON.stringify(appOrigin)};
const ROOM_ID = process.env.AEGIS_ROOM || ${JSON.stringify(roomId)};

let mainWindow = null;
let tray = null;
let isQuitting = false;
let syncedSkills = [];
const executedCommandIds = new Set();
const recentActionTimestamps = new Map();

const WEB_SHORTCUTS = {
  youtube: 'https://www.youtube.com',
  'youtube music': 'https://music.youtube.com',
  google: 'https://www.google.com',
  gmail: 'https://mail.google.com',
  github: 'https://github.com',
  chatgpt: 'https://chatgpt.com',
  whatsapp: 'https://web.whatsapp.com',
  netflix: 'https://www.netflix.com',
  instagram: 'https://www.instagram.com',
  facebook: 'https://www.facebook.com',
  reddit: 'https://www.reddit.com',
  linkedin: 'https://www.linkedin.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  maps: 'https://maps.google.com',
  'google maps': 'https://maps.google.com',
  drive: 'https://drive.google.com',
  'google drive': 'https://drive.google.com',
  docs: 'https://docs.google.com',
};

const APP_ALIASES = {
  notepad: 'notepad.exe',
  calculator: 'calc.exe',
  calc: 'calc.exe',
  paint: 'mspaint.exe',
  mspaint: 'mspaint.exe',
  explorer: 'explorer.exe',
  'file explorer': 'explorer.exe',
  files: 'explorer.exe',
  chrome: 'chrome',
  'google chrome': 'chrome',
  edge: 'msedge',
  'microsoft edge': 'msedge',
  'vs code': 'code',
  vscode: 'code',
  code: 'code',
  terminal: 'wt',
  'windows terminal': 'wt',
  cmd: 'cmd.exe',
  'command prompt': 'cmd.exe',
  powershell: 'powershell.exe',
  word: 'winword',
  excel: 'excel',
  powerpoint: 'powerpnt',
  spotify: 'spotify',
  discord: 'discord',
  vlc: 'vlc',
  'task manager': 'taskmgr.exe',
  settings: 'ms-settings:',
};

function safeUrl(raw) {
  const trimmed = String(raw || '').trim();
  const shortcut = WEB_SHORTCUTS[trimmed.toLowerCase()];
  const candidate = shortcut || trimmed;
  const withProto = /^https?:\\/\\//i.test(candidate) ? candidate : 'https://' + candidate;
  const parsed = new URL(withProto);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Blocked non-HTTP(S) URL');
  return parsed.toString();
}

async function resolvePlayableYoutubeUrl(rawQueryOrUrl) {
  const cleaned = String(rawQueryOrUrl || '').trim();
  if (/^https?:\\/\\/(www\\.)?(youtube\\.com\\/watch|youtu\\.be\\/)/i.test(cleaned)) {
    return cleaned.includes('autoplay=') ? cleaned : (cleaned + (cleaned.includes('?') ? '&' : '?') + 'autoplay=1');
  }
  const query = cleaned
    .replace(/^(open|launch|go to)\\s+(youtube|yt)\\s+(and\\s+)?(play|search|watch)?\\s*/i, '')
    .replace(/\\b(on|in)\\s+youtube$/i, '')
    .trim();
  if (!query) return 'https://www.youtube.com';
  const searchUrl = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(query);
  try {
    const resp = await fetch(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (resp.ok) {
      const html = await resp.text();
      const match = html.match(/"videoId"\\s*:\\s*"([a-zA-Z0-9_-]{11})"/);
      if (match && match[1]) return 'https://www.youtube.com/watch?v=' + match[1] + '&autoplay=1';
    }
  } catch {}
  return searchUrl;
}

function matchRelevantDesktopSkills(promptText) {
  if (!Array.isArray(syncedSkills) || syncedSkills.length === 0) return { block: '', names: [] };
  const text = String(promptText || '');
  const mentionTokens = new Set(Array.from(text.matchAll(/@([a-zA-Z0-9._-]+)/g)).map((m) => m[1].toLowerCase()));
  const allActive = mentionTokens.has('skill') || mentionTokens.has('skills');
  const selected = syncedSkills.filter((sk) => mentionTokens.has(String(sk.slug || sk.name || '').toLowerCase()) || sk.enabled !== false);
  const prioritized = [...selected].sort((a, b) => {
    const aM = mentionTokens.has(String(a.slug || a.name || '').toLowerCase()) ? 1 : 0;
    const bM = mentionTokens.has(String(b.slug || b.name || '').toLowerCase()) ? 1 : 0;
    return bM - aM;
  }).slice(0, allActive ? 12 : 8);
  if (!prioritized.length) return { block: '', names: [] };
  const block = prioritized.map((s) => '- Skill "' + s.name + '" (@' + (s.slug || s.name) + '): ' + String(s.instructions || s.description || '').slice(0, 600)).join('\\n');
  return { block, names: prioritized.map((s) => s.name) };
}

async function runWindowsAction(cmd) {
  const { id, action, parameter = '' } = cmd || {};
  if (id) {
    if (executedCommandIds.has(id)) return { ok: true, deduplicated: true };
    executedCommandIds.add(id);
    if (executedCommandIds.size > 200) {
      const oldest = executedCommandIds.values().next().value;
      if (oldest) executedCommandIds.delete(oldest);
    }
  }
  const actionKey = String(action || '') + ':' + String(parameter || '').trim().toLowerCase();
  const now = Date.now();
  if (now - (recentActionTimestamps.get(actionKey) || 0) < 1500) {
    return { ok: true, deduplicated: true };
  }
  recentActionTimestamps.set(actionKey, now);
  try {
    if (action === 'play_youtube') {
      const targetUrl = await resolvePlayableYoutubeUrl(parameter);
      try {
        await shell.openExternal(targetUrl);
      } catch {
        spawn('cmd.exe', ['/c', 'start', '', targetUrl], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      }
      return { ok: true, action, targetUrl };
    } else if (action === 'open_url') {
      const rawParam = String(parameter || '').trim();
      const targetUrl = /\\byoutube\\b/i.test(rawParam) && /\\b(play|song|music|video|watch)\\b/i.test(rawParam)
        ? await resolvePlayableYoutubeUrl(rawParam)
        : safeUrl(rawParam);
      try {
        await shell.openExternal(targetUrl);
      } catch {
        spawn('cmd.exe', ['/c', 'start', '', targetUrl], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      }
      return { ok: true, action, targetUrl };
    } else if (action === 'launch_app') {
      const rawName = String(parameter || '').trim();
      const lower = rawName.toLowerCase();
      if (/\\byoutube\\b/i.test(lower) && /\\b(play|song|music|video|watch)\\b/i.test(lower)) {
        const targetUrl = await resolvePlayableYoutubeUrl(rawName);
        await shell.openExternal(targetUrl);
        return { ok: true, action: 'play_youtube', targetUrl };
      }
      if (WEB_SHORTCUTS[lower]) {
        const targetUrl = WEB_SHORTCUTS[lower];
        await shell.openExternal(targetUrl);
        return { ok: true, action: 'open_url', targetUrl };
      }
      const mapped = APP_ALIASES[lower];
      if (mapped === 'ms-settings:') {
        await shell.openExternal('ms-settings:');
        return { ok: true, action, app: mapped };
      }
      const safeTarget = mapped || rawName.replace(/[^a-zA-Z0-9 ._+\\-]/g, '').trim();
      if (!safeTarget) return { ok: false, error: 'Empty application name' };
      spawn('cmd.exe', ['/c', 'start', '', safeTarget], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      return { ok: true, action, app: safeTarget };
    } else if (action === 'set_volume') {
      const vol = Math.max(0, Math.min(100, Number(parameter) || 0));
      const steps = Math.round(vol / 2);
      const ps = '$w = New-Object -ComObject WScript.Shell; 1..50 | ForEach-Object { $w.SendKeys([char]174) }; ' + (vol > 0 ? '1..' + steps + ' | ForEach-Object { $w.SendKeys([char]175) }' : '');
      execFile('powershell', ['-NoProfile', '-Command', ps]);
      return { ok: true, action, volume: vol };
    } else if (action === 'media_control') {
      const op = String(parameter).toLowerCase();
      const keyCode = op.includes('next') ? 176 : op.includes('prev') ? 177 : 179;
      execFile('powershell', ['-NoProfile', '-Command', '(New-Object -ComObject WScript.Shell).SendKeys([char]' + keyCode + ')']);
      return { ok: true, action, keyCode };
    } else if (action === 'send_clipboard') {
      const p = spawn('clip');
      p.stdin.write(String(parameter));
      p.stdin.end();
      return { ok: true, action, handled: true };
    } else if (action === 'write_to_app' || action === 'type_text' || action === 'replace_active_text') {
      let payload = { text: String(parameter || ''), app: action === 'type_text' ? '' : 'notepad', replaceAll: action === 'replace_active_text', submit: false, instant: false };
      try {
        const parsed = JSON.parse(String(parameter || ''));
        if (parsed && typeof parsed === 'object' && ('text' in parsed || 'app' in parsed)) {
          payload = {
            text: String(parsed.text || ''),
            app: action === 'type_text' ? String(parsed.app || '') : String(parsed.app || 'notepad'),
            replaceAll: action === 'replace_active_text' ? true : Boolean(parsed.replaceAll),
            submit: Boolean(parsed.submit),
            instant: Boolean(parsed.instant),
          };
        }
      } catch {}
      const procMap = { notepad: 'notepad', code: 'Code', vscode: 'Code', 'vs code': 'Code', word: 'WINWORD', winword: 'WINWORD', chrome: 'chrome', edge: 'msedge', terminal: 'WindowsTerminal', cmd: 'cmd', powershell: 'powershell' };
      const appLower = String(payload.app || '').trim().toLowerCase();
      const procName = appLower && appLower !== 'active' ? (procMap[appLower] || appLower.replace(/[^a-zA-Z0-9_-]/g, '')) : '';
      const launchCmd = appLower && appLower !== 'active' ? (APP_ALIASES[appLower] || payload.app.replace(/[^a-zA-Z0-9 ._+\\-]/g, '')) : '';
      const textB64 = Buffer.from(payload.text, 'utf8').toString('base64');
      const psScript = [
        'Add-Type -AssemblyName System.Windows.Forms',
        "Add-Type -TypeDefinition @'",
        'using System;',
        'using System.Runtime.InteropServices;',
        'using System.Threading;',
        'public class AegisExeFocus { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); }',
        'public class AegisHumanTyper {',
        '  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }',
        '  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }',
        '  [StructLayout(LayoutKind.Sequential)] struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }',
        '  [StructLayout(LayoutKind.Explicit)] struct INPUT_UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public HARDWAREINPUT hi; }',
        '  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUT_UNION u; }',
        '  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);',
        '  static void SendVk(ushort vk) { INPUT[] a = new INPUT[2]; a[0].type = 1; a[0].u.ki.wVk = vk; a[1].type = 1; a[1].u.ki.wVk = vk; a[1].u.ki.dwFlags = 2; SendInput(2, a, Marshal.SizeOf(typeof(INPUT))); }',
        '  static void SendChar(char c) { INPUT[] a = new INPUT[2]; a[0].type = 1; a[0].u.ki.wScan = (ushort)c; a[0].u.ki.dwFlags = 4; a[1].type = 1; a[1].u.ki.wScan = (ushort)c; a[1].u.ki.dwFlags = 6; SendInput(2, a, Marshal.SizeOf(typeof(INPUT))); }',
        '  public static void TypeHuman(string text) { if (string.IsNullOrEmpty(text)) return; string n = text.Replace("\\\\r\\\\n", "\\\\n").Replace("\\\\r", "\\\\n"); int len = n.Length; int b = len <= 220 ? 15 : (len <= 1000 ? 7 : 3); for (int i = 0; i < len; i++) { char c = n[i]; int j = ((i * 37 + (int)c) & 7); if (c == \\'\\\\n\\') { SendVk(0x0D); Thread.Sleep(b + 28 + j); } else if (c == \\'\\\\t\\') { SendVk(0x09); Thread.Sleep(b + 8); } else { SendChar(c); int ex = (c == \\'.\\' || c == \\'!\\' || c == \\'?\\' || c == \\';\\') ? 16 : ((c == \\',\\' || c == \\' \\') ? 6 : 0); Thread.Sleep(b + j + ex); } } }',
        '}',
        "'@",
        '$raw = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("' + textB64 + '"))',
        procName ? ('$p = Get-Process -Name "' + procName + '" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if (-not $p) { Start-Process "' + launchCmd + '"; for ($i=0;$i-lt28;$i++) { Start-Sleep -Milliseconds 150; $p = Get-Process -Name "' + procName + '" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if ($p) { break } }; Start-Sleep -Milliseconds 450 }; if ($p -and $p.MainWindowHandle -ne 0) { [AegisExeFocus]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [AegisExeFocus]::SetForegroundWindow($p.MainWindowHandle) | Out-Null; Start-Sleep -Milliseconds 260 }') : '',
        'if ($raw.Length -gt 0) { ' + (payload.replaceAll ? '[System.Windows.Forms.SendKeys]::SendWait("^a"); Start-Sleep -Milliseconds 140; [System.Windows.Forms.SendKeys]::SendWait("{BACKSPACE}"); Start-Sleep -Milliseconds 100; ' : '') + (!payload.instant ? 'if ($raw.Length -le 5000) { [AegisHumanTyper]::TypeHuman($raw) } else { [System.Windows.Forms.Clipboard]::SetText($raw); Start-Sleep -Milliseconds 80; [System.Windows.Forms.SendKeys]::SendWait("^v") }' : '[System.Windows.Forms.Clipboard]::SetText($raw); Start-Sleep -Milliseconds 80; [System.Windows.Forms.SendKeys]::SendWait("^v")') + (payload.submit ? '; Start-Sleep -Milliseconds 150; [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")' : '') + ' }',
      ].filter(Boolean).join('\\n');
      await new Promise((resolve, reject) => {
        execFile('powershell', ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(psScript, 'utf16le').toString('base64')], { timeout: 120000, maxBuffer: 4 * 1024 * 1024 }, (err) => err ? reject(err) : resolve(true));
      });
      return { ok: true, action, handled: true };
    } else if (action === 'press_hotkey') {
      const op = String(parameter || '').trim().toLowerCase();
      const map = { 'ctrl+s': '^s', save: '^s', 'ctrl+a': '^a', 'ctrl+z': '^z', 'ctrl+c': '^c', 'ctrl+v': '^v', 'ctrl+n': '^n', enter: '{ENTER}', tab: '{TAB}', esc: '{ESC}' };
      if (map[op]) {
        execFile('powershell', ['-NoProfile', '-STA', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait("' + map[op] + '")']);
        return { ok: true, action, handled: true };
      }
    } else if (action === 'pc_move' || action === 'pc_click' || action === 'pc_double_click' || action === 'pc_right_click' || action === 'pc_drag' || action === 'pc_scroll') {
      let coords = { xPct: 50, yPct: 50, toXPct: 65, toYPct: 55, deltaY: -240 };
      try { coords = { ...coords, ...(JSON.parse(String(parameter || '{}')) || {}) }; } catch {}
      const ps = [
        'Add-Type -AssemblyName System.Windows.Forms',
        'Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class AegisExeMouse { [DllImport(\\"user32.dll\\")] public static extern bool SetCursorPos(int X, int Y); [DllImport(\\"user32.dll\\")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo); }"',
        '$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
        '$x = [int]($b.Left + ($b.Width * ' + (Math.max(0, Math.min(100, Number(coords.xPct) || 50)) / 100) + '))',
        '$y = [int]($b.Top + ($b.Height * ' + (Math.max(0, Math.min(100, Number(coords.yPct) || 50)) / 100) + '))',
        '[AegisExeMouse]::SetCursorPos($x, $y) | Out-Null',
        action === 'pc_click' ? '[AegisExeMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [AegisExeMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero)' : '',
        action === 'pc_double_click' ? '[AegisExeMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [AegisExeMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 70; [AegisExeMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [AegisExeMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero)' : '',
        action === 'pc_right_click' ? '[AegisExeMouse]::mouse_event(8,0,0,0,[UIntPtr]::Zero); [AegisExeMouse]::mouse_event(16,0,0,0,[UIntPtr]::Zero)' : '',
        action === 'pc_drag' ? ('$tx = [int]($b.Left + ($b.Width * ' + (Math.max(0, Math.min(100, Number(coords.toXPct) || 65)) / 100) + ')); $ty = [int]($b.Top + ($b.Height * ' + (Math.max(0, Math.min(100, Number(coords.toYPct) || 55)) / 100) + ')); [AegisExeMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 80; [AegisExeMouse]::SetCursorPos($tx, $ty) | Out-Null; Start-Sleep -Milliseconds 80; [AegisExeMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero)') : '',
        action === 'pc_scroll' ? ('[AegisExeMouse]::mouse_event(2048,0,0,' + Math.round(Number(coords.deltaY) || -240) + ',[UIntPtr]::Zero)') : '',
      ].filter(Boolean).join('; ');
      execFile('powershell', ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')]);
      return { ok: true, action, handled: true };
    }
    return { ok: true, ignored: true };
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    console.error('[AEGIS Desktop] Action error:', message);
    return { ok: false, error: message };
  }
}

function resolveWsConstructor() {
  if (typeof globalThis.WebSocket === 'function') return globalThis.WebSocket;
  try { return require('ws'); } catch { return null; }
}

function attachWsListener(ws, eventName, handler) {
  if (typeof ws.on === 'function') ws.on(eventName, handler);
  else if (typeof ws.addEventListener === 'function') ws.addEventListener(eventName, handler);
}

function readActiveWindowsText(appName, copyActive, cb) {
  const procMap = { notepad: 'notepad', code: 'Code', vscode: 'Code', 'vs code': 'Code', word: 'WINWORD', winword: 'WINWORD' };
  const lower = String(appName || '').trim().toLowerCase();
  const procName = lower && lower !== 'active' ? (procMap[lower] || lower.replace(/[^a-zA-Z0-9_-]/g, '')) : '';
  const ps = [
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class AegisExeRead { [DllImport(\\"user32.dll\\")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport(\\"user32.dll\\")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); }"',
    procName ? ('$p = Get-Process -Name "' + procName + '" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if ($p -and $p.MainWindowHandle -ne 0) { [AegisExeRead]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [AegisExeRead]::SetForegroundWindow($p.MainWindowHandle) | Out-Null; Start-Sleep -Milliseconds 180 }') : '',
    copyActive ? '[System.Windows.Forms.SendKeys]::SendWait("^a"); Start-Sleep -Milliseconds 100; [System.Windows.Forms.SendKeys]::SendWait("^c"); Start-Sleep -Milliseconds 140' : '',
    '$t=[System.Windows.Forms.Clipboard]::GetText(); Write-Output ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$t)))',
  ].filter(Boolean).join('; ');
  execFile('powershell', ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], (err, out) => {
    cb(err ? '' : Buffer.from(String(out || '').trim(), 'base64').toString('utf8'));
  });
}

const pendingAiJobs = [];
const pendingAiResolvers = new Map();
let lastWebRelayPollMs = 0;

function enqueueBrowserRelayAiJob(payload, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const id = 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const timer = setTimeout(() => { pendingAiResolvers.delete(id); resolve(null); }, timeoutMs);
    pendingAiResolvers.set(id, (result) => { clearTimeout(timer); resolve(result); });
    pendingAiJobs.push({ id, ...payload });
  });
}

async function callKeylessZImage(prompt) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) throw new Error('Empty image prompt');
  const spaces = [
    { url: 'https://mrfakename-z-image-turbo.hf.space', fn: '/generate_image', data: [cleanPrompt, 1024, 1024, 8, Math.floor(Math.random() * 1e6), true] },
    { url: 'https://tongyi-mai-z-image-turbo.hf.space', fn: '/generate', data: [cleanPrompt, '1024x1024 ( 1:1 )', 42, 8, 3, true] },
  ];
  for (const sp of spaces) {
    try {
      const r1 = await fetch(sp.url + '/gradio_api/call' + sp.fn, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: sp.data }), signal: AbortSignal.timeout(12000),
      });
      if (!r1.ok) continue;
      const d1 = await r1.json();
      if (!d1?.event_id) continue;
      const r2 = await fetch(sp.url + '/gradio_api/call' + sp.fn + '/' + d1.event_id, { signal: AbortSignal.timeout(30000) });
      const sse = await r2.text();
      const match = sse.match(/"url"\\s*:\\s*"([^"]+)"/);
      if (match && match[1]) return match[1];
    } catch {}
  }
  return 'https://image.pollinations.ai/prompt/' + encodeURIComponent(cleanPrompt) + '?width=1024&height=1024&nologo=true&model=flux';
}

async function handleDesktopAskAi({ prompt = '', persona = 'J.A.R.V.I.S.', editorText = '' }) {
  const rawPrompt = String(prompt || '').trim();
  const lower = rawPrompt.toLowerCase();
  const wantsFixOrRead = /\\b(fix|repair|debug|correct|edit|rewrite|update|check)\\b/i.test(lower) && /\\b(notepad|code|script|error|syntax|file)\\b/i.test(lower);
  const wantsNotepadWrite = /\\b(notepad|vs\\s*code|vscode|word|editor)\\b/i.test(lower) && /\\b(write|type|create|put|draft|add|make)\\b/i.test(lower);

  let notepadContent = String(editorText || '').trim();
  if ((wantsFixOrRead || /\\bnotepad\\b/i.test(lower)) && !notepadContent) {
    notepadContent = await new Promise((resolve) => readActiveWindowsText('notepad', true, (t) => resolve(String(t || '').trim())));
  }

  const ytPlayMatch = rawPrompt.match(/(?:open\\s+youtube\\s+(?:and\\s+)?play|play\\s+(.+?)\\s+(?:on|in)\\s+youtube|youtube\\s+play)\\s*(.*)$/i);
  if (ytPlayMatch) {
    const songQuery = (ytPlayMatch[1] || ytPlayMatch[2] || '').trim();
    const res = await runWindowsAction({ action: 'play_youtube', parameter: songQuery || rawPrompt });
    if (res.ok) return { reply: 'Playing "' + (songQuery || 'requested video') + '" on YouTube now.' };
  }

  if (Date.now() - lastWebRelayPollMs < 7000) {
    const combinedInput = notepadContent ? (rawPrompt + '\\n\\n[CURRENT NOTEPAD / CLIPBOARD CONTENT]:\\n' + notepadContent.slice(0, 12000)) : rawPrompt;
    const relayRes = await enqueueBrowserRelayAiJob({ input: combinedInput, persona });
    if (relayRes && (relayRes.reply || relayRes.code || relayRes.imageUrl)) return relayRes;
  }

  if (/^(open|launch|start)\\s+([a-z0-9 ._-]+)$/i.test(lower) && !wantsNotepadWrite) {
    const target = rawPrompt.replace(/^(open|launch|start)\\s+/i, '').trim();
    const res = await runWindowsAction({ action: WEB_SHORTCUTS[target.toLowerCase()] ? 'open_url' : 'launch_app', parameter: target });
    if (res.ok) return { reply: 'Opened ' + target + ' for you.' };
  }
  if (/\\bmute\\b/i.test(lower)) {
    await runWindowsAction({ action: 'set_volume', parameter: '0' });
    return { reply: 'Muted system volume.' };
  }

  const matchedSkills = matchRelevantDesktopSkills(rawPrompt);
  const skillsSection = matchedSkills.block ? ('\\n\\nApply these active agent skills:\\n' + matchedSkills.block) : '';
  const sysMsg = 'You are ' + persona + ', a senior software engineer & desktop assistant. ' +
    (wantsFixOrRead ? 'Return ONLY clean working corrected code/text without markdown fences.' :
     wantsNotepadWrite ? 'Write complete ready-to-run code/text without markdown fences or placeholders.' : 'Respond concisely.') + skillsSection;
  const usrMsg = notepadContent ? (rawPrompt + '\\n\\nCurrent Notepad content:\\n' + notepadContent) : rawPrompt;
  let aiOut = '';
  try {
    const resp = await fetch('https://text.pollinations.ai/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'system', content: sysMsg }, { role: 'user', content: usrMsg }], model: 'openai', private: true }),
      signal: AbortSignal.timeout(18000),
    });
    if (resp.ok) {
      const txt = (await resp.text()).trim();
      if (txt && !/Free limit reached:/i.test(txt)) aiOut = txt;
    }
  } catch {}
  const stripped = aiOut.replace(/^\\\`\\\`\\\`[a-zA-Z0-9]*\\r?\\n?/, '').replace(/\\r?\\n?\\\`\\\`\\\`$/, '').trim();
  if ((wantsNotepadWrite || wantsFixOrRead) && stripped) {
    await runWindowsAction({
      action: wantsFixOrRead ? 'replace_active_text' : 'write_to_app',
      parameter: JSON.stringify({ app: 'notepad', text: stripped, replaceAll: wantsFixOrRead, submit: false }),
    });
    return { reply: wantsFixOrRead ? 'Fixed errors and updated Notepad with live typing.' : 'Opened Notepad and typed the complete output smoothly.', code: stripped, matchedSkills: matchedSkills.names };
  }
  if (stripped) return { reply: stripped, code: stripped.includes('\\n') ? stripped : undefined, matchedSkills: matchedSkills.names };
  return { reply: 'Keep your AEGIS browser tab open for full cloud AI features, or use the quick Windows controls above.' };
}

function startLocalLoopbackBridge() {
  const srv = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'aegis-windows-desktop', platform: 'windows', capabilities: ['write_to_app', 'type_text', 'replace_active_text', 'play_youtube', 'press_hotkey', 'pc_move', 'pc_click', 'pc_double_click', 'pc_right_click', 'pc_drag', 'pc_scroll', 'screen_capture', 'read_active', 'clipboard', 'ai_relay', 'skills_sync'] }));
      return;
    }
    if (req.method === 'GET' && String(req.url || '').startsWith('/screen-capture')) {
      const ps = 'Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height); $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $ms=New-Object System.IO.MemoryStream; $bmp.Save($ms,[System.Drawing.Imaging.ImageFormat]::Jpeg); $g.Dispose(); $bmp.Dispose(); Write-Output ([Convert]::ToBase64String($ms.ToArray()))';
      execFile('powershell', ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { maxBuffer: 8 * 1024 * 1024, timeout: 6000 }, (err, out) => {
        const imageBase64 = err ? '' : String(out || '').trim();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: Boolean(imageBase64), imageBase64 }));
      });
      return;
    }
    if (req.method === 'GET' && req.url === '/skills') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, skills: syncedSkills }));
      return;
    }
    if (req.method === 'POST' && req.url === '/skills-sync') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 4194304) req.destroy(); });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          if (Array.isArray(parsed.skills)) syncedSkills = parsed.skills.slice(0, 120);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, count: syncedSkills.length }));
        } catch { res.writeHead(400); res.end(); }
      });
      return;
    }
    if (req.method === 'GET' && req.url === '/ai-poll') {
      lastWebRelayPollMs = Date.now();
      const job = pendingAiJobs.shift() || null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, job }));
      return;
    }
    if (req.method === 'POST' && req.url === '/ai-result') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 2097152) req.destroy(); });
      req.on('end', () => {
        try {
          const d = JSON.parse(body || '{}');
          const resolver = pendingAiResolvers.get(d.id);
          if (resolver) { pendingAiResolvers.delete(d.id); resolver(d); }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } catch { res.writeHead(400); res.end(); }
      });
      return;
    }
    if (req.method === 'GET' && req.url === '/clipboard') {
      readActiveWindowsText('', false, (text) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, text }));
      });
      return;
    }
    if (req.method === 'POST' && req.url === '/read-active') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 65536) req.destroy(); });
      req.on('end', () => {
        let appName = '';
        try { appName = String(JSON.parse(body || '{}').app || ''); } catch {}
        readActiveWindowsText(appName, true, (text) => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, text }));
        });
      });
      return;
    }
    if (req.method === 'POST' && req.url === '/command') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 1048576) req.destroy(); });
      req.on('end', () => {
        try {
          const cmd = JSON.parse(body || '{}');
          void runWindowsAction(cmd).then((result) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
          });
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false }));
        }
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  srv.on('error', () => {});
  srv.listen(47891, '127.0.0.1');
}

function startBackgroundDeviceMesh() {
  const WsCtor = resolveWsConstructor();
  if (!WsCtor) return;
  const parsed = new URL(APP_URL);
  const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  const stableId = 'win_exe_' + os.hostname().replace(/[^a-zA-Z0-9_-]/g, '_');
  const wsUrl = wsProto + '//' + parsed.host + '/ws/devices?room=' + encodeURIComponent(ROOM_ID) + '&deviceId=' + encodeURIComponent(stableId) + '&platform=windows&name=' + encodeURIComponent(os.hostname() + ' Desktop App');
  const connect = () => {
    const ws = new WsCtor(wsUrl);
    let heartbeat = null;
    attachWsListener(ws, 'open', () => {
      heartbeat = setInterval(() => {
        if (ws.readyState === 1) {
          try { ws.send(JSON.stringify({ type: 'device:update', patch: { status: 'online' } })); } catch {}
        }
      }, 25000);
    });
    attachWsListener(ws, 'message', (evOrData) => {
      try {
        const raw = evOrData && typeof evOrData === 'object' && 'data' in evOrData ? evOrData.data : evOrData;
        const msg = JSON.parse(String(raw));
        if (msg.type === 'device:command' && msg.command && (msg.command.targetPlatform === 'all' || msg.command.targetPlatform === 'windows')) {
          void runWindowsAction(msg.command);
        }
      } catch {}
    });
    const cleanupAndReconnect = () => {
      if (heartbeat) { clearInterval(heartbeat); heartbeat = null; }
      if (!isQuitting) setTimeout(connect, 5000);
    };
    attachWsListener(ws, 'close', cleanupAndReconnect);
    attachWsListener(ws, 'error', () => { try { ws.close(); } catch {} });
  };
  connect();
}

function createWindow() {
  const iconPath = path.join(__dirname, 'icon.png');
  const preloadPath = path.join(__dirname, 'preload.cjs');
  const localHtmlPath = path.join(__dirname, 'desktop-ui.html');
  mainWindow = new BrowserWindow({
    width: 1200, height: 800, minWidth: 920, minHeight: 600,
    title: 'AEGIS Voice Command', backgroundColor: '#090D16', autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  void mainWindow.loadFile(localHtmlPath);
  const isLoginUrl = (u) => /accounts\\.google\\.|__cookie_check|ServiceLogin|signin/i.test(String(u || ''));
  mainWindow.webContents.on('will-redirect', (event, url) => { if (isLoginUrl(url)) { event.preventDefault(); void mainWindow.loadFile(localHtmlPath); } });
  mainWindow.webContents.on('will-navigate', (event, url) => { if (isLoginUrl(url)) { event.preventDefault(); void mainWindow.loadFile(localHtmlPath); } });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  mainWindow.on('close', (event) => { if (!isQuitting && tray) { event.preventDefault(); mainWindow.hide(); } });
}

function createTray() {
  const iconPath = path.join(__dirname, 'icon.png');
  const image = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(image);
  tray.setToolTip('AEGIS Voice Command (Running in Background)');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open AEGIS Command', click: () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } } },
    { label: 'Always on Top', type: 'checkbox', checked: false, click: (item) => { if (mainWindow) mainWindow.setAlwaysOnTop(item.checked); } },
    { type: 'separator' },
    { label: 'Quit AEGIS', click: () => { isQuitting = true; app.quit(); } },
  ]));
  tray.on('double-click', () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (mainWindow) { if (!mainWindow.isVisible()) mainWindow.show(); mainWindow.focus(); } });
  app.whenReady().then(() => {
    ipcMain.handle('aegis:execute-command', async (_event, cmd) => runWindowsAction(cmd));
    ipcMain.handle('aegis:read-active', async (_event, appName) => new Promise((r) => readActiveWindowsText(appName || 'notepad', true, r)));
    ipcMain.handle('aegis:ask-ai', async (_event, payload) => handleDesktopAskAi(payload || {}));
    ipcMain.handle('aegis:generate-image', async (_event, prompt) => {
      try { return { ok: true, imageUrl: await callKeylessZImage(prompt) }; }
      catch (err) { return { ok: false, error: err?.message || 'Image generation failed' }; }
    });
    ipcMain.handle('aegis:bridge-status', async () => ({ webRelayActive: Date.now() - lastWebRelayPollMs < 7000 }));
    ipcMain.handle('aegis:get-skills', async () => syncedSkills);
    ipcMain.handle('aegis:toggle-always-on-top', async (_event, enabled) => {
      if (mainWindow) {
        const next = typeof enabled === 'boolean' ? enabled : !mainWindow.isAlwaysOnTop();
        mainWindow.setAlwaysOnTop(next);
        return { ok: true, alwaysOnTop: mainWindow.isAlwaysOnTop() };
      }
      return { ok: false, alwaysOnTop: false };
    });
    ipcMain.handle('aegis:capture-screen', async () => {
      const ps = 'Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height); $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $ms=New-Object System.IO.MemoryStream; $bmp.Save($ms,[System.Drawing.Imaging.ImageFormat]::Jpeg); $g.Dispose(); $bmp.Dispose(); Write-Output ([Convert]::ToBase64String($ms.ToArray()))';
      return new Promise((resolve) => {
        execFile('powershell', ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { maxBuffer: 8 * 1024 * 1024, timeout: 6000 }, (err, out) => {
          const b64 = err ? '' : String(out || '').trim();
          resolve({ ok: Boolean(b64), imageBase64: b64, imageDataUrl: b64 ? ('data:image/jpeg;base64,' + b64) : '' });
        });
      });
    });
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
      cb(['media', 'audioCapture', 'notifications', 'clipboard-sanitized-write'].includes(permission));
    });
    createWindow();
    createTray();
    startLocalLoopbackBridge();
    startBackgroundDeviceMesh();
  });
  app.on('before-quit', () => { isQuitting = true; });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin' && isQuitting) app.quit(); });
}
`;

  const buildChunkedBatWrite = (targetFile: string, base64Data: string): string[] => {
    const clean = base64Data.replace(/\s+/g, '');
    const lines: string[] = [`if exist "_aegis_b64.tmp" del /f /q "_aegis_b64.tmp"`, `type nul > "_aegis_b64.tmp"`];
    for (let i = 0; i < clean.length; i += 900) {
      lines.push(`>>"_aegis_b64.tmp" echo:${clean.slice(i, i + 900)}`);
    }
    lines.push(
      `powershell -NoProfile -Command "[IO.File]::WriteAllBytes('${targetFile}', [Convert]::FromBase64String(([IO.File]::ReadAllText('_aegis_b64.tmp') -replace '\\s','')))"`,
      `del /f /q "_aegis_b64.tmp"`
    );
    return lines;
  };

  const generateAegis256PngBase64 = async (): Promise<string> => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      let drewImage = false;
      try {
        const res = await fetch('/pwa-512x512.png');
        const ctype = res.headers.get('content-type') || '';
        if (res.ok && ctype.startsWith('image/')) {
          const blob = await res.blob();
          const bmp = await createImageBitmap(blob);
          ctx.drawImage(bmp, 0, 0, 256, 256);
          bmp.close?.();
          drewImage = true;
        }
      } catch {}
      if (!drewImage) {
        const bg = ctx.createRadialGradient(128, 128, 18, 128, 128, 128);
        bg.addColorStop(0, '#0ea5e9');
        bg.addColorStop(0.55, '#0369a1');
        bg.addColorStop(1, '#090d16');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, 256, 256);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.arc(128, 128, 86, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#e0f2fe';
        ctx.font = 'bold 74px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('A', 128, 132);
      }
    }
    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl.split(',')[1] || '';
  };

  const downloadLocalBridge = async (targetOs: 'windows' | 'unix' | 'node' | 'windows_exe') => {
    const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const nodeSource = buildNodeAgentSource(wsProtocol);
    let content = nodeSource;
    let filename = 'aegis-agent.mjs';

    if (targetOs === 'windows_exe') {
      const appOrigin = location.origin.includes('localhost') || location.origin.includes('127.0.0.1')
        ? 'https://ais-pre-u6rpjgqro47ceivlubnbl3-228952372066.asia-east1.run.app'
        : location.origin;
      const mainCjsB64 = btoa(unescape(encodeURIComponent(buildWindowsMainCjs(appOrigin))));
      const preloadCjsB64 = btoa(unescape(encodeURIComponent(buildWindowsPreloadCjs())));
      const desktopHtmlB64 = btoa(unescape(encodeURIComponent(buildWindowsDesktopHtml())));
      const iconPngB64 = await generateAegis256PngBase64();
      content = [
        '@echo off',
        'setlocal EnableExtensions',
        'title AEGIS Voice Command - Windows EXE Builder',
        'echo ========================================================',
        'echo   AEGIS Voice Command - Windows .EXE Installer Builder',
        'echo ========================================================',
        'echo.',
        'where node >nul 2>&1',
        'if errorlevel 1 goto err_node',
        'where npm >nul 2>&1',
        'if errorlevel 1 goto err_npm',
        'set "WORK_DIR=%~dp0AEGIS-Windows-App\\"',
        'if not exist "%WORK_DIR%" mkdir "%WORK_DIR%"',
        'pushd "%WORK_DIR%"',
        'echo Writing Electron app files and verified 256x256 PNG icon...',
        'if exist "icon.png" del /f /q "icon.png"',
        ...buildChunkedBatWrite('main.cjs', mainCjsB64),
        ...buildChunkedBatWrite('preload.cjs', preloadCjsB64),
        ...buildChunkedBatWrite('desktop-ui.html', desktopHtmlB64),
        ...(iconPngB64.startsWith('iVBORw0KGgo') ? buildChunkedBatWrite('icon.png', iconPngB64) : []),
        `powershell -NoProfile -Command "$validPng = $false; if (Test-Path 'icon.png') { $b = [IO.File]::ReadAllBytes('icon.png'); if ($b.Length -gt 64 -and $b[0] -eq 0x89 -and $b[1] -eq 0x50 -and $b[2] -eq 0x4E -and $b[3] -eq 0x47) { $validPng = $true } else { Remove-Item 'icon.png' -Force -ErrorAction SilentlyContinue } }; if (-not $validPng) { try { Add-Type -AssemblyName System.Drawing; $bmp = New-Object System.Drawing.Bitmap(256, 256); $g = [System.Drawing.Graphics]::FromImage($bmp); $g.Clear([System.Drawing.Color]::FromArgb(255, 11, 18, 34)); $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 56, 189, 248), 14); $g.DrawEllipse($pen, 28, 28, 200, 200); $g.Dispose(); $pen.Dispose(); $bmp.Save((Join-Path (Get-Location) 'icon.png'), [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose(); $validPng = $true } catch { Remove-Item 'icon.png' -Force -ErrorAction SilentlyContinue } }; $winCfg = @{ target = @(@{ target = 'nsis'; arch = @('x64') }, @{ target = 'portable'; arch = @('x64') }) }; if ($validPng) { $winCfg.icon = 'icon.png' }; $pkg = @{ name = 'aegis-voice-command'; productName = 'AEGIS Voice Command'; version = '1.0.0'; description = 'Cross-platform AI voice command and Windows automation assistant.'; author = 'AEGIS Systems'; main = 'main.cjs'; scripts = @{ start = 'electron .'; 'build-exe' = 'electron-builder --win nsis portable --x64' }; dependencies = @{ ws = '^8.18.0' }; devDependencies = @{ electron = '^35.0.0'; 'electron-builder' = '^25.1.8' }; build = @{ appId = 'com.aegis.voicecommand'; productName = 'AEGIS Voice Command'; forceCodeSigning = $false; npmRebuild = $false; directories = @{ output = 'dist-exe' }; files = @('main.cjs', 'preload.cjs', 'desktop-ui.html', 'package.json') + $(if ($validPng) { @('icon.png') } else { @() }); win = $winCfg; nsis = @{ oneClick = $false; allowToChangeInstallationDirectory = $true } } }; [IO.File]::WriteAllText((Join-Path (Get-Location) 'package.json'), ($pkg | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding $false))"`,
        'echo [1/3] Installing Electron and Windows packager...',
        'call npm install --foreground-scripts',
        'if errorlevel 1 goto err_install',
        'if not exist "node_modules\\electron\\dist\\electron.exe" call node "node_modules\\electron\\install.js"',
        'echo [2/3] Preparing Windows packaging cache (bypassing macOS symlink errors)...',
        'set "WINCODESIGN_CACHE=%LOCALAPPDATA%\\electron-builder\\Cache\\winCodeSign\\winCodeSign-2.6.0"',
        'if exist "%WINCODESIGN_CACHE%\\windows-10\\x64\\signtool.exe" goto after_cache',
        `powershell -NoProfile -Command "$sevenZip = Join-Path (Get-Location) 'node_modules\\7zip-bin\\win\\x64\\7za.exe'; if (Test-Path $sevenZip) { $cacheRoot = Join-Path $env:LOCALAPPDATA 'electron-builder\\Cache\\winCodeSign'; New-Item -ItemType Directory -Force -Path $cacheRoot | Out-Null; Get-ChildItem -Path $cacheRoot -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^\\d+$' } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue; $tmpZip = Join-Path $env:TEMP 'winCodeSign-2.6.0.7z'; try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/electron-userland/electron-builder-binaries/releases/download/winCodeSign-2.6.0/winCodeSign-2.6.0.7z' -OutFile $tmpZip; $dest = Join-Path $cacheRoot 'winCodeSign-2.6.0'; New-Item -ItemType Directory -Force -Path $dest | Out-Null; & $sevenZip x -y -bd $tmpZip ('-o' + $dest) '-xr!darwin*' | Out-Null } catch {} finally { Remove-Item $tmpZip -Force -ErrorAction SilentlyContinue } }"`,
        ':after_cache',
        'echo [3/3] Building Windows Setup .exe and Portable .exe...',
        'set "CSC_IDENTITY_AUTO_DISCOVERY=false"',
        'set "WIN_CSC_LINK="',
        'call npm run build-exe',
        'if not errorlevel 1 goto build_ok',
        'echo [INFO] Retrying without executable resource signing or custom icon...',
        'if exist "icon.png" del /f /q "icon.png"',
        `powershell -NoProfile -Command "$pkg = Get-Content 'package.json' -Raw | ConvertFrom-Json; $pkg.build.win | Add-Member -NotePropertyName 'signAndEditExecutable' -NotePropertyValue $false -Force; if ($pkg.build.win.PSObject.Properties['icon']) { $pkg.build.win.PSObject.Properties.Remove('icon') }; $pkg.build.files = @($pkg.build.files | Where-Object { $_ -ne 'icon.png' }); [IO.File]::WriteAllText((Join-Path (Get-Location) 'package.json'), ($pkg | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding $false))"`,
        'call npm run build-exe -- -c.win.signAndEditExecutable=false',
        'if errorlevel 1 goto err_build',
        ':build_ok',
        'echo.',
        'echo BUILD COMPLETE! Check %WORK_DIR%dist-exe\\',
        'explorer "%WORK_DIR%dist-exe"',
        'popd',
        'pause',
        'exit /b 0',
        ':err_node',
        'echo [ERROR] Install Node.js LTS from https://nodejs.org first.',
        'pause',
        'exit /b 1',
        ':err_npm',
        'echo [ERROR] npm not found in PATH.',
        'pause',
        'exit /b 1',
        ':err_install',
        'echo [ERROR] npm install failed.',
        'popd',
        'pause',
        'exit /b 1',
        ':err_build',
        'echo [ERROR] EXE build failed. Right-click this .bat file and Run as administrator, or turn ON Developer Mode in Windows Settings.',
        'popd',
        'pause',
        'exit /b 1',
      ].join('\r\n');
      filename = 'build_windows_exe.bat';
    } else if (targetOs === 'windows') {
      content = `# AEGIS Persistent Background Companion (Windows PowerShell — Zero Dependencies)
# Run: powershell -ExecutionPolicy Bypass -File .\\AEGIS-Bridge.ps1
if ([Threading.Thread]::CurrentThread.ApartmentState -ne 'STA') {
  Start-Process powershell -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-STA','-File',$PSCommandPath)
  exit
}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$room = ${JSON.stringify(roomId)}
$uri = [Uri]("${wsProtocol}//${location.host}/ws/devices?room=" + [Uri]::EscapeDataString($room) + "&platform=windows&name=" + [Uri]::EscapeDataString($env:COMPUTERNAME + " WinAgent"))
$wsh = New-Object -ComObject WScript.Shell
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class AegisPsFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}

public class AegisHumanTyper {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }
  [StructLayout(LayoutKind.Explicit)] struct INPUT_UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public HARDWAREINPUT hi; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUT_UNION u; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

  static void SendVk(ushort vk) {
    INPUT[] a = new INPUT[2];
    a[0].type = 1; a[0].u.ki.wVk = vk;
    a[1].type = 1; a[1].u.ki.wVk = vk; a[1].u.ki.dwFlags = 2;
    SendInput(2, a, Marshal.SizeOf(typeof(INPUT)));
  }
  static void SendChar(char c) {
    INPUT[] a = new INPUT[2];
    a[0].type = 1; a[0].u.ki.wScan = (ushort)c; a[0].u.ki.dwFlags = 4;
    a[1].type = 1; a[1].u.ki.wScan = (ushort)c; a[1].u.ki.dwFlags = 6;
    SendInput(2, a, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void TypeHuman(string text) {
    if (string.IsNullOrEmpty(text)) return;
    string n = text.Replace("\\r\\n", "\\n").Replace("\\r", "\\n");
    int len = n.Length;
    int b = len <= 220 ? 15 : (len <= 1000 ? 7 : 3);
    for (int i = 0; i < len; i++) {
      char c = n[i];
      int j = ((i * 37 + (int)c) & 7);
      if (c == '\\n') { SendVk(0x0D); Thread.Sleep(b + 28 + j); }
      else if (c == '\\t') { SendVk(0x09); Thread.Sleep(b + 8); }
      else {
        SendChar(c);
        int ex = (c == '.' || c == '!' || c == '?' || c == ';') ? 16 : ((c == ',' || c == ' ') ? 6 : 0);
        Thread.Sleep(b + j + ex);
      }
    }
  }
}
"@

$script:WebShortcuts = @{
  "youtube"="https://www.youtube.com"; "youtube music"="https://music.youtube.com"; "google"="https://www.google.com";
  "gmail"="https://mail.google.com"; "github"="https://github.com"; "chatgpt"="https://chatgpt.com";
  "whatsapp"="https://web.whatsapp.com"; "netflix"="https://www.netflix.com"; "instagram"="https://www.instagram.com";
  "reddit"="https://www.reddit.com"; "maps"="https://maps.google.com"
}
$script:AppAliases = @{
  "notepad"="notepad.exe"; "calculator"="calc.exe"; "calc"="calc.exe"; "paint"="mspaint.exe"; "explorer"="explorer.exe";
  "chrome"="chrome"; "google chrome"="chrome"; "edge"="msedge"; "microsoft edge"="msedge"; "vs code"="code";
  "vscode"="code"; "code"="code"; "terminal"="wt"; "cmd"="cmd.exe"; "powershell"="powershell.exe"; "word"="winword"
}
$script:ProcAliases = @{
  "notepad"="notepad"; "notepad.exe"="notepad"; "code"="Code"; "vscode"="Code"; "vs code"="Code";
  "word"="WINWORD"; "winword"="WINWORD"; "chrome"="chrome"; "edge"="msedge"; "terminal"="WindowsTerminal"; "cmd"="cmd"; "powershell"="powershell"
}
$script:SyncedSkills = @()
$script:RecentActions = @{}

function Resolve-YoutubePlayUrl([string]$raw) {
  $cleaned = $raw.Trim()
  if ($cleaned -match '^https?://(www\\.)?(youtube\\.com/watch|youtu\\.be/)') {
    if ($cleaned -match 'autoplay=') { return $cleaned }
    $sep = if ($cleaned.Contains('?')) { '&' } else { '?' }
    return "$cleaned$sep" + "autoplay=1"
  }
  $q = $cleaned -replace '^(open|launch|go to)\\s+(youtube|yt)\\s+(and\\s+)?(play|search|watch)?\\s*','' -replace '\\b(on|in)\\s+youtube$',''
  $q = $q.Trim()
  if (-not $q) { return "https://www.youtube.com" }
  $searchUrl = "https://www.youtube.com/results?search_query=" + [Uri]::EscapeDataString($q)
  try {
    $resp = Invoke-WebRequest -UseBasicParsing -Uri $searchUrl -Headers @{ "User-Agent"="Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36" } -TimeoutSec 7
    if ($resp.Content -match '"videoId"\\s*:\\s*"([a-zA-Z0-9_-]{11})"') {
      return "https://www.youtube.com/watch?v=$($matches[1])&autoplay=1"
    }
  } catch {}
  return $searchUrl
}

function Read-AegisActiveText([string]$appName, [bool]$copyActive) {
  $lower = $appName.Trim().ToLower()
  $procName = if ($lower -and $lower -ne "active") { if ($script:ProcAliases.ContainsKey($lower)) { $script:ProcAliases[$lower] } else { $lower -replace '\\.exe$','' } } else { "" }
  if ($procName) {
    $p = Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if ($p -and $p.MainWindowHandle -ne 0) {
      [AegisPsFocus]::ShowWindow($p.MainWindowHandle, 9) | Out-Null
      [AegisPsFocus]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
      Start-Sleep -Milliseconds 180
    }
  }
  if ($copyActive) {
    [System.Windows.Forms.SendKeys]::SendWait("^a")
    Start-Sleep -Milliseconds 100
    [System.Windows.Forms.SendKeys]::SendWait("^c")
    Start-Sleep -Milliseconds 140
  }
  return [string]([System.Windows.Forms.Clipboard]::GetText())
}

function Invoke-AegisAction([string]$act, [string]$prm) {
  $key = ($act + ":" + $prm.Trim().ToLower())
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  if ($script:RecentActions.ContainsKey($key) -and ($now - $script:RecentActions[$key]) -lt 1500) {
    return @{ ok = $true; deduplicated = $true }
  }
  $script:RecentActions[$key] = $now
  Write-Host "[AEGIS] Exec: $act"
  if ($act -eq "play_youtube") {
    $u = Resolve-YoutubePlayUrl $prm
    Start-Process $u
    return @{ ok = $true; action = $act; targetUrl = $u }
  } elseif ($act -eq "open_url") {
    $u = if ($prm -match '\\byoutube\\b' -and $prm -match '\\b(play|song|music|video|watch)\\b') { Resolve-YoutubePlayUrl $prm } elseif ($script:WebShortcuts.ContainsKey($prm.Trim().ToLower())) { $script:WebShortcuts[$prm.Trim().ToLower()] } else { $prm.Trim() }
    if ($u -notmatch '^https?://') { $u = "https://$u" }
    Start-Process $u
    return @{ ok = $true; action = $act; targetUrl = $u }
  } elseif ($act -eq "launch_app" -and $prm) {
    $low = $prm.Trim().ToLower()
    if ($low -match '\\byoutube\\b' -and $low -match '\\b(play|song|music|video|watch)\\b') {
      $u = Resolve-YoutubePlayUrl $prm; Start-Process $u; return @{ ok = $true; action = "play_youtube"; targetUrl = $u }
    }
    if ($script:WebShortcuts.ContainsKey($low)) { Start-Process $script:WebShortcuts[$low]; return @{ ok = $true; action = "open_url" } }
    $target = if ($script:AppAliases.ContainsKey($low)) { $script:AppAliases[$low] } else { $prm.Trim() }
    Start-Process $target
    return @{ ok = $true; action = $act; app = $target }
  } elseif ($act -eq "send_clipboard") {
    [System.Windows.Forms.Clipboard]::SetText($prm)
    return @{ ok = $true; action = $act }
  } elseif ($act -eq "write_to_app" -or $act -eq "type_text" -or $act -eq "replace_active_text") {
    $txt = $prm; $appTarget = if ($act -eq "type_text") { "" } else { "notepad" }; $rep = ($act -eq "replace_active_text"); $sub = $false; $instant = $false
    try {
      $obj = $prm | ConvertFrom-Json
      if ($null -ne $obj.text) { $txt = [string]$obj.text }
      if ($null -ne $obj.app) { $appTarget = [string]$obj.app }
      if ($null -ne $obj.replaceAll) { $rep = [bool]$obj.replaceAll }
      if ($null -ne $obj.submit) { $sub = [bool]$obj.submit }
      if ($null -ne $obj.instant) { $instant = [bool]$obj.instant }
    } catch {}
    if ($appTarget -and $appTarget -ne "active") {
      $lowApp = $appTarget.Trim().ToLower()
      $launchApp = if ($script:AppAliases.ContainsKey($lowApp)) { $script:AppAliases[$lowApp] } else { $appTarget }
      $procName = if ($script:ProcAliases.ContainsKey($lowApp)) { $script:ProcAliases[$lowApp] } else { $launchApp -replace '\\.exe$','' }
      $p = Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
      if (-not $p) {
        Start-Process $launchApp
        for ($i=0;$i-lt28;$i++) { Start-Sleep -Milliseconds 150; $p = Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if ($p) { break } }
        Start-Sleep -Milliseconds 450
      }
      if ($p -and $p.MainWindowHandle -ne 0) { [AegisPsFocus]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [AegisPsFocus]::SetForegroundWindow($p.MainWindowHandle) | Out-Null; Start-Sleep -Milliseconds 260 }
    }
    if ($txt.Length -gt 0) {
      if ($rep) { [System.Windows.Forms.SendKeys]::SendWait("^a"); Start-Sleep -Milliseconds 140; [System.Windows.Forms.SendKeys]::SendWait("{BACKSPACE}"); Start-Sleep -Milliseconds 100 }
      if (-not $instant -and $txt.Length -le 5000) {
        [AegisHumanTyper]::TypeHuman($txt)
      } else {
        [System.Windows.Forms.Clipboard]::SetText($txt); Start-Sleep -Milliseconds 80; [System.Windows.Forms.SendKeys]::SendWait("^v")
      }
      if ($sub) { Start-Sleep -Milliseconds 150; [System.Windows.Forms.SendKeys]::SendWait("{ENTER}") }
    }
    return @{ ok = $true; action = $act; handled = $true }
  } elseif ($act -eq "press_hotkey") {
    $k = switch ($prm.ToLower()) { "ctrl+s" { "^s" } "save" { "^s" } "ctrl+a" { "^a" } "ctrl+z" { "^z" } "ctrl+c" { "^c" } "ctrl+v" { "^v" } "enter" { "{ENTER}" } "tab" { "{TAB}" } default { "" } }
    if ($k) { [System.Windows.Forms.SendKeys]::SendWait($k) }
    return @{ ok = $true; action = $act }
  } elseif ($act -eq "media_control") {
    $code = if ($prm -match "next") { 176 } elseif ($prm -match "prev") { 177 } else { 179 }
    $wsh.SendKeys([char]$code)
    return @{ ok = $true; action = $act }
  } elseif ($act -eq "set_volume") {
    $vol = [Math]::Max(0, [Math]::Min(100, [int]$prm))
    1..50 | ForEach-Object { $wsh.SendKeys([char]174) }
    if ($vol -gt 0) { 1..([Math]::Round($vol / 2)) | ForEach-Object { $wsh.SendKeys([char]175) } }
    return @{ ok = $true; action = $act; volume = $vol }
  } elseif ($act -in @("pc_move","pc_click","pc_double_click","pc_right_click","pc_drag","pc_scroll")) {
    $c = @{ xPct=50; yPct=50; toXPct=65; toYPct=55; deltaY=-240 }
    try { $o = $prm | ConvertFrom-Json; if ($null -ne $o.xPct) { $c.xPct=[double]$o.xPct }; if ($null -ne $o.yPct) { $c.yPct=[double]$o.yPct }; if ($null -ne $o.toXPct) { $c.toXPct=[double]$o.toXPct }; if ($null -ne $o.toYPct) { $c.toYPct=[double]$o.toYPct }; if ($null -ne $o.deltaY) { $c.deltaY=[int]$o.deltaY } } catch {}
    if (-not ("AegisPsMouse" -as [type])) {
      Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class AegisPsMouse { [DllImport(\\"user32.dll\\")] public static extern bool SetCursorPos(int X, int Y); [DllImport(\\"user32.dll\\")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo); }"
    }
    $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $px = [int]($b.Left + ($b.Width * ([Math]::Max(0, [Math]::Min(100, $c.xPct)) / 100)))
    $py = [int]($b.Top + ($b.Height * ([Math]::Max(0, [Math]::Min(100, $c.yPct)) / 100)))
    [AegisPsMouse]::SetCursorPos($px, $py) | Out-Null
    if ($act -eq "pc_click") { [AegisPsMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [AegisPsMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero) }
    elseif ($act -eq "pc_double_click") { [AegisPsMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [AegisPsMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 70; [AegisPsMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [AegisPsMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero) }
    elseif ($act -eq "pc_right_click") { [AegisPsMouse]::mouse_event(8,0,0,0,[UIntPtr]::Zero); [AegisPsMouse]::mouse_event(16,0,0,0,[UIntPtr]::Zero) }
    elseif ($act -eq "pc_drag") {
      $tx = [int]($b.Left + ($b.Width * ([Math]::Max(0, [Math]::Min(100, $c.toXPct)) / 100)))
      $ty = [int]($b.Top + ($b.Height * ([Math]::Max(0, [Math]::Min(100, $c.toYPct)) / 100)))
      [AegisPsMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 80; [AegisPsMouse]::SetCursorPos($tx, $ty) | Out-Null; Start-Sleep -Milliseconds 80; [AegisPsMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
    } elseif ($act -eq "pc_scroll") {
      [AegisPsMouse]::mouse_event(2048,0,0,$c.deltaY,[UIntPtr]::Zero)
    }
    return @{ ok = $true; action = $act; handled = $true }
  }
  return @{ ok = $true; ignored = $true }
}

$listener = New-Object System.Net.Sockets.TcpListener([Net.IPAddress]::Loopback, 47891)
$loopbackActive = $false
try {
  $listener.Start()
  $loopbackActive = $true
  Write-Host "[AEGIS] Localhost OS loopback bridge listening on http://127.0.0.1:47891"
} catch {
  Write-Warning "[AEGIS] Loopback port 47891 already bound by another AEGIS process; continuing in WebSocket mesh mode."
}

function Send-HttpResponse($stream, [int]$code, [string]$statusText, [string]$bodyJson) {
  $bytes = [Text.Encoding]::UTF8.GetBytes($bodyJson)
  $crlf = "\`r\`n"
  $hdr = "HTTP/1.1 $code $statusText$crlf" +
    "Access-Control-Allow-Origin: *$crlf" +
    "Access-Control-Allow-Methods: GET, POST, OPTIONS$crlf" +
    "Access-Control-Allow-Headers: Content-Type$crlf" +
    "Access-Control-Allow-Private-Network: true$crlf" +
    "Content-Type: application/json; charset=utf-8$crlf" +
    "Content-Length: $($bytes.Length)$crlf" +
    "Connection: close$crlf$crlf"
  $hBytes = [Text.Encoding]::ASCII.GetBytes($hdr)
  $stream.Write($hBytes, 0, $hBytes.Length)
  if ($bytes.Length -gt 0) { $stream.Write($bytes, 0, $bytes.Length) }
}

function Step-LoopbackRequests {
  if (-not $loopbackActive) { return }
  while ($listener.Pending()) {
    $client = $listener.AcceptTcpClient()
    try {
      $client.ReceiveTimeout = 2000
      $stream = $client.GetStream()
      $buf = New-Object byte[] 65536
      $ms = New-Object System.IO.MemoryStream
      for ($w = 0; $w -lt 20 -and -not $stream.DataAvailable; $w++) { Start-Sleep -Milliseconds 5 }
      while ($stream.DataAvailable) {
        $n = $stream.Read($buf, 0, $buf.Length)
        if ($n -le 0) { break }
        $ms.Write($buf, 0, $n)
      }
      $rawReq = [Text.Encoding]::UTF8.GetString($ms.ToArray())
      $ms.Dispose()
      $sepIdx = $rawReq.IndexOf("\`r\`n\`r\`n")
      if ($sepIdx -lt 0) { continue }
      $head = $rawReq.Substring(0, $sepIdx)
      $body = $rawReq.Substring($sepIdx + 4)
      if ($head -match 'Content-Length:\\s*(\\d+)') {
        $expected = [int]$matches[1]
        while ([Text.Encoding]::UTF8.GetByteCount($body) -lt $expected) {
          $n = $stream.Read($buf, 0, $buf.Length)
          if ($n -le 0) { break }
          $body += [Text.Encoding]::UTF8.GetString($buf, 0, $n)
        }
      }
      $firstLine = ($head -split "\\r?\\n")[0]
      $parts = $firstLine -split " "
      $method = $parts[0]
      $path = if ($parts.Length -gt 1) { $parts[1] } else { "/" }
      if ($method -eq "OPTIONS") {
        Send-HttpResponse $stream 204 "No Content" ""
      } elseif ($method -eq "GET" -and $path -eq "/health") {
        $respJson = (@{ ok=$true; service="aegis-ps-bridge"; platform="windows"; capabilities=@("write_to_app","type_text","replace_active_text","play_youtube","press_hotkey","pc_move","pc_click","pc_double_click","pc_right_click","pc_drag","pc_scroll","screen_capture","read_active","clipboard","skills_sync") } | ConvertTo-Json -Compress)
        Send-HttpResponse $stream 200 "OK" $respJson
      } elseif ($method -eq "GET" -and $path.StartsWith("/screen-capture")) {
        Add-Type -AssemblyName System.Drawing
        $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height); $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $ms=New-Object System.IO.MemoryStream; $bmp.Save($ms,[System.Drawing.Imaging.ImageFormat]::Jpeg); $g.Dispose(); $bmp.Dispose()
        $b64 = [Convert]::ToBase64String($ms.ToArray())
        Send-HttpResponse $stream 200 "OK" (@{ ok=$true; imageBase64=$b64 } | ConvertTo-Json -Compress)
      } elseif ($method -eq "GET" -and $path -eq "/skills") {
        Send-HttpResponse $stream 200 "OK" (@{ ok=$true; skills=$script:SyncedSkills } | ConvertTo-Json -Depth 6 -Compress)
      } elseif ($method -eq "POST" -and $path -eq "/skills-sync") {
        try {
          $p = $body | ConvertFrom-Json
          if ($null -ne $p.skills) { $script:SyncedSkills = @($p.skills) }
          Send-HttpResponse $stream 200 "OK" (@{ ok=$true; count=$script:SyncedSkills.Count } | ConvertTo-Json -Compress)
        } catch { Send-HttpResponse $stream 400 "Bad Request" '{"ok":false}' }
      } elseif ($method -eq "GET" -and $path -eq "/clipboard") {
        $txt = Read-AegisActiveText "" $false
        Send-HttpResponse $stream 200 "OK" (@{ ok=$true; text=$txt } | ConvertTo-Json -Compress)
      } elseif ($method -eq "POST" -and $path -eq "/read-active") {
        $appName = ""; try { $appName = [string](($body | ConvertFrom-Json).app) } catch {}
        $txt = Read-AegisActiveText $appName $true
        Send-HttpResponse $stream 200 "OK" (@{ ok=$true; text=$txt } | ConvertTo-Json -Compress)
      } elseif ($method -eq "POST" -and $path -eq "/command") {
        try {
          $cmdObj = $body | ConvertFrom-Json
          $res = Invoke-AegisAction ([string]$cmdObj.action) ([string]$cmdObj.parameter)
          Send-HttpResponse $stream 200 "OK" ($res | ConvertTo-Json -Compress)
        } catch { Send-HttpResponse $stream 400 "Bad Request" '{"ok":false}' }
      } else {
        Send-HttpResponse $stream 404 "Not Found" '{"ok":false}'
      }
    } catch {} finally { try { $client.Close() } catch {} }
  }
}

while ($true) {
  $ws = New-Object System.Net.WebSockets.ClientWebSocket
  try {
    Write-Host "[AEGIS] Connecting to $uri ..."
    $ws.ConnectAsync($uri, [Threading.CancellationToken]::None).Wait()
    Write-Host "[AEGIS] Connected! Listening for voice commands, human typing & YouTube playback."
    $buf = New-Object byte[] 65536
    $frameStream = New-Object System.IO.MemoryStream
    $seg = New-Object ArraySegment[byte] -ArgumentList @(,$buf)
    $recvTask = $ws.ReceiveAsync($seg, [Threading.CancellationToken]::None)
    while ($ws.State -eq [System.Net.WebSockets.WebSocketState]::Open) {
      Step-LoopbackRequests
      if ($recvTask.IsCompleted) {
        $res = $recvTask.GetAwaiter().GetResult()
        if ($res.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) { break }
        if ($res.Count -gt 0) { $frameStream.Write($buf, 0, $res.Count) }
        if ($res.EndOfMessage) {
          $rawMsg = [Text.Encoding]::UTF8.GetString($frameStream.ToArray())
          $frameStream.SetLength(0)
          try {
            $json = $rawMsg | ConvertFrom-Json
            if ($json.type -eq "device:command" -and ($json.command.targetPlatform -eq "all" -or $json.command.targetPlatform -eq "windows")) {
              Invoke-AegisAction ([string]$json.command.action) ([string]$json.command.parameter) | Out-Null
            }
          } catch {}
        }
        $recvTask = $ws.ReceiveAsync($seg, [Threading.CancellationToken]::None)
      } else {
        Start-Sleep -Milliseconds 50
      }
    }
    $frameStream.Dispose()
  } catch {
    Write-Warning "[AEGIS] Reconnecting in 3s: $($_.Exception.Message)"
  } finally {
    $ws.Dispose()
  }
  $waitStart = Get-Date
  while (((Get-Date) - $waitStart).TotalSeconds -lt 3) {
    Step-LoopbackRequests
    Start-Sleep -Milliseconds 80
  }
}
`;
      filename = 'AEGIS-Bridge.ps1';
    } else if (targetOs === 'unix') {
      const b64Agent = btoa(unescape(encodeURIComponent(nodeSource)));
      content = `#!/usr/bin/env bash
# AEGIS Persistent Background Companion (macOS / Linux)
# Run: bash AEGIS-Bridge.sh
if ! command -v node >/dev/null 2>&1; then
  echo "Please install Node.js 22+ (https://nodejs.org) to run the AEGIS background WebSocket agent."
  exit 1
fi
TMP_AGENT="$(mktemp /tmp/aegis-agent.XXXXXX.mjs)"
trap 'rm -f "$TMP_AGENT"' EXIT
echo "${b64Agent}" | base64 -d > "$TMP_AGENT" 2>/dev/null || echo "${b64Agent}" | base64 -D > "$TMP_AGENT"
node "$TMP_AGENT"
`;
      filename = 'AEGIS-Bridge.sh';
    }

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <PersonaVoiceBar
        personas={personas}
        activePersona={activePersona}
        onSelectPersona={onSelectPersona}
        languageCode={activeLanguageCode}
        placeholder={`Speak or type device automation command for ${activePersona.name} (e.g. "Mute all devices" or "Draft safe battery script")...`}
        autoSpeak={autoSpeak}
        onToggleAutoSpeak={() => setAutoSpeak((v) => !v)}
        isSpeaking={isSpeaking}
        isBusy={isVoiceBusy}
        lastSpokenStatus={voiceReplyStatus}
        onVoiceCommand={handleVoiceCommand}
      />

      {/* Dynamic Island & PC Control Studio */}
      <PcControlPanel
        activePersona={activePersona}
        island={island}
        onUpdateIsland={onUpdateIsland}
        pcConfig={pcConfig}
        onUpdatePcConfig={onUpdatePcConfig}
        onExecutePcAction={onExecutePcAction}
        onStopTakeover={onStopTakeover}
        onClearOverlay={onClearOverlay}
        actionLog={pcActionLog}
        loopbackConnected={loopbackStatus.connected}
      />

      {/* Multi-Device Pairing Bus */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">Cross-Platform Device Mesh</h2>
            <p className="text-xs text-slate-400">
              Open the pairing link on Windows, macOS, Android, or iOS to control devices from one voice console
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={roomInput}
              onChange={(e) => setRoomInput(e.target.value)}
              className="w-36 rounded-lg border border-slate-700 bg-[#090D16] px-3 py-1.5 text-xs font-mono text-slate-100 focus:border-sky-500 focus:outline-none"
              aria-label="Device pairing room code"
            />
            <button
              type="button"
              onClick={() => onChangeRoomId(roomInput.trim() || 'default')}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
            >
              Join Room
            </button>
            <button
              type="button"
              onClick={copyPairingLink}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 cursor-pointer"
            >
              {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedLink ? 'Copied Link' : 'Copy Pairing URL'}
            </button>
          </div>
        </div>

        {/* Mesh Control Permission Banner */}
        <div className="mt-4 rounded-xl border border-slate-800 bg-[#090D16] p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              <Shield className="h-4 w-4 text-sky-400" />
              <span>Device Mesh Control Permission (This Device &amp; Paired Nodes)</span>
            </div>
            <p className="text-xs text-slate-400">
              {deviceControlMode === 'full'
                ? 'Full Control granted: All 5 AI agents can open sites, launch desktop software, control system volume/media, and sync clipboard remotely.'
                : deviceControlMode === 'standard'
                  ? 'Standard permission: AI can open websites and sync clipboard; OS app launch and system volume are restricted.'
                  : 'Locked (Read-Only): Remote device execution is paused on this device until you unlock or grant Full Control.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'full', label: 'Grant Full Control', icon: Unlock },
                { id: 'standard', label: 'Standard', icon: ShieldCheck },
                { id: 'locked', label: 'Locked', icon: Lock },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = deviceControlMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeDeviceControlMode(opt.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? opt.id === 'full'
                        ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                        : opt.id === 'standard'
                          ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                          : 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                      : 'border-slate-700 bg-[#111827] text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Localhost OS Control Diagnostics */}
        <div
          className={`mt-3 rounded-xl border p-4 flex flex-wrap items-center justify-between gap-4 ${
            loopbackStatus.connected
              ? 'border-emerald-500/40 bg-emerald-950/20'
              : 'border-amber-500/40 bg-amber-950/20'
          }`}
        >
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              <span
                className={`h-2 w-2 rounded-full ${
                  loopbackStatus.connected ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400'
                }`}
              />
              <span>
                {loopbackStatus.connected
                  ? `Native OS Control Connected (${loopbackStatus.service || '127.0.0.1:47891'})`
                  : 'Browser Tab Only — Local OS Bridge Not Running on 127.0.0.1:47891'}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              {loopbackStatus.connected
                ? 'Your PC can launch desktop software, type with human-like animation in Notepad, auto-play YouTube videos, and sync active skills.'
                : 'A web browser tab alone cannot type in Notepad or launch Windows software. Run AEGIS Desktop (.exe), AEGIS-Bridge.ps1, or aegis-agent.mjs on your PC so 127.0.0.1:47891 answers.'}
            </p>
            {loopbackTestMsg && <p className="text-xs text-sky-300 pt-1">{loopbackTestMsg}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void checkLoopbackBridge()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090D16] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh Bridge
            </button>
            <button
              type="button"
              disabled={isTestingLoopback}
              onClick={() => void handleTestNotepadTyping()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50 cursor-pointer"
            >
              <Keyboard className="h-3.5 w-3.5" />
              {isTestingLoopback ? 'Typing...' : 'Test Notepad Typing'}
            </button>
          </div>
        </div>

        {/* Connected Devices Table */}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                <th className="py-2.5 pr-4">Device</th>
                <th className="py-2.5 pr-4">Platform</th>
                <th className="py-2.5 pr-4">Permission</th>
                <th className="py-2.5 pr-4">State</th>
                <th className="py-2.5 pr-4">Volume</th>
                <th className="py-2.5 text-right">Quick Dispatch</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {devices.map((dev) => {
                const perm: DeviceControlPermission = dev.controlPermission || 'full';
                const hasNativeOs =
                  dev.id.startsWith('win_exe_') ||
                  /WinAgent|Background Agent|Desktop App/i.test(dev.name) ||
                  (Boolean(dev.isCurrentSession) && loopbackStatus.connected);
                return (
                  <tr key={dev.id} className="hover:bg-slate-900/50">
                    <td className="py-3 pr-4 font-medium text-slate-100">
                      <div className="flex items-center gap-2.5">
                        {dev.platform === 'android' || dev.platform === 'ios' ? (
                          <Smartphone className="h-4 w-4 text-sky-400" />
                        ) : (
                          <Laptop className="h-4 w-4 text-sky-400" />
                        )}
                        <span>{dev.name}</span>
                        {dev.isCurrentSession && <span className="text-xs text-slate-400">(This Session)</span>}
                      </div>
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-300 uppercase">{dev.platform}</td>
                    <td className="py-3 pr-4">
                      <select
                        value={perm}
                        onChange={(e) => onSetDevicePermission(dev.id, e.target.value as DeviceControlPermission)}
                        aria-label={`Control permission for ${dev.name}`}
                        className={`rounded-md border px-2 py-1 text-xs font-medium focus:outline-none cursor-pointer ${
                          perm === 'full'
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                            : perm === 'standard'
                              ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                              : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                        }`}
                      >
                        <option value="full" className="bg-[#090D16] text-slate-100">
                          Full Control
                        </option>
                        <option value="standard" className="bg-[#090D16] text-slate-100">
                          Standard
                        </option>
                        <option value="locked" className="bg-[#090D16] text-slate-100">
                          Locked
                        </option>
                      </select>
                    </td>
                    <td className="py-3 pr-4 text-xs">
                      {hasNativeOs ? (
                        <span className="text-emerald-400 font-medium">Online · Native OS</span>
                      ) : (
                        <span className="text-amber-300">Online · Browser Tab</span>
                      )}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-300 tabular-nums">
                      {dev.volume ?? 70}%
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onDispatchDeviceCommand(dev.platform, 'toggle_focus', 'on');
                            void speakResponse(`Focus mode enabled on ${dev.name}.`, activePersona);
                          }}
                          className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
                        >
                          Focus On
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onDispatchDeviceCommand(dev.platform, 'set_volume', '0');
                            void speakResponse(`${dev.name} audio muted.`, activePersona);
                          }}
                          className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
                        >
                          Mute
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Native Companion Script Downloads */}
        <div className="mt-4 pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-400 max-w-xl">
            <span className="font-semibold text-slate-200">Background OS Companion Agent:</span> Run locally to let Always-Listen voice commands open any website, launch desktop apps &amp; software, control media, and sync clipboard in the background.
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => downloadLocalBridge('windows_exe')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Windows .exe Builder (.bat)
            </button>
            <button
              type="button"
              onClick={() => downloadLocalBridge('node')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 border border-sky-500/40 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Universal Agent (aegis-agent.mjs)
            </button>
            <button
              type="button"
              onClick={() => downloadLocalBridge('windows')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090D16] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Windows Bridge (.ps1)
            </button>
            <button
              type="button"
              onClick={() => downloadLocalBridge('unix')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090D16] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              macOS / Linux Bridge (.sh)
            </button>
          </div>
        </div>
      </section>

      {/* Multi-Device Automation Workflows */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Workflow className="h-4 w-4 text-sky-400" />
            <h3 className="text-base font-semibold text-slate-100">Multi-Device Workflows</h3>
          </div>

          <div className="space-y-2.5">
            {workflows.map((wf) => (
              <div
                key={wf.id}
                className="flex items-center justify-between gap-4 rounded-lg border border-slate-800 bg-[#090D16] p-3.5"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-100">{wf.name}</div>
                  <div className="mt-0.5 text-xs text-slate-400">
                    Trigger: &ldquo;{wf.triggerPhrase}&rdquo; · {wf.steps.length} step(s)
                    {wf.lastRun ? ` · Last run ${wf.lastRun}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onRunWorkflow(wf);
                    void speakResponse(`Running workflow ${wf.name} across ${wf.steps.length} steps.`, activePersona);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 border border-sky-500/40 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" />
                  Run Workflow
                </button>
              </div>
            ))}
          </div>

          <form onSubmit={handleCreateWorkflow} className="pt-3 border-t border-slate-800 space-y-2.5">
            <div className="text-xs font-medium text-slate-300">Add Cross-Platform Workflow</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={wfName}
                onChange={(e) => setWfName(e.target.value)}
                placeholder="Workflow name (e.g. Deep Work)"
                className="rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
              <input
                type="text"
                value={wfTrigger}
                onChange={(e) => setWfTrigger(e.target.value)}
                placeholder="Voice trigger phrase"
                className="rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select
                value={wfPlatform}
                onChange={(e) => setWfPlatform(e.target.value as DevicePlatform | 'all')}
                className="rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="all">All Devices</option>
                <option value="windows">Windows PC</option>
                <option value="macos">macOS</option>
                <option value="android">Android</option>
                <option value="ios">iOS</option>
              </select>
              <select
                value={wfAction}
                onChange={(e) => setWfAction(e.target.value)}
                className="rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="toggle_focus">Toggle Focus</option>
                <option value="set_volume">Set Volume</option>
                <option value="open_url">Open URL</option>
                <option value="send_clipboard">Sync Clipboard</option>
              </select>
              <input
                type="text"
                value={wfParam}
                onChange={(e) => setWfParam(e.target.value)}
                placeholder="Parameter"
                className="rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-2 text-xs text-slate-100"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Save Workflow
            </button>
          </form>
        </section>

        {/* Safe Local Script Studio & Static Safety Inspector */}
        <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-sky-400" />
            <h3 className="text-base font-semibold text-slate-100">Safe Local Script Sandbox</h3>
          </div>

          <form onSubmit={handleGenerateSafeScript} className="space-y-2.5">
            <div className="flex gap-2">
              <select
                value={scriptPlatform}
                onChange={(e) => setScriptPlatform(e.target.value as DevicePlatform)}
                className="rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="macos">macOS</option>
                <option value="windows">Windows PC</option>
                <option value="linux">Linux</option>
                <option value="android">Android (ADB)</option>
              </select>
              <select
                value={scriptShell}
                onChange={(e) => setScriptShell(e.target.value as SafeScript['shell'])}
                className="rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="bash">Bash</option>
                <option value="powershell">PowerShell</option>
                <option value="applescript">AppleScript</option>
                <option value="adb">ADB</option>
              </select>
            </div>
            <div className="flex gap-2">
              <SkillMentionField
                value={scriptPrompt}
                onChangeValue={setScriptPrompt}
                dropdownPlacement="top"
                wrapperClassName="flex-1"
                placeholder={
                  offlinePrivacyMode
                    ? 'Disable Offline Privacy Mode to generate AI scripts'
                    : 'Describe script or type @Skill (e.g. show battery & CPU temperature safely)'
                }
                disabled={offlinePrivacyMode}
                className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={isGeneratingScript || offlinePrivacyMode || !scriptPrompt.trim()}
                className="rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isGeneratingScript ? 'Drafting...' : 'Draft Script'}
              </button>
            </div>
          </form>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-medium text-slate-400">Script Inspector &amp; Safety Gate</span>
              <button
                type="button"
                onClick={handleAuditCode}
                className="inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Check Safety
              </button>
            </div>
            <textarea
              rows={4}
              value={customScriptCode}
              onChange={(e) => setCustomScriptCode(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#090D16] p-3 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            {auditOutput && (
              <div
                className={`mt-2 rounded-lg border p-2.5 text-xs ${
                  auditOutput.riskLevel === 'blocked'
                    ? 'border-rose-500/40 bg-rose-950/30 text-rose-200'
                    : auditOutput.riskLevel === 'elevated'
                      ? 'border-amber-500/40 bg-amber-950/30 text-amber-200'
                      : 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
                }`}
              >
                <div className="font-semibold uppercase">Risk Level: {auditOutput.riskLevel}</div>
                <ul className="mt-1 list-disc pl-4 space-y-0.5">
                  {auditOutput.findings.map((f, idx) => (
                    <li key={idx}>{f}</li>
                  ))}
                </ul>
              </div>
            )}
            {scriptError && <p className="mt-2 text-xs text-rose-400">{scriptError}</p>}
          </div>

          {scripts.length > 0 && (
            <div className="pt-2 border-t border-slate-800 space-y-2 max-h-40 overflow-y-auto">
              {scripts.map((scr) => (
                <button
                  key={scr.id}
                  type="button"
                  onClick={() => {
                    setCustomScriptCode(scr.code);
                    setAuditOutput({ riskLevel: scr.riskLevel, findings: scr.findings });
                  }}
                  className="w-full text-left rounded-lg border border-slate-800 bg-[#090D16] px-3 py-2 text-xs hover:border-slate-700 cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-200">{scr.title}</span>
                    <span className="font-mono text-slate-400">
                      {scr.platform} · {scr.riskLevel}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Live Dispatch Log */}
      {recentDispatches.length > 0 && (
        <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-4">
          <h3 className="text-xs font-semibold text-slate-400 mb-2">Recent Cross-Device Dispatches</h3>
          <div className="space-y-1.5 text-xs font-mono text-slate-300 tabular-nums">
            {recentDispatches.slice(0, 5).map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-4 py-1 border-b border-slate-800/60 last:border-0">
                <span className="truncate">{d.summary}</span>
                <span className="shrink-0 text-slate-500">{d.timestamp}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
