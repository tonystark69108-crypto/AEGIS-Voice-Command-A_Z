import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Download,
  FileText,
  Globe2,
  Languages,
  Loader2,
  Mic,
  MicOff,
  Play,
  Send,
  ShieldAlert,
  Square,
  Trash2,
  Upload,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { TOTAL_LIVING_LANGUAGES, WORLD_LANGUAGES } from '../data/languages';
import {
  base64ToBlobUrl,
  createSafeInputAudioContext,
  downloadBase64AudioFile,
  downsampleAndEncodePcm16k,
  PcmAudioPlayer,
  wrapPcm24kChunksAsWavBase64,
} from '../utils/audioPcm';
import {
  CHUNKED_UPLOAD_THRESHOLD_BYTES,
  MAX_CLIENT_UPLOAD_BYTES,
  inferClientMime,
  safeReadJson,
  uploadFileInChunks,
} from '../utils/fileUpload';

interface LiveTranslationPanelProps {
  offlinePrivacyMode: boolean;
  isNetworkOnline: boolean;
}

interface VoiceRosterOption {
  id: string;
  displayName: string;
  gender: 'female' | 'male' | 'neutral';
  ageGroup: 'child' | 'teenager' | 'young_adult' | 'adult' | 'elderly';
  pitchDesc: string;
}

interface DetectedCharacterCast {
  name: string;
  gender: 'female' | 'male' | 'neutral';
  ageGroup: 'child' | 'teenager' | 'young_adult' | 'adult' | 'elderly';
  archetype: string;
  roleHint: string;
  voiceId: string;
  voiceDisplayName: string;
  lineCount: number;
}

interface SynthesizedDialogueLine {
  index: number;
  speaker: string;
  gender: 'female' | 'male' | 'neutral';
  ageGroup: 'child' | 'teenager' | 'young_adult' | 'adult' | 'elderly';
  voiceId: string;
  voiceDisplayName: string;
  originalText: string;
  translatedText: string;
  emotion: string;
  audioBase64: string;
}

interface UploadedDialogueFile {
  name: string;
  mimeType: string;
  size: number;
  dataBase64?: string;
  uploadId?: string;
}

const FALLBACK_VOICE_ROSTER: VoiceRosterOption[] = [
  { id: 'leda', displayName: 'Leda (Sweet Girl / Child)', gender: 'female', ageGroup: 'child', pitchDesc: 'High youthful pitch' },
  { id: 'achernar', displayName: 'Achernar (Gentle Girl)', gender: 'female', ageGroup: 'child', pitchDesc: 'Soft soothing pitch' },
  { id: 'aoede', displayName: 'Aoede (Teen Girl)', gender: 'female', ageGroup: 'teenager', pitchDesc: 'Breezy lively pitch' },
  { id: 'despina', displayName: 'Despina (Young Woman)', gender: 'female', ageGroup: 'young_adult', pitchDesc: 'Warm lively pitch' },
  { id: 'kore', displayName: 'Kore (Adult Woman Lead)', gender: 'female', ageGroup: 'adult', pitchDesc: 'Clear warm pitch' },
  { id: 'callirrhoe', displayName: 'Callirrhoe (Mature Woman)', gender: 'female', ageGroup: 'adult', pitchDesc: 'Composed medium pitch' },
  { id: 'erinome', displayName: 'Erinome (Composed Woman)', gender: 'female', ageGroup: 'adult', pitchDesc: 'Poised medium pitch' },
  { id: 'gacrux', displayName: 'Gacrux (Grandmother / Elderly Woman)', gender: 'female', ageGroup: 'elderly', pitchDesc: 'Warm weathered pitch' },
  { id: 'sulafat', displayName: 'Sulafat (Elder Aunt / Older Woman)', gender: 'female', ageGroup: 'elderly', pitchDesc: 'Rich seasoned pitch' },
  { id: 'puck', displayName: 'Puck (Boy / Child)', gender: 'male', ageGroup: 'child', pitchDesc: 'Bright energetic pitch' },
  { id: 'zephyr', displayName: 'Zephyr (Teen Boy)', gender: 'male', ageGroup: 'teenager', pitchDesc: 'Light adolescent pitch' },
  { id: 'achird', displayName: 'Achird (Young Man)', gender: 'male', ageGroup: 'young_adult', pitchDesc: 'Friendly warm pitch' },
  { id: 'orus', displayName: 'Orus (Adult Man)', gender: 'male', ageGroup: 'adult', pitchDesc: 'Steady baritone' },
  { id: 'algieba', displayName: 'Algieba (Polished Man / Father)', gender: 'male', ageGroup: 'adult', pitchDesc: 'Smooth warm low-medium' },
  { id: 'alnilam', displayName: 'Alnilam (Commanding Man)', gender: 'male', ageGroup: 'adult', pitchDesc: 'Firm baritone' },
  { id: 'charon', displayName: 'Charon (Deep Adult Man)', gender: 'male', ageGroup: 'adult', pitchDesc: 'Deep resonant pitch' },
  { id: 'fenrir', displayName: 'Fenrir (Rugged Older Man)', gender: 'male', ageGroup: 'elderly', pitchDesc: 'Strong weathered pitch' },
  { id: 'algenib', displayName: 'Algenib (Grandfather / Elderly Man)', gender: 'male', ageGroup: 'elderly', pitchDesc: 'Gravelly wise low pitch' },
];

