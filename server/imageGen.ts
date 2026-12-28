import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { GoogleGenAI } from '@google/genai';

const execFileAsync = promisify(execFile);

export interface PhotorealGenerateParams {
  mode?: 'text2img' | 'img2img' | 'faceswap';
  prompt?: string;
  negativePrompt?: string;
  aspectRatio?: string;
  imageSize?: string;
  model?: string;
  stylePreset?: string;
  cameraPreset?: string;
  lightingPreset?: string;
  strength?: string;
  swapFidelity?: string;
  sourceImageBase64?: string;
  sourceImageMimeType?: string;
  targetImageBase64?: string;
  targetImageMimeType?: string;
  faceImageBase64?: string;
  faceImageMimeType?: string;
  previousPrompt?: string;
  previousImageBase64?: string;
  previousImageMimeType?: string;
  previousInteractionId?: string;
  useWebGrounding?: boolean;
  skillsInstruction?: string;
}

export interface PhotorealGenerateResult {
  imageBase64?: string;
  mimeType: string;
  imageUrl?: string;
  clientRenderUrl?: string;
  targetWidth?: number;
  targetHeight?: number;
  interactionId?: string;
  modelUsed: string;
  effectivePrompt: string;
}

const ASPECT_DIMS: Record<string, [number, number]> = {
  '1:1': [1024, 1024],
  '16:9': [1280, 720],
  '9:16': [720, 1280],
  '4:3': [1024, 768],
  '3:4': [768, 1024],
  '3:2': [1152, 768],
  '2:3': [768, 1152],
  '4:5': [768, 960],
  '21:9': [1344, 576],
};

const TONGYI_RESOLUTION_MAP: Record<string, string> = {
  '1:1': '1024x1024 ( 1:1 )',
  '16:9': '1280x720 ( 16:9 )',
  '9:16': '720x1280 ( 9:16 )',
  '4:3': '1152x864 ( 4:3 )',
  '3:4': '864x1152 ( 3:4 )',
  '3:2': '1248x832 ( 3:2 )',
  '2:3': '832x1248 ( 2:3 )',
  '4:5': '896x1152 ( 7:9 )',
  '21:9': '1344x576 ( 21:9 )',
};

const CAMERA_FRAMING_MAP: Record<string, string> = {
  Auto: 'balanced framing with tack-sharp focus on subjects and natural background depth',
  '35mm Wide': 'wide-angle environmental framing capturing full action and surroundings',
  '85mm Portrait Bokeh': 'intimate portrait framing with razor-sharp eyes and creamy natural background blur',
  '24mm Low Angle': 'dramatic low-angle heroic perspective emphasizing scale and power',
  'Macro 100mm': 'extreme macro close-up revealing microscopic surface and skin textures',
  'Aerial Drone': 'high overhead bird-eye aerial perspective across the wide landscape',
};

function isNonPhotorealExplicitStyle(prompt: string, stylePreset: string): boolean {
  const combined = `${prompt} ${stylePreset}`.toLowerCase();
  return /\b(cartoon|anime|manga|chibi|svg|vector|pixel art|line art|watercolor|oil painting|comic book|sketch|low poly|3d render|3d animation)\b/.test(
    combined
  );
}

