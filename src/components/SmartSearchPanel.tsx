import React, { useState } from 'react';
import { AudioLines, Image as ImageIcon, Network, Plus, Search, ShieldAlert, Volume2, X } from 'lucide-react';
import { PersonaVoiceBar } from './PersonaVoiceBar';
import { SkillMentionField } from './SkillMentionField';
import { useAgentSkills } from '../context/SkillsContext';
import type { PersonaConfig, PersonaId, SearchableItem, SearchMatchResult } from '../types/assistant';
import { speakWithPersona } from '../utils/personaVoice';
import { safeReadJson } from '../utils/fileUpload';

interface SmartSearchPanelProps {
  personas: PersonaConfig[];
  activePersona: PersonaConfig;
  onSelectPersona: (id: PersonaId) => void;
  activeLanguageCode: string;
  items: SearchableItem[];
  onAddItem: (item: SearchableItem) => void;
  offlinePrivacyMode: boolean;
  isNetworkOnline: boolean;
}

export const SmartSearchPanel: React.FC<SmartSearchPanelProps> = ({
  personas,
  activePersona,
  onSelectPersona,
  activeLanguageCode,
  items,
  onAddItem,
  offlinePrivacyMode,
  isNetworkOnline,
}) => {
  const { getSkillsInstruction } = useAgentSkills();
  const [queryText, setQueryText] = useState('');
  const [mediaFileName, setMediaFileName] = useState('');
  const [mediaBase64, setMediaBase64] = useState('');
  const [mediaMimeType, setMediaMimeType] = useState('');
  const [results, setResults] = useState<SearchMatchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [autoSpeak, setAutoSpeak] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');

  // Add custom item to knowledge index
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');

  const effectiveOffline = offlinePrivacyMode || !isNetworkOnline;

  const speakMatches = async (matches: SearchMatchResult[], persona: PersonaConfig) => {
    const summary =
      matches.length === 0
        ? 'No matching items found in the semantic index.'
        : `Top match is ${matches[0].title} at ${(matches[0].similarity * 100).toFixed(0)} percent similarity. ${matches[0].content}`;
    setVoiceStatus(`${persona.name}: ${summary}`);
    if (!autoSpeak) return;
    await speakWithPersona(summary, persona, {
      languageCode: activeLanguageCode,
      offline: effectiveOffline,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
    });
  };

  const handleQueryMediaUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result || '');
      const b64 = str.includes(',') ? str.split(',')[1] : str;
      setMediaFileName(file.name);
      setMediaBase64(b64);
      setMediaMimeType(file.type || 'image/png');
    };
    reader.readAsDataURL(file);
  };

  const executeSemanticSearch = async (queryOverride?: string, personaOverride?: PersonaConfig) => {
    const qVal = (queryOverride ?? queryText).trim();
    const persona = personaOverride ?? activePersona;
    if (!qVal && !mediaBase64) return;
    if (queryOverride !== undefined) setQueryText(qVal);

    if (effectiveOffline) {
      const q = qVal.toLowerCase();
      const localRanked = items
        .map((it) => {
          const hay = `${it.title} ${it.content} ${it.tags.join(' ')}`.toLowerCase();
          const words = q.split(/\s+/).filter(Boolean);
          const hits = words.filter((w) => hay.includes(w)).length;
          return {
            id: it.id,
            kind: it.kind,
            title: it.title,
            content: it.content,
            tags: it.tags,
            similarity: words.length > 0 ? hits / words.length : 0,
          };
        })
        .sort((a, b) => b.similarity - a.similarity);
      setResults(localRanked);
      void speakMatches(localRanked, persona);
      return;
    }

    setIsSearching(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/search/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queryText: qVal,
          queryMediaBase64: mediaBase64 || undefined,
          queryMediaMimeType: mediaMimeType || undefined,
          items,
          skillsInstruction: getSkillsInstruction(persona.id, qVal),
        }),
      });
      const data = await safeReadJson<Record<string, unknown>>(res);
      if (!res.ok) throw new Error(String(data.error || 'Semantic search failed.'));
      const matches = (data.matches || []) as SearchMatchResult[];
      setResults(matches);
      void speakMatches(matches, persona);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to compute embeddings.');
    } finally {
      setIsSearching(false);
    }
  };

  const runSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSemanticSearch();
  };

  const handleVoiceCommand = async (commandText: string, persona: PersonaConfig) => {
    const cleaned = commandText.replace(/^(?:search|find|match|look for)\s+/i, '').trim();
    await executeSemanticSearch(cleaned || commandText, persona);
  };

  const handleAddIndexItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newContent.trim()) return;
    const titleTrim = newTitle.trim();
    onAddItem({
      id: `idx_${Date.now()}`,
      kind: 'command',
      title: titleTrim,
      content: newContent.trim(),
      tags: ['custom'],
    });
    setNewTitle('');
    setNewContent('');
    if (autoSpeak) {
      void speakWithPersona(`Indexed ${titleTrim} into smart search.`, activePersona, {
        languageCode: activeLanguageCode,
        offline: effectiveOffline,
        onStart: () => setIsSpeaking(true),
        onEnd: () => setIsSpeaking(false),
      });
    }
  };

  return (
    <div className="space-y-6">
      <PersonaVoiceBar
        personas={personas}
        activePersona={activePersona}
        onSelectPersona={onSelectPersona}
        languageCode={activeLanguageCode}
        placeholder={`Speak a search query to ${activePersona.name} (e.g. "Friday, find workflows that mute my phone")...`}
        autoSpeak={autoSpeak}
        onToggleAutoSpeak={() => setAutoSpeak((v) => !v)}
        isSpeaking={isSpeaking}
        isBusy={isSearching}
        lastSpokenStatus={voiceStatus}
        onVoiceCommand={handleVoiceCommand}
      />

      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div className="flex items-center gap-2.5">
            <Network className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="text-lg font-semibold text-slate-100">Smart Search &amp; Multimodal Match</h2>
              <p className="text-xs text-slate-400">
                Rank workflows, scripts, device commands, and notes by cosine similarity using multimodal embeddings with spoken results
              </p>
            </div>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            {items.length} Indexed Items
          </span>
        </div>

        <form onSubmit={runSemanticSearch} className="mt-4 space-y-3">
          <div className="flex flex-wrap gap-2.5 lg:gap-3">
            <SkillMentionField
              value={queryText}
              onChangeValue={setQueryText}
              dropdownPlacement="bottom"
              wrapperClassName="relative flex-1 min-w-0 w-full sm:w-auto"
              placeholder="Describe what you want to find or type @Skill..."
              className="w-full rounded-xl lg:rounded-lg border border-slate-700 bg-[#090D16] px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <label className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl lg:rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2.5 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0">
              <ImageIcon className="h-3.5 w-3.5 text-sky-400" />
              <AudioLines className="h-3.5 w-3.5 text-sky-400" />
              Attach Media
              <input
                type="file"
                accept="image/*,audio/*"
                onChange={handleQueryMediaUpload}
                className="hidden"
              />
            </label>
            <button
              type="submit"
              disabled={isSearching || (!queryText.trim() && !mediaBase64)}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl lg:rounded-lg bg-sky-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer flex-1 sm:flex-none"
            >
              <Search className="h-3.5 w-3.5" />
              {isSearching ? 'Ranking...' : 'Search Matches'}
            </button>
          </div>

          {mediaFileName && (
            <div className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#090D16] px-3 py-1.5 text-xs text-slate-300">
              <span>Query attachment: {mediaFileName}</span>
              <button
                type="button"
                onClick={() => {
                  setMediaFileName('');
                  setMediaBase64('');
                  setMediaMimeType('');
                }}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </form>

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="lg:col-span-2 rounded-xl border border-slate-800/90 bg-[#111827] p-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <h3 className="text-sm font-semibold text-slate-200">
              Similarity Rankings ({activePersona.name})
            </h3>
            {results.length > 0 && (
              <button
                type="button"
                onClick={() => void speakMatches(results, activePersona)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Read Top Match
              </button>
            )}
          </div>
          {results.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500">
              Speak or type a semantic query, or attach a reference image/audio clip to compute similarity matches across your cross-platform library.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {results.map((match) => (
                <div
                  key={match.id}
                  className="rounded-lg border border-slate-800 bg-[#090D16] p-3.5 flex items-start justify-between gap-4"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-100">{match.title}</div>
                    <p className="mt-1 text-xs text-slate-400">{match.content}</p>
                    <div className="mt-2 text-[11px] font-mono text-slate-500">
                      {match.kind} · {match.tags.join(' / ')}
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="text-sm font-semibold text-sky-400">
                      {(match.similarity * 100).toFixed(1)}%
                    </div>
                    <div className="text-[11px] text-slate-500">cosine</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5">
          <h3 className="text-sm font-semibold text-slate-200 pb-3 border-b border-slate-800">
            Add Item to Semantic Index
          </h3>
          <form onSubmit={handleAddIndexItem} className="mt-4 space-y-3">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Entry title (e.g. Evening Studio Shutdown)"
              className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            <textarea
              rows={4}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="Describe the command, workflow, or device note..."
              className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newTitle.trim() || !newContent.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Index Entry
            </button>
          </form>
        </section>
      </div>
    </div>
  );
};