export const LiveTranslationPanel: React.FC<LiveTranslationPanelProps> = ({
  offlinePrivacyMode,
  isNetworkOnline,
}) => {
  const [sourceLang, setSourceLang] = useState<string>('auto');
  const [customSourceLang, setCustomSourceLang] = useState<string>('');
  const [targetLang, setTargetLang] = useState<string>('es');
  const [customTargetLang, setCustomTargetLang] = useState<string>('');
  const [voiceMode, setVoiceMode] = useState<string>('');
  const [status, setStatus] = useState<'idle' | 'connecting' | 'streaming'>('idle');
  const [inputLines, setInputLines] = useState<string[]>([]);
  const [outputLines, setOutputLines] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [langFilter, setLangFilter] = useState('');
  const [directoryAssignMode, setDirectoryAssignMode] = useState<'target' | 'source'>('target');

  // Recorded live translated audio (.wav download)
  const [liveAudioWavBase64, setLiveAudioWavBase64] = useState<string>('');
  const [liveAudioBlobUrl, setLiveAudioBlobUrl] = useState<string>('');
  const capturedLiveAudioChunksRef = useRef<string[]>([]);

  // Text-to-Speech Translation & Multi-Character Dialogue state
  const [ttsInputText, setTtsInputText] = useState<string>('');
  const [ttsTranslatedText, setTtsTranslatedText] = useState<string>('');
  const [ttsAudioBase64, setTtsAudioBase64] = useState<string>('');
  const [ttsAudioBlobUrl, setTtsAudioBlobUrl] = useState<string>('');
  const [ttsLoading, setTtsLoading] = useState(false);
  const [ttsError, setTtsError] = useState('');
  const [voiceRoster, setVoiceRoster] = useState<VoiceRosterOption[]>(FALLBACK_VOICE_ROSTER);
  const [detectedCharacters, setDetectedCharacters] = useState<DetectedCharacterCast[]>([]);
  const [dialogueLines, setDialogueLines] = useState<SynthesizedDialogueLine[]>([]);
  const [isDialogueResult, setIsDialogueResult] = useState(false);
  const [voiceOverrides, setVoiceOverrides] = useState<Record<string, string>>({});
  const [uploadedFile, setUploadedFile] = useState<UploadedDialogueFile | null>(null);
  const [isDraggingScript, setIsDraggingScript] = useState(false);
  const [playingLineIdx, setPlayingLineIdx] = useState<number | null>(null);
  const lineAudioRef = useRef<HTMLAudioElement | null>(null);
  const scriptFileInputRef = useRef<HTMLInputElement | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const playerRef = useRef<PcmAudioPlayer | null>(null);
  const keepAliveTimerRef = useRef<number | null>(null);

  const selectedSourceObj = WORLD_LANGUAGES.find((l) => l.code === sourceLang);
  const selectedTargetObj = WORLD_LANGUAGES.find((l) => l.code === targetLang);

  const resolvedSourceLabel =
    sourceLang === 'auto'
      ? 'Auto-Detect Voice'
      : sourceLang === 'custom'
        ? customSourceLang.trim() || 'Custom Language'
        : selectedSourceObj?.name || sourceLang;

  const resolvedTargetLabel =
    targetLang === 'custom'
      ? customTargetLang.trim() || 'English'
      : selectedTargetObj?.name || targetLang;

  const isTargetNativelySupported =
    targetLang !== 'custom' && Boolean(selectedTargetObj?.liveTranslateSupported);

  useEffect(() => {
    if (!liveAudioWavBase64) {
      setLiveAudioBlobUrl('');
      return;
    }
    const url = base64ToBlobUrl(liveAudioWavBase64, 'audio/wav');
    setLiveAudioBlobUrl(url);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [liveAudioWavBase64]);

  useEffect(() => {
    if (!ttsAudioBase64) {
      setTtsAudioBlobUrl('');
      return;
    }
    const url = base64ToBlobUrl(ttsAudioBase64, 'audio/wav');
    setTtsAudioBlobUrl(url);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [ttsAudioBase64]);

  useEffect(() => {
    let active = true;
    void fetch('/api/translate-voices')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && Array.isArray(d?.voices) && d.voices.length > 0) {
          setVoiceRoster(d.voices as VoiceRosterOption[]);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      try {
        lineAudioRef.current?.pause();
      } catch {
        // ignore
      }
    };
  }, []);

  const rebuildCapturedLiveWav = () => {
    if (capturedLiveAudioChunksRef.current.length > 0) {
      const wavB64 = wrapPcm24kChunksAsWavBase64(capturedLiveAudioChunksRef.current);
      if (wavB64) setLiveAudioWavBase64(wavB64);
    }
  };

  const stopTranslation = () => {
    if (keepAliveTimerRef.current !== null) {
      window.clearInterval(keepAliveTimerRef.current);
      keepAliveTimerRef.current = null;
    }
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (inputCtxRef.current && inputCtxRef.current.state !== 'closed') {
      void inputCtxRef.current.close();
      inputCtxRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    if (playerRef.current) {
      playerRef.current.close();
      playerRef.current = null;
    }
    rebuildCapturedLiveWav();
    setStatus('idle');
  };

  useEffect(() => {
    return () => stopTranslation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const swapLanguages = () => {
    if (status !== 'idle' || sourceLang === 'auto') return;
    const prevSource = sourceLang;
    const prevCustomSource = customSourceLang;
    setSourceLang(targetLang);
    setCustomSourceLang(customTargetLang);
    setTargetLang(prevSource);
    setCustomTargetLang(prevCustomSource);
  };

  const startTranslation = async () => {
    if (offlinePrivacyMode || !isNetworkOnline) {
      setErrorMsg('Real-time speech-to-speech translation requires an active online connection.');
      return;
    }
    if (targetLang === 'custom' && !customTargetLang.trim()) {
      setErrorMsg('Please enter the target language name from any of the 7,170 living languages.');
      return;
    }
    setErrorMsg('');
    setStatus('connecting');
    setInputLines([]);
    setOutputLines([]);
    capturedLiveAudioChunksRef.current = [];
    setLiveAudioWavBase64('');

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone capture is not supported in this browser context.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const inputCtx = createSafeInputAudioContext();
      inputCtxRef.current = inputCtx;
      playerRef.current = new PcmAudioPlayer();

      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams({
        source: sourceLang,
        sourceName: resolvedSourceLabel,
        target: targetLang === 'custom' ? resolvedTargetLabel : targetLang,
        targetName: resolvedTargetLabel,
        nativeSupported: String(isTargetNativelySupported),
      });
      if (voiceMode) params.set('voice', voiceMode);

      const ws = new WebSocket(`${protocol}//${location.host}/ws/translate?${params.toString()}`);
      wsRef.current = ws;

      keepAliveTimerRef.current = window.setInterval(() => {
        if (inputCtxRef.current?.state === 'suspended') {
          void inputCtxRef.current.resume().catch(() => {});
        }
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ ping: true }));
          } catch {
            // ignore
          }
        }
      }, 12_000);

      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.pong) return;
        if (msg.ready) {
          setStatus('streaming');
          const source = inputCtx.createMediaStreamSource(stream);
          const processor = inputCtx.createScriptProcessor(4096, 1, 1);
          processorRef.current = processor;
          source.connect(processor);
          processor.connect(inputCtx.destination);
          processor.onaudioprocess = (e) => {
            if (ws.readyState === WebSocket.OPEN) {
              const b64 = downsampleAndEncodePcm16k(e.inputBuffer.getChannelData(0), inputCtx.sampleRate);
              ws.send(JSON.stringify({ audio: b64 }));
            }
          };
        } else if (msg.audio) {
          capturedLiveAudioChunksRef.current.push(msg.audio);
          playerRef.current?.playBase64Pcm24k(msg.audio);
          if (capturedLiveAudioChunksRef.current.length % 12 === 0) {
            rebuildCapturedLiveWav();
          }
        } else if (msg.interrupted) {
          playerRef.current?.interrupt();
        } else if (msg.inputTranscript) {
          setInputLines((prev) => [...prev, msg.inputTranscript]);
        } else if (msg.outputTranscript) {
          setOutputLines((prev) => [...prev, msg.outputTranscript]);
        } else if (msg.error) {
          setErrorMsg(msg.error);
          stopTranslation();
        }
      };

      ws.onerror = () => {
        setErrorMsg('Live translation WebSocket connection failed.');
        stopTranslation();
      };
      ws.onclose = () => {
        rebuildCapturedLiveWav();
        setStatus('idle');
      };
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Microphone permission required.');
      stopTranslation();
    }
  };

  const stopLinePlayback = () => {
    try {
      lineAudioRef.current?.pause();
    } catch {
      // ignore
    }
    lineAudioRef.current = null;
    setPlayingLineIdx(null);
  };

  const playSingleLineAudio = (line: SynthesizedDialogueLine) => {
    if (playingLineIdx === line.index) {
      stopLinePlayback();
      return;
    }
    stopLinePlayback();
    if (!line.audioBase64) return;
    const url = base64ToBlobUrl(line.audioBase64, 'audio/wav');
    const audio = new Audio(url);
    lineAudioRef.current = audio;
    setPlayingLineIdx(line.index);
    audio.onended = () => {
      URL.revokeObjectURL(url);
      setPlayingLineIdx(null);
      lineAudioRef.current = null;
    };
    audio.onerror = () => {
      URL.revokeObjectURL(url);
      setPlayingLineIdx(null);
      lineAudioRef.current = null;
    };
    void audio.play().catch(() => {
      setPlayingLineIdx(null);
    });
  };

  const handleScriptFileSelect = async (fileList: FileList | File[]) => {
    const file = Array.from(fileList)[0];
    if (!file) return;
    setTtsError('');
    if (file.size > MAX_CLIENT_UPLOAD_BYTES) {
      setTtsError('Uploaded dialogue file must be under 200 MB.');
      return;
    }
    const mime = inferClientMime(file.name, file.type);
    const isPlainText =
      (mime.startsWith('text/') ||
        /\.(txt|md|srt|vtt|csv|json|script|log)$/i.test(file.name)) &&
      file.size <= 2 * 1024 * 1024;

    try {
      if (isPlainText) {
        const txt = await file.text();
        setTtsInputText(txt.trim());
        setUploadedFile(null);
      } else if (file.size > CHUNKED_UPLOAD_THRESHOLD_BYTES) {
        const uid = await uploadFileInChunks(file, mime);
        setUploadedFile({
          name: file.name,
          mimeType: mime,
          size: file.size,
          uploadId: uid,
        });
      } else {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
          reader.readAsDataURL(file);
        });
        const commaIdx = dataUrl.indexOf(',');
        const dataBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
        setUploadedFile({
          name: file.name,
          mimeType: mime,
          size: file.size,
          dataBase64,
        });
      }
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : `Failed to load "${file.name}".`);
    }
  };

  const runTranslateTts = async (overridesToUse?: Record<string, string>) => {
    const text = ttsInputText.trim();
    if (!text && !uploadedFile) return;
    if (offlinePrivacyMode || !isNetworkOnline) {
      setTtsError('Multi-character text-to-speech translation requires an active online connection.');
      return;
    }
    if (targetLang === 'custom' && !customTargetLang.trim()) {
      setTtsError('Please specify the target language name.');
      return;
    }

    stopLinePlayback();
    setTtsError('');
    setTtsLoading(true);
    try {
      const res = await fetch('/api/translate-tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          sourceName: sourceLang === 'auto' ? 'Auto-Detect' : resolvedSourceLabel,
          targetName: resolvedTargetLabel,
          targetCode: targetLang === 'custom' ? 'en-US' : targetLang,
          voice: voiceMode || '',
          voiceOverrides: overridesToUse ?? voiceOverrides,
          file: !text && uploadedFile ? uploadedFile : undefined,
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        extractedInputText?: string;
        translatedText?: string;
        isDialogue?: boolean;
        characters?: DetectedCharacterCast[];
        lines?: SynthesizedDialogueLine[];
        audioBase64?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Translation failed');
      if (!text && data.extractedInputText) {
        setTtsInputText(data.extractedInputText);
        setUploadedFile(null);
      }
      setTtsTranslatedText(data.translatedText || '');
      setIsDialogueResult(Boolean(data.isDialogue));
      setDetectedCharacters(Array.isArray(data.characters) ? data.characters : []);
      setDialogueLines(Array.isArray(data.lines) ? data.lines : []);
      if (Array.isArray(data.characters)) {
        const nextMap: Record<string, string> = {};
        for (const ch of data.characters as DetectedCharacterCast[]) {
          nextMap[ch.name] = ch.voiceId;
        }
        setVoiceOverrides(nextMap);
      }
      if (data.audioBase64) {
        setTtsAudioBase64(data.audioBase64);
      } else {
        setTtsAudioBase64('');
      }
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : 'Text-to-speech translation failed.');
    } finally {
      setTtsLoading(false);
    }
  };

  const handleTextToSpeechTranslate = async (e: React.FormEvent) => {
    e.preventDefault();
    await runTranslateTts({});
  };

  const filteredLanguages = WORLD_LANGUAGES.filter(
    (l) =>
      l.name.toLowerCase().includes(langFilter.toLowerCase()) ||
      l.nativeName.toLowerCase().includes(langFilter.toLowerCase()) ||
      l.family.toLowerCase().includes(langFilter.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div className="flex items-center gap-3">
            <Languages className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="text-lg font-semibold text-slate-100">Live Speech-to-Speech &amp; Text Translation</h2>
              <p className="text-xs text-slate-400">
                Real-time speech translation, text-to-speech translation, and downloadable audio across all{' '}
                {TOTAL_LIVING_LANGUAGES.toLocaleString()} living world languages
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {liveAudioWavBase64 && (
              <button
                type="button"
                onClick={() =>
                  downloadBase64AudioFile(
                    liveAudioWavBase64,
                    'audio/wav',
                    `aegis-live-translation-${resolvedTargetLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.wav`
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Download Live Audio (.wav)
              </button>
            )}
            <button
              type="button"
              onClick={status === 'idle' ? startTranslation : stopTranslation}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                status === 'streaming'
                  ? 'bg-rose-500 text-white hover:bg-rose-400'
                  : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
              }`}
            >
              {status === 'streaming' ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              {status === 'streaming'
                ? 'Stop Interpreter'
                : status === 'connecting'
                  ? 'Connecting...'
                  : 'Start Live Translation'}
            </button>
          </div>
        </div>

        {/* Source -> Target + Voice Auto-Detect Controls */}
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12 items-end">
          <div className="lg:col-span-4 space-y-2">
            <label className="block">
              <span className="block text-xs font-medium text-slate-400 mb-1.5">
                Translate From (Spoken / Text Input)
              </span>
              <select
                value={sourceLang}
                onChange={(e) => setSourceLang(e.target.value)}
                disabled={status !== 'idle'}
                className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none disabled:opacity-60"
              >
                <option value="auto">Auto-Detect Language</option>
                {WORLD_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.name} ({lang.nativeName})
                  </option>
                ))}
                <option value="custom">Other Living Language (7,170+)...</option>
              </select>
            </label>
            {sourceLang === 'custom' && (
              <input
                type="text"
                value={customSourceLang}
                onChange={(e) => setCustomSourceLang(e.target.value)}
                disabled={status !== 'idle'}
                placeholder="Type source language (e.g. Tamang, Sherpa, Swahili)"
                className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            )}
          </div>

          <div className="lg:col-span-1 flex justify-center">
            <button
              type="button"
              onClick={swapLanguages}
              disabled={status !== 'idle' || sourceLang === 'auto'}
              title="Swap source and target languages"
              className="rounded-lg border border-slate-700 bg-[#090D16] p-2.5 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>
          </div>

          <div className="lg:col-span-4 space-y-2">
            <label className="block">
              <span className="block text-xs font-medium text-slate-400 mb-1.5">
                Translate To (Spoken / Download Output)
              </span>
              <select
                value={targetLang}
                onChange={(e) => setTargetLang(e.target.value)}
                disabled={status !== 'idle'}
                className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none disabled:opacity-60"
              >
                {WORLD_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.name} ({lang.nativeName})
                  </option>
                ))}
                <option value="custom">Other Living Language (7,170+)...</option>
              </select>
            </label>
            {targetLang === 'custom' && (
              <input
                type="text"
                value={customTargetLang}
                onChange={(e) => setCustomTargetLang(e.target.value)}
                disabled={status !== 'idle'}
                placeholder="Type any of 7,170 languages (e.g. Gurung, Limbu, Quechua)"
                className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            )}
          </div>

          <div className="lg:col-span-3">
            <label className="block">
              <span className="block text-xs font-medium text-slate-400 mb-1.5">
                Voice Detection &amp; Output
              </span>
              <select
                value={voiceMode}
                onChange={(e) => setVoiceMode(e.target.value)}
                disabled={status !== 'idle'}
                className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none disabled:opacity-60"
              >
                <option value="">Auto-Detect &amp; Mirror Speaker Voice</option>
                <option value="Kore">Kore (Clear Female)</option>
                <option value="Charon">Charon (Deep Male)</option>
                <option value="Zephyr">Zephyr (Warm Neutral)</option>
                <option value="Puck">Puck (Brisk Tactical)</option>
                <option value="Fenrir">Fenrir (Resonant Deep)</option>
              </select>
            </label>
          </div>
        </div>

        <div className="mt-3 text-xs text-slate-400">
          Active Route: <span className="text-slate-200 font-medium">{resolvedSourceLabel}</span> →{' '}
          <span className="text-sky-300 font-medium">{resolvedTargetLabel}</span> · Voice:{' '}
          <span className="text-slate-200">{voiceMode || 'Auto-Detect & Mirror Speaker'}</span>
        </div>

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-[#090D16] p-4 min-h-[200px]">
            <div className="text-xs font-medium text-slate-400 pb-2 border-b border-slate-800/80">
              Spoken Input Transcript ({resolvedSourceLabel})
            </div>
            <div className="mt-3 text-sm leading-relaxed text-slate-200 whitespace-pre-wrap">
              {inputLines.length > 0
                ? inputLines.join(' ')
                : 'Press Start Live Translation and speak naturally...'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#090D16] p-4 min-h-[200px]">
            <div className="text-xs font-medium text-slate-400 pb-2 border-b border-slate-800/80">
              Translated Audio Transcript ({resolvedTargetLabel})
            </div>
            <div className="mt-3 text-sm leading-relaxed text-sky-200 whitespace-pre-wrap">
              {outputLines.length > 0
                ? outputLines.join(' ')
                : 'Translated audio and live captions appear here in real time...'}
            </div>
          </div>
        </div>

        {liveAudioBlobUrl && (
          <div className="mt-4 rounded-xl border border-slate-800 bg-[#090D16] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-200">
              <Volume2 className="h-4 w-4 text-emerald-400" />
              <span className="font-semibold">Recorded Live Translated Audio</span>
            </div>
            <audio controls src={liveAudioBlobUrl} className="flex-1 min-w-[220px] h-9" />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadBase64AudioFile(
                    liveAudioWavBase64,
                    'audio/wav',
                    `aegis-live-translation-${resolvedTargetLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.wav`
                  )
                }
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-sky-300 hover:bg-slate-700 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Save .wav
              </button>
              <button
                type="button"
                onClick={() => {
                  capturedLiveAudioChunksRef.current = [];
                  setLiveAudioWavBase64('');
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-400 hover:text-rose-300 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Multi-Character Text-to-Speech Translation + Upload & Audio Download */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingScript(true);
        }}
        onDragLeave={() => setIsDraggingScript(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingScript(false);
          if (e.dataTransfer?.files?.length) {
            void handleScriptFileSelect(e.dataTransfer.files);
          }
        }}
        className={`rounded-xl border p-5 transition-colors ${
          isDraggingScript ? 'border-sky-400 bg-sky-950/20' : 'border-slate-800/90 bg-[#111827]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
          <div className="flex items-center gap-2.5">
            <Volume2 className="h-4 w-4 text-sky-400" />
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                Text-to-Speech Translation &amp; Multi-Character Audio Download
              </h3>
              <p className="text-xs text-slate-400">
                Write or upload any script with 1 to 7+ characters (girl, boy, man, woman, teen, child, elderly) — automatically casts real human voices per character into {resolvedTargetLabel} (.wav)
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              ref={scriptFileInputRef}
              type="file"
              accept=".txt,.md,.srt,.vtt,.csv,.json,.pdf,.docx,.pptx,image/*,audio/*,video/*"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleScriptFileSelect(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={() => scriptFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5 text-sky-400" />
              Upload Dialogue / Script
            </button>
            <button
              type="button"
              onClick={() => {
                setUploadedFile(null);
                setTtsInputText(
                  [
                    'Grandpa (75, old man): Good morning everyone! Who is ready for our mountain trip?',
                    'Maya (8, little girl): Me! Grandpa, can we see snow at the top today?',
                    'Aarav (16, teen boy): Only if you finish packing your warm jacket first, Maya.',
                    'Priya (17, teen girl): I already packed snacks and hot tea for Grandpa!',
                    'Dad (42, man): Keys are in the car. Let us leave before the traffic starts.',
                    'Mom (39, woman): Wait two minutes, Grandma is coming downstairs right now!',
                    'Grandma (72, old woman): I am right here, dear. Walk carefully on the steps!',
                  ].join('\n')
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090D16] px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <Users className="h-3.5 w-3.5 text-emerald-400" />
              Load 7-Character Sample
            </button>
          </div>
        </div>

        <form onSubmit={handleTextToSpeechTranslate} className="mt-4 space-y-3">
          {uploadedFile && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-sky-500/40 bg-sky-950/25 px-3 py-2 text-xs text-sky-200">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="h-4 w-4 shrink-0 text-sky-400" />
                <span className="truncate font-medium">{uploadedFile.name}</span>
                <span className="text-slate-400 shrink-0">
                  ({Math.max(1, Math.round(uploadedFile.size / 1024))} KB · AI will extract characters &amp; dialogue)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setUploadedFile(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
                aria-label="Remove uploaded file"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <textarea
            value={ttsInputText}
            onChange={(e) => setTtsInputText(e.target.value)}
            rows={5}
            placeholder={`Paste, write, or drag & drop a dialogue between 2–7+ characters in ${resolvedSourceLabel} to translate & speak in ${resolvedTargetLabel}...\nExample:\nMaya (little girl): Grandpa, look at the stars!\nGrandpa (old man): Make a wish, my child.`}
            className="w-full rounded-xl border border-slate-700 bg-[#090D16] px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-400">
              Casting: <span className="text-slate-200 font-medium">Auto-Detect Characters (Girl, Boy, Teen, Adult, Elderly)</span> · Target:{' '}
              <span className="text-sky-300 font-medium">{resolvedTargetLabel}</span>
            </div>
            <button
              type="submit"
              disabled={ttsLoading || (!ttsInputText.trim() && !uploadedFile)}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {ttsLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              {ttsLoading ? 'Casting Voices & Synthesizing...' : 'Translate & Speak'}
            </button>
          </div>
        </form>

        {ttsError && (
          <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
            {ttsError}
          </div>
        )}

        {(ttsTranslatedText || ttsAudioBlobUrl || detectedCharacters.length > 0) && (
          <div className="mt-4 rounded-xl border border-slate-800 bg-[#090D16] p-4 space-y-4">
            {detectedCharacters.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                    <Users className="h-3.5 w-3.5 text-sky-400" />
                    <span>
                      {isDialogueResult
                        ? `${detectedCharacters.length} Characters Detected · Distinct Real-Person Voice Cast`
                        : 'Detected Speaker Profile'}
                    </span>
                  </div>
                  {isDialogueResult && (
                    <button
                      type="button"
                      disabled={ttsLoading}
                      onClick={() => void runTranslateTts(voiceOverrides)}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      Re-Generate With Selected Voices
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {detectedCharacters.map((ch) => (
                    <div
                      key={ch.name}
                      className="rounded-lg border border-slate-800 bg-[#111827] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100 truncate">{ch.name}</span>
                        <span className="text-[11px] font-mono text-sky-300 shrink-0">
                          {ch.gender === 'female' ? 'Female' : ch.gender === 'male' ? 'Male' : 'Neutral'} · {ch.ageGroup.replace('_', ' ')}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {ch.roleHint} · {ch.lineCount} line(s)
                      </div>
                      <select
                        value={voiceOverrides[ch.name] || ch.voiceId}
                        onChange={(e) =>
                          setVoiceOverrides((prev) => ({
                            ...prev,
                            [ch.name]: e.target.value,
                          }))
                        }
                        className="w-full rounded border border-slate-700 bg-[#090D16] px-2 py-1 text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
                      >
                        {voiceRoster.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.displayName}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {ttsAudioBlobUrl && ttsAudioBase64 && (
              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-800/80">
                <audio controls autoPlay src={ttsAudioBlobUrl} className="flex-1 min-w-[220px] h-9" />
                <button
                  type="button"
                  onClick={() =>
                    downloadBase64AudioFile(
                      ttsAudioBase64,
                      'audio/wav',
                      `aegis-${isDialogueResult ? 'dialogue' : 'tts'}-${resolvedTargetLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.wav`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 whitespace-nowrap cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download {isDialogueResult ? 'Full Dialogue' : 'Translated Audio'} (.wav)
                </button>
              </div>
            )}

            {dialogueLines.length > 1 ? (
              <div className="space-y-2 pt-2 border-t border-slate-800/80">
                <div className="text-xs font-medium text-slate-400">
                  Line-by-Line Script ({resolvedTargetLabel})
                </div>
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {dialogueLines.map((line) => (
                    <div
                      key={line.index}
                      className="flex items-start justify-between gap-3 rounded-lg border border-slate-800/90 bg-[#0D1320] px-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-100">{line.speaker}</span>
                          <span className="text-[11px] font-mono text-slate-400">
                            {line.voiceId} · {line.ageGroup.replace('_', ' ')} · {line.emotion}
                          </span>
                        </div>
                        <div className="text-sm text-sky-200 leading-relaxed">{line.translatedText}</div>
                        {line.originalText && line.originalText !== line.translatedText && (
                          <div className="text-[11px] text-slate-500">{line.originalText}</div>
                        )}
                      </div>
                      {line.audioBase64 && (
                        <button
                          type="button"
                          onClick={() => playSingleLineAudio(line)}
                          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-sky-300 hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {playingLineIdx === line.index ? (
                            <>
                              <Square className="h-3 w-3" />
                              Stop
                            </>
                          ) : (
                            <>
                              <Play className="h-3 w-3" />
                              Play
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              ttsTranslatedText && (
                <div className="pt-2 border-t border-slate-800/80">
                  <div className="text-xs font-medium text-slate-400 mb-1">
                    Translated Text ({resolvedTargetLabel})
                  </div>
                  <div className="text-sm text-sky-200 whitespace-pre-wrap leading-relaxed">
                    {ttsTranslatedText}
                  </div>
                </div>
              )
            )}
          </div>
        )}
      </section>

      {/* Interactive 7,170 Living World Languages Selector Directory */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
          <div className="flex items-center gap-2.5">
            <Globe2 className="h-4 w-4 text-sky-400" />
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                {TOTAL_LIVING_LANGUAGES.toLocaleString()} Living World Languages Directory
              </h3>
              <p className="text-xs text-slate-400">
                Click any language below to assign it as your Source or Target translation language, or choose Other Living Language above for any dialect
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-700 bg-[#090D16] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setDirectoryAssignMode('source')}
                className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                  directoryAssignMode === 'source' ? 'bg-sky-500 text-slate-950' : 'text-slate-300'
                }`}
              >
                Set Source
              </button>
              <button
                type="button"
                onClick={() => setDirectoryAssignMode('target')}
                className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                  directoryAssignMode === 'target' ? 'bg-sky-500 text-slate-950' : 'text-slate-300'
                }`}
              >
                Set Target
              </button>
            </div>
            <input
              type="text"
              value={langFilter}
              onChange={(e) => setLangFilter(e.target.value)}
              placeholder="Filter language or family..."
              className="w-full sm:w-52 rounded-xl lg:rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 lg:py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {filteredLanguages.map((lang) => {
            const isSelected =
              (directoryAssignMode === 'source' && sourceLang === lang.code) ||
              (directoryAssignMode === 'target' && targetLang === lang.code);
            return (
              <button
                key={lang.code}
                type="button"
                disabled={status !== 'idle'}
                onClick={() => {
                  if (directoryAssignMode === 'source') {
                    setSourceLang(lang.code);
                  } else {
                    setTargetLang(lang.code);
                  }
                }}
                className={`text-left rounded-lg border p-3 text-xs transition-colors cursor-pointer disabled:opacity-60 ${
                  isSelected
                    ? 'border-sky-500 bg-sky-500/15'
                    : 'border-slate-800 bg-[#090D16] hover:border-slate-700'
                }`}
              >
                <div className="font-semibold text-slate-100 truncate">{lang.name}</div>
                <div className="mt-0.5 text-slate-300 truncate">{lang.nativeName}</div>
                <div className="mt-1.5 text-[11px] text-slate-500 truncate">
                  {lang.family} · {lang.liveTranslateSupported ? 'Native Live' : '7,170 Live'}
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
