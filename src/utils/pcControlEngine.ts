import type {
  CadenceMode,
  CursorSpeedMode,
  IslandArrow,
  IslandGuidanceNote,
  IslandHighlightBox,
  IslandStatusIndicator,
  IslandUiState,
  PcControlConfig,
  PcInputAction,
  PcInputActionType,
  PersonaConfig,
  PersonaId,
} from '../types/assistant';

export const DEFAULT_ISLAND_UI_STATE: IslandUiState = {
  enabled: true,
  position: 'top_center',
  dragCoords: null,
  pillExpanded: false,
  statusIndicator: 'online',
  overlayClickThrough: true,
  highlightBoxes: [],
  arrows: [],
  guidanceNotes: [],
  paused: false,
};

export const DEFAULT_PC_CONTROL_CONFIG: PcControlConfig = {
  screenCapture: 'os_native',
  fpsOrInterval: 2,
  cadenceMode: 'balanced',
  cursorSpeed: 'natural',
  dryRunMode: true,
  liveExecuteMode: false,
};

export const ALL_PC_INPUT_ACTIONS: ReadonlyArray<{
  type: PcInputActionType;
  label: string;
  summary: string;
}> = [
  { type: 'move', label: 'Move', summary: 'Move cursor smoothly to target X,Y' },
  { type: 'click', label: 'Click', summary: 'Left-click at X,Y target' },
  { type: 'double_click', label: 'Double Click', summary: 'Double-click at X,Y target' },
  { type: 'right_click', label: 'Right Click', summary: 'Open context menu at X,Y' },
  { type: 'drag', label: 'Drag', summary: 'Drag from X,Y to destination X2,Y2' },
  { type: 'type', label: 'Type', summary: 'Type text with human or instant cadence' },
  { type: 'hotkey', label: 'Hotkey', summary: 'Send keyboard shortcut (e.g. ctrl+s)' },
  { type: 'scroll', label: 'Scroll', summary: 'Scroll wheel up/down at target' },
  { type: 'wait', label: 'Wait', summary: 'Pause sequence for duration in ms' },
  { type: 'open_app', label: 'Open App', summary: 'Launch or focus desktop application' },
  { type: 'annotate', label: 'Annotate', summary: 'Draw highlight box, arrow & guidance note' },
];

export function resolveIslandStatusIndicator(params: {
  paused: boolean;
  hasPendingConfirmation: boolean;
  isActing: boolean;
  isListening: boolean;
  isOffline: boolean;
}): IslandStatusIndicator {
  if (params.paused) return 'paused';
  if (params.hasPendingConfirmation) return 'confirm_required';
  if (params.isActing) return 'acting';
  if (params.isListening) return 'listening';
  if (params.isOffline) return 'offline';
  return 'online';
}

export function clampPercentage(val: number, min = 2, max = 98): number {
  if (!Number.isFinite(val)) return 50;
  return Math.max(min, Math.min(max, val));
}

export function clampIslandCoords(
  x: number,
  y: number,
  viewportW: number,
  viewportH: number,
  pillW = 360,
  pillH = 64
): { x: number; y: number } {
  const safeW = Math.max(320, viewportW);
  const safeH = Math.max(240, viewportH);
  const maxX = Math.max(8, safeW - pillW - 8);
  const maxY = Math.max(8, safeH - pillH - 8);
  return {
    x: Math.round(Math.max(8, Math.min(maxX, x))),
    y: Math.round(Math.max(8, Math.min(maxY, y))),
  };
}

export function computeCursorDurationMs(
  cursorSpeed: CursorSpeedMode,
  cadenceMode: CadenceMode,
  distancePct = 30
): number {
  if (cursorSpeed === 'instant') return 35;
  const baseFactor =
    cursorSpeed === 'slow' ? 18 : cursorSpeed === 'fast' ? 5 : 10;
  const cadenceMultiplier = cadenceMode === 'fastest' ? 0.55 : 1;
  const raw = Math.round(Math.max(80, distancePct * baseFactor * cadenceMultiplier));
  return Math.min(1800, raw);
}

export function computeCaptureIntervalMs(fpsOrInterval: number, cadenceMode: CadenceMode): number {
  const safeFps = Math.max(0.5, Math.min(30, Number(fpsOrInterval) || 2));
  const baseMs = Math.round(1000 / safeFps);
  return cadenceMode === 'fastest' ? Math.max(50, Math.round(baseMs * 0.75)) : Math.max(100, baseMs);
}