function buildDeterministicPhotorealPrompt(params: {
  rawPrompt: string;
  stylePreset?: string;
  cameraPreset?: string;
  lightingPreset?: string;
  negativePrompt?: string;
}): string {
  const { rawPrompt, stylePreset = 'None', cameraPreset = 'Auto', lightingPreset = 'Auto', negativePrompt = '' } = params;
  const nonPhoto = isNonPhotorealExplicitStyle(rawPrompt, stylePreset);

  if (nonPhoto) {
    return [
      rawPrompt,
      stylePreset !== 'None' ? `${stylePreset} style` : '',
      CAMERA_FRAMING_MAP[cameraPreset] || '',
      lightingPreset !== 'Auto' ? lightingPreset : '',
    ]
      .filter(Boolean)
      .join(', ');
  }

  const framingClause = CAMERA_FRAMING_MAP[cameraPreset] || CAMERA_FRAMING_MAP.Auto;
  const lightingClause =
    lightingPreset !== 'Auto'
      ? `${lightingPreset}, natural shadows and realistic light reflections on skin and materials`
      : 'natural sunlight and realistic directional shadows, authentic environmental lighting';
  const styleClause =
    stylePreset !== 'None' && stylePreset !== 'Auto'
      ? `Photorealistic ${stylePreset} real-world scene`
      : 'Photorealistic unretouched real-world photograph';

  const base = [
    styleClause,
    rawPrompt.trim(),
    'hyper-detailed physical realism with visible skin pores, natural skin complexion, individual hair strands, sweat and weathered surface textures, intricate fabric drape, and believable physical environment',
    framingClause,
    lightingClause,
    'natural color grading, crisp sharp focus, zero plastic smoothing',
  ].join(', ');

  if (negativePrompt.trim()) {
    return `${base}. Exclude: ${negativePrompt.trim()}`;
  }
  return base;
}

