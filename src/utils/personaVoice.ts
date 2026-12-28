import type { PersonaConfig } from '../types/assistant';
import { playBase64WavWithDsp } from './audioPcm';
import { safeReadJson } from './fileUpload';
import { speakOffline, stopOfflineSpeech } from './offlineEngine';

let activeStopPlayback: (() => void) | null = null;
let activeController: AbortController | null = null;

export function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`~>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stopPersonaSpeech() {
  if (activeController) {
    activeController.abort();
    activeController = null;
  }
  if (activeStopPlayback) {
    activeStopPlayback();
    activeStopPlayback = null;
  }
  stopOfflineSpeech();
}

export async function speakWithPersona(
  rawText: string,
  persona: PersonaConfig,
  options: {
    languageCode?: string;
    offline?: boolean;
    onStart?: () => void;
    onEnd?: () => void;
  } = {}
): Promise<string | undefined> {
  const { languageCode = 'en', offline = false, onStart, onEnd } = options;
  const cleanText = stripMarkdownForSpeech(rawText).slice(0, 1400);
  if (!cleanText) return undefined;

  stopPersonaSpeech();

  if (offline) {
    onStart?.();
    speakOffline(cleanText, persona, languageCode);
    onEnd?.();
    return undefined;
  }

  const controller = new AbortController();
  activeController = controller;
  const ttsLang = languageCode.toLowerCase().startsWith('en') ? persona.ttsLanguage : languageCode;

  try {
    onStart?.();
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        text: cleanText,
        voice: persona.voiceName,
        style: persona.speechStyle,
        language: ttsLang,
      }),
    });

    if (!res.ok) {
      speakOffline(cleanText, persona, languageCode);
      onEnd?.();
      return undefined;
    }

    const data = await safeReadJson<{ audioBase64?: string }>(res);
    if (controller.signal.aborted) {
      onEnd?.();
      return undefined;
    }

    if (data.audioBase64) {
      const ctrl = playBase64WavWithDsp(data.audioBase64, {
        dspPreset: persona.dspPreset,
        onEnded: () => {
          if (activeStopPlayback === ctrl.stop) activeStopPlayback = null;
          onEnd?.();
        },
      });
      activeStopPlayback = ctrl.stop;
      return data.audioBase64 as string;
    }
    onEnd?.();
    return undefined;
  } catch (err) {
    if ((err as Error)?.name !== 'AbortError') {
      speakOffline(cleanText, persona, languageCode);
    }
    onEnd?.();
    return undefined;
  }
}