export function validatePcAction(action: PcInputAction): { valid: boolean; reason?: string } {
  if (!action || !action.type) {
    return { valid: false, reason: 'Action type is required.' };
  }
  const needsCoords: PcInputActionType[] = ['move', 'click', 'double_click', 'right_click', 'drag'];
  if (needsCoords.includes(action.type)) {
    if (typeof action.x !== 'number' || typeof action.y !== 'number') {
      return { valid: false, reason: `${action.type} requires x and y coordinates.` };
    }
  }
  if (action.type === 'drag') {
    if (typeof action.toX !== 'number' || typeof action.toY !== 'number') {
      return { valid: false, reason: 'drag requires destination toX and toY coordinates.' };
    }
  }
  if (action.type === 'type' && (!action.text || !action.text.trim())) {
    return { valid: false, reason: 'type action requires non-empty text.' };
  }
  if (action.type === 'hotkey' && (!action.keys || !action.keys.trim())) {
    return { valid: false, reason: 'hotkey action requires a key combination (e.g. ctrl+s).' };
  }
  if (action.type === 'open_app' && (!action.app || !action.app.trim())) {
    return { valid: false, reason: 'open_app action requires an application name.' };
  }
  return { valid: true };
}

export function buildAnnotationsFromPcAction(
  action: PcInputAction,
  persona: Pick<PersonaConfig, 'id' | 'name' | 'accentHex'>,
  fromCursor: { x: number; y: number } = { x: 50, y: 50 },
  stepNumber = 1
): {
  highlightBoxes: IslandHighlightBox[];
  arrows: IslandArrow[];
  guidanceNotes: IslandGuidanceNote[];
  nextCursor: { x: number; y: number };
} {
  const accent = persona.accentHex || '#38BDF8';
  const targetX = clampPercentage(typeof action.x === 'number' ? action.x : 50);
  const targetY = clampPercentage(typeof action.y === 'number' ? action.y : 50);
  const boxW = clampPercentage(action.boxWidth ?? 14, 4, 60);
  const boxH = clampPercentage(action.boxHeight ?? 8, 4, 60);

  const highlightBoxes: IslandHighlightBox[] = [];
  const arrows: IslandArrow[] = [];
  const guidanceNotes: IslandGuidanceNote[] = [];
  let nextCursor = { x: targetX, y: targetY };

  if (action.type === 'drag') {
    const destX = clampPercentage(typeof action.toX === 'number' ? action.toX : targetX + 20);
    const destY = clampPercentage(typeof action.toY === 'number' ? action.toY : targetY + 12);
    highlightBoxes.push(
      {
        id: `hb_${action.id}_start`,
        x: clampPercentage(targetX - boxW / 2, 1, 95),
        y: clampPercentage(targetY - boxH / 2, 1, 95),
        width: boxW,
        height: boxH,
        label: action.label || 'Drag Start',
        color: accent,
        personaId: persona.id,
      },
      {
        id: `hb_${action.id}_end`,
        x: clampPercentage(destX - boxW / 2, 1, 95),
        y: clampPercentage(destY - boxH / 2, 1, 95),
        width: boxW,
        height: boxH,
        label: 'Drop Target',
        color: accent,
        personaId: persona.id,
      }
    );
    arrows.push({
      id: `ar_${action.id}`,
      fromX: targetX,
      fromY: targetY,
      toX: destX,
      toY: destY,
      label: action.label || 'Drag path',
      color: accent,
    });
    guidanceNotes.push({
      id: `gn_${action.id}`,
      x: clampPercentage(destX + 2, 4, 72),
      y: clampPercentage(destY - 8, 8, 84),
      title: `${persona.name} · Drag`,
      note: action.note || `Dragging from (${Math.round(targetX)}%, ${Math.round(targetY)}%) to (${Math.round(destX)}%, ${Math.round(destY)}%)`,
      stepNumber,
      personaId: persona.id,
    });
    nextCursor = { x: destX, y: destY };
    return { highlightBoxes, arrows, guidanceNotes, nextCursor };
  }

  if (
    action.type === 'move' ||
    action.type === 'click' ||
    action.type === 'double_click' ||
    action.type === 'right_click' ||
    action.type === 'annotate' ||
    action.type === 'scroll'
  ) {
    highlightBoxes.push({
      id: `hb_${action.id}`,
      x: clampPercentage(targetX - boxW / 2, 1, 95),
      y: clampPercentage(targetY - boxH / 2, 1, 95),
      width: boxW,
      height: boxH,
      label: action.label || action.type.replace('_', ' '),
      color: accent,
      personaId: persona.id,
    });

    if (Math.hypot(targetX - fromCursor.x, targetY - fromCursor.y) > 3) {
      arrows.push({
        id: `ar_${action.id}`,
        fromX: clampPercentage(fromCursor.x),
        fromY: clampPercentage(fromCursor.y),
        toX: targetX,
        toY: targetY,
        label: action.type === 'annotate' ? action.label : action.type.replace('_', ' '),
        color: accent,
      });
    }

    guidanceNotes.push({
      id: `gn_${action.id}`,
      x: clampPercentage(targetX > 65 ? targetX - 24 : targetX + 4, 4, 72),
      y: clampPercentage(targetY > 75 ? targetY - 14 : targetY + 4, 8, 84),
      title: `${persona.name} · ${action.label || action.type.replace('_', ' ')}`,
      note:
        action.note ||
        (action.type === 'scroll'
          ? `Scroll ${Number(action.deltaY || -240) < 0 ? 'up' : 'down'} at (${Math.round(targetX)}%, ${Math.round(targetY)}%)`
          : `Target (${Math.round(targetX)}%, ${Math.round(targetY)}%)`),
      stepNumber,
      personaId: persona.id,
    });
    return { highlightBoxes, arrows, guidanceNotes, nextCursor };
  }

  // type, hotkey, wait, open_app
  guidanceNotes.push({
    id: `gn_${action.id}`,
    x: clampPercentage(fromCursor.x > 65 ? fromCursor.x - 24 : fromCursor.x + 2, 4, 72),
    y: clampPercentage(fromCursor.y > 75 ? fromCursor.y - 14 : fromCursor.y + 4, 8, 84),
    title: `${persona.name} · ${action.type.replace('_', ' ')}`,
    note:
      action.note ||
      (action.type === 'type'
        ? `Typing "${String(action.text || '').slice(0, 48)}"`
        : action.type === 'hotkey'
          ? `Shortcut: ${action.keys}`
          : action.type === 'open_app'
            ? `Launching ${action.app}`
            : `Waiting ${action.durationMs ?? 500}ms`),
    stepNumber,
    personaId: persona.id,
  });
  nextCursor = { ...fromCursor };
  return { highlightBoxes, arrows, guidanceNotes, nextCursor };
}