export async function composePhotorealPrompt(
  params: PhotorealGenerateParams,
  ai: GoogleGenAI,
  runWithFreeModelFallback: <T>(
    fn: (modelName: string) => Promise<T>,
    primary?: string
  ) => Promise<{ result: T; modelUsed: string }>,
  getFullInteractionText: (interaction: unknown) => string
): Promise<string> {
  const mode = params.mode ?? 'text2img';
  const rawPrompt = String(params.prompt || '').trim();
  const stylePreset = String(params.stylePreset || 'None');
  const cameraPreset = String(params.cameraPreset || 'Auto');
  const lightingPreset = String(params.lightingPreset || 'Auto');
  const negativePrompt = String(params.negativePrompt || '').trim();
  const nonPhoto = isNonPhotorealExplicitStyle(rawPrompt, stylePreset);

  const framingHint = CAMERA_FRAMING_MAP[cameraPreset] || '';
  const directionHints = [
    stylePreset && stylePreset !== 'None' ? `Visual style: ${stylePreset}` : '',
    framingHint ? `Framing: ${framingHint}` : '',
    lightingPreset && lightingPreset !== 'Auto' ? `Lighting: ${lightingPreset}` : '',
    negativePrompt ? `Exclude: ${negativePrompt}` : '',
    params.skillsInstruction ? `Active skills direction:\n${String(params.skillsInstruction).slice(0, 1800)}` : '',
  ]
    .filter(Boolean)
    .join('. ');

  try {
    if (mode === 'faceswap' && params.targetImageBase64 && params.faceImageBase64) {
      const { result } = await runWithFreeModelFallback((modelName) =>
        ai.interactions.create({
          model: modelName,
          input: [
            {
              type: 'image',
              data: String(params.targetImageBase64),
              mime_type: String(params.targetImageMimeType || 'image/png'),
            },
            {
              type: 'image',
              data: String(params.faceImageBase64),
              mime_type: String(params.faceImageMimeType || 'image/png'),
            },
            {
              type: 'text',
              text: [
                'Write ONE vivid photorealistic image generation prompt (75-110 words) that places the EXACT facial identity from Image 2 (describe exact age, gender, skin tone, face structure, eyes, eyebrows, nose, lips, expression, and hair in concrete visual detail) seamlessly onto the person in Image 1 (keep Image 1 exact pose, body, clothing, background, framing, and lighting).',
                rawPrompt ? `Extra user direction: ${rawPrompt}` : '',
                directionHints,
                'Include visible natural skin pores, realistic lighting blend, crisp facial sharpness. Do NOT mention camera models or lenses as objects. Return ONLY the plain descriptive prompt paragraph.',
              ]
                .filter(Boolean)
                .join('\n'),
            },
          ],
          generation_config: { thinking_level: 'minimal' },
          store: false,
        })
      );
      const out = getFullInteractionText(result).trim().replace(/^["'`]+|["'`]+$/g, '');
      if (out.length >= 24) return out.slice(0, 1100);
    }

    if (mode === 'img2img' && params.sourceImageBase64) {
      const strength = String(params.strength || 'Balanced');
      const { result } = await runWithFreeModelFallback((modelName) =>
        ai.interactions.create({
          model: modelName,
          input: [
            {
              type: 'image',
              data: String(params.sourceImageBase64),
              mime_type: String(params.sourceImageMimeType || 'image/png'),
            },
            {
              type: 'text',
              text: [
                `Inspect the uploaded image carefully and write ONE detailed ${nonPhoto ? '' : 'photorealistic real-world '}image prompt (75-115 words) applying this transformation: "${rawPrompt || 'Enhance photographic realism, lighting, and physical texture'}".`,
                `Transformation strength: ${strength}. Preserve EVERY key subject, person, pose, clothing, and background element from the uploaded image while cleanly applying the requested edit.`,
                directionHints,
                'Describe realistic skin pores, natural fabric/metal/nature textures, and authentic lighting. Never mention camera gear nouns (like DSLR, Sony, ARRI, lens). Return ONLY the final prompt text.',
              ]
                .filter(Boolean)
                .join('\n'),
            },
          ],
          generation_config: { thinking_level: 'minimal' },
          store: false,
        })
      );
      const out = getFullInteractionText(result).trim().replace(/^["'`]+|["'`]+$/g, '');
      if (out.length >= 24) return out.slice(0, 1100);
    }

    if (params.previousPrompt || params.previousImageBase64) {
      const inputParts: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mime_type: string }> = [];
      if (params.previousImageBase64) {
        inputParts.push({
          type: 'image',
          data: String(params.previousImageBase64),
          mime_type: String(params.previousImageMimeType || 'image/jpeg'),
        });
      }
      inputParts.push({
        type: 'text',
        text: [
          params.previousPrompt ? `Previous scene prompt: ${params.previousPrompt}` : '',
          `Apply this follow-up edit cleanly while preserving the exact subjects, characters, composition, and realism: "${rawPrompt}".`,
          directionHints,
          'Write ONE cohesive 75-110 word photorealistic prompt with visible skin/surface texture, natural lighting, and real environment details. Never mention camera hardware names. Return ONLY the prompt string.',
        ]
          .filter(Boolean)
          .join('\n'),
      });
      const { result } = await runWithFreeModelFallback((modelName) =>
        ai.interactions.create({
          model: modelName,
          input: inputParts,
          generation_config: { thinking_level: 'minimal' },
          store: false,
        })
      );
      const out = getFullInteractionText(result).trim().replace(/^["'`]+|["'`]+$/g, '');
      if (out.length >= 24) return out.slice(0, 1100);
    }

    // Text-to-image photorealistic expansion — faithful to EVERY subject, creature, action & cultural detail
    const { result } = await runWithFreeModelFallback((modelName) =>
      ai.interactions.create({
        model: modelName,
        input: [
          `Convert this image request into ONE vivid, ultra-detailed ${nonPhoto ? 'stylized' : 'photorealistic real-world live-action'} image generation prompt (80-120 words).`,
          `User request: "${rawPrompt}"`,
          directionHints,
          nonPhoto
            ? 'Match the requested artistic style cleanly with rich detail and preserve every requested subject and action.'
            : [
                'CRITICAL RULES:',
                '1. Preserve EVERY single character, deity, creature, monster, object, pose, and action from the user request explicitly. NEVER drop monsters, co-subjects, or background action, and NEVER turn a mythological warrior or male figure into an unrelated portrait.',
                '2. If mythological/cultural figures appear (for example Lord Hanuman, deities, demons/rakshasas, monsters, ancient warriors), describe their authentic iconic physical anatomy, clothing, ornaments, and weapons in realistic live-action physical detail (e.g. Hanuman with muscular vanara monkey facial features, dense golden-brown fur, ornate antique gold crown, golden Gada mace, saffron dhoti, fighting towering horned fanged demon monsters in fire and dust).',
                '3. Start directly with "Photorealistic unretouched real-world photograph" (or "Photorealistic live-action movie still" for epic/mythological battles). Specify razor-sharp focus, natural skin pores, subtle blemishes/sweat, individual hair/fur strands, realistic fabric creases, weathered armor/stone textures, natural directional sunlight/firelight, and realistic environmental atmosphere.',
                '4. NEVER write camera brand/model names or camera nouns (do NOT write DSLR, Sony, Canon, ARRI, IMAX camera, tripod, or 50mm lens) so no physical camera appears in the picture.',
              ].join('\n'),
          'Return ONLY the final descriptive prompt paragraph without quotes, markdown, or preambles.',
        ]
          .filter(Boolean)
          .join('\n'),
        generation_config: { thinking_level: 'minimal' },
        store: false,
      })
    );
    const expanded = getFullInteractionText(result).trim().replace(/^["'`]+|["'`]+$/g, '');
    if (expanded.length >= 24 && !/\b(cannot|sorry|unable|i can't|against policy)\b/i.test(expanded)) {
      return expanded.slice(0, 1100);
    }
  } catch {
    // Fall back deterministically below
  }

  return buildDeterministicPhotorealPrompt({
    rawPrompt,
    stylePreset,
    cameraPreset,
    lightingPreset,
    negativePrompt,
  });
}

async function processRasterViaFfmpeg(
  imgBuffer: Buffer,
  stripBottomPx = 0
): Promise<{ buffer: Buffer; mimeType: string }> {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aegis-img-'));
  const inPath = path.join(workDir, 'raw.bin');
  const outPath = path.join(workDir, 'clean.jpg');
  try {
    await fs.writeFile(inPath, imgBuffer);
    const args =
      stripBottomPx > 0
        ? ['-y', '-i', inPath, '-vf', `crop=in_w:max(in_h-${stripBottomPx}\\,64):0:0`, '-q:v', '2', outPath]
        : ['-y', '-i', inPath, '-q:v', '2', outPath];
    await execFileAsync('/usr/bin/ffmpeg', args, { timeout: 10_000 });
    const converted = await fs.readFile(outPath);
    if (converted.length > 2048) {
      return { buffer: converted, mimeType: 'image/jpeg' };
    }
  } catch {
    // Return original buffer if ffmpeg unavailable
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
  return { buffer: imgBuffer, mimeType: 'image/png' };
}

async function runGradioImageEndpoint(
  baseUrl: string,
  endpoint: string,
  data: unknown[],
  timeoutMs = 26_000
): Promise<Buffer | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const callRes = await fetch(`${baseUrl}/gradio_api/call${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data }),
      signal: controller.signal,
    });
    if (!callRes.ok) return null;
    const callJson = (await callRes.json().catch(() => null)) as { event_id?: string } | null;
    const eventId = callJson?.event_id;
    if (!eventId) return null;

    const sseRes = await fetch(`${baseUrl}/gradio_api/call${endpoint}/${eventId}`, {
      signal: controller.signal,
    });
    if (!sseRes.ok) return null;
    const sseText = await sseRes.text();
    const lines = sseText.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('event: error')) {
        return null;
      }
      if (lines[i].startsWith('event: complete')) {
        const dataLine = lines[i + 1] || '';
        if (!dataLine.startsWith('data:')) continue;
        const payload = JSON.parse(dataLine.slice(5).trim()) as unknown[];
        let imgUrl: string | undefined;
        const first = payload?.[0];
        if (Array.isArray(first)) {
          imgUrl = (first[0] as { image?: { url?: string }; url?: string } | undefined)?.image?.url
            || (first[0] as { url?: string } | undefined)?.url;
        } else if (first && typeof first === 'object') {
          imgUrl = (first as { url?: string; image?: { url?: string } }).url
            || (first as { image?: { url?: string } }).image?.url;
        }
        if (!imgUrl) return null;
        const fullUrl = imgUrl.startsWith('http') ? imgUrl : `${baseUrl}${imgUrl}`;
        const imgRes = await fetch(fullUrl, { signal: controller.signal });
        if (!imgRes.ok) return null;
        const ct = (imgRes.headers.get('content-type') || '').toLowerCase();
        const buf = Buffer.from(await imgRes.arrayBuffer());
        if (ct.startsWith('image/') && buf.length > 4096) {
          return buf;
        }
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function generatePhotorealRaster(
  effectivePrompt: string,
  aspectRatio: string
): Promise<{
  imageBase64?: string;
  mimeType: string;
  clientRenderUrl?: string;
  targetWidth: number;
  targetHeight: number;
}> {
  const [targetW, targetH] = ASPECT_DIMS[aspectRatio] ?? [1024, 1024];
  const seed = Math.floor(Math.random() * 2_000_000) + 1;
  const cleanPrompt = effectivePrompt.replace(/\s+/g, ' ').trim().slice(0, 1000);

  // Tier 1: High-detail Z-Image-Turbo Space (supports custom dimensions, ~6s, zero watermark, no API key)
  const z1Buf = await runGradioImageEndpoint(
    'https://mrfakename-z-image-turbo.hf.space',
    '/generate_image',
    [cleanPrompt, targetH, targetW, 9, seed, false],
    16_000
  );
  if (z1Buf) {
    const processed = await processRasterViaFfmpeg(z1Buf, 0);
    return {
      imageBase64: processed.buffer.toString('base64'),
      mimeType: processed.mimeType,
      targetWidth: targetW,
      targetHeight: targetH,
    };
  }

  // Tier 2: Official Tongyi-MAI Z-Image-Turbo Space (~6s, zero watermark, no API key)
  const tongyiRes = TONGYI_RESOLUTION_MAP[aspectRatio] ?? '1024x1024 ( 1:1 )';
  const z2Buf = await runGradioImageEndpoint(
    'https://tongyi-mai-z-image-turbo.hf.space',
    '/generate',
    [cleanPrompt, tongyiRes, seed, 8, 3, false, []],
    16_000
  );
  if (z2Buf) {
    const processed = await processRasterViaFfmpeg(z2Buf, 0);
    return {
      imageBase64: processed.buffer.toString('base64'),
      mimeType: processed.mimeType,
      targetWidth: targetW,
      targetHeight: targetH,
    };
  }

  // Tier 3: Emergency fallback via Pollinations with bottom-48px badge crop
  const reqHeight = targetH + 48;
  const safeUrlPrompt = cleanPrompt.slice(0, 720);
  const directUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(safeUrlPrompt)}?width=${targetW}&height=${reqHeight}&nologo=true&enhance=true&seed=${seed}`;

  try {
    const res = await fetch(directUrl, { signal: AbortSignal.timeout(25_000) });
    if (res.ok) {
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const rawBuf = Buffer.from(await res.arrayBuffer());
      if (ct.startsWith('image/') && rawBuf.length > 2048) {
        const cleaned = await processRasterViaFfmpeg(rawBuf, 48);
        return {
          imageBase64: cleaned.buffer.toString('base64'),
          mimeType: cleaned.mimeType,
          targetWidth: targetW,
          targetHeight: targetH,
        };
      }
    }
  } catch {
    // Delegate to CORS browser fetch below
  }

  return {
    mimeType: 'image/jpeg',
    clientRenderUrl: directUrl,
    targetWidth: targetW,
    targetHeight: targetH,
  };
}
