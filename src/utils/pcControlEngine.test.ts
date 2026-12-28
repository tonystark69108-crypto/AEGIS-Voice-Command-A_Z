import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_PC_INPUT_ACTIONS,
  DEFAULT_ISLAND_UI_STATE,
  DEFAULT_PC_CONTROL_CONFIG,
  buildAnnotationsFromPcAction,
  clampIslandCoords,
  computeCaptureIntervalMs,
  computeCursorDurationMs,
  formatPcActionSummary,
  parseNaturalPcOrIslandCommand,
  resolveIslandStatusIndicator,
  validatePcAction,
} from './pcControlEngine';
import { PERSONA_LIST } from '../data/personas';
import type { PersonaId } from '../types/assistant';

test('PC control defaults to dry_run_mode true and live_execute_mode false', () => {
  assert.equal(DEFAULT_PC_CONTROL_CONFIG.dryRunMode, true);
  assert.equal(DEFAULT_PC_CONTROL_CONFIG.liveExecuteMode, false);
  assert.equal(DEFAULT_ISLAND_UI_STATE.enabled, true);
  assert.equal(DEFAULT_ISLAND_UI_STATE.position, 'top_center');
  assert.equal(DEFAULT_ISLAND_UI_STATE.overlayClickThrough, true);
});

test('All 11 pc_control input_actions are registered and produce valid summaries', () => {
  const expected = [
    'move',
    'click',
    'double_click',
    'right_click',
    'drag',
    'type',
    'hotkey',
    'scroll',
    'wait',
    'open_app',
    'annotate',
  ];
  assert.deepEqual(
    ALL_PC_INPUT_ACTIONS.map((a) => a.type),
    expected
  );
  for (const item of ALL_PC_INPUT_ACTIONS) {
    const summary = formatPcActionSummary({
      id: 't1',
      type: item.type,
      x: 40,
      y: 50,
      toX: 70,
      toY: 60,
      text: 'hello',
      keys: 'ctrl+s',
      app: 'notepad',
    });
    assert.ok(summary.length > 0);
  }
});

test('resolveIslandStatusIndicator prioritizes paused, confirm_required, acting, listening, offline, online', () => {
  assert.equal(
    resolveIslandStatusIndicator({
      paused: true,
      hasPendingConfirmation: true,
      isActing: true,
      isListening: true,
      isOffline: true,
    }),
    'paused'
  );
  assert.equal(
    resolveIslandStatusIndicator({
      paused: false,
      hasPendingConfirmation: true,
      isActing: true,
      isListening: true,
      isOffline: false,
    }),
    'confirm_required'
  );
  assert.equal(
    resolveIslandStatusIndicator({
      paused: false,
      hasPendingConfirmation: false,
      isActing: true,
      isListening: true,
      isOffline: false,
    }),
    'acting'
  );
  assert.equal(
    resolveIslandStatusIndicator({
      paused: false,
      hasPendingConfirmation: false,
      isActing: false,
      isListening: true,
      isOffline: false,
    }),
    'listening'
  );
  assert.equal(
    resolveIslandStatusIndicator({
      paused: false,
      hasPendingConfirmation: false,
      isActing: false,
      isListening: false,
      isOffline: true,
    }),
    'offline'
  );
  assert.equal(
    resolveIslandStatusIndicator({
      paused: false,
      hasPendingConfirmation: false,
      isActing: false,
      isListening: false,
      isOffline: false,
    }),
    'online'
  );
});

test('clampIslandCoords keeps draggable island within viewport bounds', () => {
  const clampedLow = clampIslandCoords(-100, -50, 1440, 900, 360, 64);
  assert.deepEqual(clampedLow, { x: 8, y: 8 });
  const clampedHigh = clampIslandCoords(2000, 1500, 1440, 900, 360, 64);
  assert.deepEqual(clampedHigh, { x: 1072, y: 828 });
});

test('computeCursorDurationMs and computeCaptureIntervalMs scale with speed and cadence', () => {
  assert.equal(computeCursorDurationMs('instant', 'balanced', 50), 35);
  assert.ok(computeCursorDurationMs('fast', 'fastest', 40) < computeCursorDurationMs('slow', 'balanced', 40));
  assert.equal(computeCaptureIntervalMs(2, 'balanced'), 500);
  assert.equal(computeCaptureIntervalMs(10, 'fastest'), 75);
});

test('validatePcAction rejects missing required parameters and accepts valid ones', () => {
  assert.equal(validatePcAction({ id: '1', type: 'click' }).valid, false);
  assert.equal(validatePcAction({ id: '2', type: 'click', x: 25, y: 40 }).valid, true);
  assert.equal(validatePcAction({ id: '3', type: 'drag', x: 10, y: 10 }).valid, false);
  assert.equal(validatePcAction({ id: '4', type: 'drag', x: 10, y: 10, toX: 50, toY: 60 }).valid, true);
  assert.equal(validatePcAction({ id: '5', type: 'type', text: '   ' }).valid, false);
  assert.equal(validatePcAction({ id: '6', type: 'hotkey', keys: 'ctrl+s' }).valid, true);
});

test('buildAnnotationsFromPcAction generates highlight boxes, arrows, and guidance notes per persona', () => {
  const friday = PERSONA_LIST.find((p) => p.id === 'friday')!;
  const res = buildAnnotationsFromPcAction(
    { id: 'act_drag', type: 'drag', x: 20, y: 30, toX: 70, toY: 60, label: 'Move File' },
    friday,
    { x: 10, y: 10 },
    2
  );
  assert.equal(res.highlightBoxes.length, 2);
  assert.equal(res.arrows.length, 1);
  assert.equal(res.guidanceNotes.length, 1);
  assert.match(res.guidanceNotes[0].title, /F\.R\.I\.D\.A\.Y\./);
  assert.deepEqual(res.nextCursor, { x: 70, y: 60 });
});

test('parseNaturalPcOrIslandCommand works across all 5 personas (Jarvis, Friday, Edith, Karen, Ultron)', () => {
  const cases: Array<[string, PersonaId, string]> = [
    ['Jarvis, expand the island', 'jarvis', 'island_expand'],
    ['Friday stop takeover', 'friday', 'island_stop_takeover'],
    ['Hey Edith, make island draggable', 'edith', 'island_position'],
    ['Karen annotate 65, 42', 'karen', 'pc_action'],
    ['Ultron switch to dry run', 'ultron', 'pc_mode'],
  ];

  for (const [input, expectedPersona, expectedKind] of cases) {
    const parsed = parseNaturalPcOrIslandCommand(input, PERSONA_LIST);
    assert.equal(parsed.targetPersonaId, expectedPersona);
    assert.equal(parsed.directive?.kind, expectedKind);
  }
});
