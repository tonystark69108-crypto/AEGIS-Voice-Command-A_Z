import type { PersonaConfig, PersonaId } from '../types/assistant';

export interface WakeMatchResult {
  persona: PersonaConfig;
  command: string;
}

const DEFAULT_ALIASES: Record<PersonaId, string[]> = {
  jarvis: ['hey jarvis', 'ok jarvis', 'jarvis', 'hey j a r v i s', 'j a r v i s'],
  friday: ['hey friday', 'ok friday', 'friday', 'hey f r i d a y', 'f r i d a y'],
  edith: ['hey edith', 'ok edith', 'edith', 'hey e d i t h', 'e d i t h'],
  karen: ['hey karen', 'ok karen', 'karen'],
  ultron: ['hey ultron', 'ok ultron', 'ultron', 'altron', 'all tron'],
};

function normalizeSpeech(input: string): string {
  return input
    .toLowerCase()
    .replace(/[.!?,'"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchWakeWord(
  rawTranscript: string,
  personas: PersonaConfig[]
): WakeMatchResult | null {
  const original = rawTranscript.trim();
  if (!original) return null;
  const normalized = normalizeSpeech(original);

  // Build candidate (alias -> persona) sorted longest phrase first so "hey jarvis" matches before "jarvis"
  const candidates: Array<{ phrase: string; persona: PersonaConfig }> = [];

  for (const p of personas) {
    const custom = normalizeSpeech(p.wakeWord);
    if (custom) {
      candidates.push({ phrase: custom, persona: p });
      if (!custom.startsWith('hey ') && !custom.startsWith('ok ')) {
        candidates.push({ phrase: `hey ${custom}`, persona: p });
        candidates.push({ phrase: `ok ${custom}`, persona: p });
      }
    }
    for (const alias of DEFAULT_ALIASES[p.id] ?? []) {
      candidates.push({ phrase: alias, persona: p });
    }
  }

  candidates.sort((a, b) => b.phrase.length - a.phrase.length);

  for (const { phrase, persona } of candidates) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Match wake phrase anywhere as word boundary (e.g. "hey jarvis mute my pc" or "jarvis, open youtube")
    const regex = new RegExp(`(?:^|\\b)${escaped}(?:\\b|$)`, 'i');
    const match = regex.exec(normalized);
    if (match) {
      const after = normalized.slice(match.index + match[0].length).replace(/^[\s,:-]+/, '').trim();
      return {
        persona,
        command: after,
      };
    }
  }

  return null;
}
