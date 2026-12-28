const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, session, shell, desktopCapturer } = require('electron');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { execFile, spawn } = require('node:child_process');

const APP_URL = process.env.AEGIS_URL || 'https://ais-pre-u6rpjgqro47ceivlubnbl3-228952372066.asia-east1.run.app';
const ROOM_ID = process.env.AEGIS_ROOM || 'stark-mesh';

let mainWindow = null;
let tray = null;
let isQuitting = false;
let localDevicePermission = 'full';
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
  const withProto = /^https?:\/\//i.test(candidate) ? candidate : 'https://' + candidate;
  const parsed = new URL(withProto);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Blocked non-HTTP(S) URL');
  }
  return parsed.toString();
}

const PROC_NAME_ALIASES = {
  notepad: 'notepad',
  'notepad.exe': 'notepad',
  code: 'Code',
  vscode: 'Code',
  'vs code': 'Code',
  word: 'WINWORD',
  winword: 'WINWORD',
  excel: 'EXCEL',
  chrome: 'chrome',
  'google chrome': 'chrome',
  edge: 'msedge',
  'microsoft edge': 'msedge',
  terminal: 'WindowsTerminal',
  'windows terminal': 'WindowsTerminal',
  wt: 'WindowsTerminal',
  cmd: 'cmd',
  powershell: 'powershell',
};

function runPowershellSta(script, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell',
      ['-NoProfile', '-STA', '-EncodedCommand', encoded],
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr || err.message || 'PowerShell STA error'));
        } else {
          resolve(String(stdout || ''));
        }
      }
    );
  });
}

function parseWritePayload(rawParam) {
  const raw = String(rawParam || '');
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && ('text' in parsed || 'app' in parsed || 'keys' in parsed)) {
      return parsed;
    }
  } catch {
    // Plain text fallback
  }
  return { text: raw };
}

async function resolvePlayableYoutubeUrl(rawQueryOrUrl) {
  const cleaned = String(rawQueryOrUrl || '').trim();
  if (/^https?:\/\/(www\.)?(youtube\.com\/watch|youtu\.be\/)/i.test(cleaned)) {
    return cleaned.includes('autoplay=') ? cleaned : `${cleaned}${cleaned.includes('?') ? '&' : '?'}autoplay=1`;
  }
  const query = cleaned
    .replace(/^(open|launch|go to)\s+(youtube|yt)\s+(and\s+)?(play|search|watch)?\s*/i, '')
    .replace(/\b(on|in)\s+youtube$/i, '')
    .trim();
  if (!query) return 'https://www.youtube.com';
  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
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
      const match = html.match(/"videoId"\s*:\s*"([a-zA-Z0-9_-]{11})"/);
      if (match?.[1]) {
        return `https://www.youtube.com/watch?v=${match[1]}&autoplay=1`;
      }
    }
  } catch {}
  return searchUrl;
}

function matchRelevantDesktopSkills(promptText) {
  if (!Array.isArray(syncedSkills) || syncedSkills.length === 0) return { block: '', names: [] };
  const text = String(promptText || '');
  const mentionTokens = new Set(
    Array.from(text.matchAll(/@([a-zA-Z0-9._-]+)/g)).map((m) => m[1].toLowerCase())
  );
  const allActive = mentionTokens.has('skill') || mentionTokens.has('skills');
  const selected = syncedSkills.filter((sk) => {
    const slug = String(sk.slug || sk.name || '').toLowerCase();
    if (mentionTokens.has(slug)) return true;
    return sk.enabled !== false;
  });
  const prioritized = [...selected].sort((a, b) => {
    const aM = mentionTokens.has(String(a.slug || a.name || '').toLowerCase()) ? 1 : 0;
    const bM = mentionTokens.has(String(b.slug || b.name || '').toLowerCase()) ? 1 : 0;
    return bM - aM;
  }).slice(0, allActive ? 12 : 8);
  if (prioritized.length === 0) return { block: '', names: [] };
  const block = prioritized
    .map((s) => `- Skill "${s.name}" (@${s.slug || s.name}): ${String(s.instructions || s.description || '').slice(0, 600)}`)
    .join('\n');
  return { block, names: prioritized.map((s) => s.name) };
}

