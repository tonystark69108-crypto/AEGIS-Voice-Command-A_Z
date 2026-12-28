import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  AudioLines,
  ChevronDown,
  ChevronUp,
  Ear,
  Eraser,
  GripHorizontal,
  Mic,
  MicOff,
  MousePointer,
  PauseCircle,
  Play,
  Send,
  Shield,
  ShieldOff,
  Square,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { SkillMentionField } from './SkillMentionField';
import type {
  IslandPositionMode,
  IslandStatusIndicator,
  IslandUiState,
  PcControlConfig,
  PcInputAction,
  PersonaConfig,
  PersonaId,
} from '../types/assistant';
import { clampIslandCoords } from '../utils/pcControlEngine';

interface DynamicIslandProps {
  island: IslandUiState;
  personas: PersonaConfig[];
  activePersona: PersonaConfig;
  onSelectPersona: (id: PersonaId) => void;
  offlinePrivacyMode: boolean;
  onToggleOfflineMode: () => void;
  wakeListening: boolean;
  liveStatus: 'idle' | 'connecting' | 'streaming';
  onToggleWake: () => void;
  onToggleLiveVoice: () => void;
  onSendTextCommand: (text: string) => void;
  onToggleExpanded: () => void;
  onChangePosition: (pos: IslandPositionMode) => void;
  onUpdateDragCoords: (coords: { x: number; y: number } | null) => void;
  onToggleClickThrough: () => void;
  onClearAnnotations: () => void;
  onStopTakeover: () => void;
  onResumeTakeover: () => void;
  onDisableIsland: () => void;
  pcConfig: PcControlConfig;
  pendingConfirmAction: PcInputAction | null;
  onConfirmPendingAction: () => void;
  onCancelPendingAction: () => void;
  isBusy: boolean;
}

const STATUS_META: Record<
  IslandStatusIndicator,
  { label: string; textClass: string; borderClass: string }
> = {
  idle: {
    label: 'Idle',
    textClass: 'text-slate-300',
    borderClass: 'border-slate-700',
  },
  listening: {
    label: 'Listening',
    textClass: 'text-emerald-300',
    borderClass: 'border-emerald-500/50',
  },
  acting: {
    label: 'Acting',
    textClass: 'text-sky-300',
    borderClass: 'border-sky-500/60',
  },
  paused: {
    label: 'Paused',
    textClass: 'text-amber-300',
    borderClass: 'border-amber-500/50',
  },
  confirm_required: {
    label: 'Confirm Required',
    textClass: 'text-amber-200',
    borderClass: 'border-amber-400/70',
  },
  offline: {
    label: 'Offline',
    textClass: 'text-amber-300',
    borderClass: 'border-amber-500/50',
  },
  online: {
    label: 'Online',
    textClass: 'text-sky-300',
    borderClass: 'border-slate-700',
  },
};

function renderStatusIcon(status: IslandStatusIndicator) {
  switch (status) {
    case 'listening':
      return <Ear className="h-3.5 w-3.5 text-emerald-400 shrink-0" />;
    case 'acting':
      return <Activity className="h-3.5 w-3.5 text-sky-400 shrink-0" />;
    case 'paused':
      return <PauseCircle className="h-3.5 w-3.5 text-amber-400 shrink-0" />;
    case 'confirm_required':
      return <AlertTriangle className="h-3.5 w-3.5 text-amber-300 shrink-0" />;
    case 'offline':
      return <WifiOff className="h-3.5 w-3.5 text-amber-400 shrink-0" />;
    case 'online':
      return <Wifi className="h-3.5 w-3.5 text-sky-400 shrink-0" />;
    default:
      return <AudioLines className="h-3.5 w-3.5 text-slate-400 shrink-0" />;
  }
}