export function formatPcActionSummary(action: PcInputAction): string {
  switch (action.type) {
    case 'move':
      return `Move cursor to (${Math.round(action.x ?? 50)}%, ${Math.round(action.y ?? 50)}%)`;
    case 'click':
      return `Left click at (${Math.round(action.x ?? 50)}%, ${Math.round(action.y ?? 50)}%)`;
    case 'double_click':
      return `Double click at (${Math.round(action.x ?? 50)}%, ${Math.round(action.y ?? 50)}%)`;
    case 'right_click':
      return `Right click at (${Math.round(action.x ?? 50)}%, ${Math.round(action.y ?? 50)}%)`;
    case 'drag':
      return `Drag (${Math.round(action.x ?? 30)}%, ${Math.round(action.y ?? 40)}%) -> (${Math.round(action.toX ?? 60)}%, ${Math.round(action.toY ?? 40)}%)`;
    case 'type':
      return `Type "${String(action.text || '').slice(0, 40)}"${action.app ? ` in ${action.app}` : ''}`;
    case 'hotkey':
      return `Hotkey ${action.keys || 'ctrl+s'}`;
    case 'scroll':
      return `Scroll ${Number(action.deltaY ?? -240) < 0 ? 'up' : 'down'} (${Math.abs(Number(action.deltaY ?? 240))})`;
    case 'wait':
      return `Wait ${action.durationMs ?? 500}ms`;
    case 'open_app':
      return `Open ${action.app || 'app'}`;
    case 'annotate':
      return `Annotate: ${action.label || action.note || 'Highlight & Guidance'}`;
  }
}

export type ParsedIslandOrPcDirective =
  | { kind: 'island_toggle'; enabled: boolean }
  | { kind: 'island_expand'; expanded: boolean }
  | { kind: 'island_position'; position: 'top_center' | 'draggable' }
  | { kind: 'island_click_through'; enabled: boolean }
  | { kind: 'island_clear_overlay' }
  | { kind: 'island_stop_takeover' }
  | { kind: 'island_resume' }
  | { kind: 'pc_mode'; dryRunMode: boolean }
  | { kind: 'pc_action'; action: PcInputAction }
  | null;