async function performWindowsWriteOrEdit({ appName = '', text = '', replaceAll = false, submit = false, instant = false }) {
  const trimmedApp = String(appName || '').trim();
  const lowerApp = trimmedApp.toLowerCase();
  const mappedLaunch = lowerApp && lowerApp !== 'active' ? (APP_ALIASES[lowerApp] || trimmedApp.replace(/[^a-zA-Z0-9 ._+\\-]/g, '').trim()) : '';
  const procPattern = lowerApp && lowerApp !== 'active' ? (PROC_NAME_ALIASES[lowerApp] || mappedLaunch.replace(/\.exe$/i, '')) : '';
  const textB64 = Buffer.from(String(text || ''), 'utf8').toString('base64');
  const launchB64 = Buffer.from(mappedLaunch, 'utf8').toString('base64');
  const procB64 = Buffer.from(procPattern, 'utf8').toString('base64');

  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class AegisWinFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}

public class AegisHumanTyper {
  [StructLayout(LayoutKind.Sequential)]
  struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }
  [StructLayout(LayoutKind.Explicit)]
  struct INPUT_UNION {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public HARDWAREINPUT hi;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct INPUT { public uint type; public INPUT_UNION u; }

  [DllImport("user32.dll", SetLastError = true)]
  static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

  const uint INPUT_KEYBOARD = 1;
  const uint KEYEVENTF_KEYUP = 0x0002;
  const uint KEYEVENTF_UNICODE = 0x0004;
  const ushort VK_RETURN = 0x0D;
  const ushort VK_TAB = 0x09;

  static void SendVk(ushort vk) {
    INPUT[] arr = new INPUT[2];
    arr[0].type = INPUT_KEYBOARD;
    arr[0].u.ki.wVk = vk;
    arr[1].type = INPUT_KEYBOARD;
    arr[1].u.ki.wVk = vk;
    arr[1].u.ki.dwFlags = KEYEVENTF_KEYUP;
    SendInput(2, arr, Marshal.SizeOf(typeof(INPUT)));
  }

  static void SendChar(char c) {
    INPUT[] arr = new INPUT[2];
    arr[0].type = INPUT_KEYBOARD;
    arr[0].u.ki.wScan = (ushort)c;
    arr[0].u.ki.dwFlags = KEYEVENTF_UNICODE;
    arr[1].type = INPUT_KEYBOARD;
    arr[1].u.ki.wScan = (ushort)c;
    arr[1].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
    SendInput(2, arr, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void TypeHuman(string text) {
    if (string.IsNullOrEmpty(text)) return;
    string norm = text.Replace("\\r\\n", "\\n").Replace("\\r", "\\n");
    int len = norm.Length;
    int baseDelay = len <= 220 ? 15 : (len <= 1000 ? 7 : 3);
    for (int i = 0; i < len; i++) {
      char c = norm[i];
      int jitter = ((i * 37 + (int)c) & 7);
      if (c == '\\n') {
        SendVk(VK_RETURN);
        Thread.Sleep(baseDelay + 28 + jitter);
      } else if (c == '\\t') {
        SendVk(VK_TAB);
        Thread.Sleep(baseDelay + 8);
      } else {
        SendChar(c);
        int extra = (c == '.' || c == '!' || c == '?' || c == ';') ? 16 : ((c == ',' || c == ' ') ? 6 : 0);
        Thread.Sleep(baseDelay + jitter + extra);
      }
    }
  }
}
"@
$wsh = New-Object -ComObject WScript.Shell
$rawText = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("${textB64}"))
$launchCmd = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("${launchB64}"))
$procName = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("${procB64}"))
$replaceAll = $${replaceAll ? 'true' : 'false'}
$submit = $${submit ? 'true' : 'false'}
$instantMode = $${instant ? 'true' : 'false'}

if ($procName) {
  $proc = Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if (-not $proc -and $launchCmd) {
    Start-Process $launchCmd
    for ($i = 0; $i -lt 28; $i++) {
      Start-Sleep -Milliseconds 150
      $proc = Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
      if ($proc) { break }
    }
    Start-Sleep -Milliseconds 450
  }
  if ($proc -and $proc.MainWindowHandle -ne 0) {
    [AegisWinFocus]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null
    [AegisWinFocus]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
    Start-Sleep -Milliseconds 260
  } elseif ($launchCmd) {
    $wsh.AppActivate($procName) | Out-Null
    Start-Sleep -Milliseconds 260
  }
}

