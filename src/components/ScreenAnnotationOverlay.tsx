import React from 'react';
import { MousePointer2, X } from 'lucide-react';
import type { IslandUiState, PersonaConfig } from '../types/assistant';

interface ScreenAnnotationOverlayProps {
  island: IslandUiState;
  activePersona: PersonaConfig;
  virtualCursor: { x: number; y: number; visible: boolean; actionLabel?: string; durationMs?: number };
  onRemoveBox?: (id: string) => void;
  onRemoveNote?: (id: string) => void;
}

export const ScreenAnnotationOverlay: React.FC<ScreenAnnotationOverlayProps> = ({
  island,
  activePersona,
  virtualCursor,
  onRemoveBox,
  onRemoveNote,
}) => {
  const hasAnnotations =
    island.highlightBoxes.length > 0 ||
    island.arrows.length > 0 ||
    island.guidanceNotes.length > 0 ||
    virtualCursor.visible;

  if (!island.enabled || !hasAnnotations) {
    return null;
  }

  const pointerClass = island.overlayClickThrough ? 'pointer-events-none' : 'pointer-events-auto';
  const defaultColor = activePersona.accentHex || '#38BDF8';

  return (
    <div
      data-testid="screen-annotation-overlay"
      data-click-through={String(island.overlayClickThrough)}
      aria-live="polite"
      className={`fixed inset-0 z-40 overflow-hidden select-none ${pointerClass}`}
    >
      {/* Arrows SVG Layer */}
      {island.arrows.length > 0 && (
        <svg
          className="absolute inset-0 h-full w-full pointer-events-none"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <defs>
            <marker
              id="aegis-arrowhead"
              markerWidth="6"
              markerHeight="6"
              refX="5"
              refY="3"
              orient="auto"
            >
              <path d="M0,0 L6,3 L0,6 Z" fill={defaultColor} />
            </marker>
          </defs>
          {island.arrows.map((arrow) => {
            const strokeColor = arrow.color || defaultColor;
            return (
              <g key={arrow.id}>
                <line
                  x1={arrow.fromX}
                  y1={arrow.fromY}
                  x2={arrow.toX}
                  y2={arrow.toY}
                  stroke={strokeColor}
                  strokeWidth="2.5"
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray="6 4"
                  markerEnd="url(#aegis-arrowhead)"
                />
              </g>
            );
          })}
        </svg>
      )}

      {/* Arrow Labels */}
      {island.arrows.map((arrow) =>
        arrow.label ? (
          <div
            key={`${arrow.id}_lbl`}
            style={{
              left: `${(arrow.fromX + arrow.toX) / 2}%`,
              top: `${(arrow.fromY + arrow.toY) / 2}%`,
            }}
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-md border border-slate-700/90 bg-[#090D16]/90 px-2 py-0.5 text-[11px] font-medium text-slate-100 shadow-md pointer-events-none whitespace-nowrap"
          >
            {arrow.label}
          </div>
        ) : null
      )}

      {/* Highlight Boxes */}
      {island.highlightBoxes.map((box) => {
        const borderColor = box.color || defaultColor;
        return (
          <div
            key={box.id}
            data-testid={`highlight-box-${box.id}`}
            style={{
              left: `${box.x}%`,
              top: `${box.y}%`,
              width: `${box.width}%`,
              height: `${box.height}%`,
              borderColor,
              boxShadow: `0 0 0 1px ${borderColor}40, inset 0 0 18px ${borderColor}18`,
            }}
            className={`absolute rounded-lg border-2 transition-opacity ${
              island.overlayClickThrough ? 'pointer-events-none' : 'pointer-events-auto'
            }`}
          >
            {box.label && (
              <div
                style={{ backgroundColor: '#090D16', borderColor }}
                className="absolute -top-6 left-0 inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-semibold text-slate-100 whitespace-nowrap shadow"
              >
                <span>{box.label}</span>
                {!island.overlayClickThrough && onRemoveBox && (
                  <button
                    type="button"
                    onClick={() => onRemoveBox(box.id)}
                    aria-label={`Dismiss highlight ${box.label}`}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}

      {/* Guidance Notes */}
      {island.guidanceNotes.map((note) => (
        <div
          key={note.id}
          data-testid={`guidance-note-${note.id}`}
          style={{
            left: `${note.x}%`,
            top: `${note.y}%`,
          }}
          className={`absolute max-w-[260px] rounded-xl border border-slate-700/90 bg-[#0D1320]/95 p-3 text-xs text-slate-100 shadow-xl backdrop-blur-md ${
            island.overlayClickThrough ? 'pointer-events-none' : 'pointer-events-auto'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="font-semibold text-sky-300 leading-snug">
              {typeof note.stepNumber === 'number' ? `${note.stepNumber}. ` : ''}
              {note.title}
            </div>
            {!island.overlayClickThrough && onRemoveNote && (
              <button
                type="button"
                onClick={() => onRemoveNote(note.id)}
                aria-label={`Dismiss note ${note.title}`}
                className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-300">{note.note}</p>
        </div>
      ))}

      {/* Dry-Run Virtual Cursor */}
      {virtualCursor.visible && (
        <div
          data-testid="virtual-pc-cursor"
          style={{
            left: `${virtualCursor.x}%`,
            top: `${virtualCursor.y}%`,
            transitionDuration: `${virtualCursor.durationMs ?? 350}ms`,
          }}
          className="absolute -translate-x-1 -translate-y-1 transition-all ease-out pointer-events-none flex items-center gap-1.5"
        >
          <div
            style={{ color: defaultColor }}
            className="drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]"
          >
            <MousePointer2 className="h-6 w-6 fill-current" />
          </div>
          {virtualCursor.actionLabel && (
            <span className="rounded-md border border-slate-700 bg-[#090D16]/95 px-2 py-0.5 text-[11px] font-mono font-semibold text-slate-100 shadow-lg whitespace-nowrap">
              {virtualCursor.actionLabel}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
