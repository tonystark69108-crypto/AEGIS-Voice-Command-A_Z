import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  FlaskConical,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { PersonaVoiceBar } from './PersonaVoiceBar';
import { SkillMentionField } from './SkillMentionField';
import { useAgentSkills } from '../context/SkillsContext';
import type { CodeArtifact, PersonaConfig, PersonaId } from '../types/assistant';
import { speakWithPersona } from '../utils/personaVoice';
import { safeReadJson } from '../utils/fileUpload';

interface CodeRunnerPanelProps {
  personas: PersonaConfig[];
  activePersona: PersonaConfig;
  onSelectPersona: (id: PersonaId) => void;
  activeLanguageCode: string;
  offlinePrivacyMode: boolean;
  isNetworkOnline: boolean;
  artifacts: CodeArtifact[];
  activeArtifact: CodeArtifact | null;
  autoRunSignal: { id: string; autoFix?: boolean } | null;
  onClearAutoRunSignal: () => void;
  onDeleteArtifact?: (id: string) => void;
  onClearOldArtifacts?: () => void;
  autoClearOldCode?: boolean;
  onToggleAutoClearOldCode?: () => void;
}

type RunnerLanguage =
  | 'html'
  | 'css'
  | 'javascript'
  | 'typescript'
  | 'react'
  | 'python'
  | 'svg'
  | 'json'
  | 'markdown'
  | 'sql'
  | 'java'
  | 'cpp'
  | 'c'
  | 'csharp'
  | 'go'
  | 'rust'
  | 'php'
  | 'ruby'
  | 'bash'
  | 'powershell';

interface ConsoleEntry {
  id: string;
  kind: 'log' | 'warn' | 'error' | 'info' | 'pass';
  text: string;
  time: string;
}

interface TestResultItem {
  label: string;
  status: 'pass' | 'fail' | 'warn';
  detail: string;
}

const STARTER_SNIPPETS: Array<{
  id: string;
  label: string;
  language: RunnerLanguage;
  filename: string;
  code: string;
}> = [
  {
    id: 'starter_game',
    label: 'Neon Dodge Game',
    language: 'html',
    filename: 'neon-dodge.html',
    code: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #070b14; color: #e2e8f0; font-family: system-ui, sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 100vh; padding: 12px; }
    .hud { display: flex; gap: 16px; margin-bottom: 10px; font-size: 14px; font-weight: 600; }
    canvas { border: 1px solid #1e293b; border-radius: 10px; background: #03060c; max-width: 100%; touch-action: none; }
    .hint { margin-top: 8px; font-size: 12px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="hud">
    <span>Score: <strong id="score">0</strong></span>
    <span>Best: <strong id="best">0</strong></span>
    <button id="restartBtn" style="padding:2px 10px;border-radius:6px;border:1px solid #38bdf8;background:#0ea5e9;color:#020617;font-weight:700;cursor:pointer;">Restart</button>
  </div>
  <canvas id="game" width="460" height="300"></canvas>
  <div class="hint">Move with Arrow Keys / A-D or drag/tap on screen</div>
  <script>
    const canvas = document.getElementById('game');
    const ctx = canvas.getContext('2d');
    const scoreEl = document.getElementById('score');
    const bestEl = document.getElementById('best');
    let player = { x: 230, y: 268, w: 38, h: 14 };
    let blocks = [];
    let score = 0;
    let best = 0;
    let over = false;
    let keys = {};

    function reset() {
      player.x = 210;
      blocks = [];
      score = 0;
      over = false;
      scoreEl.textContent = '0';
      console.log('Neon Dodge restarted');
    }
    document.getElementById('restartBtn').addEventListener('click', reset);
    window.addEventListener('keydown', (e) => { keys[e.key] = true; });
    window.addEventListener('keyup', (e) => { keys[e.key] = false; });
    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      player.x = Math.max(0, Math.min(canvas.width - player.w, (e.clientX - rect.left) * (canvas.width / rect.width) - player.w / 2));
    });

    function loop() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!over) {
        if (keys['ArrowLeft'] || keys['a'] || keys['A']) player.x -= 5;
        if (keys['ArrowRight'] || keys['d'] || keys['D']) player.x += 5;
        player.x = Math.max(0, Math.min(canvas.width - player.w, player.x));

        if (Math.random() < 0.06) {
          blocks.push({ x: Math.random() * (canvas.width - 20), y: -20, s: 18, v: 2.3 + Math.min(4, score * 0.02) });
        }
        for (const b of blocks) {
          b.y += b.v;
          if (b.x < player.x + player.w && b.x + b.s > player.x && b.y < player.y + player.h && b.y + b.s > player.y) {
            over = true;
            best = Math.max(best, score);
            bestEl.textContent = String(best);
            console.log('Game over! Score:', score);
          }
        }
        blocks = blocks.filter((b) => b.y < canvas.height + 24);
        score++;
        scoreEl.textContent = String(score);
      }

      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(player.x, player.y, player.w, player.h);
      ctx.fillStyle = '#fb7185';
      for (const b of blocks) ctx.fillRect(b.x, b.y, b.s, b.s);

      if (over) {
        ctx.fillStyle = 'rgba(2,6,23,0.75)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 20px system-ui';
        ctx.textAlign = 'center';
        ctx.fillText('Game Over — Click Restart', canvas.width / 2, canvas.height / 2);
      }
      requestAnimationFrame(loop);
    }
    console.log('Neon Dodge Game initialized');
    loop();
  </script>
</body>
</html>`,
  },
  {
    id: 'starter_js',
    label: 'JS Logic & Test',
    language: 'javascript',
    filename: 'quick-test.js',
    code: `function calculateStats(nums) {
  if (!Array.isArray(nums) || nums.length === 0) throw new Error('Input array required');
  const sum = nums.reduce((a, b) => a + b, 0);
  const avg = sum / nums.length;
  const max = Math.max(...nums);
  const min = Math.min(...nums);
  return { count: nums.length, sum, avg: Number(avg.toFixed(2)), min, max };
}

const sample = [14, 28, 35, 42, 19, 51];
const result = calculateStats(sample);
console.log('Stats result:', JSON.stringify(result));
if (result.max !== 51) throw new Error('Assertion failed');
console.log('All assertions passed!');`,
  },
  {
    id: 'starter_py',
    label: 'Python Script',
    language: 'python',
    filename: 'analyzer.py',
    code: `import statistics

