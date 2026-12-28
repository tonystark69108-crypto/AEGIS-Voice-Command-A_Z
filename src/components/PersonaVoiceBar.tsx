import React, { useEffect, useRef, useState } from 'react';
import { AudioLines, Mic, MicOff, Send, Square, Volume2, VolumeX } from 'lucide-react';
import { SkillMentionField } from './SkillMentionField';
import type { PersonaConfig, PersonaId } from '../types/assistant';
import { stopPersonaSpeech } from '../utils/personaVoice';

interface PersonaVoiceBarProps {
  personas: PersonaConfig[];
  activePersona: PersonaConfig;
  onSelectPersona: (id: PersonaId) => void;
  languageCode: string;
  placeholder: string;
  autoSpeak: boolean;
  onToggleAutoSpeak: () => void;
  isSpeaking: boolean;
  isBusy?: boolean;
  lastSpokenStatus?: string;
  onVoiceCommand: (commandText: string, resolvedPersona: PersonaConfig) => void | Promise<void>;
}

export const PersonaVoiceBar: React.FC<PersonaVoiceBarProps> = ({
  personas,
  activePersona,
  onSelectPersona,
  languageCode,
  placeholder,
  autoSpeak,
  onToggleAutoSpeak,
  isSpeaking,
  isBusy = false,
  lastSpokenStatus,
  onVoiceCommand,
}) => {
  const [commandInput, setCommandInput] = useState('');
  const [listening, setListening] = useState(false);
  const [heardText, setHeardText] = useState('');
  const [micError, setMicError] = useState('');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const recognitionRef = useRef<{ stop: () => void; start: () => void } | null>(null);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  const resolvePersonaFromSpeech = (raw: string): { persona: PersonaConfig; cleaned: string } => {
    const trimmed = raw.trim();
    const lower = trimmed.toLowerCase();
    for (const p of personas) {
      const bareName = p.name.replace(/\./g, '').toLowerCase();
      const wake = p.wakeWord.toLowerCase();
      if (lower.startsWith(wake)) {
        const cleaned = trimmed.slice(wake.length).replace(/^[,:\s]+/, '').trim();
        return { persona: p, cleaned: cleaned || trimmed };
      }
      if (lower.startsWith(bareName) || lower.startsWith(`hey ${bareName}`)) {
        const regex = new RegExp(`^(?:hey\\s+)?${bareName}[,:\\s]*`, 'i');
        const cleaned = trimmed.replace(regex, '').trim();
        return { persona: p, cleaned: cleaned || trimmed };
      }
    }
    return { persona: activePersona, cleaned: trimmed };
  };

  const dispatchText = (raw: string) => {
    if (!raw.trim()) return;
    const { persona, cleaned } = resolvePersonaFromSpeech(raw);
    if (persona.id !== activePersona.id) {
      onSelectPersona(persona.id);
    }
    void onVoiceCommand(cleaned, persona);
  };

  const toggleVoiceMic = () => {
    if (listening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setListening(false);
      return;
    }

    setMicError('');
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      setMicError('Voice capture unavailable in this browser. Type your command below instead.');
      return;
    }

    const rec = new SpeechRec() as {
      continuous: boolean;
      interimResults: boolean;
      lang: string;
      onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
      onerror: (event: { error: string }) => void;
      onend: () => void;
      start: () => void;
      stop: () => void;
    };

    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = languageCode || 'en';

    rec.onresult = (event) => {
      const latest = event.results[event.results.length - 1];
      const transcript = latest?.[0]?.transcript?.trim() || '';
      if (!transcript) return;
      setHeardText(transcript);
      if (latest.isFinal) {
        setListening(false);
        setCommandInput(transcript);
        dispatchText(transcript);
      }
    };

    rec.onerror = (ev) => {
      setListening(false);
      if (ev.error !== 'aborted' && ev.error !== 'no-speech') {
        setMicError(`Mic error: ${ev.error}`);
      }
    };

    rec.onend = () => {
      setListening(false);
    };

    try {
      rec.start();
      recognitionRef.current = rec;
      setListening(true);
      setHeardText('');
    } catch (err) {
      setListening(false);
      setMicError(err instanceof Error ? err.message : 'Unable to start voice capture.');
    }
  };

  return (
    <section className="rounded-2xl lg:rounded-xl border border-slate-800/90 bg-[#0D1320] p-3.5 lg:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Persona quick switcher with locked voice label */}
        <div className="flex w-full lg:w-auto flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="flex items-center gap-2.5 sm:pr-3 sm:border-r border-slate-800">
            <div className="h-9 w-9 overflow-hidden rounded-full sm:rounded-lg border border-slate-700 bg-slate-900 shrink-0">
              {!failedImages[activePersona.id] ? (
                <img
                  src={activePersona.imagePath}
                  alt={activePersona.name}
                  referrerPolicy="no-referrer"
                  onError={() => setFailedImages((prev) => ({ ...prev, [activePersona.id]: true }))}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-slate-400">
                  <AudioLines className="h-4 w-4" />
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-100">{activePersona.name}</div>
              <div className="text-[11px] text-slate-400 truncate">{activePersona.voiceLockedLabel}</div>
            </div>
            <div className="flex sm:hidden items-center gap-1.5 shrink-0">
              {isSpeaking && (
                <button
                  type="button"
                  onClick={stopPersonaSpeech}
                  aria-label="Stop Voice"
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-rose-500/40 bg-rose-950/40 text-rose-200"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              )}
              <button
                type="button"
                onClick={onToggleAutoSpeak}
                aria-label={autoSpeak ? 'Mute Voice Replies' : 'Enable Voice Replies'}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-800 bg-[#090D16] text-slate-300"
              >
                {autoSpeak ? <Volume2 className="h-4 w-4 text-sky-400" /> : <VolumeX className="h-4 w-4 text-slate-500" />}
              </button>
            </div>
          </div>

          <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {personas.map((p) => {
              const selected = p.id === activePersona.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectPersona(p.id)}
                  className={`shrink-0 whitespace-nowrap rounded-xl lg:rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    selected
                      ? 'bg-sky-500/20 border border-sky-500/50 text-sky-200'
                      : 'border border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Desktop Voice Playback & Auto-Speak Controls */}
        <div className="hidden sm:flex flex-wrap items-center gap-2">
          {isSpeaking && (
            <button
              type="button"
              onClick={stopPersonaSpeech}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/50 cursor-pointer"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop Voice
            </button>
          )}
          <button
            type="button"
            onClick={onToggleAutoSpeak}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#090D16] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
          >
            {autoSpeak ? <Volume2 className="h-3.5 w-3.5 text-sky-400" /> : <VolumeX className="h-3.5 w-3.5 text-slate-500" />}
            {autoSpeak ? 'Voice Replies On' : 'Voice Replies Muted'}
          </button>
        </div>
      </div>

      {/* Speak / Type Voice Command Row */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!commandInput.trim() || isBusy) return;
          dispatchText(commandInput);
        }}
        className="flex flex-wrap sm:flex-nowrap items-center gap-2"
      >
        <button
          type="button"
          onClick={toggleVoiceMic}
          disabled={isBusy}
          className={`inline-flex min-h-[44px] sm:min-h-0 items-center justify-center gap-1.5 rounded-xl sm:rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer w-full sm:w-auto ${
            listening
              ? 'bg-rose-500 text-white hover:bg-rose-400'
              : 'bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-50'
          }`}
        >
          {listening ? <MicOff className="h-4 w-4 sm:h-3.5 sm:w-3.5" /> : <Mic className="h-4 w-4 sm:h-3.5 sm:w-3.5" />}
          {listening ? 'Listening...' : `Speak to ${activePersona.name}`}
        </button>

        <div className="flex flex-1 min-w-0 items-center gap-2 w-full">
          <SkillMentionField
            value={commandInput}
            onChangeValue={setCommandInput}
            dropdownPlacement="bottom"
            wrapperClassName="relative min-w-0 flex-1"
            placeholder={placeholder}
            className="w-full rounded-xl sm:rounded-lg border border-slate-700/80 bg-[#090D16] px-3 py-2.5 sm:py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />

          <button
            type="submit"
            disabled={isBusy || !commandInput.trim()}
            className="inline-flex min-h-[44px] sm:min-h-0 items-center justify-center gap-1.5 rounded-xl sm:rounded-lg border border-slate-700 bg-slate-800 px-3.5 sm:px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
            <span className="hidden sm:inline">Run</span>
          </button>
        </div>
      </form>

      {(heardText || lastSpokenStatus || micError) && (
        <div className="text-xs text-slate-400 flex flex-wrap items-center justify-between gap-2">
          {micError ? (
            <span className="text-rose-300">{micError}</span>
          ) : heardText ? (
            <span className="font-mono text-sky-300">Voice: &ldquo;{heardText}&rdquo;</span>
          ) : (
            <span className="text-slate-300">{lastSpokenStatus}</span>
          )}
        </div>
      )}
    </section>
  );
};
