import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Eraser,
  Eye,
  Monitor,
  MousePointerClick,
  Play,
  ShieldAlert,
  Sparkles,
  Square,
  VideoOff,
} from 'lucide-react';
import type {
  CadenceMode,
  CursorSpeedMode,
  IslandPositionMode,
  IslandUiState,
  PcActionLogEntry,
  PcControlConfig,
  PcInputAction,
  PcInputActionType,
  PersonaConfig,
  ScreenCaptureBackend,
} from '../types/assistant';
import { ALL_PC_INPUT_ACTIONS, computeCaptureIntervalMs } from '../utils/pcControlEngine';

interface PcControlPanelProps {
  activePersona: PersonaConfig;
  island: IslandUiState;
  onUpdateIsland: (updater: (prev: IslandUiState) => IslandUiState) => void;
  pcConfig: PcControlConfig;
  onUpdatePcConfig: (updater: (prev: PcControlConfig) => PcControlConfig) => void;
  onExecutePcAction: (action: PcInputAction) => void;
  onStopTakeover: () => void;
  onClearOverlay: () => void;
  actionLog: PcActionLogEntry[];
  loopbackConnected: boolean;
}

export const PcControlPanel: React.FC<PcControlPanelProps> = ({
  activePersona,
  island,
  onUpdateIsland,
  pcConfig,
  onUpdatePcConfig,
  onExecutePcAction,
  onStopTakeover,
  onClearOverlay,
  actionLog,
  loopbackConnected,
}) => {
  const [selectedAction, setSelectedAction] = useState<PcInputActionType>('click');
  const [coordX, setCoordX] = useState<number>(50);
  const [coordY, setCoordY] = useState<number>(48);
  const [toX, setToX] = useState<number>(72);
  const [toY, setToY] = useState<number>(62);
  const [actionText, setActionText] = useState<string>('Hello from AEGIS PC Control');
  const [hotkeyVal, setHotkeyVal] = useState<string>('ctrl+s');
  const [scrollDelta, setScrollDelta] = useState<number>(-280);
  const [waitMs, setWaitMs] = useState<number>(600);
  const [targetApp, setTargetApp] = useState<string>('notepad');
  const [noteLabel, setNoteLabel] = useState<string>('Focus Target');
  const [guidanceText, setGuidanceText] = useState<string>('Review and confirm target area before clicking.');

  // Screen capture state (OS-native getDisplayMedia or Bridge screen frame)
  const [captureActive, setCaptureActive] = useState(false);
  const [captureFrameUrl, setCaptureFrameUrl] = useState<string>('');
  const [captureStatusMsg, setCaptureStatusMsg] = useState<string>('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stopScreenCapture = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCaptureActive(false);
    setCaptureStatusMsg('Screen capture stopped.');
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  useEffect(() => {
    if (!captureActive) return;
    const intervalMs = computeCaptureIntervalMs(pcConfig.fpsOrInterval, pcConfig.cadenceMode);
    const timer = window.setInterval(async () => {
      if (streamRef.current && videoRef.current && videoRef.current.readyState >= 2) {
        const video = videoRef.current;
        const canvas = canvasRef.current || document.createElement('canvas');
        canvasRef.current = canvas;
        canvas.width = Math.min(960, video.videoWidth || 960);
        canvas.height = Math.min(540, video.videoHeight || 540);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          setCaptureFrameUrl(canvas.toDataURL('image/jpeg', 0.72));
        }
        return;
      }

      if (loopbackConnected) {
        try {
          const resp = await fetch(
            `http://127.0.0.1:47891/screen-capture?backend=${encodeURIComponent(pcConfig.screenCapture)}`,
            { signal: AbortSignal.timeout(1200) }
          );
          if (resp.ok) {
            const data = (await resp.json()) as { ok?: boolean; imageBase64?: string; imageDataUrl?: string };
            const resolvedUrl =
              data.imageDataUrl || (data.imageBase64 ? `data:image/jpeg;base64,${data.imageBase64}` : '');
            if (data.ok && resolvedUrl) {
              setCaptureFrameUrl(resolvedUrl);
            }
          }
        } catch {
          // ignore transient frame read
        }
      }
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [captureActive, pcConfig.fpsOrInterval, pcConfig.cadenceMode, pcConfig.screenCapture, loopbackConnected]);

  const startScreenCapture = async () => {
    setCaptureStatusMsg('');
    if (loopbackConnected && (pcConfig.screenCapture === 'mss' || pcConfig.screenCapture === 'dxcam')) {
      setCaptureActive(true);
      setCaptureStatusMsg(`Streaming live desktop via ${pcConfig.screenCapture.toUpperCase()} (${pcConfig.fpsOrInterval} FPS).`);
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getDisplayMedia) {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: pcConfig.fpsOrInterval, max: 30 } },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        stream.getVideoTracks()[0]?.addEventListener('ended', () => {
          stopScreenCapture();
        });
        setCaptureActive(true);
        setCaptureStatusMsg(`OS-native screen capture active (${pcConfig.fpsOrInterval} FPS · ${pcConfig.cadenceMode}).`);
        return;
      } catch (err) {
        setCaptureStatusMsg(
          err instanceof Error
            ? `Screen capture permission dismissed (${err.message}).`
            : 'Screen capture unavailable in this context.'
        );
        return;
      }
    }

    setCaptureStatusMsg('Browser getDisplayMedia unavailable; connect AEGIS Desktop or Bridge for mss/DXCam capture.');
  };

  const handleDispatchSelected = () => {
    const action: PcInputAction = {
      id: `pc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: selectedAction,
      x: coordX,
      y: coordY,
      toX,
      toY,
      text: actionText,
      keys: hotkeyVal,
      deltaY: scrollDelta,
      durationMs: waitMs,
      app: targetApp,
      label: noteLabel,
      note: guidanceText,
      boxWidth: 18,
      boxHeight: 11,
    };
    onExecutePcAction(action);
  };

  const handleDemoAnnotation = () => {
    onExecutePcAction({
      id: `anno_demo_${Date.now()}`,
      type: 'annotate',
      x: 50,
      y: 42,
      label: `${activePersona.name} Guidance`,
      note: `${activePersona.name}: Target box, arrow trajectory, and click-through guidance active.`,
      boxWidth: 22,
      boxHeight: 12,
    });
  };

  return (
    <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Dynamic Island &amp; PC Control Studio
          </h2>
          <p className="text-xs text-slate-400">
            Shared across J.A.R.V.I.S., F.R.I.D.A.Y., E.D.I.T.H., Karen &amp; Ultron — Dry Run defaults to ON for safety
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onUpdatePcConfig((prev) => ({
                ...prev,
                dryRunMode: true,
                liveExecuteMode: false,
              }))
            }
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              pcConfig.dryRunMode
                ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                : 'border-slate-700 bg-[#090D16] text-slate-300 hover:bg-slate-800'
            }`}
          >
            Dry Run Mode (Safe Preview)
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdatePcConfig((prev) => ({
                ...prev,
                dryRunMode: false,
                liveExecuteMode: true,
              }))
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              pcConfig.liveExecuteMode && !pcConfig.dryRunMode
                ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
                : 'border-slate-700 bg-[#090D16] text-slate-300 hover:bg-slate-800'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Live Execute Mode
          </button>
          <button
            type="button"
            onClick={onStopTakeover}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 whitespace-nowrap cursor-pointer"
          >
            <Square className="h-3 w-3 fill-current" />
            Stop Takeover
          </button>
        </div>
      </div>

      {/* Island UI Configuration & Overlay Controls */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-[#090D16] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-semibold text-slate-100">Dynamic Island UI</div>
            <button
              type="button"
              onClick={() => onUpdateIsland((prev) => ({ ...prev, enabled: !prev.enabled }))}
              className={`rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                island.enabled
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-700 bg-slate-800 text-slate-300'
              }`}
            >
              {island.enabled ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <label className="block">
              <span className="block text-[11px] text-slate-400 mb-1">Position Mode</span>
              <select
                value={island.position}
                onChange={(e) => {
                  const pos = e.target.value as IslandPositionMode;
                  onUpdateIsland((prev) => ({
                    ...prev,
                    position: pos,
                    dragCoords: pos === 'top_center' ? null : prev.dragCoords,
                  }));
                }}
                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100"
              >
                <option value="top_center">Top Center</option>
                <option value="draggable">Draggable</option>
              </select>
            </label>

            <label className="block">
              <span className="block text-[11px] text-slate-400 mb-1">Pill State</span>
              <select
                value={island.pillExpanded ? 'expanded' : 'collapsed'}
                onChange={(e) =>
                  onUpdateIsland((prev) => ({ ...prev, pillExpanded: e.target.value === 'expanded' }))
                }
                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100"
              >
                <option value="collapsed">Collapsed Pill</option>
                <option value="expanded">Expanded Panel</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() =>
                onUpdateIsland((prev) => ({ ...prev, overlayClickThrough: !prev.overlayClickThrough }))
              }
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                island.overlayClickThrough
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 bg-[#111827] text-slate-300'
              }`}
            >
              Overlay Click-Through: {island.overlayClickThrough ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={handleDemoAnnotation}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 text-sky-400" />
              Test Box + Arrow + Note
            </button>

            <button
              type="button"
              onClick={onClearOverlay}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              <Eraser className="h-3.5 w-3.5" />
              Clear Overlay
            </button>
          </div>
        </div>

        {/* Screen Capture Engine Configuration */}
        <div className="rounded-xl border border-slate-800 bg-[#090D16] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Monitor className="h-4 w-4 text-sky-400" />
              <span>Screen Capture &amp; Cadence</span>
            </div>
            {captureActive ? (
              <button
                type="button"
                onClick={stopScreenCapture}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-200 cursor-pointer"
              >
                <VideoOff className="h-3.5 w-3.5" />
                Stop Capture
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void startScreenCapture()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-sky-400 cursor-pointer"
              >
                <Camera className="h-3.5 w-3.5" />
                Start Capture
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <label className="block">
              <span className="block text-[11px] text-slate-400 mb-1">Backend</span>
              <select
                value={pcConfig.screenCapture}
                onChange={(e) =>
                  onUpdatePcConfig((prev) => ({
                    ...prev,
                    screenCapture: e.target.value as ScreenCaptureBackend,
                  }))
                }
                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2 py-1.5 text-xs text-slate-100"
              >
                <option value="os_native">OS-native</option>
                <option value="mss">mss</option>
                <option value="dxcam">DXCam</option>
              </select>
            </label>

            <label className="block">
              <span className="block text-[11px] text-slate-400 mb-1">FPS / Interval</span>
              <select
                value={pcConfig.fpsOrInterval}
                onChange={(e) =>
                  onUpdatePcConfig((prev) => ({ ...prev, fpsOrInterval: Number(e.target.value) }))
                }
                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2 py-1.5 text-xs text-slate-100 tabular-nums"
              >
                <option value={1}>1 FPS (1000ms)</option>
                <option value={2}>2 FPS (500ms)</option>
                <option value={5}>5 FPS (200ms)</option>
                <option value={10}>10 FPS (100ms)</option>
                <option value={20}>20 FPS (50ms)</option>
              </select>
            </label>

            <label className="block">
              <span className="block text-[11px] text-slate-400 mb-1">Cadence Mode</span>
              <select
                value={pcConfig.cadenceMode}
                onChange={(e) =>
                  onUpdatePcConfig((prev) => ({ ...prev, cadenceMode: e.target.value as CadenceMode }))
                }
                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2 py-1.5 text-xs text-slate-100"
              >
                <option value="balanced">Balanced</option>
                <option value="fastest">Fastest</option>
              </select>
            </label>

            <label className="block">
              <span className="block text-[11px] text-slate-400 mb-1">Cursor Speed</span>
              <select
                value={pcConfig.cursorSpeed}
                onChange={(e) =>
                  onUpdatePcConfig((prev) => ({
                    ...prev,
                    cursorSpeed: e.target.value as CursorSpeedMode,
                  }))
                }
                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2 py-1.5 text-xs text-slate-100"
              >
                <option value="slow">Slow</option>
                <option value="natural">Natural</option>
                <option value="fast">Fast</option>
                <option value="instant">Instant</option>
              </select>
            </label>
          </div>

          <video ref={videoRef} className="hidden" muted playsInline />
          {captureFrameUrl ? (
            <img
              src={captureFrameUrl}
              alt="Live PC screen capture frame"
              className="w-full max-h-36 rounded-lg border border-slate-800 object-contain bg-black"
            />
          ) : (
            <div className="text-[11px] text-slate-400">
              {captureStatusMsg ||
                `Configured: ${pcConfig.screenCapture.toUpperCase()} · ${pcConfig.fpsOrInterval} FPS · ${pcConfig.cadenceMode} cadence`}
            </div>
          )}
        </div>
      </div>

      {/* Input Actions Workbench (All 11 Actions) */}
      <div className="rounded-xl border border-slate-800 bg-[#090D16] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <MousePointerClick className="h-4 w-4 text-sky-400" />
            <span>PC Input Actions (11 Actions · {activePersona.name})</span>
          </div>
          <span className="text-xs text-slate-400">
            {pcConfig.dryRunMode ? 'Dry Run: Visual overlay preview only' : 'Live Execute: Confirmation gated'}
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {ALL_PC_INPUT_ACTIONS.map((item) => {
            const active = selectedAction === item.type;
            return (
              <button
                key={item.type}
                type="button"
                onClick={() => setSelectedAction(item.type)}
                title={item.summary}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                    : 'border-slate-800 bg-[#111827] text-slate-300 hover:border-slate-700'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Dynamic Parameter Inputs for Selected Action */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1 text-xs">
          {['move', 'click', 'double_click', 'right_click', 'drag', 'scroll', 'annotate'].includes(
            selectedAction
          ) && (
            <>
              <label className="block">
                <span className="block text-[11px] text-slate-400 mb-1">X Position (%)</span>
                <input
                  type="number"
                  min={2}
                  max={98}
                  value={coordX}
                  onChange={(e) => setCoordX(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100 tabular-nums"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] text-slate-400 mb-1">Y Position (%)</span>
                <input
                  type="number"
                  min={2}
                  max={98}
                  value={coordY}
                  onChange={(e) => setCoordY(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100 tabular-nums"
                />
              </label>
            </>
          )}

          {selectedAction === 'drag' && (
            <>
              <label className="block">
                <span className="block text-[11px] text-slate-400 mb-1">Target X (%)</span>
                <input
                  type="number"
                  min={2}
                  max={98}
                  value={toX}
                  onChange={(e) => setToX(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100 tabular-nums"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] text-slate-400 mb-1">Target Y (%)</span>
                <input
                  type="number"
                  min={2}
                  max={98}
                  value={toY}
                  onChange={(e) => setToY(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100 tabular-nums"
                />
              </label>
            </>
          )}

          {selectedAction === 'type' && (
            <>
              <label className="block sm:col-span-2">
                <span className="block text-[11px] text-slate-400 mb-1">Text to Type</span>
                <input
                  type="text"
                  value={actionText}
                  onChange={(e) => setActionText(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] text-slate-400 mb-1">Target App</span>
                <input
                  type="text"
                  value={targetApp}
                  onChange={(e) => setTargetApp(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100"
                />
              </label>
            </>
          )}

          {selectedAction === 'hotkey' && (
            <label className="block sm:col-span-2">
              <span className="block text-[11px] text-slate-400 mb-1">Hotkey Combo</span>
              <input
                type="text"
                value={hotkeyVal}
                onChange={(e) => setHotkeyVal(e.target.value)}
                placeholder="ctrl+s, alt+tab, ctrl+c"
                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100 font-mono"
              />
            </label>
          )}

          {selectedAction === 'scroll' && (
            <label className="block">
              <span className="block text-[11px] text-slate-400 mb-1">Scroll Delta Y</span>
              <input
                type="number"
                value={scrollDelta}
                onChange={(e) => setScrollDelta(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100 tabular-nums"
              />
            </label>
          )}

          {selectedAction === 'wait' && (
            <label className="block">
              <span className="block text-[11px] text-slate-400 mb-1">Duration (ms)</span>
              <input
                type="number"
                min={50}
                max={10000}
                value={waitMs}
                onChange={(e) => setWaitMs(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100 tabular-nums"
              />
            </label>
          )}

          {selectedAction === 'open_app' && (
            <label className="block sm:col-span-2">
              <span className="block text-[11px] text-slate-400 mb-1">Application or URL</span>
              <input
                type="text"
                value={targetApp}
                onChange={(e) => setTargetApp(e.target.value)}
                placeholder="notepad, vscode, chrome, youtube"
                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100"
              />
            </label>
          )}

          {selectedAction === 'annotate' && (
            <>
              <label className="block">
                <span className="block text-[11px] text-slate-400 mb-1">Highlight Label</span>
                <input
                  type="text"
                  value={noteLabel}
                  onChange={(e) => setNoteLabel(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] text-slate-400 mb-1">Guidance Note</span>
                <input
                  type="text"
                  value={guidanceText}
                  onChange={(e) => setGuidanceText(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-slate-100"
                />
              </label>
            </>
          )}

          <div className="flex items-end">
            <button
              type="button"
              onClick={handleDispatchSelected}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 cursor-pointer whitespace-nowrap"
            >
              {pcConfig.dryRunMode ? <Eye className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {pcConfig.dryRunMode ? `Dry Run ${selectedAction.replace('_', ' ')}` : `Run ${selectedAction.replace('_', ' ')}`}
            </button>
          </div>
        </div>

        {/* Execution Log */}
        {actionLog.length > 0 && (
          <div className="pt-3 border-t border-slate-800 space-y-1.5 max-h-44 overflow-y-auto">
            {actionLog.slice(0, 8).map((entry) => (
              <div
                key={entry.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#111827] px-3 py-1.5 text-xs"
              >
                <div className="min-w-0 truncate text-slate-200">
                  <span className="font-semibold text-sky-300">{entry.personaName}</span>
                  <span className="mx-1.5 text-slate-600">·</span>
                  <span>{entry.summary}</span>
                </div>
                <div className="shrink-0 flex items-center gap-2 font-mono text-[11px] tabular-nums">
                  <span
                    className={
                      entry.status === 'executed'
                        ? 'text-emerald-400'
                        : entry.status === 'simulated'
                          ? 'text-sky-300'
                          : entry.status === 'awaiting_confirm'
                            ? 'text-amber-300'
                            : 'text-slate-400'
                    }
                  >
                    {entry.status}
                  </span>
                  <span className="text-slate-500">{entry.timestamp}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