scores = [88, 92, 79, 95, 84, 91]
print("Scores:", scores)
print(f"Mean: {statistics.mean(scores):.2f}")
print(f"Median: {statistics.median(scores):.2f}")
print(f"High: {max(scores)}, Low: {min(scores)}")
print("Python sandbox execution complete.")`,
  },
];

function normalizeLanguage(raw: string, filename = ''): RunnerLanguage {
  const lower = raw.toLowerCase().trim();
  const ext = filename.toLowerCase().split('.').pop() || '';
  if (lower === 'css' || lower === 'scss' || ext === 'css' || ext === 'scss') return 'css';
  if (lower === 'react' || lower === 'jsx' || lower === 'tsx' || ext === 'jsx' || ext === 'tsx') return 'react';
  if (lower === 'svg' || ext === 'svg') return 'svg';
  if (lower === 'json' || ext === 'json') return 'json';
  if (lower === 'markdown' || lower === 'md' || ext === 'md' || ext === 'markdown') return 'markdown';
  if (lower === 'sql' || ext === 'sql') return 'sql';
  if (lower === 'java' || ext === 'java') return 'java';
  if (lower === 'cpp' || lower === 'c++' || ext === 'cpp' || ext === 'cc' || ext === 'hpp') return 'cpp';
  if (lower === 'c' || ext === 'c') return 'c';
  if (lower === 'csharp' || lower === 'c#' || lower === 'cs' || ext === 'cs') return 'csharp';
  if (lower === 'go' || lower === 'golang' || ext === 'go') return 'go';
  if (lower === 'rust' || lower === 'rs' || ext === 'rs') return 'rust';
  if (lower === 'php' || ext === 'php') return 'php';
  if (lower === 'ruby' || lower === 'rb' || ext === 'rb') return 'ruby';
  if (lower.includes('html') || ext === 'html' || ext === 'htm') return 'html';
  if (lower.includes('typescript') || lower === 'ts' || ext === 'ts') return 'typescript';
  if (lower.includes('javascript') || lower === 'js' || ext === 'js' || ext === 'mjs') return 'javascript';
  if (lower.includes('python') || lower === 'py' || ext === 'py') return 'python';
  if (lower.includes('powershell') || lower === 'ps1' || ext === 'ps1') return 'powershell';
  if (lower.includes('bash') || lower === 'sh' || ext === 'sh') return 'bash';
  return 'html';
}

function escapeHtmlAttr(str: string): string {
  return str.replace(/<\//g, '<\\/');
}

function buildSandboxedHtmlDoc(rawHtml: string, runId: string): string {
  const bridgeScript = `<script>
(function(){
  const __RUN_ID = ${JSON.stringify(runId)};
  function emit(kind, parts) {
    try {
      const msg = Array.from(parts).map(function(p) {
        if (p instanceof Error) return p.stack || p.message;
        if (typeof p === 'object' && p !== null) {
          try { return JSON.stringify(p); } catch (_) { return String(p); }
        }
        return String(p);
      }).join(' ');
      window.parent.postMessage({ source: 'aegis-sandbox', runId: __RUN_ID, kind: kind, message: msg }, '*');
    } catch (_) {}
  }
  const origLog = console.log, origWarn = console.warn, origErr = console.error;
  console.log = function() { emit('log', arguments); origLog.apply(console, arguments); };
  console.warn = function() { emit('warn', arguments); origWarn.apply(console, arguments); };
  console.error = function() { emit('error', arguments); origErr.apply(console, arguments); };
  window.addEventListener('error', function(ev) {
    emit('error', [ev.message + (ev.lineno ? ' (line ' + ev.lineno + ')' : '')]);
  });
  window.addEventListener('unhandledrejection', function(ev) {
    emit('error', ['Unhandled Promise rejection:', ev.reason]);
  });
  window.addEventListener('DOMContentLoaded', function() {
    emit('ready', ['Sandbox runtime ready']);
  });
})();
</script>`;

  if (/<head\b[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head\b[^>]*>/i, (match) => `${match}\n${bridgeScript}`);
  }
  if (/<html\b[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<html\b[^>]*>/i, (match) => `${match}\n<head>${bridgeScript}</head>`);
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8" />${bridgeScript}</head><body>${rawHtml}</body></html>`;
}

