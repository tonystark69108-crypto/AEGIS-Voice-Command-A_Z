import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  CheckCircle2,
  Cpu,
  Download,
  Disc3,
  ImagePlus,
  Loader2,
  Mic,
  MicOff,
  Music,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import { WORLD_LANGUAGES } from '../data/languages';
import type {
  AudioArtifact,
  PersonaConfig,
  PersonaId,
  VoiceCloneProfile,
} from '../types/assistant';
import { base64ToBlobUrl, downloadBase64AudioFile } from '../utils/audioPcm';
import {
  CHUNKED_UPLOAD_THRESHOLD_BYTES,
  MAX_CLIENT_UPLOAD_BYTES,
  inferClientMime,
  safeReadJson,
  uploadFileInChunks,
} from '../utils/fileUpload';
import { speakWithPersona } from '../utils/personaVoice';
import { PersonaVoiceBar } from './PersonaVoiceBar';
import { SkillMentionField } from './SkillMentionField';
import { useAgentSkills } from '../context/SkillsContext';

interface MusicVoiceStudioPanelProps {
  personas: PersonaConfig[];
  activePersona: PersonaConfig;
  onSelectPersona: (id: PersonaId) => void;
  activeLanguageCode: string;
  offlinePrivacyMode: boolean;
  isNetworkOnline: boolean;
  artifacts: AudioArtifact[];
  onAddArtifact: (artifact: AudioArtifact) => void;
  onDeleteArtifact: (id: string) => void;
  onClearAllArtifacts: () => void;
}

type StudioSubTab = 'composer' | 'voice' | 'engines';
type MusicEngineOption = 'aegis-free' | 'lyria-4' | 'lyria-3.5' | 'lyria-3-clip-preview';

interface EngineHealthInfo {
  ok: boolean;
  keylessBuiltinReady?: boolean;
  userApiKeyRequired?: boolean;
  engines?: Record<string, string>;
}

const DEFAULT_CLONE_PROFILES: VoiceCloneProfile[] = [
  {
    id: 'preset_kore',
    name: 'Studio Melodic Female (Kore)',
    sampleName: 'builtin-kore',
    baseVoice: 'Kore',
    stylePrompt: 'Clear, expressive melodic female studio voice with warm harmonic phrasing',
    speakerSummary: 'Built-in expressive studio female voice',
    createdAt: 'Built-in',
  },
  {
    id: 'preset_charon',
    name: 'Deep Broadcast Male (Charon)',
    sampleName: 'builtin-charon',
    baseVoice: 'Charon',
    stylePrompt: 'Deep, authoritative resonant male broadcast voice with measured pacing',
    speakerSummary: 'Built-in deep resonant male voice',
    createdAt: 'Built-in',
  },
  {
    id: 'preset_zephyr',
    name: 'Warm Storyteller (Zephyr)',
    sampleName: 'builtin-zephyr',
    baseVoice: 'Zephyr',
    stylePrompt: 'Natural conversational storyteller voice with expressive emotional inflection',
    speakerSummary: 'Built-in balanced warm neutral voice',
    createdAt: 'Built-in',
  },
];

