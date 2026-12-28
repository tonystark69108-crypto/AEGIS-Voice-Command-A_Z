import React, { useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Camera,
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Layers,
  Mic,
  MicOff,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  UserCheck,
  Wand2,
} from 'lucide-react';
import { PersonaVoiceBar } from './PersonaVoiceBar';
import { SkillMentionField } from './SkillMentionField';
import { useAgentSkills } from '../context/SkillsContext';
import type {
  GeneratedImageItem,
  ImageStudioMode,
  PersonaConfig,
  PersonaId,
} from '../types/assistant';
import { resolveGeneratedImageUrl } from '../utils/clientImageRender';
import { safeReadJson } from '../utils/fileUpload';
import { speakWithPersona } from '../utils/personaVoice';

interface ImageStudioPanelProps {
  personas: PersonaConfig[];
  activePersona: PersonaConfig;
  onSelectPersona: (id: PersonaId) => void;
  activeLanguageCode: string;
  offlinePrivacyMode: boolean;
  isNetworkOnline: boolean;
  initialPromptDraft?: string;
  externalImages?: GeneratedImageItem[];
}

const ASPECT_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '4:5', '21:9'] as const;

const STYLE_PRESETS = [
  'None',
  'Cinematic Film',
  'Hyper-Real Studio',
  'Fashion Editorial',
  'Anime / Cel',
  '3D Octane Render',
  'Cyberpunk Noir',
  'Analog 35mm',
  'Luxury Product',
  'Minimal Architecture',
] as const;

const CAMERA_PRESETS = [
  'Auto',
  '35mm Wide',
  '85mm Portrait Bokeh',
  '24mm Low Angle',
  'Macro 100mm',
  'Aerial Drone',
] as const;

const LIGHTING_PRESETS = [
  'Auto',
  'Golden Hour',
  'Studio Softbox',
  'Chiaroscuro Dramatic',
  'Neon Rim Light',
  'Natural Overcast',
] as const;

const STARTER_PROMPTS: Array<{ label: string; mode: ImageStudioMode; prompt: string; style: string; ratio: string }> = [
  {
    label: 'Editorial Portrait',
    mode: 'text2img',
    prompt: 'Editorial portrait of a fashion model in tailored wool coat on a misty London cobblestone street, shallow depth of field, Leica M11 aesthetic',
    style: 'Fashion Editorial',
    ratio: '3:4',
  },
  {
    label: 'Luxury Timepiece',
    mode: 'text2img',
    prompt: 'Macro commercial photograph of a brushed titanium mechanical watch resting on dark volcanic basalt, crisp specular studio rim highlights',
    style: 'Luxury Product',
    ratio: '4:3',
  },
  {
    label: 'Cybernetic Rain',
    mode: 'text2img',
    prompt: 'Futuristic Tokyo alleyway at midnight in heavy rain, warm lantern reflections on wet asphalt, lone courier in matte technical jacket',
    style: 'Cyberpunk Noir',
    ratio: '16:9',
  },
  {
    label: 'Desert Pavilion',
    mode: 'text2img',
    prompt: 'Minimalist brutalist concrete residence carved into red canyon rock at sunset, infinity pool reflecting amber twilight sky',
    style: 'Minimal Architecture',
    ratio: '21:9',
  },
];

interface UploadedSlot {
  base64: string;
  mimeType: string;
  previewUrl: string;
  name: string;
}

function rasterizeSvgDataUrlToPng(svgDataUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || 1024;
      const h = img.naturalHeight || 1024;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable.'));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Unable to rasterize SVG image.'));
    img.src = svgDataUrl;
  });
}

async function normalizeDataUrlToSlot(dataUrl: string, name: string): Promise<UploadedSlot> {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  const mime = match?.[1] || 'image/png';
  if (mime.includes('svg')) {
    const pngUrl = await rasterizeSvgDataUrlToPng(dataUrl);
    const pngBase64 = pngUrl.split(',')[1] || '';
    return {
      mimeType: 'image/png',
      base64: pngBase64,
      previewUrl: pngUrl,
      name: name.replace(/\.svg$/i, '.png'),
    };
  }
  return {
    mimeType: mime,
    base64: match?.[2] || '',
    previewUrl: dataUrl,
    name,
  };
}

function readImageFile(file: File): Promise<UploadedSlot> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const dataUrl = String(reader.result || '');
        if (!dataUrl.includes(',')) {
          reject(new Error('Unable to read image file.'));
          return;
        }
        const slot = await normalizeDataUrlToSlot(dataUrl, file.name);
        resolve(slot);
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Unable to process image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to load selected image.'));
    reader.readAsDataURL(file);
  });
}

type StudioModelId =
  | 'aegis-photoreal'
  | 'gemini-3.1-flash-lite-image'
  | 'gemini-nano-banana-3'
  | 'gemini-3.5-flash-lite-vector';