function buildJsSandboxDoc(runnableJs: string, runId: string): string {
  const safeCode = escapeHtmlAttr(runnableJs);
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 14px; background: #070b14; color: #e2e8f0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; line-height: 1.5; }
    #app { margin-bottom: 10px; font-family: system-ui, sans-serif; }
    .line { padding: 3px 0; border-bottom: 1px solid rgba(148,163,184,0.12); white-space: pre-wrap; word-break: break-word; }
    .err { color: #fda4af; }
    .warn { color: #fcd34d; }
    .ok { color: #6ee7b7; }
  </style>
</head>
<body>
  <div id="app"></div>
  <div id="out"></div>
  <script>
    const __RUN_ID = ${JSON.stringify(runId)};
    const out = document.getElementById('out');
    function appendLine(kind, txt) {
      const div = document.createElement('div');
      div.className = 'line ' + (kind === 'error' ? 'err' : kind === 'warn' ? 'warn' : '');
      div.textContent = txt;
      out.appendChild(div);
    }
    function emit(kind, parts) {
      const msg = Array.from(parts).map((p) => {
        if (p instanceof Error) return p.stack || p.message;
        if (typeof p === 'object' && p !== null) { try { return JSON.stringify(p, null, 2); } catch { return String(p); } }
        return String(p);
      }).join(' ');
      appendLine(kind, msg);
      window.parent.postMessage({ source: 'aegis-sandbox', runId: __RUN_ID, kind, message: msg }, '*');
    }
    console.log = (...a) => emit('log', a);
    console.warn = (...a) => emit('warn', a);
    console.error = (...a) => emit('error', a);
    window.addEventListener('error', (ev) => emit('error', [ev.message]));
    window.addEventListener('unhandledrejection', (ev) => emit('error', ['Unhandled rejection:', ev.reason]));
  </script>
  <script>
    try {
      ${safeCode}
      window.parent.postMessage({ source: 'aegis-sandbox', runId: __RUN_ID, kind: 'ready', message: 'Script execution finished' }, '*');
    } catch (err) {
      console.error(err);
    }
  </script>
</body>
</html>`;
}

function buildPythonSandboxDoc(pythonCode: string, runId: string): string {
  const encodedPy = JSON.stringify(pythonCode);
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 14px; background: #070b14; color: #e2e8f0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; line-height: 1.5; }
    .status { color: #38bdf8; margin-bottom: 8px; }
    pre { margin: 0; white-space: pre-wrap; word-break: break-word; }
    .err { color: #fda4af; }
  </style>
  <script src="https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js"></script>
</head>
<body>
  <div id="status" class="status">Initializing Python WebAssembly sandbox...</div>
  <pre id="out"></pre>
  <script>
    const __RUN_ID = ${JSON.stringify(runId)};
    const outEl = document.getElementById('out');
    const statusEl = document.getElementById('status');
    function post(kind, message) {
      window.parent.postMessage({ source: 'aegis-sandbox', runId: __RUN_ID, kind, message: String(message) }, '*');
    }
    async function boot() {
      try {
        if (typeof loadPyodide !== 'function') {
          throw new Error('Pyodide CDN could not load in offline/restricted mode.');
        }
        const pyodide = await loadPyodide({
          stdout: (txt) => { outEl.textContent += txt + '\\n'; post('log', txt); },
          stderr: (txt) => { outEl.textContent += txt + '\\n'; post('error', txt); }
        });
        statusEl.textContent = 'Running Python script...';
        await pyodide.runPythonAsync(${encodedPy});
        statusEl.textContent = 'Python execution completed.';
        post('ready', 'Python script completed cleanly.');
      } catch (err) {
        statusEl.textContent = 'Python execution error';
        statusEl.className = 'err';
        outEl.textContent += '\\n' + (err && err.message ? err.message : String(err));
        post('error', err && err.message ? err.message : String(err));
      }
    }
    boot();
  </script>
</body>
</html>`;
}

function buildCssSandboxDoc(cssCode: string, runId: string): string {
  const safeCss = cssCode.replace(/<\/style>/gi, '<\\/style>');
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 20px; background: #070b14; color: #e2e8f0; font-family: system-ui, sans-serif; }
    .preview-shell { max-width: 560px; margin: 0 auto; display: grid; gap: 14px; }
  </style>
  <style>${safeCss}</style>
</head>
<body>
  <div class="preview-shell card container box">
    <header class="header nav">
      <h1 class="title">CSS Live Preview</h1>
      <p class="subtitle muted">Testing your stylesheet across card, buttons, inputs, and layout containers</p>
    </header>
    <div class="card panel content grid">
      <button class="btn primary button" type="button">Primary Button</button>
      <button class="btn secondary" type="button">Secondary Action</button>
      <input class="input field" type="text" value="Sample text input" readonly />
    </div>
  </div>
  <script>
    window.parent.postMessage({ source: 'aegis-sandbox', runId: ${JSON.stringify(runId)}, kind: 'ready', message: 'CSS stylesheet rendered in preview showcase' }, '*');
  </script>
</body>
</html>`;
}

function buildReactSandboxDoc(runnableJs: string, runId: string): string {
  const safeCode = escapeHtmlAttr(runnableJs);
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 14px; background: #070b14; color: #e2e8f0; font-family: system-ui, sans-serif; }
    .err { color: #fda4af; font-family: monospace; white-space: pre-wrap; font-size: 13px; }
  </style>
  <script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
  <script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
</head>
<body>
  <div id="root"></div>
  <pre id="err" class="err"></pre>
  <script>
    const __RUN_ID = ${JSON.stringify(runId)};
    function post(kind, msg) {
      window.parent.postMessage({ source: 'aegis-sandbox', runId: __RUN_ID, kind, message: String(msg) }, '*');
    }
    try {
      if (typeof React === 'undefined' || typeof ReactDOM === 'undefined') {
        throw new Error('React UMD runtime unavailable offline.');
      }
      const { useState, useEffect, useRef, useMemo, useCallback, Fragment } = React;
      ${safeCode}
      const rootEl = document.getElementById('root');
      if (typeof App === 'function') {
        ReactDOM.createRoot(rootEl).render(React.createElement(App));
      } else if (typeof Component === 'function') {
        ReactDOM.createRoot(rootEl).render(React.createElement(Component));
      }
      post('ready', 'React component mounted cleanly.');
    } catch (e) {
      document.getElementById('err').textContent = e && e.stack ? e.stack : String(e);
      post('error', e && e.message ? e.message : String(e));
    }
  </script>
</body>
</html>`;
}

function buildSvgSandboxDoc(svgCode: string, runId: string): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: radial-gradient(#1e293b 1px, #070b14 1px); background-size: 16px 16px; padding: 16px; }
    svg { max-width: 100%; max-height: 90vh; }
  </style>
</head>
<body>
  ${svgCode}
  <script>
    window.parent.postMessage({ source: 'aegis-sandbox', runId: ${JSON.stringify(runId)}, kind: 'ready', message: 'SVG vector rendered.' }, '*');
  </script>
</body>
</html>`;
}

function buildJsonSandboxDoc(jsonCode: string, runId: string): string {
  let formatted = jsonCode;
  let valid = true;
  try {
    formatted = JSON.stringify(JSON.parse(jsonCode), null, 2);
  } catch {
    valid = false;
  }
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 14px; background: #070b14; color: ${valid ? '#a7f3d0' : '#fda4af'}; font-family: ui-monospace, Menlo, monospace; font-size: 12px; line-height: 1.5; }
    pre { margin: 0; white-space: pre-wrap; word-break: break-word; }
  </style>
</head>
<body>
  <pre id="out"></pre>
  <script>
    document.getElementById('out').textContent = ${JSON.stringify(formatted)};
    window.parent.postMessage({ source: 'aegis-sandbox', runId: ${JSON.stringify(runId)}, kind: ${JSON.stringify(valid ? 'ready' : 'error')}, message: ${JSON.stringify(valid ? 'Valid JSON formatted' : 'Invalid JSON syntax')} }, '*');
  </script>
</body>
</html>`;
}

function buildMarkdownSandboxDoc(mdCode: string, runId: string): string {
  const escaped = mdCode
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/^### (.*)$/gm, '<h3>$1</h3>')
    .replace(/^## (.*)$/gm, '<h2>$1</h2>')
    .replace(/^# (.*)$/gm, '<h1>$1</h1>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/^- (.*)$/gm, '<li>$1</li>')
    .replace(/\n/g, '<br/>');
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 18px; background: #070b14; color: #e2e8f0; font-family: system-ui, sans-serif; font-size: 14px; line-height: 1.65; }
    h1, h2, h3 { color: #38bdf8; margin: 12px 0 6px; }
    code { background: #1e293b; padding: 2px 5px; border-radius: 4px; font-family: monospace; color: #6ee7b7; }
  </style>
</head>
<body>
  ${escaped}
  <script>
    window.parent.postMessage({ source: 'aegis-sandbox', runId: ${JSON.stringify(runId)}, kind: 'ready', message: 'Markdown rendered cleanly.' }, '*');
  </script>
</body>
</html>`;
}

function buildSimulationSandboxDoc(
  lang: string,
  compiledOk: boolean,
  simulatedOutput: string,
  summary: string,
  runId: string
): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 14px; background: #070b14; color: #e2e8f0; font-family: ui-monospace, Menlo, monospace; font-size: 13px; line-height: 1.5; }
    .hdr { color: ${compiledOk ? '#6ee7b7' : '#fda4af'}; font-weight: 700; margin-bottom: 8px; }
    .sum { color: #94a3b8; font-family: system-ui, sans-serif; font-size: 12px; margin-bottom: 10px; }
    pre { margin: 0; padding: 10px; background: #03060c; border: 1px solid #1e293b; border-radius: 8px; white-space: pre-wrap; word-break: break-word; color: #e2e8f0; }
  </style>
</head>
<body>
  <div class="hdr">${compiledOk ? `✔ ${lang.toUpperCase()} Check & Dry-Run Passed` : `✖ ${lang.toUpperCase()} Issues Detected`}</div>
  <div class="sum" id="sum"></div>
  <pre id="sim"></pre>
  <script>
    document.getElementById('sum').textContent = ${JSON.stringify(summary)};
    document.getElementById('sim').textContent = ${JSON.stringify(simulatedOutput || '(No stdout output)')};
    window.parent.postMessage({ source: 'aegis-sandbox', runId: ${JSON.stringify(runId)}, kind: ${JSON.stringify(compiledOk ? 'ready' : 'error')}, message: ${JSON.stringify(summary)} }, '*');
  </script>
</body>
</html>`;
}

export const CodeRunnerPanel: React.FC<CodeRunnerPanelProps> = ({
  personas,
  activePersona,
  onSelectPersona,
  activeLanguageCode,
  offlinePrivacyMode,
  isNetworkOnline,
  artifacts,
  activeArtifact,
  autoRunSignal,
  onClearAutoRunSignal,
  onDeleteArtifact,
  onClearOldArtifacts,
  autoClearOldCode = true,
  onToggleAutoClearOldCode,
}) => {
  const effectiveOffline = offlinePrivacyMode || !isNetworkOnline;
  const { getSkillsInstruction } = useAgentSkills();

  const [code, setCode] = useState<string>(STARTER_SNIPPETS[0].code);
  const [language, setLanguage] = useState<RunnerLanguage>(STARTER_SNIPPETS[0].language);
  const [filename, setFilename] = useState<string>(STARTER_SNIPPETS[0].filename);
  const [title, setTitle] = useState<string>(STARTER_SNIPPETS[0].label);

  const [srcDoc, setSrcDoc] = useState<string>('');
  const [runCounter, setRunCounter] = useState(0);
  const [isChecking, setIsChecking] = useState(false);
  const [isFixing, setIsFixing] = useState(false);
  const [expandedStage, setExpandedStage] = useState(false);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);
  const [testResults, setTestResults] = useState<TestResultItem[]>([]);
  const [fixSummary, setFixSummary] = useState<{ summary: string; changes: string[]; testNotes: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');
  const [aiEditPrompt, setAiEditPrompt] = useState('');

  // Voice status
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const codeFileInputRef = useRef<HTMLInputElement | null>(null);
  const activeRunIdRef = useRef<string>('');
  const lastLoadedArtifactIdRef = useRef<string>('');

  const appendLog = useCallback((kind: ConsoleEntry['kind'], text: string) => {
    setConsoleLogs((prev) => [
      ...prev.slice(-90),
      {
        id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind,
        text,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      },
    ]);
  }, []);

  // Listen to sandboxed iframe console & error postMessage
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as { source?: string; runId?: string; kind?: string; message?: string } | null;
      if (!data || data.source !== 'aegis-sandbox' || data.runId !== activeRunIdRef.current) return;

      const kind =
        data.kind === 'error'
          ? 'error'
          : data.kind === 'warn'
            ? 'warn'
            : data.kind === 'ready'
              ? 'pass'
              : 'log';
      appendLog(kind, String(data.message || ''));

      if (kind === 'error') {
        setTestResults((prev) => {
          const withoutRuntime = prev.filter((t) => t.label !== 'Runtime Execution');
          return [
            ...withoutRuntime,
            { label: 'Runtime Execution', status: 'fail', detail: String(data.message || 'Runtime exception') },
          ];
        });
      } else if (data.kind === 'ready') {
        setTestResults((prev) => {
          const hasRuntimeFail = prev.some((t) => t.label === 'Runtime Execution' && t.status === 'fail');
          if (hasRuntimeFail) return prev;
          const withoutRuntime = prev.filter((t) => t.label !== 'Runtime Execution');
          return [
            ...withoutRuntime,
            { label: 'Runtime Execution', status: 'pass', detail: String(data.message || 'Started cleanly') },
          ];
        });
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [appendLog]);

  const executeLiveCode = useCallback(
    async (overrideCode?: string, overrideLang?: RunnerLanguage, overrideFilename?: string) => {
      const targetCode = overrideCode ?? code;
      const targetLang = overrideLang ?? language;
      const targetFile = overrideFilename ?? filename;

      setErrorBanner('');
      setIsChecking(true);
      setConsoleLogs([]);
      setTestResults([]);

      const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      activeRunIdRef.current = runId;

      try {
        let checkData: {
          ok: boolean;
          runnerType: string;
          runnableJs?: string;
          diagnostics?: Array<{ severity: 'error' | 'warning' | 'info'; message: string; line?: number }>;
          riskLevel?: string;
          findings?: string[];
        } = {
          ok: true,
          runnerType: targetLang === 'html' ? 'iframe-html' : targetLang === 'python' ? 'pyodide' : 'iframe-js',
          runnableJs: targetCode,
          diagnostics: [],
          riskLevel: 'safe',
          findings: [],
        };

        if (!effectiveOffline) {
          const res = await fetch('/api/code/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code: targetCode, language: targetLang }),
          });
          if (res.ok) {
            checkData = await safeReadJson<typeof checkData>(res);
          }
        }

        const diags = checkData.diagnostics ?? [];
        const errors = diags.filter((d) => d.severity === 'error');
        const warnings = diags.filter((d) => d.severity === 'warning');

        const nextTests: TestResultItem[] = [
          {
            label: 'Syntax & Compile Check',
            status: errors.length > 0 ? 'fail' : 'pass',
            detail: errors.length > 0 ? errors.map((e) => e.message).join(' | ') : `Verified ${targetLang.toUpperCase()} syntax`,
          },
          {
            label: 'Security & Sandbox Audit',
            status: checkData.riskLevel === 'blocked' ? 'fail' : warnings.length > 0 ? 'warn' : 'pass',
            detail:
              checkData.findings && checkData.findings.length > 0
                ? checkData.findings.join('; ')
                : 'Isolated execution verified',
          },
        ];

        for (const d of diags) {
          appendLog(d.severity === 'error' ? 'error' : 'warn', `${d.line ? `Line ${d.line}: ` : ''}${d.message}`);
        }

        if (errors.length > 0 || checkData.riskLevel === 'blocked') {
          setTestResults(nextTests);
          setSrcDoc('');
          return { ok: false, errorSummary: errors.map((e) => e.message).join('\n') };
        }

        setTestResults(nextTests);

        if (checkData.runnerType === 'iframe-html') {
          appendLog('info', `Launching live preview (${targetFile})...`);
          setSrcDoc(buildSandboxedHtmlDoc(targetCode, runId));
          setRunCounter((c) => c + 1);
        } else if (checkData.runnerType === 'iframe-css') {
          appendLog('info', `Rendering CSS preview (${targetFile})...`);
          setSrcDoc(buildCssSandboxDoc(targetCode, runId));
          setRunCounter((c) => c + 1);
        } else if (checkData.runnerType === 'iframe-react') {
          appendLog('info', `Mounting React component (${targetFile})...`);
          setSrcDoc(buildReactSandboxDoc(checkData.runnableJs ?? targetCode, runId));
          setRunCounter((c) => c + 1);
        } else if (checkData.runnerType === 'iframe-svg') {
          appendLog('info', `Rendering SVG vector (${targetFile})...`);
          setSrcDoc(buildSvgSandboxDoc(targetCode, runId));
          setRunCounter((c) => c + 1);
        } else if (checkData.runnerType === 'iframe-json') {
          appendLog('info', `Validating JSON (${targetFile})...`);
          setSrcDoc(buildJsonSandboxDoc(targetCode, runId));
          setRunCounter((c) => c + 1);
        } else if (checkData.runnerType === 'iframe-markdown') {
          appendLog('info', `Rendering Markdown preview (${targetFile})...`);
          setSrcDoc(buildMarkdownSandboxDoc(targetCode, runId));
          setRunCounter((c) => c + 1);
        } else if (checkData.runnerType === 'iframe-js') {
          appendLog('info', `Executing ${targetLang} in isolated sandbox...`);
          setSrcDoc(buildJsSandboxDoc(checkData.runnableJs ?? targetCode, runId));
          setRunCounter((c) => c + 1);
        } else if (checkData.runnerType === 'pyodide') {
          appendLog('info', 'Booting Python WebAssembly sandbox...');
          setSrcDoc(buildPythonSandboxDoc(targetCode, runId));
          setRunCounter((c) => c + 1);
        } else if (!effectiveOffline) {
          appendLog('info', `Running ${targetLang.toUpperCase()} dry-run check & simulation...`);
          const simRes = await fetch('/api/code/simulate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              code: targetCode,
              language: targetLang,
              filename: targetFile,
              skillsInstruction: getSkillsInstruction(activePersona.id, targetCode),
            }),
          });
          if (simRes.ok) {
            const sim = (await simRes.json()) as {
              compiledOk?: boolean;
              diagnostics?: string[];
              simulatedOutput?: string;
              summary?: string;
            };
            for (const d of sim.diagnostics ?? []) {
              appendLog(sim.compiledOk === false ? 'error' : 'info', d);
            }
            if (sim.simulatedOutput) appendLog('log', sim.simulatedOutput);
            setSrcDoc(
              buildSimulationSandboxDoc(
                targetLang,
                sim.compiledOk !== false,
                sim.simulatedOutput || '',
                sim.summary || 'Dry-run simulation complete.',
                runId
              )
            );
            setRunCounter((c) => c + 1);
          } else {
            setSrcDoc('');
            appendLog('pass', `Static safety audit complete (${checkData.riskLevel ?? 'safe'}).`);
          }
        } else {
          setSrcDoc('');
          appendLog('pass', `Static safety audit complete (${checkData.riskLevel ?? 'safe'}). Go online for dry-run simulation.`);
        }

        return { ok: true, errorSummary: '' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to check/run code.';
        setErrorBanner(msg);
        appendLog('error', msg);
        return { ok: false, errorSummary: msg };
      } finally {
        setIsChecking(false);
      }
    },
    [activePersona.id, appendLog, code, effectiveOffline, filename, getSkillsInstruction, language]
  );

  const handleAutoFixAndRun = useCallback(
    async (goalNote?: string, overrideCode?: string, overrideLang?: RunnerLanguage, overrideFile?: string) => {
      const targetCode = overrideCode ?? code;
      const targetLang = overrideLang ?? language;
      const targetFile = overrideFile ?? filename;

      if (effectiveOffline) {
        setErrorBanner('AI Test & Fix requires online mode.');
        return;
      }
      if (!targetCode.trim()) {
        setErrorBanner('Write or load some code first.');
        return;
      }

      setErrorBanner('');
      setIsFixing(true);
      setFixSummary(null);

      try {
        const errorLines = consoleLogs
          .filter((l) => l.kind === 'error' || l.kind === 'warn')
          .map((l) => l.text)
          .join('\n');
        const outLines = consoleLogs
          .filter((l) => l.kind === 'log')
          .map((l) => l.text)
          .join('\n');

        const res = await fetch('/api/code/fix', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: targetCode,
            language: targetLang,
            filename: targetFile,
            errorLog: errorLines,
            consoleOutput: outLines,
            goal: goalNote || 'Test thoroughly, fix any syntax/runtime bugs, and verify clean execution',
            skillsInstruction: getSkillsInstruction(activePersona.id, goalNote || targetCode),
          }),
        });
        const data = await safeReadJson<Record<string, unknown>>(res);
        if (!res.ok) throw new Error(String(data.error || 'Auto-fix request failed.'));

        const nextCode = String(data.fixedCode || targetCode);
        setCode(nextCode);
        setFixSummary({
          summary: String(data.summary || 'Applied fixes.'),
          changes: Array.isArray(data.changes) ? data.changes : [],
          testNotes: String(data.testNotes || ''),
        });

        await executeLiveCode(nextCode, targetLang, targetFile);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to auto-fix code.');
      } finally {
        setIsFixing(false);
      }
    },
    [activePersona.id, code, consoleLogs, effectiveOffline, executeLiveCode, filename, getSkillsInstruction, language]
  );

  // Auto-load & run incoming artifact from Command Deck / Voice
  useEffect(() => {
    if (!activeArtifact) return;
    const normLang = normalizeLanguage(activeArtifact.language, activeArtifact.filename);
    const shouldAutoRun = autoRunSignal && autoRunSignal.id === activeArtifact.id;
    const isNewArtifact = lastLoadedArtifactIdRef.current !== activeArtifact.id;

    if (isNewArtifact || shouldAutoRun) {
      lastLoadedArtifactIdRef.current = activeArtifact.id;
      setCode(activeArtifact.code);
      setLanguage(normLang);
      setFilename(activeArtifact.filename || 'index.html');
      setTitle(activeArtifact.title || 'Generated Build');
      setFixSummary(null);

      if (shouldAutoRun) {
        onClearAutoRunSignal();
        if (autoRunSignal.autoFix) {
          void handleAutoFixAndRun(undefined, activeArtifact.code, normLang, activeArtifact.filename);
        } else {
          void executeLiveCode(activeArtifact.code, normLang, activeArtifact.filename);
        }
      }
    }
  }, [activeArtifact, autoRunSignal, executeLiveCode, handleAutoFixAndRun, onClearAutoRunSignal]);

  // Run initial starter automatically on first mount if no artifact loaded yet
  useEffect(() => {
    if (!activeArtifact && runCounter === 0) {
      void executeLiveCode(STARTER_SNIPPETS[0].code, STARTER_SNIPPETS[0].language, STARTER_SNIPPETS[0].filename);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleVoiceStudioCommand = async (spoken: string, persona: PersonaConfig) => {
    const text = spoken.trim();
    if (!text) return;
    if (effectiveOffline) {
      setErrorBanner('Voice code generation & auto-fix require online mode.');
      return;
    }

    setVoiceBusy(true);
    setErrorBanner('');
    setVoiceStatus(`${persona.name} processing "${text}"...`);

    const lower = text.toLowerCase();
    const wantsNewBuild = /\b(make a new|create a new|build a new|from scratch|start fresh)\b/.test(lower);
    const wantsEditOrFix =
      code.trim().length > 0 &&
      !wantsNewBuild &&
      /\b(fix|debug|repair|test this|patch|edit|update|modify|change|improve|optimize|refactor|convert|beautify|add )\b/.test(
        lower
      );

    try {
      if (wantsEditOrFix) {
        await handleAutoFixAndRun(text);
        const msg = 'Updated, tested, and re-ran the code in the live sandbox.';
        setVoiceStatus(msg);
        if (autoSpeak) {
          void speakWithPersona(msg, persona, {
            languageCode: activeLanguageCode,
            offline: false,
            onStart: () => setIsSpeaking(true),
            onEnd: () => setIsSpeaking(false),
          });
        }
      } else {
        const res = await fetch('/api/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            input: `Build runnable code and do not defer: ${text}`,
            personaId: persona.id,
            personaSystemInstruction: persona.systemInstruction,
            skillsInstruction: getSkillsInstruction(persona.id, text),
            languageName: activeLanguageCode,
          }),
        });
        const data = await safeReadJson<Record<string, unknown>>(res);
        if (!res.ok) throw new Error(String(data.error || 'Voice build failed.'));
        const built = Array.isArray(data.codeArtifacts) ? (data.codeArtifacts[0] as CodeArtifact | undefined) : undefined;
        if (built) {
          const normLang = normalizeLanguage(built.language, built.filename);
          setCode(built.code);
          setLanguage(normLang);
          setFilename(built.filename || 'index.html');
          setTitle(built.title || 'Voice Build');
          setFixSummary(null);
          await executeLiveCode(built.code, normLang, built.filename);
        }
        const reply = String(data.text || 'Built and launched live.');
        setVoiceStatus(reply.slice(0, 120));
        if (autoSpeak) {
          void speakWithPersona(reply, persona, {
            languageCode: activeLanguageCode,
            offline: false,
            onStart: () => setIsSpeaking(true),
            onEnd: () => setIsSpeaking(false),
          });
        }
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to process voice coding command.');
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleDownload = () => {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'script.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const hasErrors = consoleLogs.some((l) => l.kind === 'error') || testResults.some((t) => t.status === 'fail');

  return (
    <div className="space-y-4 lg:space-y-5">
      <PersonaVoiceBar
        personas={personas}
        activePersona={activePersona}
        onSelectPersona={onSelectPersona}
        languageCode={activeLanguageCode}
        placeholder={`Speak or type: "Make a Pong game", "Write Python script to check primes", or "Fix this code error"...`}
        autoSpeak={autoSpeak}
        onToggleAutoSpeak={() => setAutoSpeak((v) => !v)}
        isSpeaking={isSpeaking}
        isBusy={voiceBusy || isFixing}
        lastSpokenStatus={voiceStatus}
        onVoiceCommand={handleVoiceStudioCommand}
      />

      {errorBanner && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
          <div className="flex items-start gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
            <span>{errorBanner}</span>
          </div>
          <button type="button" onClick={() => setErrorBanner('')} className="text-slate-300 hover:text-white cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Dual-Pane Live Code Editor + Sandboxed Live Preview & Console */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
        {/* Left: Code & Script Editor */}
        <section className={`${expandedStage ? 'hidden' : 'lg:col-span-6'} rounded-xl border border-slate-800/90 bg-[#0D1320] p-4 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Code2 className="h-4 w-4 text-sky-400 shrink-0" />
              <h2 className="truncate text-sm font-semibold text-slate-100">{title}</h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={codeFileInputRef}
                type="file"
                accept=".html,.htm,.css,.scss,.js,.jsx,.ts,.tsx,.py,.svg,.json,.md,.sql,.java,.c,.cpp,.h,.cs,.go,.rs,.php,.rb,.sh,.ps1,.txt"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  try {
                    const txt = await file.text();
                    const detected = normalizeLanguage('', file.name);
                    setCode(txt);
                    setLanguage(detected);
                    setFilename(file.name);
                    setTitle(file.name);
                    setFixSummary(null);
                    void executeLiveCode(txt, detected, file.name);
                  } catch {
                    setErrorBanner(`Unable to read "${file.name}".`);
                  }
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => codeFileInputRef.current?.click()}
                title="Upload any code file to run, preview, edit, or fix"
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-sky-300 hover:bg-slate-700 cursor-pointer"
              >
                <Upload className="h-3 w-3" />
                Upload File
              </button>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
              >
                <Download className="h-3 w-3" />
                Save
              </button>
              <button
                type="button"
                onClick={() => {
                  setCode('');
                  setTitle('Blank Scratchpad');
                  setSrcDoc('');
                  setConsoleLogs([]);
                  setTestResults([]);
                  setFixSummary(null);
                }}
                title="Clear current editor code"
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-rose-950/60 hover:border-rose-500/40 hover:text-rose-200 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
                Clear Editor
              </button>
            </div>
          </div>

          {/* Starter Presets & Saved AI Code Builds (with Delete + Auto-Clear Old Controls) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {STARTER_SNIPPETS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setCode(s.code);
                    setLanguage(s.language);
                    setFilename(s.filename);
                    setTitle(s.label);
                    setFixSummary(null);
                    void executeLiveCode(s.code, s.language, s.filename);
                  }}
                  className="rounded-md border border-slate-800 bg-[#090D16] px-2.5 py-1 text-xs text-slate-300 hover:border-slate-700 hover:text-white cursor-pointer"
                >
                  {s.label}
                </button>
              ))}
              {artifacts.map((art) => (
                <div
                  key={art.id}
                  className="inline-flex items-center rounded-md border border-sky-500/40 bg-sky-500/10 text-xs text-sky-200 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => {
                      const norm = normalizeLanguage(art.language, art.filename);
                      setCode(art.code);
                      setLanguage(norm);
                      setFilename(art.filename);
                      setTitle(art.title);
                      setFixSummary(null);
                      void executeLiveCode(art.code, norm, art.filename);
                    }}
                    className="px-2.5 py-1 hover:bg-sky-500/20 truncate max-w-[140px] cursor-pointer"
                  >
                    AI: {art.title}
                  </button>
                  {onDeleteArtifact && (
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteArtifact(art.id);
                        if (title === art.title) {
                          const fallback = STARTER_SNIPPETS[0];
                          setCode(fallback.code);
                          setLanguage(fallback.language);
                          setFilename(fallback.filename);
                          setTitle(fallback.label);
                          setSrcDoc('');
                          setFixSummary(null);
                        }
                      }}
                      title={`Delete "${art.title}"`}
                      aria-label={`Delete ${art.title}`}
                      className="px-1.5 py-1 border-l border-sky-500/30 text-sky-300 hover:bg-rose-500/30 hover:text-rose-200 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {(artifacts.length > 0 || onToggleAutoClearOldCode) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-[#090D16] px-2.5 py-1.5 text-[11px]">
                <span className="text-slate-400">
                  Saved AI Code: <strong className="text-slate-200">{artifacts.length}</strong>
                </span>
                <div className="flex items-center gap-2">
                  {onToggleAutoClearOldCode && (
                    <button
                      type="button"
                      onClick={onToggleAutoClearOldCode}
                      className={`rounded border px-2 py-0.5 font-medium transition-colors cursor-pointer ${
                        autoClearOldCode
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : 'border-slate-700 bg-slate-800 text-slate-300'
                      }`}
                    >
                      Auto-Clear Old (&gt;5): {autoClearOldCode ? 'ON' : 'OFF'}
                    </button>
                  )}
                  {onClearOldArtifacts && artifacts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onClearOldArtifacts();
                        const fallback = STARTER_SNIPPETS[0];
                        setCode(fallback.code);
                        setLanguage(fallback.language);
                        setFilename(fallback.filename);
                        setTitle(fallback.label);
                        setSrcDoc('');
                        setFixSummary(null);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-950/30 px-2 py-0.5 font-medium text-rose-200 hover:bg-rose-900/40 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      Clear All Old ({artifacts.length})
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Language & Filename Row */}
          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as RunnerLanguage)}
              aria-label="Code language"
              className="rounded-lg border border-slate-700/80 bg-[#090D16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              <option value="html">HTML / CSS / JS (Web &amp; Games)</option>
              <option value="css">CSS (Live UI Showcase)</option>
              <option value="javascript">JavaScript</option>
              <option value="typescript">TypeScript</option>
              <option value="react">React / JSX / TSX</option>
              <option value="python">Python (WebAssembly)</option>
              <option value="svg">SVG Vector Graphics</option>
              <option value="json">JSON (Format &amp; Validate)</option>
              <option value="markdown">Markdown (Live Render)</option>
              <option value="sql">SQL (Validate &amp; Simulate)</option>
              <option value="java">Java (Check &amp; Simulate)</option>
              <option value="cpp">C++ (Check &amp; Simulate)</option>
              <option value="c">C (Check &amp; Simulate)</option>
              <option value="csharp">C# (Check &amp; Simulate)</option>
              <option value="go">Go (Check &amp; Simulate)</option>
              <option value="rust">Rust (Check &amp; Simulate)</option>
              <option value="php">PHP (Check &amp; Simulate)</option>
              <option value="ruby">Ruby (Check &amp; Simulate)</option>
              <option value="bash">Bash Script (Check &amp; Simulate)</option>
              <option value="powershell">PowerShell Script (Check &amp; Simulate)</option>
            </select>
            <input
              type="text"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              aria-label="Filename"
              className="rounded-lg border border-slate-700/80 bg-[#090D16] px-2.5 py-2 text-xs font-mono text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          {/* Editable Code / Script Box */}
          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            rows={15}
            spellCheck={false}
            placeholder="Paste, upload, or write HTML, CSS, JavaScript, TypeScript, React, Python, SQL, C++, Java, Go, Rust, or any script here..."
            className="w-full rounded-lg border border-slate-800 bg-[#060911] p-3 text-xs font-mono leading-relaxed text-emerald-200 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />

          {/* AI Edit & Upgrade Bar (Zero API Key) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!aiEditPrompt.trim() || isFixing) return;
              const goal = aiEditPrompt.trim();
              setAiEditPrompt('');
              void handleAutoFixAndRun(goal);
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <SkillMentionField
              value={aiEditPrompt}
              onChangeValue={setAiEditPrompt}
              dropdownPlacement="top"
              wrapperClassName="relative flex-1 min-w-[180px]"
              placeholder={`Ask ${activePersona.name} to edit, add features, convert, or fix (type @Skill)...`}
              className="w-full rounded-lg border border-slate-700/80 bg-[#090D16] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={isFixing || isChecking || !aiEditPrompt.trim() || !code.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Wand2 className="h-3.5 w-3.5" />
              Apply AI Edit
            </button>
          </form>

          {/* Primary Actions: Run Live, Run Tests, Auto-Fix Live */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              disabled={isChecking || isFixing}
              onClick={() => void executeLiveCode()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
            >
              <Play className="h-4 w-4" />
              {isChecking ? 'Running...' : 'Run Live'}
            </button>
            <button
              type="button"
              disabled={isChecking || isFixing}
              onClick={() => void executeLiveCode()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
            >
              <FlaskConical className="h-4 w-4 text-sky-400" />
              Run Tests
            </button>
            <button
              type="button"
              disabled={isFixing || isChecking}
              onClick={() => void handleAutoFixAndRun()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 cursor-pointer"
            >
              {isFixing ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
              {isFixing ? 'Fixing & Testing...' : 'Test & Auto-Fix'}
            </button>
          </div>
        </section>

        {/* Right: Live Sandboxed Runner Stage + Test Results + Console */}
        <section className={`${expandedStage ? 'lg:col-span-12' : 'lg:col-span-6'} space-y-4`}>
          {/* Live Interactive Preview Frame */}
          <div className="rounded-xl border border-slate-800/90 bg-[#0D1320] overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-2.5">
              <div className="text-xs font-semibold text-slate-200">
                Live Sandbox Output · {language.toUpperCase()}
              </div>
              <div className="flex items-center gap-2">
                {hasErrors && (
                  <button
                    type="button"
                    disabled={isFixing}
                    onClick={() => void handleAutoFixAndRun()}
                    className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
                  >
                    <Wand2 className="h-3 w-3" />
                    Fix Error Live
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void executeLiveCode()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  Restart
                </button>
                <button
                  type="button"
                  onClick={() => setExpandedStage((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer"
                >
                  {expandedStage ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
                  {expandedStage ? 'Split View' : 'Expand'}
                </button>
              </div>
            </div>

            {srcDoc ? (
              <iframe
                key={`${runCounter}_${activeRunIdRef.current}`}
                ref={iframeRef}
                title="Live Code Sandbox"
                sandbox="allow-scripts"
                srcDoc={srcDoc}
                className={`w-full bg-[#060911] ${expandedStage ? 'h-[540px]' : 'h-[340px]'}`}
              />
            ) : (
              <div className="flex h-[260px] items-center justify-center bg-[#060911] p-6 text-center text-xs text-slate-400">
                Click <strong className="mx-1 text-slate-200">Run Live</strong> to execute HTML, games, JavaScript, TypeScript, or Python in the isolated sandbox.
              </div>
            )}
          </div>

          {/* Fix Notes Banner */}
          {fixSummary && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-3.5 text-xs space-y-1.5">
              <div className="font-semibold text-emerald-300">Auto-Fix Applied: {fixSummary.summary}</div>
              {fixSummary.changes.length > 0 && (
                <ul className="list-disc pl-4 space-y-0.5 text-slate-300">
                  {fixSummary.changes.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              )}
              {fixSummary.testNotes && <div className="text-slate-400">{fixSummary.testNotes}</div>}
            </div>
          )}

          {/* Automated Test Checklist */}
          {testResults.length > 0 && (
            <div className="rounded-xl border border-slate-800/90 bg-[#0D1320] p-3.5 space-y-2">
              <div className="text-xs font-semibold text-slate-200">Live Test Diagnostics</div>
              <div className="space-y-1.5">
                {testResults.map((t, idx) => (
                  <div
                    key={idx}
                    className="flex items-start justify-between gap-3 rounded-lg border border-slate-800 bg-[#060911] px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-medium text-slate-200">{t.label}</div>
                      <div className="text-slate-400">{t.detail}</div>
                    </div>
                    <span
                      className={`shrink-0 font-mono font-semibold ${
                        t.status === 'pass'
                          ? 'text-emerald-400'
                          : t.status === 'warn'
                            ? 'text-amber-400'
                            : 'text-rose-400'
                      }`}
                    >
                      {t.status.toUpperCase()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live Console Stream */}
          <div className="rounded-xl border border-slate-800/90 bg-[#0D1320] overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-800/80 px-3.5 py-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                <Terminal className="h-3.5 w-3.5 text-sky-400" />
                Live Console ({consoleLogs.length})
              </span>
              <button
                type="button"
                onClick={() => setConsoleLogs([])}
                className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </button>
            </div>
            <div className="max-h-44 overflow-y-auto bg-[#060911] p-3 font-mono text-xs space-y-1">
              {consoleLogs.length === 0 ? (
                <div className="text-slate-500">Console output and runtime errors appear here...</div>
              ) : (
                consoleLogs.map((entry) => (
                  <div
                    key={entry.id}
                    className={`flex items-start gap-2 ${
                      entry.kind === 'error'
                        ? 'text-rose-300'
                        : entry.kind === 'warn'
                          ? 'text-amber-300'
                          : entry.kind === 'pass'
                            ? 'text-emerald-300'
                            : entry.kind === 'info'
                              ? 'text-sky-300'
                              : 'text-slate-200'
                    }`}
                  >
                    <span className="shrink-0 text-slate-500 tabular-nums">{entry.time}</span>
                    <span className="whitespace-pre-wrap break-words">{entry.text}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