const BlobAudioPlayer: React.FC<{ base64: string; mimeType: string }> = ({ base64, mimeType }) => {
  const [src, setSrc] = useState('');
  useEffect(() => {
    const url = base64ToBlobUrl(base64, mimeType);
    setSrc(url);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [base64, mimeType]);
  if (!src) return null;
  return <audio controls src={src} className="w-full h-9" />;
};

export const MusicVoiceStudioPanel: React.FC<MusicVoiceStudioPanelProps> = ({
  personas,
  activePersona,
  onSelectPersona,
  activeLanguageCode,
  offlinePrivacyMode,
  isNetworkOnline,
  artifacts,
  onAddArtifact,
  onDeleteArtifact,
  onClearAllArtifacts,
}) => {
  const { getSkillsInstruction } = useAgentSkills();
  const [subTab, setSubTab] = useState<StudioSubTab>('composer');

  // Voice bar integration for ALL 5 AIs
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isVoiceBusy, setIsVoiceBusy] = useState(false);
  const [voiceReplyStatus, setVoiceReplyStatus] = useState('');

  // Song & Music Composer state
  const [musicMode, setMusicMode] = useState<'song' | 'music' | 'loop'>('song');
  const [musicPrompt, setMusicPrompt] = useState('');
  const [genre, setGenre] = useState('Synthwave Pop');
  const [bpm, setBpm] = useState<number>(118);
  const [lyricsHint, setLyricsHint] = useState('');
  const [songBaseVoice, setSongBaseVoice] = useState('Kore');
  const [musicEngine, setMusicEngine] = useState<MusicEngineOption>('aegis-free');
  const [refImageB64, setRefImageB64] = useState('');
  const [refImageMime, setRefImageMime] = useState('');
  const [refImageName, setRefImageName] = useState('');
  const [isGeneratingMusic, setIsGeneratingMusic] = useState(false);
  const [musicError, setMusicError] = useState('');
  const [lastInteractionId, setLastInteractionId] = useState<string | undefined>(undefined);

  // Voice Clone & Expressive Voice Designer state
  const [voiceClones, setVoiceClones] = useState<VoiceCloneProfile[]>(() => {
    try {
      const saved = localStorage.getItem('aegis_voice_clones');
      if (saved) {
        const parsed = JSON.parse(saved) as VoiceCloneProfile[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return DEFAULT_CLONE_PROFILES;
  });
  const [selectedCloneId, setSelectedCloneId] = useState<string>(DEFAULT_CLONE_PROFILES[0].id);
  const [cloneNameInput, setCloneNameInput] = useState('My Custom Clone');
  const [sampleRecording, setSampleRecording] = useState(false);
  const [isAnalyzingSample, setIsAnalyzingSample] = useState(false);
  const [sampleFeedback, setSampleFeedback] = useState('');
  const [customStylePrompt, setCustomStylePrompt] = useState('');
  const [voiceScript, setVoiceScript] = useState('');
  const [voiceTitle, setVoiceTitle] = useState('');
  const [isSynthesizingVoice, setIsSynthesizingVoice] = useState(false);
  const [voiceGenError, setVoiceGenError] = useState('');

  // Engine Status (Keyless Layout)
  const [healthInfo, setHealthInfo] = useState<EngineHealthInfo | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const sampleChunksRef = useRef<Blob[]>([]);
  const sampleFileInputRef = useRef<HTMLInputElement | null>(null);
  const coverImageInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('aegis_voice_clones', JSON.stringify(voiceClones.slice(0, 20)));
    } catch {
      // ignore quota
    }
  }, [voiceClones]);

  const activeClone = voiceClones.find((c) => c.id === selectedCloneId) || voiceClones[0] || DEFAULT_CLONE_PROFILES[0];
  const activeLanguage = WORLD_LANGUAGES.find((l) => l.code === activeLanguageCode) || WORLD_LANGUAGES[0];

  const checkBuiltInEngines = async () => {
    setCheckingHealth(true);
    try {
      const res = await fetch('/api/health');
      const data = await safeReadJson<EngineHealthInfo>(res);
      setHealthInfo(data);
    } catch {
      setHealthInfo({ ok: false });
    } finally {
      setCheckingHealth(false);
    }
  };

  useEffect(() => {
    void checkBuiltInEngines();
  }, []);

  const speakResponse = async (text: string, persona: PersonaConfig) => {
    setVoiceReplyStatus(`${persona.name}: ${text}`);
    if (!autoSpeak) return;
    await speakWithPersona(text, persona, {
      languageCode: activeLanguageCode,
      offline: offlinePrivacyMode || !isNetworkOnline,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
    });
  };

  const generateSongOrMusic = async (override?: {
    prompt?: string;
    mode?: 'song' | 'music' | 'loop';
    genre?: string;
    lyricsHint?: string;
    persona?: PersonaConfig;
  }) => {
    const promptToUse = (override?.prompt ?? musicPrompt).trim();
    const modeToUse = override?.mode ?? musicMode;
    const personaToUse = override?.persona ?? activePersona;
    if (!promptToUse) return;
    if (offlinePrivacyMode || !isNetworkOnline) {
      setMusicError('Music & song generation requires an active online connection.');
      return;
    }

    setMusicError('');
    setIsGeneratingMusic(true);
    try {
      const res = await fetch('/api/music/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: promptToUse,
          mode: modeToUse,
          genre: override?.genre ?? genre,
          bpm,
          lyricsHint: (override?.lyricsHint ?? lyricsHint).trim() || undefined,
          baseVoice: songBaseVoice,
          engine: musicEngine,
          previousInteractionId: musicEngine === 'lyria-4' ? lastInteractionId : undefined,
          referenceImageBase64: refImageB64 || undefined,
          referenceImageMimeType: refImageMime || undefined,
          personaId: personaToUse.id,
          skillsInstruction: getSkillsInstruction(personaToUse.id, promptToUse),
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        audioArtifact?: AudioArtifact;
        spokenSummary?: string;
      }>(res);
      if (!res.ok) {
        if (musicEngine !== 'aegis-free') {
          setMusicError(
            `${data.error || 'Lyria engine requires server billing.'} Switch Engine to "AEGIS Built-In Studio (No API Key Needed)" for instant free generation.`
          );
        } else {
          setMusicError(data.error || 'Could not generate audio track.');
        }
        return;
      }
      if (data.audioArtifact) {
        onAddArtifact(data.audioArtifact as AudioArtifact);
        if (data.audioArtifact.interactionId) {
          setLastInteractionId(data.audioArtifact.interactionId);
        }
        await speakResponse(
          data.spokenSummary || `Generated ${data.audioArtifact.title}. Ready to play or download.`,
          personaToUse
        );
      }
    } catch (err) {
      setMusicError(err instanceof Error ? err.message : 'Network error generating audio.');
    } finally {
      setIsGeneratingMusic(false);
    }
  };

  const synthesizeVoiceAudio = async (overrideText?: string, persona?: PersonaConfig) => {
    const textToSpeak = (overrideText ?? voiceScript).trim();
    const personaToUse = persona ?? activePersona;
    if (!textToSpeak) return;
    if (offlinePrivacyMode || !isNetworkOnline) {
      setVoiceGenError('Voice synthesis requires an active online connection.');
      return;
    }

    setVoiceGenError('');
    setIsSynthesizingVoice(true);
    try {
      const res = await fetch('/api/voice/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: textToSpeak,
          voiceStylePrompt: customStylePrompt.trim() || activeClone.stylePrompt,
          baseVoice: activeClone.baseVoice,
          language: activeLanguage.name,
          title: voiceTitle.trim() || `${activeClone.name} · ${textToSpeak.slice(0, 24)}`,
          personaId: personaToUse.id,
          skillsInstruction: getSkillsInstruction(personaToUse.id, textToSpeak),
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        audioArtifact?: AudioArtifact;
        spokenSummary?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Voice synthesis failed.');
      if (data.audioArtifact) {
        onAddArtifact(data.audioArtifact as AudioArtifact);
        await speakResponse(
          data.spokenSummary || `Created custom voice recording using ${activeClone.name}.`,
          personaToUse
        );
      }
    } catch (err) {
      setVoiceGenError(err instanceof Error ? err.message : 'Voice generation failed.');
    } finally {
      setIsSynthesizingVoice(false);
    }
  };

  // All-5 AI voice/text command router right inside Music & Voice Studio
  const handleStudioPersonaCommand = async (commandText: string, persona: PersonaConfig) => {
    if (offlinePrivacyMode || !isNetworkOnline) {
      setMusicError('Studio voice commands require an online connection.');
      return;
    }
    setIsVoiceBusy(true);
    setMusicError('');
    setVoiceGenError('');
    try {
      const res = await fetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: commandText,
          personaId: persona.id,
          personaSystemInstruction: persona.systemInstruction,
          skillsInstruction: getSkillsInstruction(persona.id, commandText),
          languageName: activeLanguage.name,
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        audioArtifacts?: AudioArtifact[];
        replyText?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Command failed.');

      const generated = Array.isArray(data.audioArtifacts) ? (data.audioArtifacts as AudioArtifact[]) : [];
      if (generated.length > 0) {
        generated.forEach((a) => onAddArtifact(a));
        setSubTab(generated[0].kind === 'voice' ? 'voice' : 'composer');
      } else {
        // Fallback: if user directly asked for voice clone speech or song without triggering tool call
        const lower = commandText.toLowerCase();
        if (/\b(voice|clone|speak as|narrate|say)\b/.test(lower) && !/\b(song|music|beat|track)\b/.test(lower)) {
          setSubTab('voice');
          setVoiceScript(commandText);
          await synthesizeVoiceAudio(commandText, persona);
          return;
        }
        if (/\b(song|sing|music|beat|melody|track|loop|lyrics)\b/.test(lower)) {
          const detectedMode: 'song' | 'music' | 'loop' = /\bloop\b/.test(lower)
            ? 'loop'
            : /\b(song|sing|vocal|lyrics)\b/.test(lower)
              ? 'song'
              : 'music';
          setSubTab('composer');
          setMusicMode(detectedMode);
          setMusicPrompt(commandText);
          await generateSongOrMusic({ prompt: commandText, mode: detectedMode, persona });
          return;
        }
      }

      if (data.replyText) {
        await speakResponse(data.replyText, persona);
      }
    } catch (err) {
      setMusicError(err instanceof Error ? err.message : 'Unable to execute studio voice command.');
    } finally {
      setIsVoiceBusy(false);
    }
  };

  const analyzeAudioSample = async (base64: string, mimeType: string, label: string, uploadId?: string) => {
    if (offlinePrivacyMode || !isNetworkOnline) {
      setVoiceGenError('Voice sample cloning analysis requires an online connection.');
      return;
    }
    setIsAnalyzingSample(true);
    setVoiceGenError('');
    setSampleFeedback('');
    try {
      const res = await fetch('/api/voice/analyze-sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(uploadId ? { uploadId } : { audioBase64: base64 }),
          mimeType,
          sampleName: label,
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        baseVoice?: VoiceCloneProfile['baseVoice'];
        stylePrompt?: string;
        speakerSummary?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Could not analyze voice sample.');

      const validVoices: VoiceCloneProfile['baseVoice'][] = ['Kore', 'Charon', 'Zephyr', 'Puck', 'Fenrir'];
      const resolvedBaseVoice: VoiceCloneProfile['baseVoice'] =
        data.baseVoice && validVoices.includes(data.baseVoice) ? data.baseVoice : 'Zephyr';

      const profile: VoiceCloneProfile = {
        id: `clone_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: cloneNameInput.trim() || label.replace(/\.[^.]+$/, '') || 'Cloned Voice',
        sampleName: label,
        baseVoice: resolvedBaseVoice,
        stylePrompt: data.stylePrompt || 'Matched speaker cadence and vocal timbre',
        speakerSummary: data.speakerSummary || 'Cloned acoustic profile ready.',
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      setVoiceClones((prev) => [profile, ...prev]);
      setSelectedCloneId(profile.id);
      setCustomStylePrompt(profile.stylePrompt);
      setSampleFeedback(
        `Saved clone "${profile.name}" (Base: ${profile.baseVoice}) — ${profile.speakerSummary}`
      );
    } catch (err) {
      setVoiceGenError(err instanceof Error ? err.message : 'Sample analysis failed.');
    } finally {
      setIsAnalyzingSample(false);
    }
  };

  const toggleSampleRecording = async () => {
    if (sampleRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setSampleRecording(false);
      return;
    }
    setVoiceGenError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      sampleChunksRef.current = [];
      const rec = new MediaRecorder(stream);
      mediaRecorderRef.current = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) sampleChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(sampleChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const b64 = dataUrl.split(',')[1] || '';
          if (b64) {
            void analyzeAudioSample(b64, blob.type || 'audio/webm', cloneNameInput || 'mic-sample.webm');
          }
        };
        reader.readAsDataURL(blob);
      };
      rec.start();
      setSampleRecording(true);
    } catch (err) {
      setVoiceGenError(err instanceof Error ? err.message : 'Microphone access is required to record a sample.');
    }
  };

  const handleSampleFileUpload = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (file.size > MAX_CLIENT_UPLOAD_BYTES) {
      setVoiceGenError('Voice sample must be 200MB or smaller.');
      return;
    }
    const resolvedMime = inferClientMime(file.name, file.type || 'audio/wav');
    try {
      if (file.size > CHUNKED_UPLOAD_THRESHOLD_BYTES) {
        setIsAnalyzingSample(true);
        const uid = await uploadFileInChunks(file, resolvedMime);
        await analyzeAudioSample('', resolvedMime, file.name, uid);
      } else {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const b64 = dataUrl.split(',')[1] || '';
          if (b64) {
            void analyzeAudioSample(b64, resolvedMime, file.name);
          }
        };
        reader.readAsDataURL(file);
      }
    } catch (err) {
      setIsAnalyzingSample(false);
      setVoiceGenError(err instanceof Error ? err.message : 'Failed to upload voice sample.');
    }
  };

  const handleCoverImageUpload = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const b64 = dataUrl.split(',')[1] || '';
      setRefImageB64(b64);
      setRefImageMime(file.type || 'image/png');
      setRefImageName(file.name);
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-6">
      {/* All-5 AI Agent Voice & Text Bar */}
      <PersonaVoiceBar
        personas={personas}
        activePersona={activePersona}
        onSelectPersona={onSelectPersona}
        languageCode={activeLanguageCode}
        placeholder={`Ask ${activePersona.name} (or say Jarvis / Friday / Edith / Karen / Ultron) to make a song, beat, or voice clone...`}
        autoSpeak={autoSpeak}
        onToggleAutoSpeak={() => setAutoSpeak((v) => !v)}
        isSpeaking={isSpeaking}
        isBusy={isVoiceBusy || isGeneratingMusic || isSynthesizingVoice}
        lastSpokenStatus={voiceReplyStatus}
        onVoiceCommand={handleStudioPersonaCommand}
      />

      {/* Sub-Navigation: Composer / Voice Clone / Built-In Keyless Engines */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div className="flex items-center gap-3">
            <Music className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="text-lg font-semibold text-slate-100">
                Music, Songs &amp; Voice Clone Studio
              </h2>
              <p className="text-xs text-slate-400">
                Create full songs with vocals, instrumentals, or custom voice clones with any AI agent — no extra API key required
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'composer', label: 'Songs & Music', icon: Disc3 },
                { id: 'voice', label: 'Voice Clone & TTS', icon: AudioLines },
                { id: 'engines', label: 'Built-In Engines (No Key Needed)', icon: Cpu },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                      : 'border-slate-700 bg-[#090D16] text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* SUBTAB 1: SONGS & MUSIC COMPOSER */}
        {subTab === 'composer' && (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'song', label: 'Full Song (Vocals + Music)' },
                    { id: 'music', label: 'Instrumental Music' },
                    { id: 'loop', label: 'Beat Loop' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMusicMode(m.id)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      musicMode === m.id
                        ? 'border-sky-500 bg-sky-500 text-slate-950 font-semibold'
                        : 'border-slate-700 bg-[#090D16] text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-400">Engine:</label>
                <select
                  value={musicEngine}
                  onChange={(e) => setMusicEngine(e.target.value as MusicEngineOption)}
                  className="rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                >
                  <option value="aegis-free">AEGIS Built-In Studio (Keyless — Free)</option>
                  <option value="lyria-4">Lyria 4 Pro (Paid Project Quota)</option>
                  <option value="lyria-3.5">Lyria 3.5 Pro (Paid Project Quota)</option>
                  <option value="lyria-3-clip-preview">Lyria 3 Clip (Paid Project Quota)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
              <div className="md:col-span-6">
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  Describe Your {musicMode === 'song' ? 'Song' : musicMode === 'loop' ? 'Loop' : 'Music Track'}
                </label>
                <SkillMentionField
                  multiline
                  rows={3}
                  value={musicPrompt}
                  onChangeValue={setMusicPrompt}
                  dropdownPlacement="bottom"
                  wrapperClassName="relative w-full"
                  placeholder="e.g. Upbeat futuristic synthwave anthem about flying over neon Tokyo at midnight (type @Skill)..."
                  className="w-full rounded-xl border border-slate-700 bg-[#090D16] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="md:col-span-6 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">Genre / Vibe</label>
                    <input
                      type="text"
                      value={genre}
                      onChange={(e) => setGenre(e.target.value)}
                      placeholder="Synthwave, Lo-Fi, Hip-Hop..."
                      className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">
                      Tempo ({bpm} BPM)
                    </label>
                    <input
                      type="range"
                      min={65}
                      max={165}
                      value={bpm}
                      onChange={(e) => setBpm(Number(e.target.value))}
                      className="w-full accent-sky-400 mt-1.5"
                    />
                  </div>
                </div>

                {musicMode === 'song' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-400 mb-1">Singer Voice</label>
                      <select
                        value={songBaseVoice}
                        onChange={(e) => setSongBaseVoice(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                      >
                        <option value="Kore">Kore (Clear Female Vocal)</option>
                        <option value="Charon">Charon (Deep Male Vocal)</option>
                        <option value="Zephyr">Zephyr (Warm Smooth Vocal)</option>
                        <option value="Puck">Puck (Bright Pop Vocal)</option>
                        <option value="Fenrir">Fenrir (Gritty Baritone Vocal)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-400 mb-1">
                        Custom Lyrics (Optional)
                      </label>
                      <SkillMentionField
                        value={lyricsHint}
                        onChangeValue={setLyricsHint}
                        dropdownPlacement="bottom"
                        wrapperClassName="relative w-full"
                        placeholder="Leave blank to auto-write lyrics (or @Skill)"
                        className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={coverImageInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    handleCoverImageUpload(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => coverImageInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  <ImagePlus className="h-3.5 w-3.5 text-sky-400" />
                  {refImageName ? `Inspire: ${refImageName.slice(0, 18)}` : 'Optional Mood Image'}
                </button>
                {refImageB64 && (
                  <button
                    type="button"
                    onClick={() => {
                      setRefImageB64('');
                      setRefImageName('');
                    }}
                    className="text-xs text-slate-400 hover:text-rose-300 cursor-pointer"
                  >
                    Clear Image
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={isGeneratingMusic || !musicPrompt.trim()}
                onClick={() => void generateSongOrMusic()}
                className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-5 py-2.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40 cursor-pointer"
              >
                {isGeneratingMusic ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Wand2 className="h-4 w-4" />
                )}
                {isGeneratingMusic
                  ? 'Composing & Mixing...'
                  : musicMode === 'song'
                    ? 'Generate Song + Vocals (.wav)'
                    : 'Generate Music Track (.wav)'}
              </button>
            </div>

            {musicError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-2">
                <span>{musicError}</span>
                {musicEngine !== 'aegis-free' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMusicEngine('aegis-free');
                      setMusicError('');
                    }}
                    className="rounded border border-sky-500/50 bg-sky-500/20 px-2.5 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/30 cursor-pointer"
                  >
                    Use Free Keyless Engine Now
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* SUBTAB 2: VOICE CLONE & EXPRESSIVE VOICE DESIGNER */}
        {subTab === 'voice' && (
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Step 1: Clone from Mic or Sample */}
            <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#090D16] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-100">
                  1. Clone Voice from Audio/Video Sample
                </div>
                <span className="text-[11px] text-emerald-400">Keyless Built-In</span>
              </div>
              <input
                type="text"
                value={cloneNameInput}
                onChange={(e) => setCloneNameInput(e.target.value)}
                placeholder="Name your cloned voice (e.g. Narrator Alex)"
                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void toggleSampleRecording()}
                  disabled={isAnalyzingSample}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer ${
                    sampleRecording
                      ? 'bg-rose-500 text-white hover:bg-rose-400'
                      : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                  }`}
                >
                  {sampleRecording ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  {sampleRecording ? 'Stop & Analyze Sample' : 'Record Mic Sample'}
                </button>
                <input
                  ref={sampleFileInputRef}
                  type="file"
                  accept="audio/*,video/*"
                  className="hidden"
                  onChange={(e) => {
                    handleSampleFileUpload(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => sampleFileInputRef.current?.click()}
                  disabled={isAnalyzingSample}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111827] px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5 text-sky-400" />
                  Upload Voice File
                </button>
              </div>
              {isAnalyzingSample && (
                <div className="flex items-center gap-2 text-xs text-sky-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Analyzing pitch, cadence &amp; vocal timbre...
                </div>
              )}
              {sampleFeedback && (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
                  {sampleFeedback}
                </div>
              )}

              <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                <div className="text-[11px] font-medium text-slate-400">Saved Voice Clones &amp; Presets</div>
                <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                  {voiceClones.map((profile) => {
                    const selected = profile.id === activeClone.id;
                    return (
                      <div
                        key={profile.id}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs cursor-pointer ${
                          selected
                            ? 'border-sky-500 bg-sky-500/15 text-sky-100'
                            : 'border-slate-800 bg-[#111827] text-slate-300 hover:border-slate-700'
                        }`}
                        onClick={() => {
                          setSelectedCloneId(profile.id);
                          setCustomStylePrompt(profile.stylePrompt);
                        }}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{profile.name}</div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {profile.baseVoice} · {profile.speakerSummary}
                          </div>
                        </div>
                        {!profile.id.startsWith('preset_') && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setVoiceClones((prev) => prev.filter((c) => c.id !== profile.id));
                            }}
                            className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                            aria-label={`Delete voice profile ${profile.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Step 2: Speak & Download WAV with Cloned Voice */}
            <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#090D16] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-100">
                  2. Generate Speech with Cloned / Expressive Voice
                </div>
                <span className="text-xs text-sky-300 font-mono">
                  Active: {activeClone.name} ({activeClone.baseVoice})
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={voiceTitle}
                  onChange={(e) => setVoiceTitle(e.target.value)}
                  placeholder="Clip title (optional)"
                  className="rounded-lg border border-slate-700 bg-[#111827] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
                <input
                  type="text"
                  value={customStylePrompt}
                  onChange={(e) => setCustomStylePrompt(e.target.value)}
                  placeholder="Delivery style (warm, excited, trailer narrator...)"
                  className="rounded-lg border border-slate-700 bg-[#111827] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400 mr-1">Insert expression tag:</span>
                {['<laugh>', '<breath>', '<sigh>', '<whisper>'].map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setVoiceScript((prev) => `${prev}${prev ? ' ' : ''}${tag} `)}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 bg-[#111827] px-2 py-1 text-[11px] font-mono text-sky-300 hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    {tag}
                  </button>
                ))}
              </div>

              <SkillMentionField
                multiline
                rows={4}
                value={voiceScript}
                onChangeValue={setVoiceScript}
                dropdownPlacement="top"
                wrapperClassName="relative w-full"
                placeholder={`Type what ${activeClone.name} should say (or type @Skill)...`}
                className="w-full rounded-xl border border-slate-700 bg-[#111827] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={isSynthesizingVoice || !voiceScript.trim()}
                  onClick={() => void synthesizeVoiceAudio()}
                  className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-5 py-2.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40 cursor-pointer"
                >
                  {isSynthesizingVoice ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                  {isSynthesizingVoice ? 'Synthesizing Voice...' : 'Generate & Speak (.wav)'}
                </button>
              </div>

              {voiceGenError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
                  {voiceGenError}
                </div>
              )}
            </div>
          </div>
        )}

        {/* SUBTAB 3: EXTRA LAYOUT — BUILT-IN ENGINES (NO API KEY NEEDED) */}
        {subTab === 'engines' && (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-semibold text-emerald-200">
                    Zero User API Key Required — Built-In Server Engine Mesh
                  </div>
                  <p className="text-xs text-slate-300 mt-1 max-w-2xl">
                    Every feature in AEGIS (all 5 AI agents, Songs &amp; Music Studio, Voice Cloning, Live Code Lab, and 7,170-Language Translation) runs through the built-in server proxy using keyless engines. You never need to paste or manage an API key.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void checkBuiltInEngines()}
                disabled={checkingHealth}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-[#090D16] px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
                {checkingHealth ? 'Checking...' : 'Verify Engine Status'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                {
                  name: 'Songs & Music Studio (Default)',
                  model: healthInfo?.engines?.musicAndSongsDefault || 'aegis-free (Built-In 24kHz Synth + TTS Vocals)',
                  note: 'Keyless, unlimited local WAV mixing with zero billing errors.',
                },
                {
                  name: 'Voice Clone & Speech TTS',
                  model: healthInfo?.engines?.voiceCloneAndTts || 'gemini-3.8-flash-tts',
                  note: 'Speaker profiling + expressive voice synthesis across 7,170 languages.',
                },
                {
                  name: 'All-5 AI Command Agents',
                  model: healthInfo?.engines?.chatAndCode || 'gemini-helium',
                  note: 'Powers J.A.R.V.I.S., F.R.I.D.A.Y., E.D.I.T.H., Karen & Ultron.',
                },
                {
                  name: 'Persistent Live Audio Channel',
                  model: healthInfo?.engines?.liveVoice || 'gemini-4-live',
                  note: 'Low-latency 16kHz/24kHz WebSocket voice with auto-reconnect.',
                },
                {
                  name: 'Speech & Text Translation',
                  model: healthInfo?.engines?.liveTranslation || 'gemini-4-live-translate',
                  note: 'Real-time voice translation & downloadable WAV text translation.',
                },
                {
                  name: 'Optional Pro Music Engine',
                  model: healthInfo?.engines?.musicOptionalPro || 'lyria-4 / lyria-3.5',
                  note: 'Selectable in Composer dropdown if server billing quota is enabled.',
                },
              ].map((card) => (
                <div
                  key={card.name}
                  className="rounded-xl border border-slate-800 bg-[#090D16] p-4 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100">{card.name}</span>
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  </div>
                  <div className="text-[11px] font-mono text-sky-300 truncate">{card.model}</div>
                  <p className="text-xs text-slate-400 leading-relaxed">{card.note}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Studio Library (Songs, Beats & Cloned Voices with Instant Playback & Download) */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-sky-400" />
            <h3 className="text-base font-semibold text-slate-100">
              Studio Library ({artifacts.length})
            </h3>
          </div>
          {artifacts.length > 0 && (
            <button
              type="button"
              onClick={onClearAllArtifacts}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#090D16] px-3 py-1.5 text-xs text-slate-300 hover:text-rose-300 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Library
            </button>
          )}
        </div>

        {artifacts.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-slate-800 bg-[#090D16] p-8 text-center text-xs text-slate-400">
            Generated songs, beats, and cloned voice recordings from any AI agent appear here with instant playback and .wav download.
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            {artifacts.map((art) => {
              const ext = art.mimeType.includes('mpeg') ? 'mp3' : 'wav';
              const safeFilename = `${art.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36) || 'aegis-studio'}.${ext}`;
              return (
                <div
                  key={art.id}
                  className="rounded-xl border border-slate-800 bg-[#090D16] p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {art.kind === 'voice' ? (
                          <AudioLines className="h-4 w-4 text-emerald-400 shrink-0" />
                        ) : (
                          <Play className="h-4 w-4 text-sky-400 shrink-0" />
                        )}
                        <span className="text-sm font-semibold text-slate-100 truncate">{art.title}</span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400 flex flex-wrap gap-2">
                        <span className="uppercase font-mono text-sky-300">{art.kind}</span>
                        {art.genre && <span>· {art.genre}</span>}
                        {art.voiceProfile && <span>· {art.voiceProfile}</span>}
                        {art.engineUsed && <span>· {art.engineUsed}</span>}
                        {art.personaId && <span className="uppercase">· {art.personaId}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => downloadBase64AudioFile(art.audioBase64, art.mimeType, safeFilename)}
                        className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        .{ext}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteArtifact(art.id)}
                        className="rounded border border-slate-700 bg-slate-900 p-1.5 text-slate-400 hover:text-rose-300 cursor-pointer"
                        aria-label={`Delete ${art.title}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <BlobAudioPlayer base64={art.audioBase64} mimeType={art.mimeType} />

                  {art.lyrics && (
                    <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-800 bg-[#050811] p-2.5 text-xs text-slate-300 leading-relaxed">
                      {art.lyrics}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
