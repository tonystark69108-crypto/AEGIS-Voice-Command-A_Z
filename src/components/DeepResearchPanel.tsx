import React, { useState } from 'react';
import { ExternalLink, Search, ShieldAlert, Sparkles, Volume2 } from 'lucide-react';
import { PersonaVoiceBar } from './PersonaVoiceBar';
import { SkillMentionField } from './SkillMentionField';
import { useAgentSkills } from '../context/SkillsContext';
import type { PersonaConfig, PersonaId } from '../types/assistant';
import { speakWithPersona } from '../utils/personaVoice';
import { safeReadJson } from '../utils/fileUpload';

interface DeepResearchPanelProps {
  personas: PersonaConfig[];
  activePersona: PersonaConfig;
  onSelectPersona: (id: PersonaId) => void;
  activeLanguageCode: string;
  offlinePrivacyMode: boolean;
  isNetworkOnline: boolean;
}

export const DeepResearchPanel: React.FC<DeepResearchPanelProps> = ({
  personas,
  activePersona,
  onSelectPersona,
  activeLanguageCode,
  offlinePrivacyMode,
  isNetworkOnline,
}) => {
  const { getSkillsInstruction } = useAgentSkills();
  const [query, setQuery] = useState('');
  const [includePlan, setIncludePlan] = useState(false);
  const [status, setStatus] = useState<'idle' | 'running' | 'completed' | 'failed'>('idle');
  const [thoughts, setThoughts] = useState<string[]>([]);
  const [report, setReport] = useState('');
  const [citations, setCitations] = useState<Array<{ url: string; title?: string }>>([]);
  const [searchNote, setSearchNote] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [autoSpeak, setAutoSpeak] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');

  const effectiveOffline = offlinePrivacyMode || !isNetworkOnline;

  const speakReport = async (text: string, persona: PersonaConfig) => {
    setVoiceStatus(`${persona.name} briefing ready.`);
    if (!autoSpeak || !text.trim()) return;
    await speakWithPersona(text, persona, {
      languageCode: activeLanguageCode,
      offline: effectiveOffline,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
    });
  };

  const executeResearch = async (topicText: string, personaOverride?: PersonaConfig) => {
    const cleanTopic = topicText.trim();
    if (!cleanTopic) return;
    const persona = personaOverride ?? activePersona;

    if (effectiveOffline) {
      setErrorMsg('Web research requires online mode. Disable Offline Privacy Mode to search the web.');
      return;
    }

    setQuery(cleanTopic);
    setErrorMsg('');
    setSearchNote('');
    setThoughts([`${persona.name} is researching "${cleanTopic}" across live sources...`]);
    setReport('');
    setCitations([]);
    setStatus('running');

    try {
      const res = await fetch('/api/research/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: cleanTopic,
          collaborativePlanning: includePlan,
          personaName: persona.name,
          personaSystemInstruction: persona.systemInstruction,
          skillsInstruction: getSkillsInstruction(persona.id, cleanTopic),
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        thoughts?: string[];
        searchNote?: string;
        output?: string;
        citations?: Array<{ url: string; title?: string }>;
      }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Research request failed.');
      }

      setThoughts(
        Array.isArray(data.thoughts) && data.thoughts.length > 0
          ? data.thoughts
          : [`${persona.name} synthesized verified research findings.`]
      );
      if (data.searchNote) setSearchNote(data.searchNote);
      const outputText = data.output || '';
      setReport(outputText);
      setCitations(data.citations || []);
      setStatus('completed');

      if (outputText) {
        void speakReport(outputText, persona);
      }
    } catch (err) {
      setStatus('failed');
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete research.');
    }
  };

  const startResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeResearch(query);
  };

  const handleVoiceCommand = async (commandText: string, persona: PersonaConfig) => {
    const lower = commandText.toLowerCase();
    if ((lower === 'read' || lower.includes('read report') || lower.includes('repeat') || lower.includes('read findings')) && report) {
      await speakWithPersona(report, persona, {
        languageCode: activeLanguageCode,
        offline: effectiveOffline,
        onStart: () => setIsSpeaking(true),
        onEnd: () => setIsSpeaking(false),
      });
      return;
    }
    const cleanedTopic = commandText.replace(/^(?:research|investigate|search|look up|find out about)\s+/i, '').trim();
    await executeResearch(cleanedTopic || commandText, persona);
  };

  return (
    <div className="space-y-6">
      <PersonaVoiceBar
        personas={personas}
        activePersona={activePersona}
        onSelectPersona={onSelectPersona}
        languageCode={activeLanguageCode}
        placeholder={`Ask ${activePersona.name} by voice to research any topic (e.g. "Jarvis, research local wake-word models")...`}
        autoSpeak={autoSpeak}
        onToggleAutoSpeak={() => setAutoSpeak((v) => !v)}
        isSpeaking={isSpeaking}
        isBusy={status === 'running'}
        lastSpokenStatus={voiceStatus}
        onVoiceCommand={handleVoiceCommand}
      />

      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">Deep Research · {activePersona.name}</h2>
            <p className="text-xs text-slate-400">
              Voice-commanded web synthesis powered by Gemini free model with spoken briefings in {activePersona.name}&rsquo;s movie voice
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includePlan}
              onChange={(e) => setIncludePlan(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900 text-sky-500"
            />
            Include Research Plan Outline
          </label>
        </div>

        <form onSubmit={startResearch} className="mt-4 flex flex-col sm:flex-row gap-3">
          <SkillMentionField
            value={query}
            onChangeValue={setQuery}
            dropdownPlacement="bottom"
            placeholder="Enter a research topic or type @Skill..."
            className="w-full rounded-xl lg:rounded-lg border border-slate-700 bg-[#090D16] px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={status === 'running' || !query.trim()}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl lg:rounded-lg bg-sky-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {status === 'running' ? 'Researching...' : 'Start Research'}
          </button>
        </form>

        {searchNote && (
          <div className="mt-4 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200">
            {searchNote}
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {(status !== 'idle' || report || thoughts.length > 0) && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <section className="lg:col-span-2 rounded-xl border border-slate-800/90 bg-[#111827] p-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="text-sm font-semibold text-slate-200">
                Synthesized Findings ({activePersona.name})
              </h3>
              <div className="flex items-center gap-3">
                {report && (
                  <button
                    type="button"
                    onClick={() =>
                      void speakWithPersona(report, activePersona, {
                        languageCode: activeLanguageCode,
                        offline: effectiveOffline,
                        onStart: () => setIsSpeaking(true),
                        onEnd: () => setIsSpeaking(false),
                      })
                    }
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    Speak Briefing
                  </button>
                )}
                <span className="text-xs font-mono text-slate-500">{status}</span>
              </div>
            </div>
            <div className="mt-4 min-h-[260px] text-sm leading-relaxed text-slate-200 whitespace-pre-wrap">
              {report || (status === 'running' ? 'Gathering and verifying live web sources...' : 'No output yet.')}
            </div>
          </section>

          <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-5">
            <div>
              <h3 className="text-sm font-semibold text-slate-200 pb-2 border-b border-slate-800 flex items-center gap-2">
                <Search className="h-3.5 w-3.5 text-sky-400" />
                Research Steps
              </h3>
              <div className="mt-3 space-y-2 max-h-52 overflow-y-auto text-xs text-slate-300">
                {thoughts.length === 0 ? (
                  <p className="text-slate-500">Research progress steps appear here.</p>
                ) : (
                  thoughts.map((t, i) => (
                    <div key={i} className="rounded-lg border border-slate-800 bg-[#090D16] p-2.5">
                      {t}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-slate-200 pb-2 border-b border-slate-800">
                Cited Sources ({citations.length})
              </h3>
              <div className="mt-3 space-y-2 max-h-52 overflow-y-auto text-xs">
                {citations.length === 0 ? (
                  <p className="text-slate-500">Verified citations will appear here.</p>
                ) : (
                  citations.map((c, idx) => (
                    <a
                      key={idx}
                      href={c.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#090D16] p-2.5 text-sky-300 hover:border-sky-500/40"
                    >
                      <span className="truncate">{c.title || c.url}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    </a>
                  ))
                )}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