if ($rawText.Length -gt 0) {
  if ($replaceAll) {
    [System.Windows.Forms.SendKeys]::SendWait("^a")
    Start-Sleep -Milliseconds 140
    [System.Windows.Forms.SendKeys]::SendWait("{BACKSPACE}")
    Start-Sleep -Milliseconds 100
  }
  if (-not $instantMode -and $rawText.Length -le 5000) {
    [AegisHumanTyper]::TypeHuman($rawText)
  } else {
    [System.Windows.Forms.Clipboard]::SetText($rawText)
    Start-Sleep -Milliseconds 80
    [System.Windows.Forms.SendKeys]::SendWait("^v")
  }
  if ($submit) {
    Start-Sleep -Milliseconds 160
    [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
  }
}
`;
  await runPowershellSta(psScript, 120000);
}

async function performWindowsHotkey(hotkeyRaw) {
  const op = String(hotkeyRaw || '').trim().toLowerCase();
  const map = {
    'ctrl+s': '^s',
    'save': '^s',
    'ctrl+a': '^a',
    'select_all': '^a',
    'ctrl+c': '^c',
    'copy': '^c',
    'ctrl+v': '^v',
    'paste': '^v',
    'ctrl+z': '^z',
    'undo': '^z',
    'ctrl+y': '^y',
    'redo': '^y',
    'ctrl+n': '^n',
    'new_tab': '^n',
    'enter': '{ENTER}',
    'tab': '{TAB}',
    'esc': '{ESC}',
  };
  const keys = map[op] || '';
  if (!keys) return false;
  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait("${keys}")
`;
  await runPowershellSta(psScript);
  return true;
}