export function parseNaturalPcOrIslandCommand(
  rawText: string,
  allPersonas?: ReadonlyArray<Pick<PersonaConfig, 'id' | 'name' | 'wakeWord'>>
): { directive: ParsedIslandOrPcDirective; targetPersonaId?: PersonaId } {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return { directive: null };

  let targetPersonaId: PersonaId | undefined;
  let cleaned = trimmed;

  if (allPersonas && allPersonas.length > 0) {
    const lower = trimmed.toLowerCase();
    for (const p of allPersonas) {
      const bare = p.name.replace(/\./g, '').toLowerCase();
      const wake = p.wakeWord.toLowerCase();
      if (lower.startsWith(wake)) {
        targetPersonaId = p.id;
        cleaned = trimmed.slice(wake.length).replace(/^[,:\s]+/, '').trim();
        break;
      }
      if (lower.startsWith(bare) || lower.startsWith(`hey ${bare}`)) {
        targetPersonaId = p.id;
        cleaned = trimmed.replace(new RegExp(`^(?:hey\\s+)?${bare}[,:\\s]*`, 'i'), '').trim();
        break;
      }
    }
  }

  const lower = cleaned.toLowerCase();

  // Emergency Stop / Takeover
  if (
    /\b(stop takeover|emergency stop|pause island|pause control|halt pc control|takeover)\b/i.test(lower)
  ) {
    return { directive: { kind: 'island_stop_takeover' }, targetPersonaId };
  }
  if (/\b(resume island|resume control|unpause)\b/i.test(lower)) {
    return { directive: { kind: 'island_resume' }, targetPersonaId };
  }

  // Island visibility & layout
  if (/\b(show|enable|open|turn on|activate)\b.*\b(island|dynamic island|floating pill)\b/i.test(lower)) {
    return { directive: { kind: 'island_toggle', enabled: true }, targetPersonaId };
  }
  if (/\b(hide|disable|close|turn off)\b.*\b(island|dynamic island|floating pill)\b/i.test(lower)) {
    return { directive: { kind: 'island_toggle', enabled: false }, targetPersonaId };
  }
  if (/\bexpand\b.*\bisland\b/i.test(lower)) {
    return { directive: { kind: 'island_expand', expanded: true }, targetPersonaId };
  }
  if (/\bcollapse\b.*\bisland\b/i.test(lower)) {
    return { directive: { kind: 'island_expand', expanded: false }, targetPersonaId };
  }
  if (/\b(draggable|free move|float anywhere)\b.*\bisland\b|\bisland\b.*\bdraggable\b/i.test(lower)) {
    return { directive: { kind: 'island_position', position: 'draggable' }, targetPersonaId };
  }
  if (/\b(top center|dock top|center)\b.*\bisland\b|\bisland\b.*\b(top center|center)\b/i.test(lower)) {
    return { directive: { kind: 'island_position', position: 'top_center' }, targetPersonaId };
  }
  if (/\b(enable|turn on)\b.*\bclick[- ]?through\b/i.test(lower)) {
    return { directive: { kind: 'island_click_through', enabled: true }, targetPersonaId };
  }
  if (/\b(disable|turn off)\b.*\bclick[- ]?through\b/i.test(lower)) {
    return { directive: { kind: 'island_click_through', enabled: false }, targetPersonaId };
  }
  if (/\b(clear|remove|hide)\b.*\b(annotations|highlights|arrows|guidance|overlay)\b/i.test(lower)) {
    return { directive: { kind: 'island_clear_overlay' }, targetPersonaId };
  }

  // Dry run / Live execute mode
  if (/\b(enable|switch to|turn on)\b.*\bdry[- ]?run\b/i.test(lower)) {
    return { directive: { kind: 'pc_mode', dryRunMode: true }, targetPersonaId };
  }
  if (/\b(enable|switch to|turn on)\b.*\blive[- ]?execute\b/i.test(lower)) {
    return { directive: { kind: 'pc_mode', dryRunMode: false }, targetPersonaId };
  }

  // Annotate / Highlight / Guidance note command
  if (/\b(annotate|highlight|show arrow|guidance note)\b/i.test(lower)) {
    const coords = lower.match(/(\d{1,3})\s*[, ]\s*(\d{1,3})/);
    const x = coords ? clampPercentage(Number(coords[1])) : 50;
    const y = coords ? clampPercentage(Number(coords[2])) : 45;
    return {
      directive: {
        kind: 'pc_action',
        action: {
          id: `act_${Date.now()}`,
          type: 'annotate',
          x,
          y,
          label: 'Target Area',
          note: cleaned,
          boxWidth: 20,
          boxHeight: 12,
        },
      },
      targetPersonaId,
    };
  }

  return { directive: null, targetPersonaId };
}