export const DynamicIsland: React.FC<DynamicIslandProps> = ({
  island,
  personas,
  activePersona,
  onSelectPersona,
  offlinePrivacyMode,
  onToggleOfflineMode,
  wakeListening,
  liveStatus,
  onToggleWake,
  onToggleLiveVoice,
  onSendTextCommand,
  onToggleExpanded,
  onChangePosition,
  onUpdateDragCoords,
  onToggleClickThrough,
  onClearAnnotations,
  onStopTakeover,
  onResumeTakeover,
  onDisableIsland,
  pcConfig,
  pendingConfirmAction,
  onConfirmPendingAction,
  onCancelPendingAction,
  isBusy,
}) => {
  const [quickCmd, setQuickCmd] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isDragging) return;
    const handleMove = (ev: PointerEvent) => {
      const box = containerRef.current?.getBoundingClientRect();
      const clamped = clampIslandCoords(
        ev.clientX - dragOffsetRef.current.dx,
        ev.clientY - dragOffsetRef.current.dy,
        window.innerWidth,
        window.innerHeight,
        box?.width || 360,
        box?.height || 64
      );
      onUpdateDragCoords(clamped);
    };
    const handleUp = () => {
      setIsDragging(false);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [isDragging, onUpdateDragCoords]);

  if (!island.enabled) return null;

  const meta = STATUS_META[island.statusIndicator] || STATUS_META.online;
  const hasAnnotations =
    island.highlightBoxes.length > 0 || island.arrows.length > 0 || island.guidanceNotes.length > 0;

  const isDraggablePositioned = island.position === 'draggable' && island.dragCoords;
  const positionStyle: React.CSSProperties = isDraggablePositioned
    ? {
        left: `${island.dragCoords!.x}px`,
        top: `${island.dragCoords!.y}px`,
      }
    : {};

  const positionClass = isDraggablePositioned
    ? 'fixed z-50'
    : 'fixed z-50 top-[60px] lg:top-2.5 left-1/2 lg:left-[calc(50%+8rem)] -translate-x-1/2';

  const startDrag = (ev: React.PointerEvent<HTMLButtonElement>) => {
    if (island.position !== 'draggable') {
      onChangePosition('draggable');
    }
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragOffsetRef.current = {
      dx: ev.clientX - rect.left,
      dy: ev.clientY - rect.top,
    };
    if (!island.dragCoords) {
      onUpdateDragCoords({ x: Math.round(rect.left), y: Math.round(rect.top) });
    }
    setIsDragging(true);
  };

  return (
    <section
      ref={containerRef}
      data-testid="dynamic-island"
      data-position={island.position}
      data-expanded={String(island.pillExpanded)}
      data-status={island.statusIndicator}
      aria-label="AEGIS Dynamic Island"
      style={positionStyle}
      className={`${positionClass} transition-[box-shadow] ${
        island.pillExpanded ? 'w-[min(94vw,430px)]' : 'w-auto max-w-[94vw]'
      }`}
    >
      {/* Collapsed Pill */}
      {!island.pillExpanded ? (
        <div
          className={`flex h-9 lg:h-10 items-center gap-2 rounded-full border ${meta.borderClass} bg-[#0B111E]/95 px-2.5 shadow-xl backdrop-blur-md`}
        >
          {island.position === 'draggable' && (
            <button
              type="button"
              onPointerDown={startDrag}
              aria-label="Drag Island"
              title="Drag Dynamic Island"
              className="flex h-6 w-6 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-grab active:cursor-grabbing shrink-0"
            >
              <GripHorizontal className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleExpanded}
            aria-expanded={false}
            aria-label={`Expand Dynamic Island (${activePersona.name}, ${meta.label})`}
            className="flex items-center gap-2 min-w-0 cursor-pointer"
          >
            <img
              src={activePersona.imagePath}
              alt={activePersona.name}
              referrerPolicy="no-referrer"
              className="h-6 w-6 rounded-full object-cover border border-slate-700 shrink-0"
            />
            <span className="text-xs font-semibold text-slate-100 whitespace-nowrap truncate max-w-[96px]">
              {activePersona.name}
            </span>
            <span className="text-slate-600" aria-hidden="true">
              ·
            </span>
            <span className={`inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap ${meta.textClass}`}>
              {renderStatusIcon(island.statusIndicator)}
              <span>{meta.label}</span>
            </span>
          </button>

          <div className="flex items-center gap-1 pl-1 border-l border-slate-800 shrink-0">
            <button
              type="button"
              onClick={onToggleLiveVoice}
              aria-label={liveStatus === 'streaming' ? 'Stop Live Voice' : 'Quick Voice Trigger'}
              title="Quick Voice Trigger"
              className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors cursor-pointer ${
                liveStatus === 'streaming'
                  ? 'bg-rose-500 text-white'
                  : wakeListening
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              {liveStatus === 'streaming' ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={onToggleOfflineMode}
              aria-label={offlinePrivacyMode ? 'Switch to Online Mode' : 'Switch to Offline Mode'}
              title={offlinePrivacyMode ? 'Offline Privacy Mode ON' : 'Online Cloud Mode'}
              className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors cursor-pointer ${
                offlinePrivacyMode
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'bg-slate-800 text-sky-300 hover:bg-slate-700'
              }`}
            >
              {offlinePrivacyMode ? <Shield className="h-3.5 w-3.5" /> : <ShieldOff className="h-3.5 w-3.5" />}
            </button>

            {island.paused ? (
              <button
                type="button"
                onClick={onResumeTakeover}
                aria-label="Resume Takeover"
                title="Resume"
                className="flex h-6 items-center gap-1 rounded-full bg-emerald-500/20 px-2 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/30 cursor-pointer whitespace-nowrap"
              >
                <Play className="h-3 w-3" />
                Resume
              </button>
            ) : (
              <button
                type="button"
                onClick={onStopTakeover}
                aria-label="Stop Takeover"
                title="Emergency Stop / Takeover"
                className="flex h-6 items-center gap-1 rounded-full bg-rose-500/20 px-2 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30 cursor-pointer whitespace-nowrap"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                Stop
              </button>
            )}

            <button
              type="button"
              onClick={onToggleExpanded}
              aria-label="Expand Island Panel"
              className="flex h-6 w-6 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : (
        /* Expanded Pill Panel */
        <div
          className={`rounded-2xl border ${meta.borderClass} bg-[#0B111E]/95 p-3.5 shadow-2xl backdrop-blur-lg space-y-3`}
        >
          {/* Header Row */}
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onPointerDown={startDrag}
                aria-label="Drag Island"
                title="Drag anywhere (switches to draggable)"
                className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-100 cursor-grab active:cursor-grabbing shrink-0"
              >
                <GripHorizontal className="h-3.5 w-3.5" />
              </button>
              <img
                src={activePersona.imagePath}
                alt={activePersona.name}
                referrerPolicy="no-referrer"
                className="h-7 w-7 rounded-full object-cover border border-slate-700 shrink-0"
              />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-100 truncate">
                  {activePersona.name} · Dynamic Island
                </div>
                <div className={`flex items-center gap-1.5 text-[11px] font-medium ${meta.textClass}`}>
                  {renderStatusIcon(island.statusIndicator)}
                  <span>{meta.label}</span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-400">
                    {pcConfig.dryRunMode ? 'Dry Run' : 'Live Execute'}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onToggleExpanded}
                aria-expanded={true}
                aria-label="Collapse Dynamic Island"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onDisableIsland}
                aria-label="Hide Dynamic Island"
                title="Hide Dynamic Island"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* All 5 AI Personas Switcher */}
          <div className="flex flex-wrap gap-1">
            {personas.map((p) => {
              const active = p.id === activePersona.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectPersona(p.id)}
                  aria-label={`Switch to ${p.name}`}
                  aria-pressed={active}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'border-sky-500/70 bg-sky-500/20 text-sky-200'
                      : 'border-slate-800 bg-[#090D16] text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {p.name}
                </button>
              );
            })}
          </div>

          {/* Confirm Required Banner for Live Execute */}
          {pendingConfirmAction && (
            <div className="rounded-xl border border-amber-500/50 bg-amber-950/30 p-2.5 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>Confirm Live PC Action: {pendingConfirmAction.type.replace('_', ' ')}</span>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onCancelPendingAction}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={onConfirmPendingAction}
                  className="rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-300 cursor-pointer"
                >
                  Approve &amp; Execute
                </button>
              </div>
            </div>
          )}

          {/* Quick Triggers Row */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={onToggleOfflineMode}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                offlinePrivacyMode
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                  : 'border-slate-800 bg-[#090D16] text-slate-200 hover:border-slate-700'
              }`}
            >
              {offlinePrivacyMode ? <Shield className="h-3.5 w-3.5" /> : <ShieldOff className="h-3.5 w-3.5" />}
              {offlinePrivacyMode ? 'Mode: Offline' : 'Mode: Online'}
            </button>

            <button
              type="button"
              onClick={onToggleWake}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                wakeListening
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-800 bg-[#090D16] text-slate-200 hover:border-slate-700'
              }`}
            >
              <Ear className="h-3.5 w-3.5" />
              {wakeListening ? 'Wake Voice: ON' : 'Wake Voice: OFF'}
            </button>

            <button
              type="button"
              onClick={onToggleLiveVoice}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                liveStatus === 'streaming'
                  ? 'bg-rose-500 text-white hover:bg-rose-400'
                  : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
              }`}
            >
              {liveStatus === 'streaming' ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              {liveStatus === 'streaming'
                ? 'Live Voice: ON'
                : liveStatus === 'connecting'
                  ? 'Connecting...'
                  : 'Quick Voice'}
            </button>

            {island.paused ? (
              <button
                type="button"
                onClick={onResumeTakeover}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/30 whitespace-nowrap cursor-pointer"
              >
                <Play className="h-3.5 w-3.5" />
                Resume Control
              </button>
            ) : (
              <button
                type="button"
                onClick={onStopTakeover}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30 whitespace-nowrap cursor-pointer"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop Takeover
              </button>
            )}
          </div>

          {/* Quick Text Trigger */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = quickCmd.trim();
              if (!trimmed || isBusy) return;
              setQuickCmd('');
              onSendTextCommand(trimmed);
            }}
            className="flex items-center gap-1.5"
          >
            <SkillMentionField
              value={quickCmd}
              onChangeValue={setQuickCmd}
              dropdownPlacement="bottom"
              placeholder={`Command ${activePersona.name} (or @Skill)...`}
              className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!quickCmd.trim() || isBusy}
              aria-label="Send Island Text Trigger"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-40 shrink-0 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>

          {/* Layout & Overlay Governance Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-[11px]">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onChangePosition(island.position === 'top_center' ? 'draggable' : 'top_center')}
                className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-[#090D16] px-2 py-1 text-slate-300 hover:border-slate-700 whitespace-nowrap cursor-pointer"
              >
                <GripHorizontal className="h-3 w-3" />
                {island.position === 'top_center' ? 'Top Center' : 'Draggable'}
              </button>

              <button
                type="button"
                onClick={onToggleClickThrough}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 whitespace-nowrap cursor-pointer ${
                  island.overlayClickThrough
                    ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                    : 'border-slate-700 bg-[#090D16] text-slate-300'
                }`}
              >
                <MousePointer className="h-3 w-3" />
                {island.overlayClickThrough ? 'Click-Through: ON' : 'Click-Through: OFF'}
              </button>
            </div>

            {hasAnnotations && (
              <button
                type="button"
                onClick={onClearAnnotations}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700 whitespace-nowrap cursor-pointer"
              >
                <Eraser className="h-3 w-3" />
                Clear Overlay
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