async function performWindowsMouseOrScroll(actionName, rawParam) {
  let payload = {};
  try {
    payload = JSON.parse(String(rawParam || '{}')) || {};
  } catch {
    payload = {};
  }
  const clampPct = (v, fb = 50) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : fb;
  };
  const xPct = clampPct(payload.x, 50);
  const yPct = clampPct(payload.y, 50);
  const toXPct = clampPct(payload.toX, xPct);
  const toYPct = clampPct(payload.toY, yPct);
  const deltaY = Number(payload.deltaY) || 240;

  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class AegisMouseWin {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
}
"@
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$x1 = [int]([Math]::Round($bounds.X + ($bounds.Width * (${xPct} / 100.0))))
$y1 = [int]([Math]::Round($bounds.Y + ($bounds.Height * (${yPct} / 100.0))))
$x2 = [int]([Math]::Round($bounds.X + ($bounds.Width * (${toXPct} / 100.0))))
$y2 = [int]([Math]::Round($bounds.Y + ($bounds.Height * (${toYPct} / 100.0))))
$op = "${String(actionName)}"
[AegisMouseWin]::SetCursorPos($x1, $y1) | Out-Null
Start-Sleep -Milliseconds 35
if ($op -eq "pc_click") {
  [AegisMouseWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 25
  [AegisMouseWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
} elseif ($op -eq "pc_double_click") {
  [AegisMouseWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  [AegisMouseWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 70
  [AegisMouseWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  [AegisMouseWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
} elseif ($op -eq "pc_right_click") {
  [AegisMouseWin]::mouse_event(0x0008, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 25
  [AegisMouseWin]::mouse_event(0x0010, 0, 0, 0, [UIntPtr]::Zero)
} elseif ($op -eq "pc_drag") {
  [AegisMouseWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  $steps = 10
  for ($i = 1; $i -le $steps; $i++) {
    $cx = [int]($x1 + (($x2 - $x1) * $i / $steps))
    $cy = [int]($y1 + (($y2 - $y1) * $i / $steps))
    [AegisMouseWin]::SetCursorPos($cx, $cy) | Out-Null
    Start-Sleep -Milliseconds 22
  }
  [AegisMouseWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
} elseif ($op -eq "pc_scroll") {
  $wheel = [int](-120 * [Math]::Sign(${deltaY}))
  if ($wheel -eq 0) { $wheel = -120 }
  [AegisMouseWin]::mouse_event(0x0800, 0, 0, [uint32]([int64]$wheel -band 0xFFFFFFFF), [UIntPtr]::Zero)
}
`;
  await runPowershellSta(psScript, 15000);
  return { ok: true, action: actionName, xPct, yPct };
}

async function captureWindowsScreenDataUrl() {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1280, height: 720 },
    });
    if (sources && sources.length > 0 && !sources[0].thumbnail.isEmpty()) {
      const jpg = sources[0].thumbnail.toJPEG(80);
      return `data:image/jpeg;base64,${jpg.toString('base64')}`;
    }
  } catch {}
  const psScript = `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
$g.Dispose()
$bmp.Dispose()
Write-Output ([Convert]::ToBase64String($ms.ToArray()))
`;
  const b64 = (await runPowershellSta(psScript, 15000)).trim();
  return b64 ? `data:image/jpeg;base64,${b64}` : '';
}

async function readWindowsActiveOrClipboard(appName = '', copyActive = false) {
  const trimmedApp = String(appName || '').trim().toLowerCase();
  const procPattern = trimmedApp && trimmedApp !== 'active' ? (PROC_NAME_ALIASES[trimmedApp] || trimmedApp.replace(/\.exe$/i, '')) : '';
  const procB64 = Buffer.from(procPattern, 'utf8').toString('base64');
  const psScript = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class AegisWinRead {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
$procName = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("${procB64}"))
$copyActive = $${copyActive ? 'true' : 'false'}
if ($procName) {
  $proc = Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($proc -and $proc.MainWindowHandle -ne 0) {
    [AegisWinRead]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null
    [AegisWinRead]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
    Start-Sleep -Milliseconds 180
  }
}
if ($copyActive) {
  [System.Windows.Forms.SendKeys]::SendWait("^a")
  Start-Sleep -Milliseconds 100
  [System.Windows.Forms.SendKeys]::SendWait("^c")
  Start-Sleep -Milliseconds 140
}
$clip = [System.Windows.Forms.Clipboard]::GetText()
Write-Output ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$clip)))
`;
  const b64Out = (await runPowershellSta(psScript)).trim();
  if (!b64Out) return '';
  return Buffer.from(b64Out, 'base64').toString('utf8');
}

async function runWindowsAction(cmd) {
  const { id, action, parameter = '' } = cmd || {};
  if (localDevicePermission === 'locked') {
    return { ok: false, blocked: true, error: 'Device control is locked in AEGIS Device Mesh.' };
  }
  if (
    localDevicePermission === 'standard' &&
    action !== 'open_url' &&
    action !== 'send_clipboard' &&
    action !== 'toggle_focus'
  ) {
    return {
      ok: false,
      blocked: true,
      error: `Action "${action}" requires Full Control permission in Device Mesh.`,
    };
  }
  if (id) {
    if (executedCommandIds.has(id)) {
      return { ok: true, deduplicated: true };
    }
    executedCommandIds.add(id);
    if (executedCommandIds.size > 200) {
      const oldest = executedCommandIds.values().next().value;
      if (oldest) executedCommandIds.delete(oldest);
    }
  }
  const actionKey = `${String(action || '')}:${String(parameter || '').trim().toLowerCase()}`;
  const now = Date.now();
  const prevTs = recentActionTimestamps.get(actionKey) || 0;
  if (now - prevTs < 1500) {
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
    }

    if (action === 'open_url') {
      const rawParam = String(parameter || '').trim();
      const targetUrl = /\byoutube\b/i.test(rawParam) && /\b(play|song|music|video|watch)\b/i.test(rawParam)
        ? await resolvePlayableYoutubeUrl(rawParam)
        : safeUrl(rawParam);
      try {
        await shell.openExternal(targetUrl);
      } catch {
        spawn('cmd.exe', ['/c', 'start', '', targetUrl], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      }
      return { ok: true, action, targetUrl };
    }

    if (action === 'launch_app') {
      const rawName = String(parameter || '').trim();
      const lower = rawName.toLowerCase();
      if (/\byoutube\b/i.test(lower) && /\b(play|song|music|video|watch)\b/i.test(lower)) {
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
      spawn('cmd.exe', ['/c', 'start', '', safeTarget], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }).unref();
      return { ok: true, action, app: safeTarget };
    }

    if (action === 'set_volume') {
      const vol = Math.max(0, Math.min(100, Number(parameter) || 0));
      const steps = Math.round(vol / 2);
      const ps =
        '$w = New-Object -ComObject WScript.Shell; 1..50 | ForEach-Object { $w.SendKeys([char]174) }; ' +
        `if (${vol} -gt 0) { 1..${steps} | ForEach-Object { $w.SendKeys([char]175) } }`;
      execFile('powershell', ['-NoProfile', '-Command', ps]);
      return { ok: true, action, volume: vol };
    }

    if (action === 'media_control') {
      const op = String(parameter).toLowerCase();
      const keyCode = op.includes('next') ? 176 : op.includes('prev') ? 177 : 179;
      execFile('powershell', ['-NoProfile', '-Command', `(New-Object -ComObject WScript.Shell).SendKeys([char]${keyCode})`]);
      return { ok: true, action, keyCode };
    }

    if (action === 'send_clipboard') {
      const p = spawn('clip');
      p.stdin.write(String(parameter));
      p.stdin.end();
      return { ok: true, action, handled: true };
    }

    if (action === 'write_to_app' || action === 'type_text' || action === 'replace_active_text') {
      const payload = parseWritePayload(parameter);
      await performWindowsWriteOrEdit({
        appName: action === 'type_text' ? String(payload.app || '') : String(payload.app || 'notepad'),
        text: String(payload.text || ''),
        replaceAll: action === 'replace_active_text' ? true : Boolean(payload.replaceAll),
        submit: Boolean(payload.submit),
        instant: Boolean(payload.instant),
      });
      return { ok: true, action, handled: true, app: payload.app || 'active' };
    }

    if (action === 'press_hotkey') {
      const ok = await performWindowsHotkey(parameter);
      return { ok, action, handled: ok };
    }

    if (
      action === 'pc_move' ||
      action === 'pc_click' ||
      action === 'pc_double_click' ||
      action === 'pc_right_click' ||
      action === 'pc_drag' ||
      action === 'pc_scroll'
    ) {
      return await performWindowsMouseOrScroll(action, parameter);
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
  try {
    return require('ws');
  } catch {
    return null;
  }
}

function attachWsListener(ws, eventName, handler) {
  if (typeof ws.on === 'function') {
    ws.on(eventName, handler);
  } else if (typeof ws.addEventListener === 'function') {
    ws.addEventListener(eventName, handler);
  }
}

const pendingAiJobs = [];
const pendingAiResolvers = new Map();
let lastWebRelayPollMs = 0;

function enqueueBrowserRelayAiJob(payload, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const id = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const timer = setTimeout(() => {
      pendingAiResolvers.delete(id);
      resolve(null);
    }, timeoutMs);
    pendingAiResolvers.set(id, (result) => {
      clearTimeout(timer);
      resolve(result);
    });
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
      const r1 = await fetch(`${sp.url}/gradio_api/call${sp.fn}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: sp.data }),
        signal: AbortSignal.timeout(12000),
      });
      if (!r1.ok) continue;
      const { event_id } = await r1.json();
      if (!event_id) continue;
      const r2 = await fetch(`${sp.url}/gradio_api/call${sp.fn}/${event_id}`, { signal: AbortSignal.timeout(30000) });
      const sse = await r2.text();
      const match = sse.match(/"url"\s*:\s*"([^"]+)"/);
      if (match?.[1]) return match[1];
    } catch {}
  }
  return `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt)}?width=1024&height=1024&nologo=true&model=flux`;
}

async function handleDesktopAskAi({ prompt = '', persona = 'J.A.R.V.I.S.', editorText = '' }) {
  const rawPrompt = String(prompt || '').trim();
  const lower = rawPrompt.toLowerCase();
  const wantsFixOrRead = /\b(fix|repair|debug|correct|edit|rewrite|update|check)\b/i.test(lower) && /\b(notepad|code|script|error|syntax|file)\b/i.test(lower);
  const wantsNotepadWrite = /\b(notepad|vs\s*code|vscode|word|editor)\b/i.test(lower) && /\b(write|type|create|put|draft|add|make)\b/i.test(lower);

  let notepadContent = String(editorText || '').trim();
  if ((wantsFixOrRead || /\bnotepad\b/i.test(lower)) && !notepadContent) {
    try {
      notepadContent = (await readWindowsActiveOrClipboard('notepad', true)).trim();
    } catch {}
  }

  // 0. Direct instant YouTube auto-play shortcut
  const ytPlayMatch = rawPrompt.match(/(?:open\s+youtube\s+(?:and\s+)?play|play\s+(.+?)\s+(?:on|in)\s+youtube|youtube\s+play)\s*(.*)$/i);
  if (ytPlayMatch) {
    const songQuery = (ytPlayMatch[1] || ytPlayMatch[2] || '').trim();
    const res = await runWindowsAction({ action: 'play_youtube', parameter: songQuery || rawPrompt });
    if (res.ok) return { reply: `Playing "${songQuery || 'requested video'}" on YouTube now.` };
  }

  // 1. If Chrome/Edge AEGIS tab is connected on loopback, use full server Gemini pipeline
  if (Date.now() - lastWebRelayPollMs < 7000) {
    const combinedInput = notepadContent
      ? `${rawPrompt}\n\n[CURRENT NOTEPAD / CLIPBOARD CONTENT]:\n${notepadContent.slice(0, 12000)}`
      : rawPrompt;
    const relayRes = await enqueueBrowserRelayAiJob({ input: combinedInput, persona });
    if (relayRes && (relayRes.reply || relayRes.code || relayRes.imageUrl)) {
      return relayRes;
    }
  }

  // 2. Direct instant Windows OS shortcuts (zero latency)
  if (/^(open|launch|start)\s+([a-z0-9 ._-]+)$/i.test(lower) && !wantsNotepadWrite) {
    const target = rawPrompt.replace(/^(open|launch|start)\s+/i, '').trim();
    const res = await runWindowsAction({ action: WEB_SHORTCUTS[target.toLowerCase()] ? 'open_url' : 'launch_app', parameter: target });
    if (res.ok) return { reply: `Opened ${target} for you.` };
  }
  if (/\bmute\b/i.test(lower)) {
    await runWindowsAction({ action: 'set_volume', parameter: '0' });
    return { reply: 'Muted system volume.' };
  }
  const volMatch = lower.match(/\bvolume\s+(?:to\s+)?(\d{1,3})\b/);
  if (volMatch) {
    await runWindowsAction({ action: 'set_volume', parameter: volMatch[1] });
    return { reply: `Set system volume to ${volMatch[1]}%.` };
  }

  // 3. Keyless AI text/code engine directly from desktop PC with active synced skills
  const matchedSkills = matchRelevantDesktopSkills(rawPrompt);
  const skillsSection = matchedSkills.block
    ? `\n\nApply these active agent skills:\n${matchedSkills.block}`
    : '';
  const systemMsg =
    `You are ${persona}, a senior software engineer & desktop automation assistant. ` +
    (wantsFixOrRead
      ? 'Return ONLY clean, fully corrected working code or text (no markdown fences) so it can be typed directly back into Notepad.'
      : wantsNotepadWrite
        ? 'Write clean, complete, ready-to-run code or text (no markdown fences, no placeholders) for the user request so it can be typed directly into Notepad.'
        : 'Respond concisely and helpfully.') +
    skillsSection;
  const userMsg = notepadContent ? `${rawPrompt}\n\nCurrent Notepad content:\n${notepadContent}` : rawPrompt;

  let aiOut = '';
  try {
    const resp = await fetch('https://text.pollinations.ai/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: systemMsg },
          { role: 'user', content: userMsg },
        ],
        model: 'openai',
        private: true,
      }),
      signal: AbortSignal.timeout(18000),
    });
    if (resp.ok) {
      const txt = (await resp.text()).trim();
      if (txt && !/Free limit reached:/i.test(txt)) aiOut = txt;
    }
  } catch {}

  const stripped = aiOut.replace(/^```[a-zA-Z0-9]*\r?\n?/, '').replace(/\r?\n?```$/, '').trim();
  if ((wantsNotepadWrite || wantsFixOrRead) && stripped) {
    await performWindowsWriteOrEdit({
      appName: 'notepad',
      text: stripped,
      replaceAll: wantsFixOrRead,
      submit: false,
    });
    return {
      reply: wantsFixOrRead ? 'Fixed the errors and updated Notepad with live typing.' : 'Opened Notepad and typed the complete output smoothly.',
      code: stripped,
      matchedSkills: matchedSkills.names,
    };
  }

  if (stripped) {
    return { reply: stripped, code: stripped.includes('\n') ? stripped : undefined, matchedSkills: matchedSkills.names };
  }

  return {
    reply: 'Keep your AEGIS browser tab open for full cloud AI features, or use the quick Windows controls above.',
  };
}

function startLocalLoopbackBridge() {
  const srv = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'aegis-windows-desktop',
          platform: 'windows',
          capabilities: [
            'write_to_app',
            'type_text',
            'replace_active_text',
            'play_youtube',
            'press_hotkey',
            'read_active',
            'clipboard',
            'ai_relay',
            'skills_sync',
            'pc_move',
            'pc_click',
            'pc_double_click',
            'pc_right_click',
            'pc_drag',
            'pc_scroll',
            'screen_capture',
          ],
        })
      );
      return;
    }

    if (req.method === 'GET' && String(req.url || '').startsWith('/screen-capture')) {
      void captureWindowsScreenDataUrl()
        .then((dataUrl) => {
          const imageBase64 = dataUrl.replace(/^data:image\/[a-z]+;base64,/i, '');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: Boolean(imageBase64), imageBase64, imageDataUrl: dataUrl }));
        })
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err?.message || 'Screen capture failed' }));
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
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 4194304) req.destroy();
      });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          if (Array.isArray(parsed.skills)) {
            syncedSkills = parsed.skills.slice(0, 120);
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, count: syncedSkills.length }));
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false }));
        }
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
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 2097152) req.destroy();
      });
      req.on('end', () => {
        try {
          const data = JSON.parse(body || '{}');
          const resolver = pendingAiResolvers.get(data.id);
          if (resolver) {
            pendingAiResolvers.delete(data.id);
            resolver(data);
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false }));
        }
      });
      return;
    }

    if (req.method === 'GET' && req.url === '/clipboard') {
      void readWindowsActiveOrClipboard('', false)
        .then((text) => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, text }));
        })
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err?.message || 'Clipboard read failed' }));
        });
      return;
    }

    if (req.method === 'POST' && req.url === '/read-active') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 65536) req.destroy();
      });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          void readWindowsActiveOrClipboard(String(parsed.app || ''), true)
            .then((text) => {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true, text }));
            })
            .catch((err) => {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: err?.message || 'Active read failed' }));
            });
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
        }
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/command') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 1048576) {
          req.destroy();
        }
      });
      req.on('end', () => {
        try {
          const cmd = JSON.parse(body || '{}');
          void runWindowsAction(cmd).then((result) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
          });
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
        }
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  srv.on('error', () => {
    // Port already in use by another instance; ignore safely
  });
  srv.listen(47891, '127.0.0.1');
}

function startBackgroundDeviceMesh() {
  const WsCtor = resolveWsConstructor();
  if (!WsCtor) return;
  const parsed = new URL(APP_URL);
  const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  const stableId = `win_exe_${os.hostname().replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  const wsUrl =
    `${wsProto}//${parsed.host}/ws/devices?room=${encodeURIComponent(ROOM_ID)}` +
    `&deviceId=${encodeURIComponent(stableId)}` +
    `&platform=windows&name=${encodeURIComponent(os.hostname() + ' Desktop App')}`;

  const connect = () => {
    const ws = new WsCtor(wsUrl);
    let heartbeat = null;

    attachWsListener(ws, 'open', () => {
      try {
        ws.send(JSON.stringify({ type: 'device:update', patch: { status: 'online', controlPermission: localDevicePermission } }));
      } catch {}
      heartbeat = setInterval(() => {
        if (ws.readyState === 1) {
          try {
            ws.send(JSON.stringify({ type: 'device:update', patch: { status: 'online' } }));
          } catch {}
        }
      }, 25000);
    });

    attachWsListener(ws, 'message', (evOrData) => {
      try {
        const raw = evOrData && typeof evOrData === 'object' && 'data' in evOrData ? evOrData.data : evOrData;
        const msg = JSON.parse(String(raw));
        if (msg.type === 'devices:sync' && Array.isArray(msg.devices)) {
          const selfNode = msg.devices.find((d) => d.id === stableId);
          if (selfNode && selfNode.controlPermission) {
            localDevicePermission = selfNode.controlPermission;
          }
        } else if (msg.type === 'device:command' && msg.command) {
          const tgt = msg.command.targetPlatform;
          if (tgt === 'all' || tgt === 'windows') {
            void runWindowsAction(msg.command);
          }
        }
      } catch {}
    });

    const cleanupAndReconnect = () => {
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (!isQuitting) setTimeout(connect, 5000);
    };

    attachWsListener(ws, 'close', cleanupAndReconnect);
    attachWsListener(ws, 'error', () => {
      try {
        ws.close();
      } catch {}
    });
  };

  connect();
}

function createWindow() {
  const iconPath = path.join(__dirname, 'icon.png');
  const preloadPath = path.join(__dirname, 'preload.cjs');
  const localHtmlPath = path.join(__dirname, 'desktop-ui.html');
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 920,
    minHeight: 600,
    title: 'AEGIS Voice Command',
    backgroundColor: '#090D16',
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  // Load local desktop UI directly — NEVER trigger accounts.google.com Sign-In!
  void mainWindow.loadFile(localHtmlPath);

  // Guard against any accidental redirect to Google Sign-In pages
  const isLoginUrl = (u) => /accounts\.google\.|__cookie_check|ServiceLogin|signin/i.test(String(u || ''));
  mainWindow.webContents.on('will-redirect', (event, url) => {
    if (isLoginUrl(url)) {
      event.preventDefault();
      void mainWindow.loadFile(localHtmlPath);
    }
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isLoginUrl(url)) {
      event.preventDefault();
      void mainWindow.loadFile(localHtmlPath);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function createTray() {
  const iconPath = path.join(__dirname, 'icon.png');
  const image = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(image);
  tray.setToolTip('AEGIS Voice Command (Running in Background)');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: 'Open AEGIS Command',
        click: () => {
          if (mainWindow) {
            mainWindow.show();
            mainWindow.focus();
          }
        },
      },
      {
        label: 'Always on Top',
        type: 'checkbox',
        checked: false,
        click: (item) => {
          if (mainWindow) mainWindow.setAlwaysOnTop(item.checked);
        },
      },
      { type: 'separator' },
      {
        label: 'Quit AEGIS',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ])
  );
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    ipcMain.handle('aegis:execute-command', async (_event, cmd) => runWindowsAction(cmd));
    ipcMain.handle('aegis:read-active', async (_event, appName) => readWindowsActiveOrClipboard(appName || 'notepad', true));
    ipcMain.handle('aegis:ask-ai', async (_event, payload) => handleDesktopAskAi(payload || {}));
    ipcMain.handle('aegis:generate-image', async (_event, prompt) => {
      try {
        const imageUrl = await callKeylessZImage(prompt);
        return { ok: true, imageUrl };
      } catch (err) {
        return { ok: false, error: err?.message || 'Image generation failed' };
      }
    });
    ipcMain.handle('aegis:bridge-status', async () => ({
      webRelayActive: Date.now() - lastWebRelayPollMs < 7000,
    }));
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
      try {
        const imageDataUrl = await captureWindowsScreenDataUrl();
        return { ok: Boolean(imageDataUrl), imageDataUrl };
      } catch (err) {
        return { ok: false, error: err?.message || 'Screen capture failed' };
      }
    });

    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      const allowed = ['media', 'audioCapture', 'notifications', 'clipboard-sanitized-write'];
      callback(allowed.includes(permission));
    });

    createWindow();
    createTray();
    startLocalLoopbackBridge();
    startBackgroundDeviceMesh();
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && isQuitting) {
      app.quit();
    }
  });
}