export const ImageStudioPanel: React.FC<ImageStudioPanelProps> = ({
  personas,
  activePersona,
  onSelectPersona,
  activeLanguageCode,
  offlinePrivacyMode,
  isNetworkOnline,
  initialPromptDraft = '',
  externalImages = [],
}) => {
  const effectiveOffline = offlinePrivacyMode || !isNetworkOnline;
  const { getSkillsInstruction } = useAgentSkills();

  const [mode, setMode] = useState<ImageStudioMode>('text2img');
  const [prompt, setPrompt] = useState(initialPromptDraft);
  const [negativePrompt, setNegativePrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<string>('1:1');
  const [imageSize, setImageSize] = useState<'1K' | '2K' | '4K'>('1K');
  const [model, setModel] = useState<StudioModelId>('aegis-photoreal');
  const [stylePreset, setStylePreset] = useState<string>('None');
  const [cameraPreset, setCameraPreset] = useState<string>('Auto');
  const [lightingPreset, setLightingPreset] = useState<string>('Auto');
  const [strength, setStrength] = useState<'Subtle' | 'Balanced' | 'Strong'>('Balanced');
  const [swapFidelity, setSwapFidelity] = useState<'Exact Identity' | 'Natural Blend' | 'Preserve Lighting'>('Exact Identity');
  const [useWebGrounding, setUseWebGrounding] = useState(false);

  // Uploaded inputs
  const [refSlot, setRefSlot] = useState<UploadedSlot | null>(null);
  const [targetSlot, setTargetSlot] = useState<UploadedSlot | null>(null);
  const [faceSlot, setFaceSlot] = useState<UploadedSlot | null>(null);

  // Generation state & history
  const [isGenerating, setIsGenerating] = useState(false);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [isDictatingPrompt, setIsDictatingPrompt] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [gallery, setGallery] = useState<GeneratedImageItem[]>([]);
  const [activeImageId, setActiveImageId] = useState<string | null>(null);
  const [followUpEdit, setFollowUpEdit] = useState('');
  const [copiedPromptId, setCopiedPromptId] = useState<string | null>(null);

  // Persona Voice state
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');

  const refInputRef = useRef<HTMLInputElement | null>(null);
  const targetInputRef = useRef<HTMLInputElement | null>(null);
  const faceInputRef = useRef<HTMLInputElement | null>(null);
  const promptRecRef = useRef<{ stop: () => void; start: () => void } | null>(null);

  const combinedGallery = React.useMemo(() => {
    const seen = new Set<string>();
    const out: GeneratedImageItem[] = [];
    for (const item of [...gallery, ...externalImages]) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        out.push(item);
      }
    }
    return out.slice(0, 32);
  }, [gallery, externalImages]);

  const activeItem = combinedGallery.find((g) => g.id === activeImageId) ?? combinedGallery[0] ?? null;

  const speakFeedback = (text: string, persona: PersonaConfig) => {
    setVoiceStatus(text);
    if (!autoSpeak || !text.trim()) return;
    void speakWithPersona(text, persona, {
      languageCode: activeLanguageCode,
      offline: effectiveOffline,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
    });
  };

  const runGeneration = async (overrides?: {
    mode?: ImageStudioMode;
    prompt?: string;
    aspectRatio?: string;
    imageSize?: '1K' | '2K' | '4K';
    stylePreset?: string;
    cameraPreset?: string;
    lightingPreset?: string;
    previousPrompt?: string;
    previousImageBase64?: string;
    previousImageMimeType?: string;
    previousInteractionId?: string;
    persona?: PersonaConfig;
  }) => {
    const persona = overrides?.persona ?? activePersona;
    if (effectiveOffline) {
      setErrorMsg('AI Image Studio requires online mode. Disable Offline Privacy Mode to generate images.');
      return;
    }

    const useMode = overrides?.mode ?? mode;
    const usePrompt = (overrides?.prompt ?? prompt).trim();
    const useRatio = overrides?.aspectRatio ?? aspectRatio;
    const useSize = overrides?.imageSize ?? imageSize;
    const useStyle = overrides?.stylePreset ?? stylePreset;
    const useCamera = overrides?.cameraPreset ?? cameraPreset;
    const useLighting = overrides?.lightingPreset ?? lightingPreset;

    if (useMode === 'text2img' && !usePrompt) {
      setErrorMsg('Type or speak a visual description first.');
      return;
    }
    if (useMode === 'img2img' && !refSlot) {
      setErrorMsg('Upload a reference image for Image-to-Image transformation.');
      return;
    }
    if (useMode === 'faceswap' && (!targetSlot || !faceSlot)) {
      setErrorMsg('Upload both a Target Scene image and a Source Face identity image for Face Swap.');
      return;
    }

    setErrorMsg('');
    setIsGenerating(true);

    try {
      const res = await fetch('/api/images/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: useMode,
          prompt: usePrompt,
          negativePrompt,
          aspectRatio: useRatio,
          imageSize: useSize,
          model,
          stylePreset: useStyle,
          cameraPreset: useCamera,
          lightingPreset: useLighting,
          strength,
          swapFidelity,
          useWebGrounding,
          previousPrompt: overrides?.previousPrompt,
          previousImageBase64: overrides?.previousImageBase64,
          previousImageMimeType: overrides?.previousImageMimeType,
          previousInteractionId: overrides?.previousInteractionId,
          sourceImageBase64: refSlot?.base64,
          sourceImageMimeType: refSlot?.mimeType,
          targetImageBase64: targetSlot?.base64,
          targetImageMimeType: targetSlot?.mimeType,
          faceImageBase64: faceSlot?.base64,
          faceImageMimeType: faceSlot?.mimeType,
          skillsInstruction: getSkillsInstruction(persona.id, usePrompt),
        }),
      });

      const data = await safeReadJson<{
        error?: string;
        effectivePrompt?: string;
        imageUrl?: string;
        clientRenderUrl?: string;
        targetWidth?: number;
        targetHeight?: number;
        mimeType?: string;
        modelUsed?: string;
        interactionId?: string;
      }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Image generation failed.');
      }

      const resolved = await resolveGeneratedImageUrl(data, (note) => setVoiceStatus(note));

      const usedModelStr = String(data.modelUsed || model);
      const item: GeneratedImageItem = {
        id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        mode: useMode,
        prompt: usePrompt || (useMode === 'faceswap' ? 'Face Swap' : 'Image Transformation'),
        enhancedPrompt: data.effectivePrompt,
        imageUrl: resolved.imageUrl,
        mimeType: resolved.mimeType || data.mimeType || 'image/jpeg',
        aspectRatio: useRatio,
        resolution: usedModelStr.includes('vector')
          ? 'Vector'
          : usedModelStr === 'gemini-nano-banana-3'
            ? useSize
            : 'Photoreal HD',
        model: usedModelStr,
        stylePreset: useStyle,
        cameraPreset: useCamera,
        lightingPreset: useLighting,
        interactionId: data.interactionId,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      setGallery((prev) => [item, ...prev].slice(0, 24));
      setActiveImageId(item.id);
      speakFeedback(
        useMode === 'faceswap'
          ? 'Photorealistic face swap completed.'
          : useMode === 'img2img'
            ? 'Photorealistic transformation complete.'
            : 'Photorealistic image render complete.',
        persona
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate image.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleEnhancePrompt = async (customPrompt?: string) => {
    const base = (customPrompt ?? prompt).trim();
    if (!base) {
      setErrorMsg('Type or speak a short idea first to enhance.');
      return;
    }
    if (effectiveOffline) {
      setErrorMsg('Prompt enhancement requires online mode.');
      return;
    }
    setErrorMsg('');
    setIsEnhancing(true);
    try {
      const res = await fetch('/api/images/enhance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: base,
          mode,
          stylePreset,
          cameraPreset,
          lightingPreset,
          skillsInstruction: getSkillsInstruction(activePersona.id, base),
        }),
      });
      const data = await safeReadJson<{ error?: string; enhancedPrompt?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Prompt enhancement failed.');
      if (data.enhancedPrompt) {
        setPrompt(data.enhancedPrompt);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to enhance prompt.');
    } finally {
      setIsEnhancing(false);
    }
  };

  const handleStudioVoiceCommand = async (commandText: string, persona: PersonaConfig) => {
    const text = commandText.trim();
    if (!text) return;
    if (effectiveOffline) {
      setErrorMsg('Voice studio commands require online mode.');
      return;
    }

    setErrorMsg('');
    setVoiceStatus(`${persona.name} interpreting studio command...`);

    try {
      const res = await fetch('/api/images/voice-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spokenCommand: text,
          currentMode: mode,
          skillsInstruction: getSkillsInstruction(persona.id, text),
        }),
      });
      const intent = await safeReadJson<{
        mode?: string;
        aspectRatio?: string;
        resolution?: string;
        prompt?: string;
        stylePreset?: string;
        cameraPreset?: string;
        lightingPreset?: string;
        spokenAck?: string;
        action?: string;
      }>(res);
      if (!res.ok) {
        // Fallback: treat entire spoken command as a direct prompt
        setPrompt(text);
        await runGeneration({ prompt: text, persona });
        return;
      }

      const nextMode: ImageStudioMode =
        intent.mode === 'text2img' || intent.mode === 'img2img' || intent.mode === 'faceswap'
          ? intent.mode
          : mode;
      const nextRatio =
        ASPECT_RATIOS.find((r) => r.toLowerCase() === String(intent.aspectRatio || '').trim().toLowerCase()) ??
        aspectRatio;
      const upperRes = String(intent.resolution || '').trim().toUpperCase();
      const nextRes: '1K' | '2K' | '4K' =
        upperRes === '2K' || upperRes === '4K' || upperRes === '1K' ? upperRes : imageSize;
      const nextStyle =
        STYLE_PRESETS.find((s) => s.toLowerCase() === String(intent.stylePreset || '').trim().toLowerCase()) ??
        stylePreset;
      const nextCamera =
        CAMERA_PRESETS.find((c) => c.toLowerCase() === String(intent.cameraPreset || '').trim().toLowerCase()) ??
        cameraPreset;
      const nextLighting =
        LIGHTING_PRESETS.find((l) => l.toLowerCase() === String(intent.lightingPreset || '').trim().toLowerCase()) ??
        lightingPreset;
      const nextPrompt = String(intent.prompt || '').trim() || prompt;

      setMode(nextMode);
      setAspectRatio(nextRatio);
      setImageSize(nextRes);
      setStylePreset(nextStyle);
      setCameraPreset(nextCamera);
      setLightingPreset(nextLighting);
      if (nextPrompt) setPrompt(nextPrompt);

      if (intent.spokenAck) {
        speakFeedback(intent.spokenAck, persona);
      }

      if (intent.action === 'enhance') {
        await handleEnhancePrompt(nextPrompt);
      } else if (intent.action === 'edit' && activeItem) {
        const prevComma = activeItem.imageUrl.indexOf(',');
        const prevB64 = prevComma >= 0 ? activeItem.imageUrl.slice(prevComma + 1) : undefined;
        await runGeneration({
          mode: 'text2img',
          prompt: nextPrompt,
          aspectRatio: nextRatio,
          imageSize: nextRes,
          stylePreset: nextStyle,
          cameraPreset: nextCamera,
          lightingPreset: nextLighting,
          previousPrompt: activeItem.enhancedPrompt || activeItem.prompt,
          previousImageBase64: prevB64,
          previousImageMimeType: activeItem.mimeType,
          previousInteractionId: activeItem.interactionId,
          persona,
        });
      } else if (intent.action === 'generate') {
        await runGeneration({
          mode: nextMode,
          prompt: nextPrompt,
          aspectRatio: nextRatio,
          imageSize: nextRes,
          stylePreset: nextStyle,
          cameraPreset: nextCamera,
          lightingPreset: nextLighting,
          persona,
        });
      }
    } catch {
      setPrompt(text);
      await runGeneration({ prompt: text, persona });
    }
  };

  const toggleInlinePromptMic = () => {
    if (isDictatingPrompt) {
      try {
        promptRecRef.current?.stop();
      } catch {
        // ignore
      }
      setIsDictatingPrompt(false);
      return;
    }

    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      setErrorMsg('Browser microphone dictation is unavailable here. Type your prompt directly.');
      return;
    }

    const rec = new SpeechRec() as {
      continuous: boolean;
      interimResults: boolean;
      lang: string;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
      stop: () => void;
    };

    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = activeLanguageCode || 'en';
    rec.onresult = (e) => {
      const last = e.results[e.results.length - 1];
      const txt = last?.[0]?.transcript?.trim() || '';
      if (txt) setPrompt(txt);
    };
    rec.onerror = () => setIsDictatingPrompt(false);
    rec.onend = () => setIsDictatingPrompt(false);

    try {
      rec.start();
      promptRecRef.current = rec;
      setIsDictatingPrompt(true);
    } catch {
      setIsDictatingPrompt(false);
    }
  };

  const handleDownloadImage = async (item: GeneratedImageItem, forcePng = false) => {
    const isSvg = item.mimeType.includes('svg');
    let href = item.imageUrl;
    let ext = item.mimeType.includes('jpeg') ? 'jpg' : isSvg ? 'svg' : 'png';

    if (isSvg && forcePng) {
      try {
        href = await rasterizeSvgDataUrlToPng(item.imageUrl);
        ext = 'png';
      } catch {
        // fallback to svg
      }
    }

    const link = document.createElement('a');
    link.href = href;
    link.download = `aegis-studio-${item.mode}-${item.id}.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleCopyPrompt = async (item: GeneratedImageItem) => {
    try {
      await navigator.clipboard.writeText(item.enhancedPrompt || item.prompt);
      setCopiedPromptId(item.id);
      window.setTimeout(() => setCopiedPromptId((p) => (p === item.id ? null : p)), 1800);
    } catch {
      // ignore
    }
  };

  const handleUploadSlot = async (
    file: File | undefined,
    setter: React.Dispatch<React.SetStateAction<UploadedSlot | null>>
  ) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select a PNG, JPG, or WEBP image file.');
      return;
    }
    try {
      const slot = await readImageFile(file);
      setter(slot);
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read image.');
    }
  };

  return (
    <div className="space-y-4 lg:space-y-5">
      {/* Studio Voice Command Bar */}
      <PersonaVoiceBar
        personas={personas}
        activePersona={activePersona}
        onSelectPersona={onSelectPersona}
        languageCode={activeLanguageCode}
        placeholder={`Speak or type command: "Generate a 16:9 cyberpunk portrait" or "Switch to face swap"...`}
        autoSpeak={autoSpeak}
        onToggleAutoSpeak={() => setAutoSpeak((v) => !v)}
        isSpeaking={isSpeaking}
        isBusy={isGenerating}
        lastSpokenStatus={voiceStatus}
        onVoiceCommand={handleStudioVoiceCommand}
      />

      {/* Main Higgsfield-Style Dual-Pane Creative Studio */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
        {/* Left Control Rail */}
        <section className="lg:col-span-5 rounded-xl border border-slate-800/90 bg-[#0D1320] p-4 lg:p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-100">AI Image Studio</h2>
              <p className="text-xs text-slate-400">
                Text to Image · Image to Image · Face Swap
              </p>
            </div>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              {aspectRatio} ·{' '}
              {model === 'aegis-photoreal'
                ? 'Photoreal AI'
                : model === 'gemini-3.5-flash-lite-vector'
                  ? 'Vector SVG'
                  : model === 'gemini-nano-banana-3'
                    ? imageSize
                    : 'Fast'}
            </span>
          </div>

          {/* 3-Mode Segmented Control */}
          <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-800 bg-[#090D16] p-1">
            {(
              [
                { id: 'text2img', label: 'Text to Image', icon: Sparkles },
                { id: 'img2img', label: 'Image to Image', icon: Layers },
                { id: 'faceswap', label: 'Face Swap', icon: UserCheck },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMode(tab.id)}
                  className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Mode-Specific Image Upload Slots */}
          {mode === 'img2img' && (
            <div className="space-y-3 rounded-lg border border-slate-800 bg-[#090D16] p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">Reference Image</span>
                {refSlot && (
                  <button
                    type="button"
                    onClick={() => setRefSlot(null)}
                    className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear
                  </button>
                )}
              </div>
              <input
                ref={refInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleUploadSlot(e.target.files?.[0], setRefSlot)}
              />
              {refSlot ? (
                <div className="relative overflow-hidden rounded-lg border border-slate-700 bg-slate-950">
                  <img
                    src={refSlot.previewUrl}
                    alt={refSlot.name}
                    className="h-40 w-full object-contain"
                  />
                  <button
                    type="button"
                    onClick={() => refInputRef.current?.click()}
                    className="absolute bottom-2 right-2 rounded-md border border-slate-700 bg-slate-900/90 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    Replace
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => refInputRef.current?.click()}
                  className="flex h-32 w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-700 bg-[#0D1320] text-xs text-slate-400 hover:border-sky-500/60 hover:text-slate-200 transition-colors cursor-pointer"
                >
                  <Upload className="h-5 w-5 text-sky-400" />
                  <span>Upload reference image (PNG, JPG, WEBP)</span>
                </button>
              )}

              <div>
                <div className="text-xs font-medium text-slate-400 mb-1.5">Transform Strength</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['Subtle', 'Balanced', 'Strong'] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setStrength(lvl)}
                      className={`rounded-md border px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        strength === lvl
                          ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                          : 'border-slate-800 bg-[#0D1320] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {mode === 'faceswap' && (
            <div className="space-y-3 rounded-lg border border-slate-800 bg-[#090D16] p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">Face Swap Inputs</span>
                {targetSlot && faceSlot && (
                  <button
                    type="button"
                    onClick={() => {
                      const prevTarget = targetSlot;
                      setTargetSlot(faceSlot);
                      setFaceSlot(prevTarget);
                    }}
                    className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3 w-3" />
                    Swap Slots
                  </button>
                )}
              </div>

              <input
                ref={targetInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleUploadSlot(e.target.files?.[0], setTargetSlot)}
              />
              <input
                ref={faceInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleUploadSlot(e.target.files?.[0], setFaceSlot)}
              />

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>1. Target Scene</span>
                    {targetSlot && (
                      <button
                        type="button"
                        onClick={() => setTargetSlot(null)}
                        className="text-slate-500 hover:text-rose-300 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {targetSlot ? (
                    <button
                      type="button"
                      onClick={() => targetInputRef.current?.click()}
                      className="block w-full overflow-hidden rounded-lg border border-slate-700 bg-slate-950 cursor-pointer"
                    >
                      <img src={targetSlot.previewUrl} alt="Target scene" className="h-28 w-full object-cover" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => targetInputRef.current?.click()}
                      className="flex h-28 w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-700 bg-[#0D1320] px-2 text-center text-[11px] text-slate-400 hover:border-sky-500/60 hover:text-slate-200 cursor-pointer"
                    >
                      <ImageIcon className="h-4 w-4 text-sky-400" />
                      <span>Upload target body/scene</span>
                    </button>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>2. Source Face</span>
                    {faceSlot && (
                      <button
                        type="button"
                        onClick={() => setFaceSlot(null)}
                        className="text-slate-500 hover:text-rose-300 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {faceSlot ? (
                    <button
                      type="button"
                      onClick={() => faceInputRef.current?.click()}
                      className="block w-full overflow-hidden rounded-lg border border-slate-700 bg-slate-950 cursor-pointer"
                    >
                      <img src={faceSlot.previewUrl} alt="Source face" className="h-28 w-full object-cover" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => faceInputRef.current?.click()}
                      className="flex h-28 w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-700 bg-[#0D1320] px-2 text-center text-[11px] text-slate-400 hover:border-sky-500/60 hover:text-slate-200 cursor-pointer"
                    >
                      <UserCheck className="h-4 w-4 text-sky-400" />
                      <span>Upload face identity</span>
                    </button>
                  )}
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-slate-400 mb-1.5">Swap Fidelity</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['Exact Identity', 'Natural Blend', 'Preserve Lighting'] as const).map((fid) => (
                    <button
                      key={fid}
                      type="button"
                      onClick={() => setSwapFidelity(fid)}
                      className={`rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors truncate cursor-pointer ${
                        swapFidelity === fid
                          ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                          : 'border-slate-800 bg-[#0D1320] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {fid}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Prompt Composer (Type or Voice) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="studio-prompt" className="text-xs font-medium text-slate-300">
                {mode === 'text2img'
                  ? 'Visual Prompt'
                  : mode === 'img2img'
                    ? 'Transformation Instructions'
                    : 'Optional Scene / Blending Notes'}
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleInlinePromptMic}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                    isDictatingPrompt
                      ? 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                      : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  {isDictatingPrompt ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                  {isDictatingPrompt ? 'Listening...' : 'Dictate'}
                </button>
                <button
                  type="button"
                  disabled={isEnhancing || !prompt.trim()}
                  onClick={() => void handleEnhancePrompt()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-sky-300 hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                >
                  <Wand2 className="h-3 w-3" />
                  {isEnhancing ? 'Enhancing...' : 'Enhance'}
                </button>
              </div>
            </div>

            <SkillMentionField
              multiline
              rows={3}
              value={prompt}
              onChangeValue={setPrompt}
              dropdownPlacement="bottom"
              wrapperClassName="relative w-full"
              placeholder={
                mode === 'text2img'
                  ? 'Describe subject, environment, lens, wardrobe, mood, and composition (or type @Skill)...'
                  : mode === 'img2img'
                    ? 'Describe what to change, restyle, or add while preserving the reference (type @Skill)...'
                    : 'Optional: "Match moody studio rim light and natural skin texture"...'
              }
              className="w-full rounded-lg border border-slate-700/80 bg-[#090D16] px-3 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          {/* Higgsfield Camera, Lighting & Style Controls */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="mb-1 flex items-center gap-1 text-[11px] font-medium text-slate-400">
                <Sparkles className="h-3 w-3 text-sky-400" />
                Style
              </span>
              <select
                value={stylePreset}
                onChange={(e) => setStylePreset(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#090D16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                {STYLE_PRESETS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 flex items-center gap-1 text-[11px] font-medium text-slate-400">
                <Camera className="h-3 w-3 text-sky-400" />
                Camera
              </span>
              <select
                value={cameraPreset}
                onChange={(e) => setCameraPreset(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#090D16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                {CAMERA_PRESETS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 flex items-center gap-1 text-[11px] font-medium text-slate-400">
                <Sun className="h-3 w-3 text-sky-400" />
                Lighting
              </span>
              <select
                value={lightingPreset}
                onChange={(e) => setLightingPreset(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#090D16] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                {LIGHTING_PRESETS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Aspect Ratio Grid */}
          <div>
            <div className="mb-1.5 text-xs font-medium text-slate-400">Aspect Ratio</div>
            <div className="grid grid-cols-5 gap-1.5">
              {ASPECT_RATIOS.map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => setAspectRatio(ratio)}
                  className={`rounded-md border py-1.5 text-xs font-mono tabular-nums transition-colors cursor-pointer ${
                    aspectRatio === ratio
                      ? 'border-sky-500/70 bg-sky-500/15 text-sky-200 font-semibold'
                      : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {ratio}
                </button>
              ))}
            </div>
          </div>

          {/* Model Engine & Resolution */}
          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-xs font-medium text-slate-400">Generation Model</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setModel('aegis-photoreal')}
                  className={`rounded-md border px-2 py-2 text-xs font-medium transition-colors truncate cursor-pointer ${
                    model === 'aegis-photoreal'
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Photoreal AI (Free)
                </button>
                <button
                  type="button"
                  onClick={() => setModel('gemini-3.1-flash-lite-image')}
                  className={`rounded-md border px-2 py-2 text-xs font-medium transition-colors truncate cursor-pointer ${
                    model === 'gemini-3.1-flash-lite-image'
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                      : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Flash Lite Image
                </button>
                <button
                  type="button"
                  onClick={() => setModel('gemini-nano-banana-3')}
                  className={`rounded-md border px-2 py-2 text-xs font-medium transition-colors truncate cursor-pointer ${
                    model === 'gemini-nano-banana-3'
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                      : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Nano Banana 3
                </button>
                <button
                  type="button"
                  onClick={() => setModel('gemini-3.5-flash-lite-vector')}
                  className={`rounded-md border px-2 py-2 text-xs font-medium transition-colors truncate cursor-pointer ${
                    model === 'gemini-3.5-flash-lite-vector'
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                      : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Vector SVG (Logos)
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-slate-400 leading-relaxed">
                {model === 'aegis-photoreal'
                  ? 'Active free-tier photorealistic engine (no API key needed): renders natural human skin texture, realistic lighting, and authentic environments across Text-to-Image, Image-to-Image & Face Swap.'
                  : model === 'gemini-3.5-flash-lite-vector'
                    ? 'Scalable flat SVG illustrations & graphic icons only (switch back to Photoreal AI for natural real-world photographs).'
                    : 'Tries Gemini raster image models and automatically falls back to free Photoreal AI if quota is unavailable.'}
              </p>
            </div>

            {model === 'gemini-nano-banana-3' && (
              <div>
                <div className="mb-1.5 text-xs font-medium text-slate-400">Output Resolution</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['1K', '2K', '4K'] as const).map((size) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => setImageSize(size)}
                      className={`rounded-md border py-2 text-xs font-mono tabular-nums transition-colors cursor-pointer ${
                        imageSize === size
                          ? 'border-sky-500/60 bg-sky-500/15 text-sky-200 font-semibold'
                          : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Avoid / Grounding Row */}
          <div className="space-y-2.5">
            <input
              type="text"
              value={negativePrompt}
              onChange={(e) => setNegativePrompt(e.target.value)}
              placeholder="Negative prompt / avoid (e.g. blurry, distorted hands, watermark)"
              className="w-full rounded-lg border border-slate-800 bg-[#090D16] px-3 py-2 text-xs text-slate-200 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
            {model === 'gemini-nano-banana-3' && (
              <label className="flex items-center justify-between gap-2 text-xs text-slate-300 cursor-pointer">
                <span>Use live web &amp; image reference grounding</span>
                <input
                  type="checkbox"
                  checked={useWebGrounding}
                  onChange={(e) => setUseWebGrounding(e.target.checked)}
                  className="h-4 w-4 accent-sky-500"
                />
              </label>
            )}
          </div>

          {/* Primary Generate CTA */}
          <button
            type="button"
            disabled={isGenerating}
            onClick={() => void runGeneration()}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl lg:rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${isGenerating ? 'animate-spin' : ''}`} />
            {isGenerating
              ? 'Rendering...'
              : mode === 'faceswap'
                ? 'Run Face Swap'
                : mode === 'img2img'
                  ? 'Transform Image'
                  : 'Generate Image'}
          </button>
        </section>

        {/* Right Preview Stage & Filmstrip Gallery */}
        <section className="lg:col-span-7 space-y-4">
          {errorMsg && (
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
              <div className="flex items-start gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {model !== 'aegis-photoreal' && (
                  <button
                    type="button"
                    onClick={() => {
                      setModel('aegis-photoreal');
                      setErrorMsg('');
                    }}
                    className="rounded-md bg-emerald-500/20 border border-emerald-500/40 px-2.5 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/30 cursor-pointer"
                  >
                    Switch to Photoreal AI
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setErrorMsg('')}
                  className="text-slate-300 hover:text-white cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Main Showcase Canvas */}
          <div className="rounded-xl border border-slate-800/90 bg-[#0D1320] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-3">
              <div className="text-xs text-slate-300">
                {activeItem ? (
                  <span className="tabular-nums">
                    {activeItem.mode === 'faceswap'
                      ? 'Face Swap'
                      : activeItem.mode === 'img2img'
                        ? 'Image to Image'
                        : 'Text to Image'}{' '}
                    · {activeItem.aspectRatio} · {activeItem.resolution} · {activeItem.model} · {activeItem.timestamp}
                  </span>
                ) : (
                  <span>Studio Output Canvas</span>
                )}
              </div>

              {activeItem && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      void normalizeDataUrlToSlot(activeItem.imageUrl, `${activeItem.id}.png`)
                        .then((slot) => {
                          setRefSlot(slot);
                          setMode('img2img');
                        })
                        .catch((err) => setErrorMsg(err instanceof Error ? err.message : 'Unable to prepare image.'));
                    }}
                    className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap cursor-pointer"
                  >
                    To Img2Img
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void normalizeDataUrlToSlot(activeItem.imageUrl, `${activeItem.id}.png`)
                        .then((slot) => {
                          setTargetSlot(slot);
                          setMode('faceswap');
                        })
                        .catch((err) => setErrorMsg(err instanceof Error ? err.message : 'Unable to prepare image.'));
                    }}
                    className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap cursor-pointer"
                  >
                    To Face Swap Target
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyPrompt(activeItem)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap cursor-pointer"
                  >
                    {copiedPromptId === activeItem.id ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Prompt
                      </>
                    )}
                  </button>
                  {activeItem.mimeType.includes('svg') && (
                    <button
                      type="button"
                      onClick={() => void handleDownloadImage(activeItem, false)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap cursor-pointer"
                    >
                      <Download className="h-3 w-3" />
                      SVG
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDownloadImage(activeItem, true)}
                    className="inline-flex items-center gap-1 rounded-md bg-sky-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="h-3 w-3" />
                    {activeItem.mimeType.includes('svg') ? 'Download PNG' : 'Download'}
                  </button>
                </div>
              )}
            </div>

            <div className="relative flex min-h-[380px] lg:min-h-[460px] items-center justify-center bg-[#060911] p-4">
              {isGenerating ? (
                <div className="flex flex-col items-center gap-3 text-center">
                  <div className="h-44 w-44 rounded-xl border border-slate-800 bg-[#0D1320] animate-pulse" />
                  <div className="text-sm font-medium text-slate-200">
                    Rendering {mode === 'faceswap' ? 'Face Swap' : mode === 'img2img' ? 'Image Transform' : 'Artwork'}...
                  </div>
                  <div className="text-xs text-slate-400">
                    {model} · {aspectRatio} · {stylePreset}
                  </div>
                </div>
              ) : activeItem ? (
                <img
                  src={activeItem.imageUrl}
                  alt={activeItem.prompt}
                  referrerPolicy="no-referrer"
                  className="max-h-[460px] w-auto max-w-full rounded-lg object-contain"
                />
              ) : (
                <div className="max-w-md text-center space-y-4 py-6">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-slate-800 bg-[#0D1320] text-sky-400">
                    <Sparkles className="h-6 w-6" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-slate-100">Ready to Create</h3>
                    <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                      Speak a visual command into the Voice Bar above or type a prompt on the left for Text-to-Image, Image-to-Image, or Face Swap.
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2">
                    {STARTER_PROMPTS.map((sp) => (
                      <button
                        key={sp.label}
                        type="button"
                        onClick={() => {
                          setMode(sp.mode);
                          setPrompt(sp.prompt);
                          setStylePreset(sp.style);
                          setAspectRatio(sp.ratio);
                        }}
                        className="rounded-lg border border-slate-800 bg-[#0D1320] px-3 py-1.5 text-xs text-slate-300 hover:border-slate-700 hover:text-white cursor-pointer"
                      >
                        {sp.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Follow-up Conversational Edit Bar */}
            {activeItem && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!followUpEdit.trim() || isGenerating) return;
                  const txt = followUpEdit.trim();
                  const prevComma = activeItem.imageUrl.indexOf(',');
                  const prevB64 = prevComma >= 0 ? activeItem.imageUrl.slice(prevComma + 1) : undefined;
                  setFollowUpEdit('');
                  void runGeneration({
                    mode: 'text2img',
                    prompt: txt,
                    previousPrompt: activeItem.enhancedPrompt || activeItem.prompt,
                    previousImageBase64: prevB64,
                    previousImageMimeType: activeItem.mimeType,
                    previousInteractionId: activeItem.interactionId,
                  });
                }}
                className="border-t border-slate-800/80 bg-[#090D16] p-3 flex items-center gap-2"
              >
                <SkillMentionField
                  value={followUpEdit}
                  onChangeValue={setFollowUpEdit}
                  dropdownPlacement="top"
                  wrapperClassName="relative min-w-0 flex-1"
                  placeholder="Type a follow-up edit or @Skill (e.g. 'change lighting to golden hour sunset')..."
                  className="w-full rounded-lg border border-slate-800 bg-[#0D1320] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isGenerating || !followUpEdit.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  Apply Edit
                </button>
              </form>
            )}
          </div>

          {/* Creations Filmstrip */}
          {combinedGallery.length > 0 && (
            <div className="rounded-xl border border-slate-800/90 bg-[#0D1320] p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-semibold text-slate-300">
                  Session Creations ({combinedGallery.length})
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setGallery([]);
                    setActiveImageId(null);
                  }}
                  className="text-xs text-slate-500 hover:text-rose-300 cursor-pointer"
                >
                  Clear History
                </button>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                {combinedGallery.map((item) => {
                  const selected = activeItem?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveImageId(item.id)}
                      className={`group overflow-hidden rounded-lg border text-left transition-colors cursor-pointer ${
                        selected ? 'border-sky-400' : 'border-slate-800 hover:border-slate-700'
                      } bg-[#090D16]`}
                    >
                      <img
                        src={item.imageUrl}
                        alt={item.prompt}
                        referrerPolicy="no-referrer"
                        className="h-20 w-full object-cover"
                      />
                      <div className="px-1.5 py-1 truncate text-[10px] text-slate-400 tabular-nums">
                        {item.aspectRatio} · {item.timestamp}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
