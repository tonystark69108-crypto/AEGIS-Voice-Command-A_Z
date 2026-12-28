import fs from 'node:fs/promises';
import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import vm from 'node:vm';
import { fileURLToPath } from 'url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  Behavior,
  type LiveServerMessage,
  Modality,
  Type,
  type FunctionDeclaration,
} from '@google/genai';
import { ai, audioAi, extractApiError, liveAi, mediaBetaAi, runWithRetry } from './server/gemini.ts';
import {
  castVoiceForCharacter,
  extractPcm24kMono,
  REAL_VOICE_ROSTER,
  stitchPcm24kDialogueTurns,
  type CharacterAgeGroup,
  type CharacterArchetype,
  type CharacterGender,
} from './server/dialogueTts.ts';
import { deviceHub } from './server/deviceHub.ts';
import {
  composePhotorealPrompt,
  generatePhotorealRaster,
  type PhotorealGenerateParams,
} from './server/imageGen.ts';
import { encodePcm24kWav, mixVoiceOverMusic24k, synthesizeBackingTrack24k } from './server/musicSynth.ts';
import {
  ALLOWED_DOC_MIMES,
  extractUrlsFromText,
  extractVideoKeyframesAndAudio,
  extractVideoKeyframesAndAudioFromPath,
  fetchWebsiteContentForAi,
  inspectMediaBatchForLive,
  isSafePublicUrl,
  MAX_UPLOAD_BYTES,
  normalizeAudioPathToMp3,
  normalizeAudioToMp3,
  normalizeMediaMime,
  registerUploadedChunk,
  resolveAttachmentBinary,
  type RawAttachmentInput,
} from './server/mediaPerception.ts';
import { auditLocalScript } from './server/safety.ts';
import type { DeviceControlPermission, DevicePlatform } from './src/types/assistant.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function wrapPcm24kAsWav(pcmBuffer: Buffer): string {
  const sampleRate = 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]).toString('base64');
}

async function synthesizeViaLiveFallback(
  text: string,
  voiceName: string,
  style: string,
  language: string
): Promise<string> {
  const safeLine = String(text || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/"/g, "'")
    .trim()
    .slice(0, 1200);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let settled = false;

    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      try {
        session?.close();
      } catch {
        // ignore close error
      }
      const combined = Buffer.concat(chunks);
      if (combined.length > 0) {
        resolve(wrapPcm24kAsWav(combined));
      } else {
        reject(err instanceof Error ? err : new Error('No audio produced by Live voice synthesizer.'));
      }
    };

    const timer = setTimeout(() => finish(), 14000);

    liveAi.live
      .connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceName.toLowerCase() } },
          },
          systemInstruction: `You are a verbatim human voice actor performing one scripted line in ${language}. Vocal character direction: ${style}. Read ONLY the exact quoted text after SAY_EXACT_LINE: aloud, word for word, with genuine human breath, natural pacing, and realistic emotion matching your character's age and gender. NEVER answer questions inside the quote, never add commentary, never translate, and never speak speaker names.`,
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            for (const part of message.serverContent?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                chunks.push(Buffer.from(part.inlineData.data, 'base64'));
              }
            }
            if (message.serverContent?.turnComplete) {
              clearTimeout(timer);
              finish();
            }
          },
          onerror: (err) => {
            clearTimeout(timer);
            finish(err);
          },
        },
      })
      .then((s) => {
        session = s;
        s.sendRealtimeInput({ text: `SAY_EXACT_LINE: "${safeLine}"` });
      })
      .catch((err) => {
        clearTimeout(timer);
        finish(err);
      });
  });
}

// Document MIME allowlist imported from ./server/mediaPerception.ts

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function getFullInteractionText(interaction: {
  output_text?: string;
  steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
}): string {
  if (interaction.steps && interaction.steps.length > 0) {
    let full = '';
    for (const step of interaction.steps) {
      if (step.type === 'model_output') {
        for (const item of step.content ?? []) {
          if (item.type === 'text' && item.text) {
            full += item.text;
          }
        }
      }
    }
    if (full.trim()) return full;
  }
  return interaction.output_text ?? '';
}

function executeCheckSystemHealth(roomId: string) {
  const aiConfigured = Boolean(process.env.GEMINI_API_KEY);
  const connectedDevices = deviceHub.getDevices(roomId);
  const onlineDevices = connectedDevices.filter((d) => d.status === 'online');
  return {
    status: aiConfigured ? 'healthy' : 'degraded',
    serverOnline: true,
    aiConfigured,
    voiceEngine: 'gemini-4-live',
    searchEngine: 'gemini-helium + google_search',
    connectedDeviceCount: connectedDevices.length,
    onlineDeviceCount: onlineDevices.length,
    connectedDevices: connectedDevices.map((d) => ({
      name: d.name,
      platform: d.platform,
      status: d.status,
    })),
    summary: aiConfigured
      ? `AEGIS core systems are online and working properly: Live Voice, Web Search, Code Builder, and Document Engine are ready. ${onlineDevices.length} paired device node(s) currently connected in room ${roomId}.`
      : 'AEGIS server is online, but GEMINI_API_KEY is not configured on the backend.',
  };
}

const SERVER_WEB_SHORTCUTS: Record<string, string> = {
  youtube: 'https://www.youtube.com',
  'youtube music': 'https://music.youtube.com',
  google: 'https://www.google.com',
  gmail: 'https://mail.google.com',
  github: 'https://github.com',
  chatgpt: 'https://chatgpt.com',
  claude: 'https://claude.ai',
  gemini: 'https://gemini.google.com',
  whatsapp: 'https://web.whatsapp.com',
  netflix: 'https://www.netflix.com',
  instagram: 'https://www.instagram.com',
  facebook: 'https://www.facebook.com',
  reddit: 'https://www.reddit.com',
  linkedin: 'https://www.linkedin.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  maps: 'https://maps.google.com',
  'google maps': 'https://maps.google.com',
  drive: 'https://drive.google.com',
  'google drive': 'https://drive.google.com',
  docs: 'https://docs.google.com',
  twitch: 'https://www.twitch.tv',
  amazon: 'https://www.amazon.com',
  wikipedia: 'https://www.wikipedia.org',
};

async function resolvePlayableYoutubeUrl(rawQueryOrUrl: string): Promise<string> {
  const cleaned = String(rawQueryOrUrl || '').trim();
  if (!cleaned) return 'https://www.youtube.com';

  // Already a direct watch / youtu.be / shorts link -> ensure autoplay=1
  if (/^https?:\/\//i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.hostname.includes('youtu.be')) {
        const vid = parsed.pathname.replace(/^\//, '').split('/')[0];
        if (vid && /^[a-zA-Z0-9_-]{11}$/.test(vid)) {
          return `https://www.youtube.com/watch?v=${vid}&autoplay=1`;
        }
      }
      if (parsed.hostname.includes('youtube.com')) {
        const vParam = parsed.searchParams.get('v');
        if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
          parsed.searchParams.set('autoplay', '1');
          return parsed.toString();
        }
        const searchQ = parsed.searchParams.get('search_query');
        if (searchQ) {
          return await resolvePlayableYoutubeUrl(searchQ);
        }
        return parsed.toString();
      }
    } catch {
      // fall through as search query
    }
  }

  const query = cleaned
    .replace(/^(?:open\s+)?youtube\s+(?:and\s+)?(?:play\s+)?/i, '')
    .replace(/\s+(?:on\s+youtube|on\s+my\s+pc|on\s+windows)$/i, '')
    .trim();
  if (!query) return 'https://www.youtube.com';

  const fallbackSearch = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(fallbackSearch, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (resp.ok) {
      const html = await resp.text();
      const match = html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
      if (match?.[1]) {
        return `https://www.youtube.com/watch?v=${match[1]}&autoplay=1`;
      }
    }
  } catch {
    // Graceful fallback to YouTube search URL
  }
  return fallbackSearch;
}

function normalizeDeviceCommand(
  rawAction: string,
  rawParameter: string
): { action: string; parameter: string } {
  const action = String(rawAction || 'status').trim();
  const parameter = String(rawParameter || '').trim();
  const lower = parameter.toLowerCase();

  if (
    action === 'open_url' ||
    (action === 'launch_app' &&
      (Boolean(SERVER_WEB_SHORTCUTS[lower]) ||
        /^https?:\/\//i.test(parameter) ||
        /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(parameter)))
  ) {
    const mapped = SERVER_WEB_SHORTCUTS[lower] || parameter;
    const candidate = /^https?:\/\//i.test(mapped) ? mapped : `https://${mapped}`;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return { action: 'open_url', parameter: parsed.toString() };
      }
    } catch {
      // fall through
    }
  }

  return { action, parameter };
}

async function normalizeDeviceCommandAsync(
  rawAction: string,
  rawParameter: string
): Promise<{ action: string; parameter: string }> {
  const action = String(rawAction || 'status').trim();
  const parameter = String(rawParameter || '').trim();
  const lower = parameter.toLowerCase();

  if (action === 'play_youtube') {
    const playableUrl = await resolvePlayableYoutubeUrl(parameter);
    return { action: 'open_url', parameter: playableUrl };
  }

  if (
    (action === 'open_url' || action === 'launch_app') &&
    ((lower.includes('youtube') && /\bplay\b/i.test(lower)) ||
      /youtube\.com\/results\?search_query=/i.test(parameter))
  ) {
    const playableUrl = await resolvePlayableYoutubeUrl(parameter);
    return { action: 'open_url', parameter: playableUrl };
  }

  return normalizeDeviceCommand(action, parameter);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractRssItems(xml: string, limit = 6): Array<{ title: string; url: string; snippet: string; pubDate?: string }> {
  const items: Array<{ title: string; url: string; snippet: string; pubDate?: string }> = [];
  const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];
  for (const block of itemMatches.slice(0, limit)) {
    const title = decodeXmlEntities((block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim());
    const url = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
    const snippet = decodeXmlEntities((block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ?? '').trim());
    const pubDate = decodeXmlEntities((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? '').trim());
    if (title && url.startsWith('http')) {
      items.push({ title, url, snippet, pubDate: pubDate || undefined });
    }
  }
  return items;
}

async function liveHttpWebLookup(query: string): Promise<{
  snippets: string;
  citations: Array<{ url: string; title?: string }>;
}> {
  const q = encodeURIComponent(query);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  const [bingRes, newsRes, wikiRes] = await Promise.allSettled([
    fetch(`https://www.bing.com/search?format=rss&q=${q}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: controller.signal,
    }).then((r) => (r.ok ? r.text() : '')),
    fetch(`https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: controller.signal,
    }).then((r) => (r.ok ? r.text() : '')),
    fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q}&format=json&srlimit=3`, {
      headers: { 'User-Agent': 'AEGIS-Assistant/1.0' },
      signal: controller.signal,
    }).then((r) => (r.ok ? r.json() : null)),
  ]);
  clearTimeout(timer);

  const citations: Array<{ url: string; title?: string }> = [];
  const lines: string[] = [];

  if (bingRes.status === 'fulfilled' && bingRes.value) {
    for (const item of extractRssItems(bingRes.value, 5)) {
      if (!citations.some((c) => c.url === item.url)) {
        citations.push({ url: item.url, title: item.title });
      }
      lines.push(`- [Web] ${item.title}: ${item.snippet} (${item.url})`);
    }
  }

  if (newsRes.status === 'fulfilled' && newsRes.value) {
    for (const item of extractRssItems(newsRes.value, 5)) {
      if (!citations.some((c) => c.url === item.url)) {
        citations.push({ url: item.url, title: item.title });
      }
      lines.push(`- [News${item.pubDate ? ` · ${item.pubDate}` : ''}] ${item.title}: ${item.snippet}`);
    }
  }

  if (wikiRes.status === 'fulfilled' && wikiRes.value?.query?.search) {
    for (const w of wikiRes.value.query.search as Array<{ title: string; snippet: string }>) {
      const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(w.title.replace(/\s+/g, '_'))}`;
      if (!citations.some((c) => c.url === url)) {
        citations.push({ url, title: `${w.title} - Wikipedia` });
      }
      lines.push(`- [Wikipedia] ${w.title}: ${decodeXmlEntities(w.snippet)} (${url})`);
    }
  }

  return {
    snippets: lines.join('\n'),
    citations: citations.slice(0, 8),
  };
}

let googleSearchCooldownUntil = 0;
let geminiHeliumCooldownUntil = 0;

async function runWithFreeModelFallback<T>(
  runner: (modelName: string) => Promise<T>,
  preferredModel = 'gemini-helium'
): Promise<{ result: T; modelUsed: string }> {
  const tryPrimary = preferredModel === 'gemini-helium' && Date.now() > geminiHeliumCooldownUntil;
  if (tryPrimary) {
    try {
      const result = await Promise.race([
        runner('gemini-helium'),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('429_HELIUM_COOLDOWN')), 20000)),
      ]);
      return { result, modelUsed: 'gemini-helium' };
    } catch (err) {
      const { status } = extractApiError(err);
      if (status === 429 || status === 503 || String(err).includes('429_HELIUM_COOLDOWN')) {
        geminiHeliumCooldownUntil = Date.now() + 3 * 60 * 1000;
      } else {
        throw err;
      }
    }
  }
  const result = await runWithRetry(() => runner('gemini-3.5-flash-lite'), 2);
  return { result, modelUsed: 'gemini-3.5-flash-lite' };
}

async function executeWebSearch(query: string, languageName = 'English') {
  const systemInstruction = `Answer accurately using live web search results. Reply in ${languageName} with clear facts, concise takeaways, and directly address the user's search query.`;

  if (Date.now() > googleSearchCooldownUntil) {
    try {
      const interaction = await Promise.race([
        ai.interactions.create({
          model: 'gemini-helium',
          input: query,
          tools: [{ type: 'google_search' }, { type: 'url_context' }],
          system_instruction: systemInstruction,
          store: false,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('429_OR_TIMEOUT')), 4000)
        ),
      ]);

      const citations: Array<{ url: string; title?: string }> = [];
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url && !citations.some((c) => c.url === ann.url)) {
                  citations.push({ url: ann.url, title: ann.title });
                }
              }
            }
          }
        }
      }

      const answer = getFullInteractionText(interaction).trim();
      if (answer) {
        return { status: 'ok', query, answer, citations };
      }
    } catch (err) {
      const { status } = extractApiError(err);
      if (status === 429 || String(err).includes('429_OR_TIMEOUT')) {
        googleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
      }
    }
  }

  const liveLookup = await liveHttpWebLookup(query);
  const synthesisPrompt = liveLookup.snippets
    ? `User search query: "${query}"\n\nLive web search results fetched right now:\n${liveLookup.snippets}\n\nSynthesize a clear, direct, accurate answer in ${languageName} grounded in these live results.`
    : `User search query: "${query}"\n\nProvide a helpful, accurate summary in ${languageName}.`;

  const synthReq = (modelName: string) =>
    ai.interactions.create({
      model: modelName,
      input: synthesisPrompt,
      system_instruction: systemInstruction,
      store: false,
    });

  let synthInteraction;
  try {
    synthInteraction = await synthReq('gemini-3.5-flash-lite');
  } catch {
    synthInteraction = await runWithRetry(() => synthReq('gemini-helium'), 1);
  }

  const answer = getFullInteractionText(synthInteraction).trim() || 'No search summary returned.';
  return {
    status: 'ok',
    query,
    answer,
    citations: liveLookup.citations,
  };
}


type MultimodalInputPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mime_type: string; data: string }
  | { type: 'image'; mime_type: string; uri: string }
  | { type: 'video'; mime_type: string; data: string }
  | { type: 'video'; mime_type: string; uri: string }
  | { type: 'audio'; mime_type: string; data: string }
  | { type: 'audio'; mime_type: string; uri: string }
  | { type: 'document'; mime_type: string; data: string }
  | { type: 'document'; mime_type: string; uri: string };

async function buildMultimodalCommandInput(
  promptText: string,
  rawAttachments: unknown,
  enrichAudioTranscript = true
): Promise<{
  interactionInput: string | MultimodalInputPart[];
  referenceParts: MultimodalInputPart[];
  attachmentSummary: string;
  citations: Array<{ url: string; title?: string }>;
}> {
  const attachmentsList = Array.isArray(rawAttachments) ? (rawAttachments as RawAttachmentInput[]) : [];
  const promptUrls = extractUrlsFromText(promptText);

  if (attachmentsList.length === 0 && promptUrls.length === 0) {
    return {
      interactionInput: promptText,
      referenceParts: [],
      attachmentSummary: '',
      citations: [],
    };
  }

  const MAX_ATTACHMENTS = 5;
  const referenceParts: MultimodalInputPart[] = [];
  const summaryNames: string[] = [];
  const citations: Array<{ url: string; title?: string }> = [];
  const seenUrls = new Set<string>();

  // 1. Fetch website links pasted in the prompt or explicitly attached
  const linkJobs: Array<{ url: string; label?: string }> = [];
  for (const u of promptUrls) {
    if (!seenUrls.has(u)) {
      seenUrls.add(u);
      linkJobs.push({ url: u });
    }
  }
  for (const rawItem of attachmentsList.slice(0, MAX_ATTACHMENTS)) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    if (String(rawItem.kind || '') === 'link' || typeof rawItem.url === 'string') {
      const candidate = String(rawItem.url || rawItem.textContent || '').trim();
      const parsed = isSafePublicUrl(candidate);
      const safeUrl = parsed ? parsed.toString() : candidate;
      if (safeUrl && !seenUrls.has(safeUrl)) {
        seenUrls.add(safeUrl);
        linkJobs.push({ url: safeUrl, label: rawItem.name ? String(rawItem.name) : undefined });
      }
    }
  }

  if (linkJobs.length > 0) {
    const fetchedLinks = await Promise.all(linkJobs.slice(0, 4).map((job) => fetchWebsiteContentForAi(job.url)));
    for (const fetched of fetchedLinks) {
      referenceParts.push({
        type: 'text',
        text: fetched.summaryText,
      });
      summaryNames.push(`${fetched.title} (website link)`);
      if (isSafePublicUrl(fetched.url)) {
        citations.push({ url: fetched.url, title: fetched.title });
      }
    }
  }

  // 2. Process uploaded files: images, videos (with keyframes + soundtrack/speech/music cues), audio/music/voice, docs, and code/text
  for (const rawItem of attachmentsList.slice(0, MAX_ATTACHMENTS)) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem;
    const kind = String(item.kind || '');
    if (kind === 'link' || typeof item.url === 'string') continue;

    const safeName =
      String(item.name || 'reference')
        .replace(/[\r\n\0\/\\]+/g, '_')
        .slice(0, 120) || 'reference';
    const rawMime = normalizeMediaMime(String(item.mimeType || 'application/octet-stream'), safeName);

    if (
      kind === 'text' ||
      (typeof item.textContent === 'string' &&
        !rawMime.startsWith('image/') &&
        !rawMime.startsWith('video/') &&
        !rawMime.startsWith('audio/') &&
        !ALLOWED_DOC_MIMES.has(rawMime))
    ) {
      const content = String(item.textContent || '').slice(0, 50000);
      if (content.trim()) {
        referenceParts.push({
          type: 'text',
          text: `[Uploaded reference file "${safeName}" (${rawMime})]:\n\`\`\`\n${content}\n\`\`\``,
        });
        summaryNames.push(`${safeName} (text/code)`);
      }
      continue;
    }

    const resolvedBin = await resolveAttachmentBinary(item, safeName, rawMime);
    if (resolvedBin.byteLength <= 0) continue;
    if (resolvedBin.byteLength > MAX_UPLOAD_BYTES) {
      throw new Error(`Attachment "${safeName}" exceeds the 200MB per-file upload limit.`);
    }

    const effectiveMimeBase = resolvedBin.mimeType;
    let partKind: 'image' | 'video' | 'audio' | 'document' | null = null;
    if (effectiveMimeBase.startsWith('image/')) partKind = 'image';
    else if (effectiveMimeBase.startsWith('video/')) partKind = 'video';
    else if (effectiveMimeBase.startsWith('audio/')) partKind = 'audio';
    else if (ALLOWED_DOC_MIMES.has(effectiveMimeBase)) partKind = 'document';

    if (!partKind) {
      throw new Error(`Unsupported reference MIME type for "${safeName}" (${effectiveMimeBase}).`);
    }

    const readResolvedBuf = async () =>
      resolvedBin.buffer ?? (resolvedBin.filePath ? await fs.readFile(resolvedBin.filePath) : Buffer.alloc(0));

    let effectiveB64 = '';
    let effectiveMime = effectiveMimeBase;

    if (partKind === 'audio' && ((effectiveMimeBase !== 'audio/mpeg' && effectiveMimeBase !== 'audio/wav') || resolvedBin.byteLength > 8 * 1024 * 1024)) {
      const normalized = resolvedBin.filePath
        ? await normalizeAudioPathToMp3(resolvedBin.filePath)
        : await normalizeAudioToMp3(await readResolvedBuf(), safeName);
      if (normalized) {
        effectiveB64 = normalized.dataBase64;
        effectiveMime = normalized.mimeType;
      }
    }

    if (partKind === 'video') {
      const extracted = resolvedBin.filePath
        ? await extractVideoKeyframesAndAudioFromPath(resolvedBin.filePath)
        : await extractVideoKeyframesAndAudio(await readResolvedBuf(), safeName);

      if (extracted.proxyMp4Base64) {
        referenceParts.push({
          type: 'video',
          mime_type: 'video/mp4',
          data: extracted.proxyMp4Base64,
        } as MultimodalInputPart);
      } else {
        const rawBuf = await readResolvedBuf();
        if (rawBuf.length > 12 * 1024 * 1024) {
          const uploaded = await ai.files.upload({
            file: new Blob([new Uint8Array(rawBuf)], { type: effectiveMime }),
            config: { mimeType: effectiveMime, displayName: safeName },
          });
          referenceParts.push({
            type: 'video',
            mime_type: effectiveMime,
            uri: uploaded.uri!,
          } as MultimodalInputPart);
        } else {
          referenceParts.push({
            type: 'video',
            mime_type: effectiveMime,
            data: rawBuf.toString('base64'),
          } as MultimodalInputPart);
        }
      }

      for (const kf of extracted.keyframes.slice(0, 3)) {
        referenceParts.push({
          type: 'image',
          mime_type: kf.mimeType,
          data: kf.data,
        } as MultimodalInputPart);
      }
      if (extracted.audioMp3Base64) {
        referenceParts.push({
          type: 'audio',
          mime_type: 'audio/mpeg',
          data: extracted.audioMp3Base64,
        } as MultimodalInputPart);

        if (enrichAudioTranscript) {
          try {
            const tr = await Promise.race([
              audioAi.interactions.create({
                model: 'gemini-3.5-transcribe',
                input: [
                  { type: 'audio', data: extracted.audioMp3Base64, mime_type: 'audio/mpeg' },
                  {
                    type: 'text',
                    text: 'Transcribe EVERY spoken line, dialogue, or song lyric heard in this video audio verbatim.',
                  },
                ],
                store: false,
              }),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 7000)),
            ]);
            const spokenHeard = tr ? (getFullInteractionText(tr) || tr.output_text || '').trim() : '';
            if (spokenHeard) {
              referenceParts.push({
                type: 'text',
                text: `[Video Soundtrack / Speech / Lyrics Heard in "${safeName}"]:\n${spokenHeard}`,
              });
            }
          } catch {
            // Audio part attached above still provides native soundtrack hearing
          }
        }
      }
    } else {
      const targetBuf = effectiveB64 ? Buffer.from(effectiveB64, 'base64') : await readResolvedBuf();
      if (targetBuf.length > 12 * 1024 * 1024) {
        const uploaded = await ai.files.upload({
          file: new Blob([new Uint8Array(targetBuf)], { type: effectiveMime }),
          config: { mimeType: effectiveMime, displayName: safeName },
        });
        referenceParts.push({
          type: partKind,
          mime_type: effectiveMime,
          uri: uploaded.uri!,
        } as MultimodalInputPart);
      } else {
        const inlineB64 = effectiveB64 || targetBuf.toString('base64');
        referenceParts.push({
          type: partKind,
          mime_type: effectiveMime,
          data: inlineB64,
        } as MultimodalInputPart);

        if (enrichAudioTranscript && partKind === 'audio') {
          try {
            const audioExtract = await Promise.race([
              audioAi.interactions.create({
                model: 'gemini-3.5-transcribe',
                input: [
                  { type: 'audio', data: inlineB64, mime_type: effectiveMime },
                  {
                    type: 'text',
                    text: 'Transcribe EVERY spoken line, dialogue, or song lyrics heard in this audio verbatim.',
                  },
                ],
                store: false,
              }),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 7000)),
            ]);
            const spokenHeard = audioExtract
              ? (getFullInteractionText(audioExtract) || audioExtract.output_text || '').trim()
              : '';
            if (spokenHeard) {
              referenceParts.push({
                type: 'text',
                text: `[Audio Track / Speech / Lyrics Heard in "${safeName}"]:\n${spokenHeard}`,
              });
            }
          } catch {
            // Fallback: raw audio part above still gives native model hearing
          }
        }
      }
    }

    summaryNames.push(`${safeName} (${partKind === 'video' ? 'video + sound' : partKind})`);
  }

  if (referenceParts.length === 0) {
    return {
      interactionInput: promptText,
      referenceParts: [],
      attachmentSummary: '',
      citations,
    };
  }

  const effectivePrompt =
    promptText.trim() ||
    'The user uploaded these reference file(s) without a specific instruction yet. Briefly confirm what you see/hear/read and politely ask what they would like you to do with them. Do NOT solve, analyze in detail, or generate code yet.';

  return {
    interactionInput: [...referenceParts, { type: 'text', text: effectivePrompt }],
    referenceParts,
    attachmentSummary: summaryNames.join(', '),
    citations,
  };
}

async function executeBuildCodeOrApp(
  prompt: string,
  targetLanguage = 'auto',
  targetPlatform = 'cross-platform',
  referenceParts: MultimodalInputPart[] = [],
  skillsInstruction = ''
) {
  const buildPromptText = `Fulfill this coding/edit/fix request completely with clean, working code: "${prompt}". Preferred language or framework: ${targetLanguage}. Target platform: ${targetPlatform}.${
    referenceParts.length > 0
      ? ' Use the attached reference image(s), video(s), audio, website link content, document(s), or uploaded code directly to build, edit, or fix the code accurately.'
      : ''
  }`;

  const baseCodeSys =
    'You are an expert polyglot software, web, game, and debugging engineer capable of writing, editing, and fixing ANY programming language (HTML, CSS, JavaScript, TypeScript, React/TSX, Python, SVG, SQL, JSON, Markdown, Java, C++, C, C#, Go, Rust, PHP, Ruby, Bash, PowerShell, etc.). Always write complete, working, un-truncated code with zero placeholder comments. Whenever the user asks to make a web app, game, UI, calculator, timer, or visualizer without specifying another language, choose language="html" and filename="index.html" with a single self-contained HTML5 + CSS + JS file that runs immediately inside a sandboxed iframe. If the user asks specifically for CSS only, React JSX/TSX, Python, JavaScript, TypeScript, SVG, SQL, or another language, use that exact language and matching filename extension. Return valid JSON with: title, language (lowercase identifier like html, css, javascript, typescript, react, python, svg, json, markdown, sql, java, cpp, c, csharp, go, rust, php, ruby, bash, powershell), filename, code, explanation, runInstructions, and spokenSummary (1-2 concise sentences suitable for speaking aloud).';

  const buildReq = (modelName: string) =>
    ai.interactions.create({
      model: modelName,
      input: referenceParts.length > 0 ? [...referenceParts, { type: 'text', text: buildPromptText }] : buildPromptText,
      system_instruction: skillsInstruction.trim() ? `${baseCodeSys}\n\n${skillsInstruction.trim()}` : baseCodeSys,
      generation_config: { thinking_level: modelName === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            language: { type: 'string' },
            filename: { type: 'string' },
            code: { type: 'string' },
            explanation: { type: 'string' },
            runInstructions: { type: 'string' },
            spokenSummary: { type: 'string' },
          },
          required: ['title', 'language', 'filename', 'code', 'explanation', 'runInstructions', 'spokenSummary'],
        },
      },
    });

  const { result: interaction } = await runWithFreeModelFallback(buildReq);

  let parsed: {
    title?: string;
    language?: string;
    filename?: string;
    code?: string;
    explanation?: string;
    runInstructions?: string;
    spokenSummary?: string;
  } = {};

  const rawText = (interaction.output_text || getFullInteractionText(interaction) || '{}').trim();
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const stripped = rawText.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    try {
      parsed = JSON.parse(stripped);
    } catch {
      parsed = {
        title: 'Generated Build Output',
        language: targetLanguage === 'auto' ? 'text' : targetLanguage,
        filename: 'solution.txt',
        code: rawText,
        explanation: 'Generated solution for your request.',
        runInstructions: 'Review and run the generated snippet.',
        spokenSummary: 'I have generated the requested code and posted it to your Context Console.',
      };
    }
  }

  const code = String(parsed.code || '');
  const audit = auditLocalScript(code);
  const codeArtifact = {
    id: `code_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: String(parsed.title || 'Generated Code'),
    language: String(parsed.language || 'text'),
    filename: String(parsed.filename || 'output.txt'),
    code,
    explanation: String(parsed.explanation || ''),
    runInstructions: String(parsed.runInstructions || ''),
    riskLevel: audit.riskLevel,
  };

  return {
    status: 'built',
    spokenSummary: String(
      parsed.spokenSummary ||
        `Built ${codeArtifact.title} in ${codeArtifact.filename} and posted the complete code to your Context Console.`
    ),
    codeArtifact,
  };
}

async function executeWriteAndEditApp(params: {
  text?: string;
  task?: string;
  app?: string;
  mode?: 'write' | 'edit_replace' | 'type_in_chat';
  language?: string;
  title?: string;
  submit?: boolean;
  targetPlatform?: string;
  roomId?: string;
  personaId?: string;
  referenceParts?: MultimodalInputPart[];
  skillsInstruction?: string;
}) {
  const targetApp = String(params.app || 'notepad').trim() || 'notepad';
  const mode = params.mode || 'write';
  const targetPlatform = (String(params.targetPlatform || 'windows') as DevicePlatform | 'all') || 'windows';
  const roomId = String(params.roomId || 'default');
  const personaId = String(params.personaId || 'jarvis');
  let finalText = String(params.text || '').trim();
  let title = String(params.title || '').trim();
  let language = String(params.language || 'plaintext').trim().toLowerCase();
  let filename = language === 'python' ? 'solution.py' : language === 'html' ? 'index.html' : language === 'javascript' ? 'script.js' : language === 'typescript' ? 'index.ts' : language === 'css' ? 'styles.css' : 'note.txt';
  let explanation = `Prepared complete content and dispatched to ${targetApp}.`;

  const isChatMode = mode === 'type_in_chat' || targetApp.toLowerCase() === 'active';
  const hasExplicitStubMarker = /\/\/\s*\.\.\.|#\s*\.\.\.|\btodo\b|\bplaceholder\b|rest of the code|your code here/i.test(
    finalText
  );
  const looksLikePlaceholder =
    !finalText ||
    (!isChatMode && hasExplicitStubMarker) ||
    (!isChatMode && finalText.length < 3);

  if ((looksLikePlaceholder && params.task) || (params.referenceParts && params.referenceParts.length > 0 && !finalText)) {
    const built = await executeBuildCodeOrApp(
      String(params.task || params.text || 'Write clean complete content'),
      language === 'plaintext' ? 'auto' : language,
      targetPlatform,
      params.referenceParts || [],
      params.skillsInstruction || ''
    );
    finalText = built.codeArtifact.code;
    title = title || built.codeArtifact.title;
    language = built.codeArtifact.language || language;
    filename = built.codeArtifact.filename || filename;
    explanation = built.codeArtifact.explanation || explanation;
  }

  const isReplace = mode === 'edit_replace';
  const isChatType = mode === 'type_in_chat' || targetApp.toLowerCase() === 'active';
  const deviceAction = isReplace ? 'replace_active_text' : isChatType ? 'type_text' : 'write_to_app';
  const payloadJson = JSON.stringify({
    app: isChatType ? '' : targetApp,
    text: finalText,
    replaceAll: isReplace,
    submit: Boolean(params.submit),
  });

  const dispatched = deviceHub.dispatchCommand(roomId, targetPlatform, deviceAction, payloadJson, personaId);
  const audit = auditLocalScript(finalText);
  const codeArtifact = {
    id: `code_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: title || `${targetApp.toUpperCase()} · ${isReplace ? 'Edited & Fixed' : 'Written'} Output`,
    language: language || 'plaintext',
    filename,
    code: finalText,
    explanation,
    runInstructions: `Dispatched automatically to ${targetApp}. You can also copy, run, or edit it inside Live Code Lab.`,
    riskLevel: audit.riskLevel,
  };

  return {
    status: 'written',
    action: deviceAction,
    targetApp,
    mode,
    deviceCommand: {
      action: deviceAction,
      parameter: payloadJson,
      targetPlatform,
    },
    dispatched,
    codeArtifact,
    spokenSummary: isReplace
      ? `Fixed and updated the text directly in ${targetApp}, and placed a copy in Live Code Lab.`
      : `Opened ${targetApp} and wrote the complete content cleanly, with a copy ready in Live Code Lab.`,
  };
}

let ttsQuotaCooldownUntil = 0;

async function synthesizeTtsWavBase64(
  text: string,
  voice = 'Zephyr',
  style = 'Expressive natural studio narrator',
  language = 'en-US',
  preferFlash = true
): Promise<{ audioBase64: string; mimeType: string }> {
  const cleanText = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1800);
  const finalText = cleanText || text.slice(0, 1800);

  if (Date.now() > ttsQuotaCooldownUntil) {
    const createTts = (ttsModel: string) =>
      audioAi.interactions.create({
        model: ttsModel,
        input: [
          {
            type: 'text',
            text: finalText,
            annotations: [{ type: 'speech_metadata', style }],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [{ language, voice }],
        },
        store: false,
      });

    const order = preferFlash
      ? ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']
      : ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];

    for (const modelName of order) {
      try {
        const interaction = await runWithRetry(() => createTts(modelName), 1);
        if (interaction.output_audio?.data) {
          return {
            audioBase64: interaction.output_audio.data,
            mimeType: interaction.output_audio.mime_type || 'audio/wav',
          };
        }
      } catch (err) {
        const { status } = extractApiError(err);
        if (status === 429) {
          ttsQuotaCooldownUntil = Date.now() + 10 * 60 * 1000;
        } else if (status !== 503 && status !== 404 && status !== 400) {
          throw err;
        }
      }
    }
  }

  const wavFallback = await synthesizeViaLiveFallback(finalText, voice, style, language);
  return { audioBase64: wavFallback, mimeType: 'audio/wav' };
}

async function executeCreateMusicOrSong(params: {
  prompt: string;
  mode?: 'song' | 'music' | 'loop';
  genre?: string;
  bpm?: number;
  lyricsHint?: string;
  voiceStyle?: string;
  baseVoice?: string;
  engine?: 'aegis-free' | 'lyria-4' | 'lyria-3.5' | 'lyria-3-clip-preview';
  previousInteractionId?: string;
  referenceImageBase64?: string;
  referenceImageMimeType?: string;
  personaId?: string;
  skillsInstruction?: string;
}) {
  const cleanPrompt = String(params.prompt || '').trim();
  if (!cleanPrompt) throw new Error('Music or song prompt is required.');
  const mode = params.mode === 'music' || params.mode === 'loop' ? params.mode : 'song';
  const engine = params.engine || 'aegis-free';

  // Optional Lyria API path (when user explicitly selects Lyria model)
  if (engine !== 'aegis-free') {
    const modelName = engine === 'lyria-3.5' ? 'lyria-3.5' : engine === 'lyria-3-clip-preview' ? 'lyria-3-clip-preview' : 'lyria-4';
    const hasImg = Boolean(params.referenceImageBase64);
    const inputPayload = hasImg
      ? [
          {
            type: 'image' as const,
            data: String(params.referenceImageBase64),
            mime_type: String(params.referenceImageMimeType || 'image/png'),
          },
          { type: 'text' as const, text: cleanPrompt },
        ]
      : `${cleanPrompt}${params.lyricsHint ? `\nLyrics direction: ${params.lyricsHint}` : ''}`;

    const interaction = await mediaBetaAi.interactions.create({
      model: modelName,
      input: inputPayload,
      ...(params.previousInteractionId && modelName === 'lyria-4'
        ? { previous_interaction_id: String(params.previousInteractionId) }
        : {}),
      store: true,
    });

    const mediaBlock = interaction.steps
      ?.filter((s) => s.type === 'model_output')
      .flatMap((s) => s.content ?? [])
      .find((b) => b.type === 'audio' && b.data);

    const audioBase64 = interaction.output_audio?.data || (mediaBlock as { data?: string } | undefined)?.data || '';
    const mimeType =
      interaction.output_audio?.mime_type || (mediaBlock as { mime_type?: string } | undefined)?.mime_type || 'audio/mpeg';
    const lyrics = interaction.output_text || getFullInteractionText(interaction) || '';

    if (!audioBase64) {
      throw new Error(`Lyria model (${modelName}) did not return audio data.`);
    }

    return {
      status: 'generated',
      spokenSummary: `Composed "${cleanPrompt.slice(0, 48)}" using ${modelName}. Ready to play or download.`,
      audioArtifact: {
        id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: (mode === 'song' ? 'song' : 'music') as 'song' | 'music',
        title: cleanPrompt.slice(0, 46),
        prompt: cleanPrompt,
        lyrics: lyrics || undefined,
        genre: params.genre || 'Studio Mix',
        engineUsed: modelName,
        audioBase64,
        mimeType,
        interactionId: interaction.id,
        personaId: params.personaId || 'jarvis',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    };
  }

  // Default Keyless Built-In Music & Song Engine (no extra API key needed)
  const scoreReq = (modelName: string) =>
    ai.interactions.create({
      model: modelName,
      input: [
        ...(params.referenceImageBase64
          ? [
              {
                type: 'image' as const,
                data: String(params.referenceImageBase64),
                mime_type: String(params.referenceImageMimeType || 'image/png'),
              },
            ]
          : []),
        {
          type: 'text' as const,
          text: `Compose a complete musical score JSON for this request: "${cleanPrompt}". Mode: ${mode}. Preferred genre: ${params.genre || 'auto'}. Requested BPM: ${params.bpm || 'auto'}. ${
            params.lyricsHint ? `Lyrics idea/direction: ${params.lyricsHint}` : ''
          }`,
        },
      ],
      system_instruction: [
        'You are a hit record producer, songwriter, and composer. Return valid JSON describing a musical piece: title (short catchy title), genre (1-3 words), bpm (integer 65-165), chords (array of 4 chord symbols e.g. ["Am","F","C","G"]), melodyMidi (array of 8-16 MIDI integers 58-84), bassMidi (array of 4-8 MIDI integers 33-52), drumPattern (one of "pop", "hiphop", "rock", "edm", "ambient"), leadInstrument (one of "synth", "piano", "guitar", "bell", "brass"), durationSec (integer 16-28), lyrics (if mode is "song", write 4-8 short rhythmic lyrical lines ready to sing/perform; if mode is "music" or "loop", return ""), vocalStyle (concise expressive singing/vocal performance style), spokenSummary (1-sentence confirmation).',
        params.skillsInstruction?.trim() || '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      generation_config: { thinking_level: modelName === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            genre: { type: 'string' },
            bpm: { type: 'number' },
            chords: { type: 'array', items: { type: 'string' } },
            melodyMidi: { type: 'array', items: { type: 'number' } },
            bassMidi: { type: 'array', items: { type: 'number' } },
            drumPattern: { type: 'string' },
            leadInstrument: { type: 'string' },
            durationSec: { type: 'number' },
            lyrics: { type: 'string' },
            vocalStyle: { type: 'string' },
            spokenSummary: { type: 'string' },
          },
          required: [
            'title',
            'genre',
            'bpm',
            'chords',
            'melodyMidi',
            'bassMidi',
            'drumPattern',
            'leadInstrument',
            'durationSec',
            'lyrics',
            'vocalStyle',
            'spokenSummary',
          ],
        },
      },
    });

  const { result: scoreInteraction } = await runWithFreeModelFallback(scoreReq);
  const rawScore = (scoreInteraction.output_text || getFullInteractionText(scoreInteraction) || '{}')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();

  let parsedScore: {
    title?: string;
    genre?: string;
    bpm?: number;
    chords?: string[];
    melodyMidi?: number[];
    bassMidi?: number[];
    drumPattern?: string;
    leadInstrument?: string;
    durationSec?: number;
    lyrics?: string;
    vocalStyle?: string;
    spokenSummary?: string;
  } = {};
  try {
    parsedScore = JSON.parse(rawScore);
  } catch {
    parsedScore = {};
  }

  const validPatterns = ['pop', 'hiphop', 'rock', 'edm', 'ambient'] as const;
  const validInstruments = ['synth', 'piano', 'guitar', 'bell', 'brass'] as const;
  const drumPattern = validPatterns.includes(parsedScore.drumPattern as (typeof validPatterns)[number])
    ? (parsedScore.drumPattern as (typeof validPatterns)[number])
    : 'pop';
  const leadInstrument = validInstruments.includes(
    parsedScore.leadInstrument as (typeof validInstruments)[number]
  )
    ? (parsedScore.leadInstrument as (typeof validInstruments)[number])
    : 'synth';

  const backingFloat = synthesizeBackingTrack24k({
    bpm: Number(params.bpm || parsedScore.bpm || 114),
    chords: Array.isArray(parsedScore.chords) && parsedScore.chords.length > 0 ? parsedScore.chords : ['Cm', 'Ab', 'Eb', 'Bb'],
    melodyMidi:
      Array.isArray(parsedScore.melodyMidi) && parsedScore.melodyMidi.length >= 4
        ? parsedScore.melodyMidi.map(Number)
        : [72, 75, 79, 75, 74, 72, 70, 72],
    bassMidi:
      Array.isArray(parsedScore.bassMidi) && parsedScore.bassMidi.length >= 4
        ? parsedScore.bassMidi.map(Number)
        : [36, 44, 39, 46],
    drumPattern,
    leadInstrument,
    durationSec: mode === 'loop' ? 14 : Number(parsedScore.durationSec || 20),
  });

  const lyricsText = String(params.lyricsHint || parsedScore.lyrics || '').trim();
  let finalFloat = backingFloat;
  if (mode === 'song' && lyricsText) {
    try {
      const vocalRes = await synthesizeTtsWavBase64(
        lyricsText,
        params.baseVoice || 'Kore',
        params.voiceStyle ||
          parsedScore.vocalStyle ||
          `Expressive melodic singing vocal in ${parsedScore.genre || 'pop'} style at ${parsedScore.bpm || 114} BPM`,
        'en-US',
        true
      );
      if (vocalRes.audioBase64) {
        finalFloat = mixVoiceOverMusic24k(backingFloat, vocalRes.audioBase64);
      }
    } catch {
      // Keep instrumental mix cleanly if vocal synthesis fails transiently
    }
  }

  const audioBase64 = encodePcm24kWav(finalFloat);
  const seconds = Math.max(1, Math.round(finalFloat.length / 24000));
  const title = String(parsedScore.title || cleanPrompt.slice(0, 42));

  return {
    status: 'generated',
    spokenSummary:
      parsedScore.spokenSummary ||
      `Created "${title}" (${seconds}s ${mode}) ready to play and download.`,
    audioArtifact: {
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: (mode === 'song' ? 'song' : 'music') as 'song' | 'music',
      title,
      prompt: cleanPrompt,
      lyrics: mode === 'song' ? lyricsText || undefined : undefined,
      genre: String(parsedScore.genre || params.genre || 'Studio Mix'),
      engineUsed: 'AEGIS Built-In Studio (Keyless)',
      audioBase64,
      mimeType: 'audio/wav',
      durationLabel: `${seconds}s`,
      personaId: params.personaId || 'jarvis',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  };
}

async function executeCreateCustomVoiceSpeech(params: {
  text: string;
  voiceStylePrompt?: string;
  baseVoice?: string;
  language?: string;
  title?: string;
  personaId?: string;
  skillsInstruction?: string;
}) {
  const speechText = String(params.text || '').trim();
  if (!speechText) throw new Error('Text to speak in the custom voice is required.');
  const baseVoice = params.baseVoice || 'Zephyr';
  const style =
    params.voiceStylePrompt?.trim() ||
    (params.skillsInstruction
      ? `Rich, natural studio character voice (${String(params.skillsInstruction).slice(0, 140)})`
      : 'Rich, natural studio character voice with crisp articulation');
  const tts = await synthesizeTtsWavBase64(speechText, baseVoice, style, params.language || 'en-US', true);

  return {
    status: 'synthesized',
    spokenSummary: `Generated custom voice audio ("${baseVoice}") ready for playback and download.`,
    audioArtifact: {
      id: `vox_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'voice' as const,
      title: String(params.title || `Voice · ${speechText.slice(0, 34)}`),
      prompt: speechText,
      voiceProfile: `${baseVoice} — ${style.slice(0, 60)}`,
      engineUsed: 'gemini-3.8-flash-tts (Keyless)',
      audioBase64: tts.audioBase64,
      mimeType: tts.mimeType,
      personaId: params.personaId || 'jarvis',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  };
}

async function executeGeneratePhotorealImage(params: PhotorealGenerateParams) {
  const mode = params.mode ?? 'text2img';
  const aspectRatio = params.aspectRatio || '1:1';
  const stylePreset = params.stylePreset || 'None';
  const cameraPreset = params.cameraPreset || 'Auto';
  const lightingPreset = params.lightingPreset || 'Auto';
  const cleanPrompt = String(params.prompt || '').trim();

  const effectivePrompt = await composePhotorealPrompt(
    params,
    ai,
    runWithFreeModelFallback,
    (interaction) => getFullInteractionText(interaction as Parameters<typeof getFullInteractionText>[0])
  );

  const rendered = await generatePhotorealRaster(effectivePrompt, aspectRatio);
  const imageUrl = rendered.imageBase64
    ? `data:${rendered.mimeType};base64,${rendered.imageBase64}`
    : '';
  const modelLabel = 'aegis-photoreal (Photorealistic AI)';
  const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return {
    status: 'generated',
    imageBase64: rendered.imageBase64,
    mimeType: rendered.mimeType,
    imageUrl,
    clientRenderUrl: rendered.clientRenderUrl,
    targetWidth: rendered.targetWidth,
    targetHeight: rendered.targetHeight,
    modelUsed: modelLabel,
    effectivePrompt,
    spokenSummary: `Generated a photorealistic image for "${cleanPrompt || mode}" ready to view and download.`,
    imageArtifact: {
      id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      mode,
      prompt: cleanPrompt || (mode === 'faceswap' ? 'Face Swap' : 'Photorealistic Image'),
      enhancedPrompt: effectivePrompt,
      imageUrl,
      clientRenderUrl: rendered.clientRenderUrl,
      targetWidth: rendered.targetWidth,
      targetHeight: rendered.targetHeight,
      mimeType: rendered.mimeType,
      aspectRatio,
      resolution: 'Photoreal HD',
      model: modelLabel,
      stylePreset,
      cameraPreset,
      lightingPreset,
      timestamp,
    },
  };
}


async function startServer() {
  const app = express();
  app.use(express.json({ limit: '80mb' }));

  const server = http.createServer(app);

  // Health & Built-in Engine Capability endpoint (never exposes secrets)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      timestamp: new Date().toISOString(),
      keylessBuiltinReady: Boolean(process.env.GEMINI_API_KEY),
      userApiKeyRequired: false,
      engines: {
        chatAndCode: 'gemini-helium',
        liveVoice: 'gemini-4-live',
        liveTranslation: 'gemini-4-live-translate',
        voiceCloneAndTts: 'gemini-3.8-flash-tts',
        musicAndSongsDefault: 'aegis-free (Built-In Keyless 24kHz Synth + TTS Vocals)',
        musicOptionalPro: 'lyria-4 / lyria-3.5 / lyria-3-clip-preview',
      },
    });
  });

  // Chunked Binary File Upload Endpoint (handles up to 200MB videos/audio/docs in <=2MB chunks safely behind any HTTP proxy)
  app.post(
    '/api/upload/chunk',
    express.raw({ type: 'application/octet-stream', limit: '8mb' }),
    async (req, res) => {
      try {
        const uploadId = String(req.query.uploadId || req.headers['x-upload-id'] || '');
        const chunkIndex = Number(req.query.chunkIndex ?? req.headers['x-chunk-index'] ?? 0);
        const totalChunks = Number(req.query.totalChunks ?? req.headers['x-total-chunks'] ?? 1);
        const fileName = String(req.query.fileName || req.headers['x-file-name'] || 'upload.bin');
        const mimeType = String(req.query.mimeType || req.headers['x-mime-type'] || 'application/octet-stream');
        const chunkBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');

        const result = await registerUploadedChunk({
          uploadId,
          chunkIndex,
          totalChunks,
          fileName,
          mimeType,
          chunkBuffer,
        });
        res.json({ ok: true, ...result });
      } catch (err) {
        const parsed = extractApiError(err);
        res.status(parsed.status === 500 ? 400 : parsed.status).json({ error: parsed.message });
      }
    }
  );

  // List available preset voices from Live API v1beta
  app.get('/api/voices', async (_req, res) => {
    try {
      const result = await liveAi.voices.list({
        type: ['prebuilt'],
        page_size: 100,
      });
      res.json({ voices: result.voices ?? [] });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  // Connected devices list for a pairing room
  app.get('/api/devices', (req, res) => {
    const roomId = String(req.query.room || 'default');
    res.json({ devices: deviceHub.getDevices(roomId) });
  });

  // Dispatch device command via REST
  app.post('/api/devices/command', async (req, res) => {
    const { roomId = 'default', targetPlatform = 'all', action, parameter = '', sourcePersona = 'jarvis' } = req.body ?? {};
    if (!action || typeof action !== 'string') {
      res.status(400).json({ error: 'Missing action' });
      return;
    }
    const normalized = await normalizeDeviceCommandAsync(action, String(parameter));
    const result = deviceHub.dispatchCommand(
      String(roomId),
      targetPlatform,
      normalized.action,
      normalized.parameter,
      String(sourcePersona)
    );
    res.json({ ...result, action: normalized.action, parameter: normalized.parameter });
  });

  function buildPcControlToolOutput(args: Record<string, unknown>) {
    const validActions = new Set([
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
    ]);
    const rawType = String(args.actionType || 'annotate').trim().toLowerCase();
    const actionType = validActions.has(rawType) ? rawType : 'annotate';
    const clampPct = (v: unknown, fallback: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n * 10) / 10)) : fallback;
    };

    const pcAction: Record<string, unknown> = {
      type: actionType,
      ...(args.x !== undefined ? { x: clampPct(args.x, 50) } : {}),
      ...(args.y !== undefined ? { y: clampPct(args.y, 50) } : {}),
      ...(args.toX !== undefined ? { toX: clampPct(args.toX, 65) } : {}),
      ...(args.toY !== undefined ? { toY: clampPct(args.toY, 55) } : {}),
      ...(args.text !== undefined ? { text: String(args.text) } : {}),
      ...(args.keys !== undefined ? { keys: String(args.keys) } : {}),
      ...(args.deltaY !== undefined ? { deltaY: Number(args.deltaY) || 240 } : {}),
      ...(args.durationMs !== undefined ? { durationMs: Math.max(50, Math.min(15000, Number(args.durationMs) || 1000)) } : {}),
      ...(args.app !== undefined ? { app: String(args.app) } : {}),
      ...(args.label !== undefined ? { label: String(args.label) } : {}),
      ...(args.note !== undefined ? { note: String(args.note) } : {}),
    };

    const pcConfigPatch: Record<string, unknown> = {};
    if (typeof args.dryRunMode === 'boolean') pcConfigPatch.dryRunMode = args.dryRunMode;
    if (typeof args.liveExecuteMode === 'boolean') pcConfigPatch.liveExecuteMode = args.liveExecuteMode;
    if (args.screenCapture === 'mss' || args.screenCapture === 'dxcam' || args.screenCapture === 'os_native') {
      pcConfigPatch.screenCapture = args.screenCapture;
    }
    if (args.cadenceMode === 'balanced' || args.cadenceMode === 'fastest') {
      pcConfigPatch.cadenceMode = args.cadenceMode;
    }
    if (args.cursorSpeed === 'slow' || args.cursorSpeed === 'natural' || args.cursorSpeed === 'fast' || args.cursorSpeed === 'instant') {
      pcConfigPatch.cursorSpeed = args.cursorSpeed;
    }

    return {
      status: 'queued',
      pcAction,
      ...(Object.keys(pcConfigPatch).length > 0 ? { pcConfigPatch } : {}),
    };
  }

  function buildIslandControlToolOutput(args: Record<string, unknown>) {
    const islandPatch: Record<string, unknown> = {};
    if (typeof args.enabled === 'boolean') islandPatch.enabled = args.enabled;
    if (args.position === 'top_center' || args.position === 'draggable') islandPatch.position = args.position;
    if (typeof args.pillExpanded === 'boolean') islandPatch.pillExpanded = args.pillExpanded;
    if (typeof args.overlayClickThrough === 'boolean') islandPatch.overlayClickThrough = args.overlayClickThrough;
    if (typeof args.clearOverlay === 'boolean') islandPatch.clearOverlay = args.clearOverlay;
    if (typeof args.stopTakeover === 'boolean') islandPatch.stopTakeover = args.stopTakeover;
    if (typeof args.resumeTakeover === 'boolean') islandPatch.resumeTakeover = args.resumeTakeover;
    return { status: 'applied', islandPatch };
  }

  // Context-aware NLP command processing with tool calling across 7,170 languages
  app.post('/api/command', async (req, res) => {
    try {
      const {
        input = '',
        attachments = [],
        personaId = 'jarvis',
        personaSystemInstruction = 'You are a helpful cross-platform assistant.',
        skillsInstruction = '',
        languageName = 'English',
        roomId = 'default',
        devices = [],
        workflows = [],
        previousInteractionId,
      } = req.body ?? {};

      const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
      const hasPrompt = typeof input === 'string' && input.trim().length > 0;
      const effectivePrompt = hasPrompt
        ? input.trim()
        : hasAttachments
          ? 'The user uploaded reference file(s) without giving a task yet. Ask the user what they want you to do with the uploaded file(s) without starting work on them.'
          : '';

      if (!effectivePrompt) {
        res.status(400).json({ error: 'Command input or reference attachment is required.' });
        return;
      }

      const multimodal = await buildMultimodalCommandInput(effectivePrompt, attachments);

      const tools = [
        {
          type: 'function' as const,
          name: 'webSearch',
          description:
            'Search the live web for current facts, news, weather, prices, documentation, people, tutorials, or answers whenever the user asks to search, look up, find, or check information online.',
          parameters: {
            type: 'object',
            properties: {
              query: {
                type: 'string',
                description: 'Clear search query to look up on the web.',
              },
            },
            required: ['query'],
          },
        },
        {
          type: 'function' as const,
          name: 'buildCodeOrApp',
          description:
            'Make, build, create, or write complete runnable code, apps, websites (HTML/CSS/JS), React components, Python scripts, APIs, or programs whenever the user asks to make, build, create, or code something.',
          parameters: {
            type: 'object',
            properties: {
              prompt: {
                type: 'string',
                description: 'Detailed description of the software, app, website, or code to build.',
              },
              targetLanguage: {
                type: 'string',
                description: 'Programming language or stack (e.g. html, python, javascript, typescript, react, bash, powershell, or auto).',
              },
              targetPlatform: {
                type: 'string',
                description: 'web, windows, macos, android, linux, or cross-platform',
              },
            },
            required: ['prompt'],
          },
        },
        {
          type: 'function' as const,
          name: 'checkSystemHealth',
          description:
            'Check whether AEGIS AI, voice engine, search, code builder, and paired devices are working properly.',
          parameters: {
            type: 'object',
            properties: {},
          },
        },
        {
          type: 'function' as const,
          name: 'controlDevice',
          description:
            'ONLY for explicit device/hardware control on a paired PC, Mac, Android, or iOS device: set_volume, open_url, play_youtube (opens YouTube and auto-plays the requested song/video directly), toggle_focus, launch_app, send_clipboard, media_control.',
          parameters: {
            type: 'object',
            properties: {
              targetPlatform: {
                type: 'string',
                description: 'Target platform: windows, macos, android, ios, linux, or all',
              },
              action: {
                type: 'string',
                description: 'Action name such as play_youtube, set_volume, open_url, toggle_focus, media_control, launch_app, send_clipboard',
              },
              parameter: {
                type: 'string',
                description: 'Action parameter (e.g. "Believer Imagine Dragons", "50", "https://youtube.com", "play_pause", "Spotify")',
              },
            },
            required: ['targetPlatform', 'action', 'parameter'],
          },
        },
        {
          type: 'function' as const,
          name: 'triggerWorkflow',
          description: 'Execute a saved multi-device automation workflow by name or ID.',
          parameters: {
            type: 'object',
            properties: {
              workflowName: {
                type: 'string',
                description: 'Name of the automation workflow to execute across devices.',
              },
            },
            required: ['workflowName'],
          },
        },
        {
          type: 'function' as const,
          name: 'prepareSafeScript',
          description: 'Draft and safety-audit a local OS automation script (bash, powershell, applescript, or adb) to add to the Scripts library.',
          parameters: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              platform: { type: 'string', description: 'windows, macos, android, ios, or linux' },
              shell: { type: 'string', description: 'bash, powershell, applescript, or adb' },
              code: { type: 'string', description: 'The exact safe script snippet' },
            },
            required: ['title', 'platform', 'shell', 'code'],
          },
        },
        {
          type: 'function' as const,
          name: 'createMusicOrSong',
          description:
            'Compose and render a downloadable full song with vocals/lyrics, instrumental beat, or loop whenever the user asks to make, compose, create, or generate music, a song, a beat, or background audio.',
          parameters: {
            type: 'object',
            properties: {
              prompt: { type: 'string', description: 'Genre, vibe, instruments, and theme of the song or music' },
              mode: { type: 'string', description: 'song, music, or loop' },
              genre: { type: 'string', description: 'Optional genre such as synthwave, lofi, pop, rock, cinematic, hiphop' },
              lyricsHint: { type: 'string', description: 'Optional lyrics topic or chorus lines if user requested lyrics' },
            },
            required: ['prompt'],
          },
        },
        {
          type: 'function' as const,
          name: 'createCustomVoiceSpeech',
          description:
            'Synthesize downloadable custom character voice or cloned-style spoken audio whenever the user asks to generate a custom voice, voice-over, or speak lines in a specific voice character.',
          parameters: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'Exact words/script to speak aloud' },
              voiceStylePrompt: { type: 'string', description: 'Voice tone, accent, age, pitch, and delivery description' },
              baseVoice: { type: 'string', description: 'Kore, Charon, Zephyr, Puck, or Fenrir' },
              title: { type: 'string', description: 'Short label for the voice recording' },
            },
            required: ['text'],
          },
        },
        {
          type: 'function' as const,
          name: 'generateImage',
          description:
            'Generate or edit a photorealistic, natural-looking photograph or picture (real human skin texture, natural lighting, real environment) whenever the user asks to make, create, draw, generate, show, or edit any pic, photo, portrait, selfie, wallpaper, or picture. Do NOT require an API key.',
          parameters: {
            type: 'object',
            properties: {
              prompt: { type: 'string', description: 'Detailed visual description of the subject, pose, clothing, setting, lighting, and realism' },
              aspectRatio: { type: 'string', description: '1:1, 16:9, 9:16, 4:3, 3:4, 3:2, or 2:3' },
              stylePreset: { type: 'string', description: 'Optional style such as None, Fashion Editorial, Cinematic Film, Analog 35mm, or Hyper-Real Studio' },
            },
            required: ['prompt'],
          },
        },
        {
          type: 'function' as const,
          name: 'writeAndEditApp',
          description:
            'Open or focus Notepad, VS Code, Word, or any active chat/editor window AND write, type, edit, or fix complete code, scripts, notes, letters, essays, or replies like a senior IT engineer and master typist. ALWAYS use this (NOT controlDevice launch_app alone) whenever the user says to open Notepad/editor AND write/type/edit/fix anything.',
          parameters: {
            type: 'object',
            properties: {
              app: { type: 'string', description: 'Target app such as "notepad", "vscode", "word", or "active" for current active chat/input box' },
              text: { type: 'string', description: 'COMPLETE ready-to-write or completely fixed code/text (zero placeholders or ellipsis)' },
              task: { type: 'string', description: 'Original task description if generating or fixing errors' },
              mode: { type: 'string', description: 'write, edit_replace, or type_in_chat' },
              language: { type: 'string', description: 'plaintext, python, javascript, html, css, typescript, bash, sql, etc.' },
              title: { type: 'string', description: 'Short descriptive title for the written content' },
              submit: { type: 'boolean', description: 'True only if pressing Enter to send a chat message is requested' },
              targetPlatform: { type: 'string', description: 'windows, macos, linux, or all' },
            },
            required: ['app', 'text'],
          },
        },
        {
          type: 'function' as const,
          name: 'pcControl',
          description:
            'Perform PC/screen control or visual overlay demonstration: move, click, double_click, right_click, drag, type, hotkey, scroll, wait, open_app, or annotate (highlight boxes, arrows, guidance notes). Respects dry_run_mode (default true) vs live_execute_mode.',
          parameters: {
            type: 'object',
            properties: {
              actionType: {
                type: 'string',
                description:
                  'One of: move, click, double_click, right_click, drag, type, hotkey, scroll, wait, open_app, annotate',
              },
              x: { type: 'number', description: 'Horizontal screen coordinate percentage 0..100' },
              y: { type: 'number', description: 'Vertical screen coordinate percentage 0..100' },
              toX: { type: 'number', description: 'Target X percentage 0..100 for drag or arrow' },
              toY: { type: 'number', description: 'Target Y percentage 0..100 for drag or arrow' },
              text: { type: 'string', description: 'Text to type for actionType="type"' },
              keys: { type: 'string', description: 'Hotkey combo such as "ctrl+s" for actionType="hotkey"' },
              deltaY: { type: 'number', description: 'Scroll delta for actionType="scroll"' },
              durationMs: { type: 'number', description: 'Wait duration in ms for actionType="wait"' },
              app: { type: 'string', description: 'App name to launch for actionType="open_app"' },
              label: { type: 'string', description: 'Highlight box or arrow label' },
              note: { type: 'string', description: 'Guidance note shown on the screen overlay' },
              dryRunMode: { type: 'boolean', description: 'Optional: enable or disable Dry Run mode' },
              liveExecuteMode: { type: 'boolean', description: 'Optional: enable or disable Live Execute mode' },
              screenCapture: { type: 'string', description: 'Optional: mss, dxcam, or os_native' },
              cadenceMode: { type: 'string', description: 'Optional: balanced or fastest' },
              cursorSpeed: { type: 'string', description: 'Optional: slow, natural, fast, or instant' },
            },
            required: ['actionType'],
          },
        },
        {
          type: 'function' as const,
          name: 'islandControl',
          description:
            'Control the floating Dynamic Island UI HUD and visual overlay: show/hide island, switch position (top_center vs draggable), expand/collapse pill, toggle overlay click-through, clear overlay annotations, or stop/resume takeover.',
          parameters: {
            type: 'object',
            properties: {
              enabled: { type: 'boolean' },
              position: { type: 'string', description: 'top_center or draggable' },
              pillExpanded: { type: 'boolean' },
              overlayClickThrough: { type: 'boolean' },
              clearOverlay: { type: 'boolean' },
              stopTakeover: { type: 'boolean' },
              resumeTakeover: { type: 'boolean' },
            },
          },
        },
      ];

      const contextBlock = [
        personaSystemInstruction,
        String(skillsInstruction || '').trim(),
        `Active target language preference: ${languageName}. Always understand and respond fluently in the language of the user's message (supporting all 7,170 living languages including Hindi, English, Nepali, Spanish, etc.).`,
        `Connected device nodes: ${JSON.stringify(devices)}`,
        `Saved workflows: ${JSON.stringify(workflows.map((w: { id: string; name: string; triggerPhrase: string }) => ({ id: w.id, name: w.name, triggerPhrase: w.triggerPhrase })))}`,
        'CRITICAL TOOL & MULTIMODAL RULES:',
        '- Follow all ACTIVE AGENT SKILLS instructions above closely whenever they relate to the user request or when @Skill / @skill-name is mentioned.',
        '- You have FULL multimodal perception across images, videos (both visuals AND video sound/speech/music/lyrics), audio/music/voice files, documents/PDFs/DOCX/code files, and fetched website link contents. Inspect every detail accurately when answering.',
        '- If the user asks to control the mouse/cursor, click, double-click, right-click, drag, scroll, wait, annotate/highlight/draw arrows/notes on screen, or toggle Dry Run / Live Execute -> ALWAYS call `pcControl`.',
        '- If the user asks to show/hide/expand/collapse/move the Dynamic Island (top center or draggable), toggle overlay click-through, clear highlights/arrows/notes, or stop/pause/resume takeover -> ALWAYS call `islandControl`.',
        '- If the user asks to MAKE, CREATE, GENERATE, DRAW, or EDIT any pic, photo, portrait, selfie, wallpaper, or picture -> ALWAYS call `generateImage` immediately (NEVER call `buildCodeOrApp` or return SVG for photography/pictures) so a real photorealistic photograph with authentic skin texture, natural lighting, and real environment is generated directly.',
        '- If the user asks to OPEN Notepad, VS Code, Word, or an editor AND WRITE, TYPE, EDIT, REWRITE, or FIX errors in code/text/chat -> ALWAYS call `writeAndEditApp` with the COMPLETE, clean, working code or text (acting like a senior IT engineer and master typist; NEVER just call `controlDevice(launch_app, notepad)` alone!). If [CURRENT NOTEPAD / CLIPBOARD CONTENT] is included, read every line, fix every syntax/logic/runtime bug, and write back the full corrected version via `writeAndEditApp(mode: "edit_replace")`.',
        '- If the user asks to OPEN YouTube and PLAY a song, music video, or video (e.g. "open youtube and play ...", "play ... on youtube") -> ALWAYS call `controlDevice(targetPlatform: "all", action: "play_youtube", parameter: "<song or video search query>")` so it resolves a direct playable watch URL and auto-plays immediately — NEVER tell the user to click play manually.',
        '- If the user ONLY asks to open a website or launch an empty app with NO writing/editing/fixing (e.g. "open youtube", "open calculator", "set volume 50") -> call `controlDevice`.',
        '- If the user asks to MAKE, COMPOSE, or CREATE a song, music track, beat, or instrumental -> ALWAYS call `createMusicOrSong` so they get playable and downloadable studio audio.',
        '- If the user asks to GENERATE a custom voice, voice clone performance, or downloadable voice-over -> ALWAYS call `createCustomVoiceSpeech`.',
        '- If the user asks to SEARCH, look up, find info, or check news/facts/weather/documentation -> ALWAYS call `webSearch`, then present the actual answer clearly. Do NOT call `controlDevice(open_url)` for information searches unless they explicitly say "open <website>".',
        '- If the user asks to MAKE, BUILD, CREATE, WRITE, EDIT, UPDATE, or FIX any code, app, website, HTML, CSS, JavaScript, TypeScript, React, Python, SQL, C++, Java, Go, Rust, or script (outside Notepad/external app) -> ALWAYS call `buildCodeOrApp` (or `prepareSafeScript` for short OS automation commands) and summarize the generated/fixed code and how to run it.',
        '- If the user asks whether the SYSTEM is working / status / health -> ALWAYS call `checkSystemHealth` and report real system telemetry.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const createTurn1 = (modelName: string) =>
        ai.interactions.create({
          model: modelName,
          input: multimodal.interactionInput,
          system_instruction: multimodal.attachmentSummary
            ? hasPrompt
              ? `${contextBlock}\n\nAttached reference media/files/links: ${multimodal.attachmentSummary}. Carefully see all images/videos, listen to all audio/music/video soundtracks, read all documents/code/website pages, and fulfill what the user asked.`
              : `${contextBlock}\n\nAttached reference media/files/links: ${multimodal.attachmentSummary}. The user has NOT asked a task yet — briefly confirm what you received/see/hear and ask what they would like you to do with it. Do NOT call tools or start working on it yet.`
            : contextBlock,
          ...(hasPrompt ? { tools } : {}),
          generation_config: { thinking_level: modelName === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
          ...(previousInteractionId ? { previous_interaction_id: String(previousInteractionId) } : {}),
        });

      const { result: interaction1, modelUsed: activeCommandModel } = await runWithFreeModelFallback(createTurn1);

      const functionCalls = (interaction1.steps ?? []).filter(
        (step): step is Extract<typeof step, { type: 'function_call' }> => step.type === 'function_call'
      );

      const toolExecutions: Array<{
        name: string;
        args: Record<string, unknown>;
        result: string;
        scriptDraft?: unknown;
        codeArtifact?: unknown;
        audioArtifact?: unknown;
        imageArtifact?: unknown;
        citations?: Array<{ url: string; title?: string }>;
        workflowTriggered?: string;
      }> = [];
      let finalInteraction = interaction1;

      if (functionCalls.length > 0) {
        const resultSteps = await Promise.all(
          functionCalls.map(async (call) => {
            const args = (call.arguments ?? {}) as Record<string, unknown>;
            let output: Record<string, unknown> = { status: 'ok' };
            let scriptDraft: unknown;
            let codeArtifact: unknown;
            let audioArtifact: unknown;
            let imageArtifact: unknown;
            let citations: Array<{ url: string; title?: string }> | undefined;
            let workflowTriggered: string | undefined;

            try {
              if (call.name === 'webSearch') {
                const searchRes = await executeWebSearch(String(args.query || input), languageName);
                citations = searchRes.citations;
                output = searchRes;
              } else if (call.name === 'buildCodeOrApp') {
                const buildRes = await executeBuildCodeOrApp(
                  String(args.prompt || effectivePrompt),
                  String(args.targetLanguage || 'auto'),
                  String(args.targetPlatform || 'cross-platform'),
                  multimodal.referenceParts,
                  String(skillsInstruction || '')
                );
                codeArtifact = buildRes.codeArtifact;
                output = {
                  status: buildRes.status,
                  title: buildRes.codeArtifact.title,
                  filename: buildRes.codeArtifact.filename,
                  language: buildRes.codeArtifact.language,
                  explanation: buildRes.codeArtifact.explanation,
                  runInstructions: buildRes.codeArtifact.runInstructions,
                  spokenSummary: buildRes.spokenSummary,
                };
              } else if (call.name === 'checkSystemHealth') {
                output = executeCheckSystemHealth(String(roomId));
              } else if (call.name === 'controlDevice') {
                const targetPlatform = String(args.targetPlatform || 'all') as DevicePlatform | 'all';
                const normalized = await normalizeDeviceCommandAsync(
                  String(args.action || 'status'),
                  String(args.parameter || '')
                );
                args.action = normalized.action;
                args.parameter = normalized.parameter;
                args.targetPlatform = targetPlatform;
                const dispatched = deviceHub.dispatchCommand(
                  String(roomId),
                  targetPlatform,
                  normalized.action,
                  normalized.parameter,
                  String(personaId)
                );
                output = {
                  status: 'dispatched',
                  action: normalized.action,
                  parameter: normalized.parameter,
                  targetPlatform,
                  ...dispatched,
                };
              } else if (call.name === 'triggerWorkflow') {
                const workflowName = String(args.workflowName || '');
                workflowTriggered = workflowName;
                const dispatched = deviceHub.dispatchCommand(String(roomId), 'all', 'run_workflow', workflowName, String(personaId));
                output = { status: 'triggered', workflowName, ...dispatched };
              } else if (call.name === 'prepareSafeScript') {
                const code = String(args.code || '');
                const audit = auditLocalScript(code);
                scriptDraft = {
                  id: `scr_${Date.now()}`,
                  title: String(args.title || 'Generated Script'),
                  platform: String(args.platform || 'macos'),
                  shell: String(args.shell || 'bash'),
                  code,
                  riskLevel: audit.riskLevel,
                  findings: audit.findings,
                };
                output = { status: 'audited', audit };
              } else if (call.name === 'createMusicOrSong') {
                const musicRes = await executeCreateMusicOrSong({
                  prompt: String(args.prompt || effectivePrompt),
                  mode: (args.mode as 'song' | 'music' | 'loop') || 'song',
                  genre: args.genre ? String(args.genre) : undefined,
                  lyricsHint: args.lyricsHint ? String(args.lyricsHint) : undefined,
                  personaId: String(personaId),
                  skillsInstruction: String(skillsInstruction || ''),
                });
                audioArtifact = musicRes.audioArtifact;
                output = {
                  status: musicRes.status,
                  title: musicRes.audioArtifact.title,
                  kind: musicRes.audioArtifact.kind,
                  genre: musicRes.audioArtifact.genre,
                  lyrics: musicRes.audioArtifact.lyrics,
                  spokenSummary: musicRes.spokenSummary,
                };
              } else if (call.name === 'createCustomVoiceSpeech') {
                const voiceRes = await executeCreateCustomVoiceSpeech({
                  text: String(args.text || effectivePrompt),
                  voiceStylePrompt: args.voiceStylePrompt ? String(args.voiceStylePrompt) : undefined,
                  baseVoice: args.baseVoice ? String(args.baseVoice) : undefined,
                  title: args.title ? String(args.title) : undefined,
                  personaId: String(personaId),
                  skillsInstruction: String(skillsInstruction || ''),
                });
                audioArtifact = voiceRes.audioArtifact;
                output = {
                  status: voiceRes.status,
                  title: voiceRes.audioArtifact.title,
                  voiceProfile: voiceRes.audioArtifact.voiceProfile,
                  spokenSummary: voiceRes.spokenSummary,
                };
              } else if (call.name === 'generateImage') {
                const refImagePart = multimodal.referenceParts.find(
                  (p): p is { type: 'image'; data: string; mime_type: string } => p.type === 'image'
                );
                const imgRes = await executeGeneratePhotorealImage({
                  mode: refImagePart ? 'img2img' : 'text2img',
                  prompt: String(args.prompt || effectivePrompt),
                  aspectRatio: args.aspectRatio ? String(args.aspectRatio) : '1:1',
                  stylePreset: args.stylePreset ? String(args.stylePreset) : 'None',
                  skillsInstruction: String(skillsInstruction || ''),
                  ...(refImagePart
                    ? {
                        sourceImageBase64: refImagePart.data,
                        sourceImageMimeType: refImagePart.mime_type,
                      }
                    : {}),
                });
                imageArtifact = imgRes.imageArtifact;
                output = {
                  status: imgRes.status,
                  modelUsed: imgRes.modelUsed,
                  effectivePrompt: imgRes.effectivePrompt,
                  spokenSummary: imgRes.spokenSummary,
                };
              } else if (call.name === 'writeAndEditApp') {
                const writeRes = await executeWriteAndEditApp({
                  text: args.text ? String(args.text) : undefined,
                  task: String(args.task || effectivePrompt),
                  app: args.app ? String(args.app) : 'notepad',
                  mode: (args.mode as 'write' | 'edit_replace' | 'type_in_chat') || 'write',
                  language: args.language ? String(args.language) : 'plaintext',
                  title: args.title ? String(args.title) : undefined,
                  submit: Boolean(args.submit),
                  targetPlatform: args.targetPlatform ? String(args.targetPlatform) : 'windows',
                  roomId: String(roomId),
                  personaId: String(personaId),
                  referenceParts: multimodal.referenceParts,
                  skillsInstruction: String(skillsInstruction || ''),
                });
                codeArtifact = writeRes.codeArtifact;
                args.action = writeRes.deviceCommand.action;
                args.parameter = writeRes.deviceCommand.parameter;
                args.targetPlatform = writeRes.deviceCommand.targetPlatform;
                output = {
                  status: writeRes.status,
                  targetApp: writeRes.targetApp,
                  mode: writeRes.mode,
                  title: writeRes.codeArtifact.title,
                  spokenSummary: writeRes.spokenSummary,
                };
              } else if (call.name === 'pcControl') {
                output = buildPcControlToolOutput(args);
              } else if (call.name === 'islandControl') {
                output = buildIslandControlToolOutput(args);
              }
            } catch (toolErr) {
              const parsedErr = extractApiError(toolErr);
              output = { status: 'error', error: parsedErr.message };
            }

            toolExecutions.push({
              name: call.name,
              args,
              result: JSON.stringify(output),
              scriptDraft,
              codeArtifact,
              audioArtifact,
              imageArtifact,
              citations,
              workflowTriggered,
            });

            return {
              type: 'function_result' as const,
              call_id: call.id,
              name: call.name,
              result: JSON.stringify(output),
            };
          })
        );

        try {
          finalInteraction = await Promise.race([
            ai.interactions.create({
              model: activeCommandModel,
              previous_interaction_id: interaction1.id,
              input: resultSteps,
              system_instruction: contextBlock,
              tools,
              generation_config: { thinking_level: activeCommandModel === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
            }),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('429_TURN2_TIMEOUT')), 8000)),
          ]);
        } catch {
          finalInteraction = await runWithRetry(
            () =>
              ai.interactions.create({
                model: 'gemini-3.5-flash-lite',
                input: `User request: "${effectivePrompt}"\n\nTool outputs:\n${resultSteps.map((r) => `${r.name}: ${r.result}`).join('\n')}\n\nProvide a helpful, clear final response in ${languageName}.`,
                system_instruction: contextBlock,
                store: false,
              }),
            2
          );
        }
      }

      const allCitations = [...multimodal.citations, ...toolExecutions.flatMap((t) => t.citations ?? [])];
      const allCodeArtifacts = toolExecutions
        .map((t) => t.codeArtifact)
        .filter((c): c is NonNullable<typeof c> => Boolean(c));
      const allAudioArtifacts = toolExecutions
        .map((t) => t.audioArtifact)
        .filter((a): a is NonNullable<typeof a> => Boolean(a));
      const allImageArtifacts = toolExecutions
        .map((t) => t.imageArtifact)
        .filter((img): img is NonNullable<typeof img> => Boolean(img));

      res.json({
        text: getFullInteractionText(finalInteraction),
        interactionId: finalInteraction.id,
        toolExecutions,
        citations: allCitations,
        codeArtifacts: allCodeArtifacts,
        audioArtifacts: allAudioArtifacts,
        imageArtifacts: allImageArtifacts,
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  // Live SSE Command Processing (real-time thinking, tool trace & token streaming like ChatGPT / Gemini / Claude)
  app.post('/api/command/stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const {
        input = '',
        attachments = [],
        personaId = 'jarvis',
        personaSystemInstruction = 'You are a helpful cross-platform assistant.',
        skillsInstruction = '',
        languageName = 'English',
        roomId = 'default',
        devices = [],
        workflows = [],
        previousInteractionId,
      } = req.body ?? {};

      const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
      const hasPrompt = typeof input === 'string' && input.trim().length > 0;
      const effectivePrompt = hasPrompt
        ? input.trim()
        : hasAttachments
          ? 'The user uploaded reference file(s) without giving a task yet. Ask the user what they want you to do with the uploaded file(s) without starting work on them.'
          : '';

      if (!effectivePrompt) {
        sendEvent({ type: 'error', message: 'Command input or reference attachment is required.' });
        res.end();
        return;
      }

      if (hasAttachments) {
        sendEvent({
          type: 'stage',
          stage: 'understanding',
          label: `Processing ${attachments.length} uploaded reference file(s)...`,
        });
      } else {
        sendEvent({ type: 'stage', stage: 'understanding', label: 'Analyzing command & context...' });
      }

      const multimodal = await buildMultimodalCommandInput(effectivePrompt, attachments);

      const tools = [
        {
          type: 'function' as const,
          name: 'webSearch',
          description:
            'Search the live web for current facts, news, weather, prices, documentation, people, tutorials, or answers whenever the user asks to search, look up, find, or check information online.',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'Clear search query to look up on the web.' },
            },
            required: ['query'],
          },
        },
        {
          type: 'function' as const,
          name: 'buildCodeOrApp',
          description:
            'Make, build, create, or write complete runnable games, apps, websites (HTML/CSS/JS), Python scripts, JavaScript, or programs whenever the user asks to make, build, create, or code something.',
          parameters: {
            type: 'object',
            properties: {
              prompt: { type: 'string', description: 'Detailed description of the game, app, website, or code to build.' },
              targetLanguage: {
                type: 'string',
                description: 'html, javascript, typescript, python, bash, powershell, or auto',
              },
              targetPlatform: {
                type: 'string',
                description: 'web, windows, macos, android, linux, or cross-platform',
              },
            },
            required: ['prompt'],
          },
        },
        {
          type: 'function' as const,
          name: 'checkSystemHealth',
          description: 'Check whether AEGIS AI, voice engine, search, code runner, and paired devices are working properly.',
          parameters: { type: 'object', properties: {} },
        },
        {
          type: 'function' as const,
          name: 'controlDevice',
          description:
            'ONLY for explicit device/hardware control on a paired PC, Mac, Android, or iOS device: set_volume, open_url, play_youtube (opens YouTube and auto-plays the requested song/video directly), toggle_focus, launch_app, send_clipboard, media_control.',
          parameters: {
            type: 'object',
            properties: {
              targetPlatform: { type: 'string' },
              action: { type: 'string' },
              parameter: { type: 'string' },
            },
            required: ['targetPlatform', 'action', 'parameter'],
          },
        },
        {
          type: 'function' as const,
          name: 'triggerWorkflow',
          description: 'Execute a saved multi-device automation workflow by name or ID.',
          parameters: {
            type: 'object',
            properties: { workflowName: { type: 'string' } },
            required: ['workflowName'],
          },
        },
        {
          type: 'function' as const,
          name: 'prepareSafeScript',
          description: 'Draft and safety-audit a local OS automation script (bash, powershell, applescript, or adb).',
          parameters: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              platform: { type: 'string' },
              shell: { type: 'string' },
              code: { type: 'string' },
            },
            required: ['title', 'platform', 'shell', 'code'],
          },
        },
        {
          type: 'function' as const,
          name: 'createMusicOrSong',
          description:
            'Compose and render a downloadable song with vocals/lyrics, instrumental music track, or beat loop whenever the user asks to make, compose, create, or generate music, a song, a beat, or audio.',
          parameters: {
            type: 'object',
            properties: {
              prompt: { type: 'string' },
              mode: { type: 'string', description: 'song, music, or loop' },
              genre: { type: 'string' },
              lyricsHint: { type: 'string' },
            },
            required: ['prompt'],
          },
        },
        {
          type: 'function' as const,
          name: 'createCustomVoiceSpeech',
          description:
            'Generate downloadable custom character voice or cloned-style spoken audio whenever the user asks for a custom voice or voice-over.',
          parameters: {
            type: 'object',
            properties: {
              text: { type: 'string' },
              voiceStylePrompt: { type: 'string' },
              baseVoice: { type: 'string' },
              title: { type: 'string' },
            },
            required: ['text'],
          },
        },
        {
          type: 'function' as const,
          name: 'generateImage',
          description:
            'Generate or edit a photorealistic, natural-looking photograph or picture (real human skin texture, natural lighting, real environment) whenever the user asks to make, create, draw, generate, show, or edit any pic, photo, portrait, selfie, wallpaper, or picture. Do NOT require an API key.',
          parameters: {
            type: 'object',
            properties: {
              prompt: { type: 'string', description: 'Detailed visual description of the subject, pose, clothing, setting, lighting, and realism' },
              aspectRatio: { type: 'string', description: '1:1, 16:9, 9:16, 4:3, 3:4, 3:2, or 2:3' },
              stylePreset: { type: 'string', description: 'Optional style such as None, Fashion Editorial, Cinematic Film, Analog 35mm, or Hyper-Real Studio' },
            },
            required: ['prompt'],
          },
        },
        {
          type: 'function' as const,
          name: 'writeAndEditApp',
          description:
            'Open or focus Notepad, VS Code, Word, or any active chat/editor window AND write, type, edit, or fix complete code, scripts, notes, letters, essays, or replies like a senior IT engineer and master typist. ALWAYS use this (NOT controlDevice launch_app alone) whenever the user says to open Notepad/editor AND write/type/edit/fix anything.',
          parameters: {
            type: 'object',
            properties: {
              app: { type: 'string', description: 'Target app such as "notepad", "vscode", "word", or "active" for current active chat/input box' },
              text: { type: 'string', description: 'COMPLETE ready-to-write or completely fixed code/text (zero placeholders or ellipsis)' },
              task: { type: 'string' },
              mode: { type: 'string', description: 'write, edit_replace, or type_in_chat' },
              language: { type: 'string' },
              title: { type: 'string' },
              submit: { type: 'boolean' },
              targetPlatform: { type: 'string' },
            },
            required: ['app', 'text'],
          },
        },
        {
          type: 'function' as const,
          name: 'pcControl',
          description:
            'Perform PC/screen control or visual overlay demonstration: move, click, double_click, right_click, drag, type, hotkey, scroll, wait, open_app, or annotate (highlight boxes, arrows, guidance notes). Respects dry_run_mode (default true) vs live_execute_mode.',
          parameters: {
            type: 'object',
            properties: {
              actionType: {
                type: 'string',
                description:
                  'One of: move, click, double_click, right_click, drag, type, hotkey, scroll, wait, open_app, annotate',
              },
              x: { type: 'number', description: 'Horizontal screen coordinate percentage 0..100' },
              y: { type: 'number', description: 'Vertical screen coordinate percentage 0..100' },
              toX: { type: 'number', description: 'Target X percentage 0..100 for drag or arrow' },
              toY: { type: 'number', description: 'Target Y percentage 0..100 for drag or arrow' },
              text: { type: 'string' },
              keys: { type: 'string' },
              deltaY: { type: 'number' },
              durationMs: { type: 'number' },
              app: { type: 'string' },
              label: { type: 'string' },
              note: { type: 'string' },
              dryRunMode: { type: 'boolean' },
              liveExecuteMode: { type: 'boolean' },
              screenCapture: { type: 'string' },
              cadenceMode: { type: 'string' },
              cursorSpeed: { type: 'string' },
            },
            required: ['actionType'],
          },
        },
        {
          type: 'function' as const,
          name: 'islandControl',
          description:
            'Control the floating Dynamic Island UI HUD and visual overlay: show/hide island, switch position (top_center vs draggable), expand/collapse pill, toggle overlay click-through, clear overlay annotations, or stop/resume takeover.',
          parameters: {
            type: 'object',
            properties: {
              enabled: { type: 'boolean' },
              position: { type: 'string', description: 'top_center or draggable' },
              pillExpanded: { type: 'boolean' },
              overlayClickThrough: { type: 'boolean' },
              clearOverlay: { type: 'boolean' },
              stopTakeover: { type: 'boolean' },
              resumeTakeover: { type: 'boolean' },
            },
          },
        },
      ];

      const contextBlock = [
        personaSystemInstruction,
        String(skillsInstruction || '').trim(),
        `Active target language preference: ${languageName}. Always understand and respond fluently in the language of the user's message.`,
        `Connected device nodes: ${JSON.stringify(devices)}`,
        `Saved workflows: ${JSON.stringify(workflows.map((w: { id: string; name: string; triggerPhrase: string }) => ({ id: w.id, name: w.name, triggerPhrase: w.triggerPhrase })))}`,
        'CRITICAL TOOL & MULTIMODAL RULES:',
        '- Follow all ACTIVE AGENT SKILLS instructions above closely whenever they relate to the user request or when @Skill / @skill-name is mentioned.',
        '- You have FULL multimodal perception across images, videos (both visuals AND video sound/speech/music/lyrics), audio/music/voice files, documents/PDFs/DOCX/code files, and fetched website link contents. Inspect every detail accurately when answering.',
        '- If the user asks to control the mouse/cursor, click, double-click, right-click, drag, scroll, wait, annotate/highlight/draw arrows/notes on screen, or toggle Dry Run / Live Execute -> ALWAYS call `pcControl`.',
        '- If the user asks to show/hide/expand/collapse/move the Dynamic Island (top center or draggable), toggle overlay click-through, clear highlights/arrows/notes, or stop/pause/resume takeover -> ALWAYS call `islandControl`.',
        '- If the user asks to MAKE, CREATE, GENERATE, DRAW, or EDIT any pic, photo, portrait, selfie, wallpaper, or picture -> ALWAYS call `generateImage` immediately (NEVER call `buildCodeOrApp` or SVG code for photography/pictures) so a real photorealistic photograph with authentic skin texture, natural lighting, and real environment is generated directly.',
        '- If the user asks to OPEN Notepad, VS Code, Word, or an editor AND WRITE, TYPE, EDIT, REWRITE, or FIX errors in code/text/chat -> ALWAYS call `writeAndEditApp` with the COMPLETE, clean, working code or text (acting like a senior IT engineer and master typist; NEVER call `controlDevice(launch_app, notepad)` alone!). If [CURRENT NOTEPAD / CLIPBOARD CONTENT] is included, read every line, fix every bug, and write back the complete fixed code via `writeAndEditApp(mode: "edit_replace")`.',
        '- If the user asks to OPEN YouTube and PLAY a song, music video, or video (e.g. "open youtube and play ...", "play ... on youtube") -> ALWAYS call `controlDevice(targetPlatform: "all", action: "play_youtube", parameter: "<song or video search query>")` so it resolves a direct playable watch URL and auto-plays immediately — NEVER tell the user to click play manually.',
        '- If the user ONLY asks to open a website or launch an empty app with NO writing/editing -> call `controlDevice`.',
        '- If the user asks to MAKE, COMPOSE, or CREATE a song, music track, or beat -> ALWAYS call `createMusicOrSong`.',
        '- If the user asks to GENERATE a custom voice or cloned-style speech -> ALWAYS call `createCustomVoiceSpeech`.',
        '- If the user asks to SEARCH, look up, find info, or check news/facts/weather -> ALWAYS call `webSearch` first.',
        '- If the user asks to MAKE, BUILD, CREATE, WRITE, EDIT, UPDATE, or FIX any code, game, app, website, HTML, CSS, JS, TS, React, Python, SQL, C++, Java, Go, Rust, or script (outside Notepad/external app) -> ALWAYS call `buildCodeOrApp` first.',
        '- If the user asks whether the SYSTEM is working / status / health -> ALWAYS call `checkSystemHealth`.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const preferredModel = Date.now() > geminiHeliumCooldownUntil ? 'gemini-helium' : 'gemini-3.5-flash-lite';

      const streamTurn = async (modelName: string) => {
        const stream = await ai.interactions.create({
          model: modelName,
          input: multimodal.interactionInput,
          system_instruction: multimodal.attachmentSummary
            ? hasPrompt
              ? `${contextBlock}\n\nAttached reference media/files/links: ${multimodal.attachmentSummary}. Carefully see all images/videos, listen to all audio/music/video soundtracks, read all documents/code/website pages, and fulfill what the user asked.`
              : `${contextBlock}\n\nAttached reference media/files/links: ${multimodal.attachmentSummary}. The user has NOT asked a task yet — briefly confirm what you received/see/hear and ask what they would like you to do with it. Do NOT call tools or start working on it yet.`
            : contextBlock,
          ...(hasPrompt ? { tools } : {}),
          generation_config: { thinking_level: modelName === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
          ...(previousInteractionId ? { previous_interaction_id: String(previousInteractionId) } : {}),
          stream: true,
        });

        let streamedText = '';
        let streamedId = '';
        const collectedCalls: Array<{ id?: string; name: string; arguments: Record<string, unknown> }> = [];
        const pendingCallsByIndex = new Map<
          number,
          { id?: string; name: string; rawArgs: string; parsedArgs: Record<string, unknown> }
        >();
        let completedSteps: Array<{ type?: string; id?: string; name?: string; arguments?: Record<string, unknown> }> = [];

        const flushPendingCall = (stepIndex: number) => {
          const entry = pendingCallsByIndex.get(stepIndex);
          if (!entry) return;
          pendingCallsByIndex.delete(stepIndex);
          let finalArgs = entry.parsedArgs;
          if (entry.rawArgs.trim()) {
            try {
              const parsed = JSON.parse(entry.rawArgs);
              if (parsed && typeof parsed === 'object') {
                finalArgs = parsed as Record<string, unknown>;
              }
            } catch {
              // keep initial parsedArgs
            }
          }
          collectedCalls.push({
            id: entry.id,
            name: entry.name,
            arguments: finalArgs,
          });
        };

        for await (const rawEvent of stream) {
          const event = rawEvent as unknown as {
            event_type?: string;
            index?: number;
            interaction?: { id?: string; steps?: unknown[] };
            step?: { type?: string; id?: string; name?: string; arguments?: Record<string, unknown> };
            delta?: {
              type?: string;
              text?: string;
              summary?: string;
              id?: string;
              name?: string;
              arguments?: unknown;
            };
          };

          if (event.event_type === 'interaction.created' || event.event_type === 'interaction.completed') {
            if (event.interaction?.id) streamedId = event.interaction.id;
            if (event.event_type === 'interaction.completed' && Array.isArray(event.interaction?.steps)) {
              completedSteps = event.interaction.steps as typeof completedSteps;
            }
          } else if (event.event_type === 'step.start') {
            const idx = typeof event.index === 'number' ? event.index : -1;
            if (event.step?.type === 'thought') {
              sendEvent({ type: 'stage', stage: 'thinking', label: 'Reasoning & planning steps...' });
            } else if (event.step?.type === 'model_output') {
              sendEvent({ type: 'stage', stage: 'synthesizing', label: 'Streaming live response...' });
            } else if (event.step?.type === 'function_call' && event.step.name) {
              const prettyTool =
                event.step.name === 'buildCodeOrApp'
                  ? 'Designing code architecture...'
                  : event.step.name === 'webSearch'
                    ? 'Preparing live web search...'
                    : `Preparing ${event.step.name}...`;
              sendEvent({ type: 'stage', stage: 'tool_plan', label: prettyTool });
              if (idx >= 0) {
                pendingCallsByIndex.set(idx, {
                  id: event.step.id,
                  name: event.step.name,
                  rawArgs: '',
                  parsedArgs: event.step.arguments ?? {},
                });
              } else {
                collectedCalls.push({
                  id: event.step.id,
                  name: event.step.name,
                  arguments: event.step.arguments ?? {},
                });
              }
            }
          } else if (event.event_type === 'step.delta' && event.delta) {
            const delta = event.delta;
            const idx = typeof event.index === 'number' ? event.index : -1;
            if ((delta.type === 'thought' || delta.type === 'thought_summary') && (delta.text || delta.summary)) {
              const t = delta.text || delta.summary || '';
              sendEvent({ type: 'stage', stage: 'thinking', label: 'Reasoning through solution...' });
              sendEvent({ type: 'thought_delta', text: t });
            } else if (delta.type === 'text' && delta.text) {
              streamedText += delta.text;
              sendEvent({ type: 'text_delta', text: delta.text });
            } else if (delta.type === 'arguments_delta' && idx >= 0) {
              const entry = pendingCallsByIndex.get(idx);
              if (entry) {
                if (typeof delta.arguments === 'string') {
                  entry.rawArgs += delta.arguments;
                } else if (delta.arguments && typeof delta.arguments === 'object') {
                  entry.parsedArgs = { ...entry.parsedArgs, ...(delta.arguments as Record<string, unknown>) };
                }
              }
            } else if (delta.type === 'function_call' && delta.name) {
              collectedCalls.push({
                id: delta.id,
                name: delta.name,
                arguments:
                  delta.arguments && typeof delta.arguments === 'object'
                    ? (delta.arguments as Record<string, unknown>)
                    : {},
              });
            }
          } else if (event.event_type === 'step.stop') {
            if (typeof event.index === 'number') {
              flushPendingCall(event.index);
            }
            if (event.step?.type === 'function_call' && event.step.name) {
              collectedCalls.push({
                id: event.step.id,
                name: event.step.name,
                arguments: event.step.arguments ?? {},
              });
            }
          }
        }

        for (const leftoverIdx of Array.from(pendingCallsByIndex.keys())) {
          flushPendingCall(leftoverIdx);
        }

        const stepCalls = completedSteps
          .filter((s) => s.type === 'function_call' && s.name)
          .map((s) => ({
            id: s.id,
            name: String(s.name),
            arguments: s.arguments ?? {},
          }));

        const finalCalls = stepCalls.length > 0 ? stepCalls : collectedCalls;
        return { streamedText, streamedId, functionCalls: finalCalls };
      };

      let activeModelUsed = preferredModel;
      let turn1;
      try {
        turn1 = await streamTurn(preferredModel);
      } catch (err) {
        const { status } = extractApiError(err);
        if (preferredModel === 'gemini-helium' && (status === 429 || status === 503)) {
          geminiHeliumCooldownUntil = Date.now() + 10 * 60 * 1000;
          activeModelUsed = 'gemini-3.5-flash-lite';
          turn1 = await streamTurn('gemini-3.5-flash-lite');
        } else {
          throw err;
        }
      }

      const toolExecutions: Array<{
        name: string;
        args: Record<string, unknown>;
        result: string;
        scriptDraft?: unknown;
        codeArtifact?: unknown;
        audioArtifact?: unknown;
        imageArtifact?: unknown;
        citations?: Array<{ url: string; title?: string }>;
        workflowTriggered?: string;
      }> = [];

      let finalText = turn1.streamedText;
      let finalInteractionId = turn1.streamedId;

      if (turn1.functionCalls.length > 0) {
        const toolResultsForSynth = await Promise.all(
          turn1.functionCalls.map(async (call, idx) => {
            const args = call.arguments ?? {};
            const stageLabel =
              call.name === 'webSearch'
                ? `Searching live web for "${String(args.query || effectivePrompt)}"...`
                : call.name === 'buildCodeOrApp'
                  ? 'Writing complete runnable code & game logic...'
                  : call.name === 'generateImage'
                    ? 'Rendering photorealistic photograph...'
                    : call.name === 'createMusicOrSong'
                      ? 'Composing music & synthesizing studio audio...'
                      : call.name === 'createCustomVoiceSpeech'
                        ? 'Synthesizing custom character voice audio...'
                        : call.name === 'checkSystemHealth'
                          ? 'Inspecting AEGIS runtime & paired devices...'
                          : call.name === 'prepareSafeScript'
                            ? 'Drafting and safety-auditing script...'
                            : call.name === 'pcControl'
                              ? 'Dispatching PC control & visual overlay...'
                              : call.name === 'islandControl'
                                ? 'Updating Dynamic Island & overlay...'
                                : `Executing ${call.name}...`;

            sendEvent({ type: 'stage', stage: 'tool_call', label: stageLabel });
            sendEvent({ type: 'tool_start', name: call.name, args });

            let output: Record<string, unknown> = { status: 'ok' };
            let scriptDraft: unknown;
            let codeArtifact: unknown;
            let audioArtifact: unknown;
            let imageArtifact: unknown;
            let citations: Array<{ url: string; title?: string }> | undefined;
            let workflowTriggered: string | undefined;

            try {
              if (call.name === 'webSearch') {
                const searchRes = await executeWebSearch(String(args.query || effectivePrompt), languageName);
                citations = searchRes.citations;
                output = searchRes;
              } else if (call.name === 'buildCodeOrApp') {
                const buildRes = await executeBuildCodeOrApp(
                  String(args.prompt || effectivePrompt),
                  String(args.targetLanguage || 'auto'),
                  String(args.targetPlatform || 'cross-platform'),
                  multimodal.referenceParts,
                  String(skillsInstruction || '')
                );
                codeArtifact = buildRes.codeArtifact;
                output = {
                  status: buildRes.status,
                  title: buildRes.codeArtifact.title,
                  filename: buildRes.codeArtifact.filename,
                  language: buildRes.codeArtifact.language,
                  explanation: buildRes.codeArtifact.explanation,
                  runInstructions: buildRes.codeArtifact.runInstructions,
                  spokenSummary: buildRes.spokenSummary,
                };
              } else if (call.name === 'checkSystemHealth') {
                output = executeCheckSystemHealth(String(roomId));
              } else if (call.name === 'controlDevice') {
                const targetPlatform = String(args.targetPlatform || 'all') as DevicePlatform | 'all';
                const normalized = await normalizeDeviceCommandAsync(
                  String(args.action || 'status'),
                  String(args.parameter || '')
                );
                args.action = normalized.action;
                args.parameter = normalized.parameter;
                args.targetPlatform = targetPlatform;
                const dispatched = deviceHub.dispatchCommand(
                  String(roomId),
                  targetPlatform,
                  normalized.action,
                  normalized.parameter,
                  String(personaId)
                );
                output = {
                  status: 'dispatched',
                  action: normalized.action,
                  parameter: normalized.parameter,
                  targetPlatform,
                  ...dispatched,
                };
              } else if (call.name === 'triggerWorkflow') {
                const workflowName = String(args.workflowName || '');
                workflowTriggered = workflowName;
                const dispatched = deviceHub.dispatchCommand(
                  String(roomId),
                  'all',
                  'run_workflow',
                  workflowName,
                  String(personaId)
                );
                output = { status: 'triggered', workflowName, ...dispatched };
              } else if (call.name === 'prepareSafeScript') {
                const code = String(args.code || '');
                const audit = auditLocalScript(code);
                scriptDraft = {
                  id: `scr_${Date.now()}_${idx}`,
                  title: String(args.title || 'Generated Script'),
                  platform: String(args.platform || 'macos'),
                  shell: String(args.shell || 'bash'),
                  code,
                  riskLevel: audit.riskLevel,
                  findings: audit.findings,
                };
                output = { status: 'audited', audit };
              } else if (call.name === 'createMusicOrSong') {
                const musicRes = await executeCreateMusicOrSong({
                  prompt: String(args.prompt || effectivePrompt),
                  mode: (args.mode as 'song' | 'music' | 'loop') || 'song',
                  genre: args.genre ? String(args.genre) : undefined,
                  lyricsHint: args.lyricsHint ? String(args.lyricsHint) : undefined,
                  personaId: String(personaId),
                  skillsInstruction: String(skillsInstruction || ''),
                });
                audioArtifact = musicRes.audioArtifact;
                output = {
                  status: musicRes.status,
                  title: musicRes.audioArtifact.title,
                  kind: musicRes.audioArtifact.kind,
                  genre: musicRes.audioArtifact.genre,
                  lyrics: musicRes.audioArtifact.lyrics,
                  spokenSummary: musicRes.spokenSummary,
                };
              } else if (call.name === 'createCustomVoiceSpeech') {
                const voiceRes = await executeCreateCustomVoiceSpeech({
                  text: String(args.text || effectivePrompt),
                  voiceStylePrompt: args.voiceStylePrompt ? String(args.voiceStylePrompt) : undefined,
                  baseVoice: args.baseVoice ? String(args.baseVoice) : undefined,
                  title: args.title ? String(args.title) : undefined,
                  personaId: String(personaId),
                  skillsInstruction: String(skillsInstruction || ''),
                });
                audioArtifact = voiceRes.audioArtifact;
                output = {
                  status: voiceRes.status,
                  title: voiceRes.audioArtifact.title,
                  voiceProfile: voiceRes.audioArtifact.voiceProfile,
                  spokenSummary: voiceRes.spokenSummary,
                };
              } else if (call.name === 'generateImage') {
                const refImagePart = multimodal.referenceParts.find(
                  (p): p is { type: 'image'; data: string; mime_type: string } => p.type === 'image'
                );
                const imgRes = await executeGeneratePhotorealImage({
                  mode: refImagePart ? 'img2img' : 'text2img',
                  prompt: String(args.prompt || effectivePrompt),
                  aspectRatio: args.aspectRatio ? String(args.aspectRatio) : '1:1',
                  stylePreset: args.stylePreset ? String(args.stylePreset) : 'None',
                  skillsInstruction: String(skillsInstruction || ''),
                  ...(refImagePart
                    ? {
                        sourceImageBase64: refImagePart.data,
                        sourceImageMimeType: refImagePart.mime_type,
                      }
                    : {}),
                });
                imageArtifact = imgRes.imageArtifact;
                output = {
                  status: imgRes.status,
                  modelUsed: imgRes.modelUsed,
                  effectivePrompt: imgRes.effectivePrompt,
                  spokenSummary: imgRes.spokenSummary,
                };
              } else if (call.name === 'writeAndEditApp') {
                const writeRes = await executeWriteAndEditApp({
                  text: args.text ? String(args.text) : undefined,
                  task: String(args.task || effectivePrompt),
                  app: args.app ? String(args.app) : 'notepad',
                  mode: (args.mode as 'write' | 'edit_replace' | 'type_in_chat') || 'write',
                  language: args.language ? String(args.language) : 'plaintext',
                  title: args.title ? String(args.title) : undefined,
                  submit: Boolean(args.submit),
                  targetPlatform: args.targetPlatform ? String(args.targetPlatform) : 'windows',
                  roomId: String(roomId),
                  personaId: String(personaId),
                  referenceParts: multimodal.referenceParts,
                  skillsInstruction: String(skillsInstruction || ''),
                });
                codeArtifact = writeRes.codeArtifact;
                args.action = writeRes.deviceCommand.action;
                args.parameter = writeRes.deviceCommand.parameter;
                args.targetPlatform = writeRes.deviceCommand.targetPlatform;
                output = {
                  status: writeRes.status,
                  targetApp: writeRes.targetApp,
                  mode: writeRes.mode,
                  title: writeRes.codeArtifact.title,
                  spokenSummary: writeRes.spokenSummary,
                };
              } else if (call.name === 'pcControl') {
                output = buildPcControlToolOutput(args);
              } else if (call.name === 'islandControl') {
                output = buildIslandControlToolOutput(args);
              }
            } catch (toolErr) {
              const parsedErr = extractApiError(toolErr);
              output = { status: 'error', error: parsedErr.message };
            }

            const execEntry = {
              name: call.name,
              args,
              result: JSON.stringify(output),
              scriptDraft,
              codeArtifact,
              audioArtifact,
              imageArtifact,
              citations,
              workflowTriggered,
            };
            toolExecutions.push(execEntry);
            sendEvent({ type: 'tool_result', execution: execEntry });
            return { name: call.name, result: JSON.stringify(output) };
          })
        );

        sendEvent({ type: 'stage', stage: 'synthesizing', label: 'Streaming final response...' });

        const synthModel = activeModelUsed === 'gemini-helium' && Date.now() > geminiHeliumCooldownUntil
          ? 'gemini-helium'
          : 'gemini-3.5-flash-lite';

        const runSynthStream = async (modelName: string) => {
          const synthStream = await ai.interactions.create({
            model: modelName,
            input: `User request: "${effectivePrompt}"\n\nExecuted tool results:\n${toolResultsForSynth
              .map((r) => `[${r.name}]: ${r.result}`)
              .join('\n')}\n\nProvide a clear, accurate, concise final response in ${languageName} summarizing what was found or built.`,
            system_instruction: skillsInstruction.trim()
              ? `${personaSystemInstruction}\n\n${skillsInstruction.trim()}`
              : personaSystemInstruction,
            generation_config: { thinking_level: 'minimal' },
            store: false,
            stream: true,
          });

          finalText = '';
          for await (const ev of synthStream) {
            if (ev.event_type === 'interaction.completed' && ev.interaction?.id) {
              finalInteractionId = ev.interaction.id;
            } else if (ev.event_type === 'step.delta' && ev.delta?.type === 'text' && ev.delta.text) {
              finalText += ev.delta.text;
              sendEvent({ type: 'text_delta', text: ev.delta.text });
            }
          }
        };

        try {
          await runSynthStream(synthModel);
        } catch (synthErr) {
          const { status } = extractApiError(synthErr);
          if (synthModel === 'gemini-helium' && (status === 429 || status === 503)) {
            geminiHeliumCooldownUntil = Date.now() + 10 * 60 * 1000;
            await runSynthStream('gemini-3.5-flash-lite');
          } else {
            throw synthErr;
          }
        }
      }

      const allCitations = [...multimodal.citations, ...toolExecutions.flatMap((t) => t.citations ?? [])];
      const allCodeArtifacts = toolExecutions
        .map((t) => t.codeArtifact)
        .filter((c): c is NonNullable<typeof c> => Boolean(c));
      const allAudioArtifacts = toolExecutions
        .map((t) => t.audioArtifact)
        .filter((a): a is NonNullable<typeof a> => Boolean(a));
      const allImageArtifacts = toolExecutions
        .map((t) => t.imageArtifact)
        .filter((img): img is NonNullable<typeof img> => Boolean(img));

      sendEvent({ type: 'stage', stage: 'done', label: 'Completed' });
      sendEvent({
        type: 'complete',
        text: finalText.trim() || 'Command completed.',
        interactionId: finalInteractionId,
        toolExecutions,
        citations: allCitations,
        codeArtifacts: allCodeArtifacts,
        audioArtifacts: allAudioArtifacts,
        imageArtifacts: allImageArtifacts,
      });
      res.end();
    } catch (err) {
      const parsed = extractApiError(err);
      sendEvent({ type: 'error', message: parsed.message });
      res.end();
    }
  });

  // Safe Server Syntax, TypeScript Transpilation & Safety Audit Check (no untrusted execution on server)
  app.post('/api/code/check', async (req, res) => {
    try {
      const { code = '', language = 'html' } = req.body ?? {};
      const source = String(code);
      const lang = String(language).toLowerCase().trim();
      const audit = auditLocalScript(source);
      const diagnostics: Array<{ severity: 'error' | 'warning' | 'info'; message: string; line?: number }> = [];

      for (const finding of audit.findings) {
        if (audit.riskLevel === 'blocked') {
          diagnostics.push({ severity: 'error', message: finding });
        } else if (audit.riskLevel === 'elevated') {
          diagnostics.push({ severity: 'warning', message: finding });
        }
      }

      if (!source.trim()) {
        res.json({
          ok: false,
          runnerType: 'static-audit',
          diagnostics: [{ severity: 'error', message: 'Code editor is empty.' }],
          riskLevel: audit.riskLevel,
          findings: audit.findings,
        });
        return;
      }

      if (lang === 'javascript' || lang === 'js') {
        try {
          new vm.Script(source);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const lineMatch = String(err instanceof Error ? err.stack : '').match(/evalmachine\.<anonymous>:(\d+)/);
          diagnostics.push({
            severity: 'error',
            message: msg,
            line: lineMatch ? Number(lineMatch[1]) : undefined,
          });
        }
        res.json({
          ok: !diagnostics.some((d) => d.severity === 'error'),
          runnerType: 'iframe-js',
          runnableJs: source,
          diagnostics,
          riskLevel: audit.riskLevel,
          findings: audit.findings,
        });
        return;
      }

      if (lang === 'typescript' || lang === 'ts' || lang === 'tsx') {
        let runnableJs = source;
        try {
          const { transform } = await import('esbuild');
          const cleaned = source
            .replace(/\bimport\s+(?:[\w*{}\s,]+)\s+from\s+['"][^'"]+['"];?/g, '')
            .replace(/\bexport\s+default\s+/g, '')
            .replace(/\bexport\s+(?=(const|let|var|function|class|type|interface|enum)\b)/g, '');
          const transpiled = await transform(cleaned, {
            loader: 'tsx',
            jsx: 'transform',
            target: 'es2022',
          });
          runnableJs = transpiled.code;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const locMatch = message.match(/:(\d+):\d+:/);
          diagnostics.push({
            severity: 'error',
            message,
            line: locMatch ? Number(locMatch[1]) : undefined,
          });
          runnableJs = source
            .replace(/:\s*[A-Za-z0-9_<>\[\]|&\s]+(?=[=;,)\n])/g, '')
            .replace(/\binterface\s+\w+\s*\{[\s\S]*?\}/g, '');
        }
        try {
          new vm.Script(runnableJs);
        } catch (err) {
          if (!diagnostics.some((d) => d.severity === 'error')) {
            diagnostics.push({ severity: 'error', message: err instanceof Error ? err.message : String(err) });
          }
        }
        res.json({
          ok: !diagnostics.some((d) => d.severity === 'error'),
          runnerType: 'iframe-js',
          runnableJs,
          diagnostics,
          riskLevel: audit.riskLevel,
          findings: audit.findings,
        });
        return;
      }

      if (lang === 'html' || lang === 'htm') {
        const scriptMatches = [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
        for (const m of scriptMatches) {
          const attrs = m[1] || '';
          const body = m[2] || '';
          if (/\bsrc\s*=/.test(attrs) || !body.trim()) continue;
          if (!/\bimport\s+/.test(body)) {
            try {
              new vm.Script(body);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              const lineMatch = String(err instanceof Error ? err.stack : '').match(/evalmachine\.<anonymous>:(\d+)/);
              diagnostics.push({
                severity: 'error',
                message: `Inline <script> error: ${msg}`,
                line: lineMatch ? Number(lineMatch[1]) : undefined,
              });
            }
          }
        }
        res.json({
          ok: !diagnostics.some((d) => d.severity === 'error'),
          runnerType: 'iframe-html',
          diagnostics,
          riskLevel: audit.riskLevel,
          findings: audit.findings,
        });
        return;
      }

      if (lang === 'python' || lang === 'py') {
        res.json({
          ok: !diagnostics.some((d) => d.severity === 'error'),
          runnerType: 'pyodide',
          diagnostics,
          riskLevel: audit.riskLevel,
          findings: audit.findings,
        });
        return;
      }

      if (lang === 'css' || lang === 'scss') {
        if (!source.includes('{') || !source.includes('}')) {
          diagnostics.push({ severity: 'warning', message: 'CSS contains no selector blocks ({ ... }).' });
        }
        res.json({
          ok: !diagnostics.some((d) => d.severity === 'error'),
          runnerType: 'iframe-css',
          diagnostics,
          riskLevel: audit.riskLevel,
          findings: audit.findings,
        });
        return;
      }

      if (lang === 'react' || lang === 'jsx') {
        let runnableJs = source;
        try {
          const { transform } = await import('esbuild');
          const cleaned = source
            .replace(/\bimport\s+(?:[\w*{}\s,]+)\s+from\s+['"][^'"]+['"];?/g, '')
            .replace(/\bexport\s+default\s+/g, '')
            .replace(/\bexport\s+(?=(const|let|var|function|class|type|interface|enum)\b)/g, '');
          const transpiled = await transform(cleaned, {
            loader: 'tsx',
            jsx: 'transform',
            target: 'es2022',
          });
          runnableJs = transpiled.code;
          new vm.Script(runnableJs);
        } catch (err) {
          const message = err instanceof Error ? err.message : 'JSX transpile failed.';
          const locMatch = message.match(/:(\d+):\d+:/);
          diagnostics.push({
            severity: 'error',
            message,
            line: locMatch ? Number(locMatch[1]) : undefined,
          });
        }
        res.json({
          ok: !diagnostics.some((d) => d.severity === 'error'),
          runnerType: 'iframe-react',
          runnableJs,
          diagnostics,
          riskLevel: audit.riskLevel,
          findings: audit.findings,
        });
        return;
      }

      if (lang === 'svg') {
        if (!/<svg\b/i.test(source)) {
          diagnostics.push({ severity: 'error', message: 'SVG markup should include an <svg> root element.' });
        }
        res.json({
          ok: !diagnostics.some((d) => d.severity === 'error'),
          runnerType: 'iframe-svg',
          diagnostics,
          riskLevel: audit.riskLevel,
          findings: audit.findings,
        });
        return;
      }

      if (lang === 'json') {
        try {
          JSON.parse(source);
        } catch (err) {
          diagnostics.push({
            severity: 'error',
            message: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
        res.json({
          ok: !diagnostics.some((d) => d.severity === 'error'),
          runnerType: 'iframe-json',
          diagnostics,
          riskLevel: audit.riskLevel,
          findings: audit.findings,
        });
        return;
      }

      if (lang === 'markdown' || lang === 'md') {
        res.json({
          ok: true,
          runnerType: 'iframe-markdown',
          diagnostics,
          riskLevel: audit.riskLevel,
          findings: audit.findings,
        });
        return;
      }

      res.json({
        ok: audit.allowedToRun && !diagnostics.some((d) => d.severity === 'error'),
        runnerType: 'static-audit',
        diagnostics,
        riskLevel: audit.riskLevel,
        findings: audit.findings,
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // Safe Keyless AI Dry-Run Simulator for compiled/SQL/shell languages (C, C++, Java, Go, Rust, SQL, PHP, Ruby, Bash, PowerShell)
  app.post('/api/code/simulate', async (req, res) => {
    try {
      const { code = '', language = 'sql', filename = 'script.sql', skillsInstruction = '' } = req.body ?? {};
      if (!String(code).trim()) {
        res.status(400).json({ error: 'Code is required to simulate execution.' });
        return;
      }
      const simSys =
        'You are a compiler & runtime execution simulator. Trace this code step-by-step without executing anything unsafely on host OS. Report: 1) Compilation/Syntax Status (pass or list exact errors with line numbers), 2) Simulated Program Output (console/stdout/query result table), and 3) Any runtime edge cases found. Return JSON with fields: compiledOk (boolean), diagnostics (array of short strings), simulatedOutput (string), summary (1 sentence).';
      const simReq = (modelName: string) =>
        ai.interactions.create({
          model: modelName,
          input: `Language: ${language} (${filename})\n\nCode:\n\`\`\`${language}\n${String(code).slice(0, 18000)}\n\`\`\``,
          system_instruction: String(skillsInstruction || '').trim()
            ? `${simSys}\n\n${String(skillsInstruction).trim()}`
            : simSys,
          generation_config: { thinking_level: 'minimal' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                compiledOk: { type: 'boolean' },
                diagnostics: { type: 'array', items: { type: 'string' } },
                simulatedOutput: { type: 'string' },
                summary: { type: 'string' },
              },
              required: ['compiledOk', 'diagnostics', 'simulatedOutput', 'summary'],
            },
          },
        });
      const { result } = await runWithFreeModelFallback(simReq);
      const raw = (result.output_text || getFullInteractionText(result) || '{}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/, '')
        .trim();
      const parsed = JSON.parse(raw) as {
        compiledOk?: boolean;
        diagnostics?: string[];
        simulatedOutput?: string;
        summary?: string;
      };
      res.json({
        compiledOk: parsed.compiledOk !== false,
        diagnostics: Array.isArray(parsed.diagnostics) ? parsed.diagnostics.map(String) : [],
        simulatedOutput: String(parsed.simulatedOutput || ''),
        summary: String(parsed.summary || 'Dry-run simulation complete.'),
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // Keyless Live Audio Channel Media/Link Perception Endpoint (Images, Video visuals+sound, Audio/Music/Voice, Files, Links)
  app.post('/api/live/ingest', async (req, res) => {
    try {
      const { attachments = [], text = '' } = req.body ?? {};
      const rawText = String(text || '').trim();
      const promptUrls = extractUrlsFromText(rawText);
      const rawAttachments = Array.isArray(attachments) ? (attachments as RawAttachmentInput[]) : [];

      if (rawAttachments.length === 0 && promptUrls.length === 0) {
        res.status(400).json({ error: 'Attach at least one file, media item, or website link.' });
        return;
      }

      const ingested = await inspectMediaBatchForLive({
        attachments: rawAttachments,
        promptUrls,
        ai,
        audioAi,
        runWithFreeModelFallback,
        getFullInteractionText,
      });

      res.json(ingested);
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // AI Live Code Edit, Test & Auto-Fix Endpoint (all languages, zero user API key)
  app.post('/api/code/fix', async (req, res) => {
    try {
      const {
        code = '',
        language = 'html',
        filename = 'index.html',
        errorLog = '',
        consoleOutput = '',
        goal = 'Fix any errors, bugs, edge cases, and ensure smooth execution',
        skillsInstruction = '',
      } = req.body ?? {};

      if (!String(code).trim()) {
        res.status(400).json({ error: 'Code is required to edit, test, or fix.' });
        return;
      }

      const fixSys =
        'You are a senior polyglot debugging, editing, and QA software engineer across all languages (HTML, CSS, JS, TS, React, Python, SVG, JSON, Markdown, SQL, C, C++, Java, Go, Rust, PHP, Ruby, Bash, PowerShell, etc.). Apply the user edit request and/or fix all syntax, logic, DOM, or runtime bugs completely. Return valid JSON with: fixedCode (complete runnable replacement code, never truncated), summary (1 concise sentence explaining what changed/fixed), changes (array of short bullet strings), and testNotes (concise verification summary).';

      const buildFixReq = (modelName: string) =>
        ai.interactions.create({
          model: modelName,
          input: [
            `File: ${filename} (${language})`,
            `Requested Action / Edit / Fix Goal: ${goal}`,
            errorLog ? `Captured Error / Test Failures:\n${errorLog}` : 'No syntax error reported yet — apply the requested edit/upgrade and verify bug-free execution.',
            consoleOutput ? `Recent Console Output:\n${consoleOutput}` : '',
            `Current Code:\n\`\`\`${language}\n${code}\n\`\`\``,
          ]
            .filter(Boolean)
            .join('\n\n'),
          system_instruction: String(skillsInstruction || '').trim()
            ? `${fixSys}\n\n${String(skillsInstruction).trim()}`
            : fixSys,
          generation_config: { thinking_level: modelName === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                fixedCode: { type: 'string' },
                summary: { type: 'string' },
                changes: { type: 'array', items: { type: 'string' } },
                testNotes: { type: 'string' },
              },
              required: ['fixedCode', 'summary', 'changes', 'testNotes'],
            },
          },
        });

      const { result: interaction } = await runWithFreeModelFallback(buildFixReq);
      const raw = (interaction.output_text || getFullInteractionText(interaction) || '{}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/, '')
        .trim();

      const parsed = JSON.parse(raw) as {
        fixedCode?: string;
        summary?: string;
        changes?: string[];
        testNotes?: string;
      };

      res.json({
        fixedCode: String(parsed.fixedCode || code),
        summary: String(parsed.summary || 'Verified and improved code.'),
        changes: Array.isArray(parsed.changes) ? parsed.changes.map(String) : [],
        testNotes: String(parsed.testNotes || 'Ready to re-run.'),
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // Persona Text-to-Speech using gemini-3.8-flash-tts -> gemini-3.8-flash-lite-tts -> gemini-4-live PCM-to-WAV fallback
  app.post('/api/tts', async (req, res) => {
    try {
      const {
        text,
        voice = 'en-gb-training-1',
        style = 'Composed British RP butler AI',
        language = 'en-GB',
      } = req.body ?? {};
      if (!text || typeof text !== 'string') {
        res.status(400).json({ error: 'Text is required for speech synthesis.' });
        return;
      }

      const cleanText = text
        .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/[*_`~>|]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1500);

      const finalText = cleanText || text.slice(0, 1500);

      const createTts = (ttsModel: string) =>
        audioAi.interactions.create({
          model: ttsModel,
          input: [
            {
              type: 'text',
              text: finalText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style,
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language,
                voice,
              },
            ],
          },
          store: false,
        });

      let audioBase64 = '';
      let mimeType = 'audio/wav';

      try {
        const interaction = await runWithRetry(() => createTts('gemini-3.8-flash-tts'), 1);
        audioBase64 = interaction.output_audio?.data || '';
        mimeType = interaction.output_audio?.mime_type || 'audio/wav';
      } catch (err1) {
        const { status: st1 } = extractApiError(err1);
        if (st1 === 429 || st1 === 503 || st1 === 404) {
          try {
            const interaction2 = await runWithRetry(() => createTts('gemini-3.8-flash-lite-tts'), 1);
            audioBase64 = interaction2.output_audio?.data || '';
            mimeType = interaction2.output_audio?.mime_type || 'audio/wav';
          } catch {
            audioBase64 = await synthesizeViaLiveFallback(finalText, voice, style, language);
          }
        } else {
          throw err1;
        }
      }

      if (!audioBase64) {
        audioBase64 = await synthesizeViaLiveFallback(finalText, voice, style, language);
      }

      res.json({
        audioBase64,
        mimeType,
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  app.get('/api/translate-voices', (_req, res) => {
    res.json({ voices: REAL_VOICE_ROSTER });
  });

  // Text-to-Speech Translation across all 7,170 languages + Auto Multi-Character Voice Casting (2-7+ characters) + Downloadable WAV
  app.post('/api/translate-tts', async (req, res) => {
    try {
      const {
        text = '',
        sourceName = 'Auto-Detect',
        targetName = 'Spanish',
        targetCode = 'es',
        voice = '',
        voiceOverrides = {},
        file,
      } = req.body ?? {};

      let cleanInput = String(text || '').trim();

      // Optional uploaded dialogue script/document/image/audio extraction (supports chunked uploadId up to 200MB, no user API key needed)
      if (!cleanInput && (file?.uploadId || file?.dataBase64) && file?.mimeType) {
        const fileName = String(file.name || 'uploaded-script');
        const resolved = await resolveAttachmentBinary(
          file as RawAttachmentInput,
          fileName,
          normalizeMediaMime(String(file.mimeType), fileName)
        );
        if (resolved.byteLength > MAX_UPLOAD_BYTES) {
          res.status(400).json({ error: 'Uploaded file must be 200 MB or smaller.' });
          return;
        }
        const mime = resolved.mimeType;
        if (mime.startsWith('audio/') || mime.startsWith('video/')) {
          let audioB64 = '';
          let audioMime = mime;
          if (mime.startsWith('video/')) {
            const extracted = resolved.filePath
              ? await extractVideoKeyframesAndAudioFromPath(resolved.filePath)
              : await extractVideoKeyframesAndAudio(resolved.buffer ?? Buffer.alloc(0), fileName);
            if (extracted.audioMp3Base64) {
              audioB64 = extracted.audioMp3Base64;
              audioMime = 'audio/mpeg';
            }
          } else {
            const rawBuf = resolved.buffer ?? (resolved.filePath ? await fs.readFile(resolved.filePath) : Buffer.alloc(0));
            if (mime !== 'audio/mpeg' && mime !== 'audio/wav' || rawBuf.length > 8 * 1024 * 1024) {
              const norm = resolved.filePath
                ? await normalizeAudioPathToMp3(resolved.filePath)
                : await normalizeAudioToMp3(rawBuf, fileName);
              if (norm) {
                audioB64 = norm.dataBase64;
                audioMime = norm.mimeType;
              }
            }
            if (!audioB64) {
              audioB64 = rawBuf.toString('base64');
            }
          }

          if (audioB64) {
            const transAudio = await runWithRetry(
              () =>
                audioAi.interactions.create({
                  model: 'gemini-3.5-transcribe',
                  input: [
                    { type: 'audio', data: audioB64, mime_type: audioMime },
                    {
                      type: 'text',
                      text: 'Transcribe every spoken line in order, labeling speakers clearly (for example: Girl:, Man:, Grandpa:, Child:, Teen:) whenever multiple people speak.',
                    },
                  ],
                  store: false,
                }),
              1
            );
            cleanInput = (transAudio.output_text || getFullInteractionText(transAudio) || '').trim();
          }
        } else {
          const rawBuf = resolved.buffer ?? (resolved.filePath ? await fs.readFile(resolved.filePath) : Buffer.alloc(0));
          const inputParts: Array<Record<string, unknown>> = [];
          if (mime.startsWith('image/')) {
            if (rawBuf.length > 12 * 1024 * 1024) {
              const up = await ai.files.upload({
                file: new Blob([new Uint8Array(rawBuf)], { type: mime }),
                config: { mimeType: mime, displayName: fileName },
              });
              inputParts.push({ type: 'image', uri: up.uri!, mime_type: mime });
            } else {
              inputParts.push({ type: 'image', data: rawBuf.toString('base64'), mime_type: mime });
            }
          } else {
            if (rawBuf.length > 12 * 1024 * 1024) {
              const up = await ai.files.upload({
                file: new Blob([new Uint8Array(rawBuf)], { type: mime }),
                config: { mimeType: mime, displayName: fileName },
              });
              inputParts.push({ type: 'document', uri: up.uri!, mime_type: mime });
            } else {
              inputParts.push({ type: 'document', data: rawBuf.toString('base64'), mime_type: mime });
            }
          }
          inputParts.push({
            type: 'text',
            text: `Extract ALL text and dialogue lines verbatim from "${fileName}". Preserve speaker names, character age/gender hints (e.g. girl, man, old man, child, teenager), and line breaks cleanly with zero extra commentary.`,
          });
          const { result: docExtract } = await runWithFreeModelFallback((modelName) =>
            ai.interactions.create({
              model: modelName,
              input: inputParts as never,
              generation_config: { thinking_level: 'minimal' },
              store: false,
            })
          );
          cleanInput = (docExtract.output_text || getFullInteractionText(docExtract) || '').trim();
        }
      }

      if (!cleanInput) {
        res.status(400).json({ error: 'Enter text or upload a dialogue file to translate and speak.' });
        return;
      }

      // Step 1: Analyze character count (1, 2, 3, 4, 5, 6, 7+ speakers), age/gender archetypes, and translate each line
      const analyzeReq = (modelName: string) =>
        ai.interactions.create({
          model: modelName,
          input: `Analyze and translate this text/dialogue from ${sourceName} into ${targetName}:\n\n${cleanInput.slice(0, 12000)}`,
          system_instruction:
            'You are an expert dialogue director, character casting analyst, and precision translator across all 7,170 living languages. ' +
            'Inspect the text carefully to see if it contains a multi-character dialogue or conversation (2, 3, 4, 5, 6, 7+ speakers, quoted turns, or named script lines). ' +
            '1) Set isDialogue=true if there are 2 or more speakers/characters, otherwise false. ' +
            '2) List EVERY distinct character in characters[] with exact consistent speaker name, gender ("female", "male", or "neutral" — infer accurately from names like Priya/Maya/Sarah/Mom/Sister/Grandma/Girl vs Rahul/John/Dad/Brother/Grandpa/Boy and dialogue context!), ageGroup ("child", "teenager", "young_adult", "adult", or "elderly"), and a short roleHint (e.g. "10-year-old girl", "75-year-old grandfather", "teenage boy", "adult mother"). Never assign female to men or male to girls. ' +
            '3) Output lines[] in exact spoken sequence: each item has speaker (must match characters[].name), originalText (without leading speaker label), translatedText (natural spoken line in target language WITHOUT leading speaker name or brackets), and emotion (e.g. "warmly", "excited", "curious", "gentle", "firm"). ' +
            '4) Also set translatedText as the full clean translated script (with "Speaker: line" per turn if dialogue, or plain paragraph if single speaker) and detectedSource (name of detected source language).',
          generation_config: { thinking_level: 'minimal' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                detectedSource: { type: 'string' },
                isDialogue: { type: 'boolean' },
                translatedText: { type: 'string' },
                characters: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      gender: { type: 'string', enum: ['female', 'male', 'neutral'] },
                      ageGroup: { type: 'string', enum: ['child', 'teenager', 'young_adult', 'adult', 'elderly'] },
                      roleHint: { type: 'string' },
                    },
                    required: ['name', 'gender', 'ageGroup', 'roleHint'],
                  },
                },
                lines: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      speaker: { type: 'string' },
                      originalText: { type: 'string' },
                      translatedText: { type: 'string' },
                      emotion: { type: 'string' },
                    },
                    required: ['speaker', 'originalText', 'translatedText', 'emotion'],
                  },
                },
              },
              required: ['detectedSource', 'isDialogue', 'translatedText', 'characters', 'lines'],
            },
          },
        });

      const { result: analyzeInteraction } = await runWithFreeModelFallback(analyzeReq);
      const rawJson = (analyzeInteraction.output_text || getFullInteractionText(analyzeInteraction) || '{}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/, '')
        .trim();

      interface RawCharacter {
        name: string;
        gender: CharacterGender;
        ageGroup: CharacterAgeGroup;
        roleHint: string;
      }
      interface RawLine {
        speaker: string;
        originalText: string;
        translatedText: string;
        emotion: string;
      }

      let detectedSource = sourceName;
      let isDialogue = false;
      let translatedText = cleanInput;
      let rawCharacters: RawCharacter[] = [];
      let rawLines: RawLine[] = [];

      try {
        const parsed = JSON.parse(rawJson) as {
          detectedSource?: string;
          isDialogue?: boolean;
          translatedText?: string;
          characters?: RawCharacter[];
          lines?: RawLine[];
        };
        detectedSource = parsed.detectedSource || sourceName;
        isDialogue = Boolean(parsed.isDialogue) || (parsed.characters?.length ?? 0) >= 2;
        translatedText = (parsed.translatedText || '').trim() || cleanInput;
        rawCharacters = Array.isArray(parsed.characters) ? parsed.characters : [];
        rawLines = Array.isArray(parsed.lines) ? parsed.lines : [];
      } catch {
        translatedText = rawJson || cleanInput;
      }

      const overridesMap =
        voiceOverrides && typeof voiceOverrides === 'object' ? (voiceOverrides as Record<string, string>) : {};

      // Ensure any speaker referenced in lines exists in rawCharacters
      for (const line of rawLines) {
        if (!rawCharacters.some((c) => c.name.toLowerCase() === line.speaker.toLowerCase())) {
          rawCharacters.push({
            name: line.speaker || 'Speaker',
            gender: 'neutral',
            ageGroup: 'adult',
            roleHint: 'speaker',
          });
        }
      }

      const resolvedTargetCode = targetCode && targetCode !== 'custom' ? targetCode : 'en-US';

      // Multi-character dialogue path (2, 3, 4, 5, 6, 7+ characters!)
      if (isDialogue && rawCharacters.length >= 2 && rawLines.length >= 2) {
        const usedVoices = new Set<string>();
        const castMap = new Map<
          string,
          {
            name: string;
            gender: CharacterGender;
            ageGroup: CharacterAgeGroup;
            archetype: CharacterArchetype;
            roleHint: string;
            voiceId: string;
            voiceDisplayName: string;
            actingDirection: string;
            lineCount: number;
          }
        >();

        for (const ch of rawCharacters) {
          const override = overridesMap[ch.name] || '';
          const cast = castVoiceForCharacter({
            name: ch.name,
            gender: ch.gender || 'neutral',
            ageGroup: ch.ageGroup || 'adult',
            usedVoices,
            overrideVoiceId: override,
          });
          castMap.set(ch.name.toLowerCase(), {
            name: ch.name,
            gender: ch.gender || 'neutral',
            ageGroup: ch.ageGroup || 'adult',
            archetype: cast.archetype,
            roleHint: ch.roleHint || `${ch.ageGroup} ${ch.gender}`,
            voiceId: cast.voiceId,
            voiceDisplayName: cast.voiceDisplayName,
            actingDirection: cast.actingDirection,
            lineCount: 0,
          });
        }

        const usableLines = rawLines
          .filter((l) => String(l.translatedText || '').trim().length > 0)
          .slice(0, 32);

        usableLines.forEach((l) => {
          const c = castMap.get(l.speaker.toLowerCase());
          if (c) c.lineCount += 1;
        });

        // Synthesize dialogue lines in clean batches of 3 on gemini-4-live (real-person voice acting, zero 429 rate crash)
        const synthesizedLines: Array<{
          index: number;
          speaker: string;
          gender: CharacterGender;
          ageGroup: CharacterAgeGroup;
          voiceId: string;
          voiceDisplayName: string;
          originalText: string;
          translatedText: string;
          emotion: string;
          audioBase64: string;
        }> = new Array(usableLines.length);

        const pcmTurns: Buffer[] = new Array(usableLines.length);

        const BATCH_SIZE = 3;
        for (let start = 0; start < usableLines.length; start += BATCH_SIZE) {
          const batch = usableLines.slice(start, start + BATCH_SIZE);
          await Promise.all(
            batch.map(async (line, offsetIdx) => {
              const idx = start + offsetIdx;
              const charMeta =
                castMap.get(line.speaker.toLowerCase()) || Array.from(castMap.values())[0];
              const styleInstruction = `${charMeta.actingDirection}. Emotion for this line: ${line.emotion || 'natural conversational'}.`;

              let wavB64 = '';
              try {
                wavB64 = await synthesizeViaLiveFallback(
                  line.translatedText,
                  charMeta.voiceId,
                  styleInstruction,
                  targetName
                );
              } catch {
                // Retry once cleanly with the same character voice
                try {
                  wavB64 = await synthesizeViaLiveFallback(
                    line.translatedText,
                    charMeta.voiceId,
                    styleInstruction,
                    targetName
                  );
                } catch {
                  wavB64 = '';
                }
              }

              if (wavB64) {
                const wavBuf = Buffer.from(wavB64, 'base64');
                pcmTurns[idx] = extractPcm24kMono(wavBuf);
              } else {
                pcmTurns[idx] = Buffer.alloc(0);
              }

              synthesizedLines[idx] = {
                index: idx,
                speaker: charMeta.name,
                gender: charMeta.gender,
                ageGroup: charMeta.ageGroup,
                voiceId: charMeta.voiceId,
                voiceDisplayName: charMeta.voiceDisplayName,
                originalText: line.originalText,
                translatedText: line.translatedText,
                emotion: line.emotion || 'natural',
                audioBase64: wavB64,
              };
            })
          );
        }

        const stitchedPcm = stitchPcm24kDialogueTurns(pcmTurns, 280);
        const combinedWavBase64 = stitchedPcm.length > 0 ? wrapPcm24kAsWav(stitchedPcm) : '';
        const formattedScript = usableLines
          .map((l) => `${l.speaker}: ${l.translatedText}`)
          .join('\n');

        const castList = Array.from(castMap.values()).filter((c) => c.lineCount > 0 || castMap.size <= 12);

        res.json({
          isDialogue: true,
          detectedSource,
          extractedInputText: cleanInput,
          translatedText: formattedScript || translatedText,
          characterCount: castList.length,
          characters: castList.map((c) => ({
            name: c.name,
            gender: c.gender,
            ageGroup: c.ageGroup,
            archetype: c.archetype,
            roleHint: c.roleHint,
            voiceId: c.voiceId,
            voiceDisplayName: c.voiceDisplayName,
            lineCount: c.lineCount,
          })),
          lines: synthesizedLines,
          audioBase64: combinedWavBase64,
          mimeType: 'audio/wav',
        });
        return;
      }

      // Single-speaker translation & speech synthesis path
      const singleChar = rawCharacters[0];
      const usedVoices = new Set<string>();
      const singleCast = castVoiceForCharacter({
        name: singleChar?.name || 'Narrator',
        gender: singleChar?.gender || 'neutral',
        ageGroup: singleChar?.ageGroup || 'adult',
        usedVoices,
        overrideVoiceId: voice || overridesMap[singleChar?.name || ''] || '',
      });

      const tts = await synthesizeTtsWavBase64(
        translatedText,
        singleCast.voiceId,
        `${singleCast.actingDirection}. Speak naturally in ${targetName}.`,
        resolvedTargetCode,
        false
      );

      res.json({
        isDialogue: false,
        detectedSource,
        extractedInputText: cleanInput,
        translatedText,
        characterCount: 1,
        characters: [
          {
            name: singleChar?.name || 'Speaker',
            gender: singleChar?.gender || 'neutral',
            ageGroup: singleChar?.ageGroup || 'adult',
            archetype: singleCast.archetype,
            roleHint: singleChar?.roleHint || 'Single speaker',
            voiceId: singleCast.voiceId,
            voiceDisplayName: singleCast.voiceDisplayName,
            lineCount: 1,
          },
        ],
        lines: [
          {
            index: 0,
            speaker: singleChar?.name || 'Speaker',
            gender: singleChar?.gender || 'neutral',
            ageGroup: singleChar?.ageGroup || 'adult',
            voiceId: singleCast.voiceId,
            voiceDisplayName: singleCast.voiceDisplayName,
            originalText: cleanInput,
            translatedText,
            emotion: 'natural',
            audioBase64: tts.audioBase64,
          },
        ],
        audioBase64: tts.audioBase64,
        mimeType: tts.mimeType,
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  // Music & Song Generator (Keyless AEGIS Studio default + optional Lyria 4/3.5/3-Clip)
  app.post('/api/music/generate', async (req, res) => {
    try {
      const {
        prompt = '',
        mode = 'song',
        genre,
        bpm,
        lyricsHint,
        voiceStyle,
        baseVoice,
        engine = 'aegis-free',
        previousInteractionId,
        referenceImageBase64,
        referenceImageMimeType,
        personaId = 'jarvis',
        skillsInstruction = '',
      } = req.body ?? {};

      const result = await executeCreateMusicOrSong({
        prompt: String(prompt),
        mode,
        genre,
        bpm: bpm ? Number(bpm) : undefined,
        lyricsHint,
        voiceStyle,
        baseVoice,
        engine,
        previousInteractionId,
        referenceImageBase64,
        referenceImageMimeType,
        personaId,
        skillsInstruction: String(skillsInstruction || ''),
      });
      res.json(result);
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  // Analyze uploaded or recorded reference voice sample for Voice Cloning / Custom Voice Design
  app.post('/api/voice/analyze-sample', async (req, res) => {
    try {
      const { audioBase64 = '', uploadId = '', mimeType = 'audio/webm', sampleName = 'voice-sample' } = req.body ?? {};
      const resolved = await resolveAttachmentBinary(
        {
          name: String(sampleName),
          mimeType: String(mimeType),
          dataBase64: audioBase64,
          uploadId,
        },
        String(sampleName),
        normalizeMediaMime(String(mimeType), String(sampleName))
      );
      if (resolved.byteLength <= 0) {
        res.status(400).json({ error: 'Record or upload an audio/video voice sample first.' });
        return;
      }
      const lowerMime = resolved.mimeType;
      if (!lowerMime.startsWith('audio/') && !lowerMime.startsWith('video/')) {
        res.status(400).json({ error: `Unsupported sample MIME type: ${lowerMime}` });
        return;
      }
      if (resolved.byteLength > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'Voice sample must be 200MB or smaller.' });
        return;
      }

      let sampleB64 = '';
      let sampleMime = lowerMime;
      let partType: 'audio' | 'video' = lowerMime.startsWith('video/') ? 'video' : 'audio';

      if (lowerMime.startsWith('video/')) {
        const extracted = resolved.filePath
          ? await extractVideoKeyframesAndAudioFromPath(resolved.filePath)
          : await extractVideoKeyframesAndAudio(resolved.buffer ?? Buffer.alloc(0), String(sampleName));
        if (extracted.audioMp3Base64) {
          sampleB64 = extracted.audioMp3Base64;
          sampleMime = 'audio/mpeg';
          partType = 'audio';
        } else if (extracted.proxyMp4Base64) {
          sampleB64 = extracted.proxyMp4Base64;
          sampleMime = 'video/mp4';
          partType = 'video';
        }
      } else {
        const rawBuf = resolved.buffer ?? (resolved.filePath ? await fs.readFile(resolved.filePath) : Buffer.alloc(0));
        if ((lowerMime !== 'audio/mpeg' && lowerMime !== 'audio/wav') || rawBuf.length > 8 * 1024 * 1024) {
          const norm = resolved.filePath
            ? await normalizeAudioPathToMp3(resolved.filePath)
            : await normalizeAudioToMp3(rawBuf, String(sampleName));
          if (norm) {
            sampleB64 = norm.dataBase64;
            sampleMime = norm.mimeType;
          }
        }
        if (!sampleB64) {
          sampleB64 = rawBuf.toString('base64');
        }
      }

      if (!sampleB64) {
        res.status(400).json({ error: 'Could not extract readable audio from this voice sample.' });
        return;
      }

      const analyzeReq = (modelName: string) =>
        ai.interactions.create({
          model: modelName,
          input: [
            { type: partType, data: sampleB64, mime_type: sampleMime },
            {
              type: 'text',
              text: `Inspect the speaker's voice in "${sampleName}" carefully. Describe their vocal pitch, warmth, timbre, speaking pace, accent/intonation, and choose the closest matching preset baseVoice from ONLY: Kore, Charon, Zephyr, Puck, Fenrir.`,
            },
          ],
          system_instruction:
            'You are a voice casting director and acoustic profiler. Return valid JSON with: baseVoice (one of Kore, Charon, Zephyr, Puck, Fenrir), stylePrompt (rich 20-35 word speech_metadata style instruction to replicate the vocal persona closely), speakerSummary (1 concise sentence describing tone, pitch, cadence, and gender), and sampleTranscript (short snippet of what was said).',
          generation_config: { thinking_level: modelName === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                baseVoice: { type: 'string' },
                stylePrompt: { type: 'string' },
                speakerSummary: { type: 'string' },
                sampleTranscript: { type: 'string' },
              },
              required: ['baseVoice', 'stylePrompt', 'speakerSummary', 'sampleTranscript'],
            },
          },
        });

      const { result } = await runWithFreeModelFallback(analyzeReq);
      const raw = (result.output_text || getFullInteractionText(result) || '{}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/, '')
        .trim();
      const parsed = JSON.parse(raw) as {
        baseVoice?: string;
        stylePrompt?: string;
        speakerSummary?: string;
        sampleTranscript?: string;
      };
      const validVoices = ['Kore', 'Charon', 'Zephyr', 'Puck', 'Fenrir'];
      const baseVoice = validVoices.includes(String(parsed.baseVoice || ''))
        ? String(parsed.baseVoice)
        : 'Zephyr';

      res.json({
        baseVoice,
        stylePrompt: String(parsed.stylePrompt || 'Warm expressive studio voice with natural pacing'),
        speakerSummary: String(parsed.speakerSummary || 'Analyzed speaker voice profile ready.'),
        sampleTranscript: String(parsed.sampleTranscript || ''),
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  // Synthesize Custom / Cloned-Style Voice WAV Audio
  app.post('/api/voice/synthesize', async (req, res) => {
    try {
      const {
        text = '',
        voiceStylePrompt = '',
        baseVoice = 'Zephyr',
        language = 'en-US',
        title = '',
        personaId = 'jarvis',
        skillsInstruction = '',
      } = req.body ?? {};
      const result = await executeCreateCustomVoiceSpeech({
        text: String(text),
        voiceStylePrompt: String(voiceStylePrompt),
        baseVoice: String(baseVoice),
        language: String(language),
        title: String(title),
        personaId: String(personaId),
        skillsInstruction: String(skillsInstruction || ''),
      });
      res.json(result);
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  // Direct Skill URL Importer (GitHub repos/folders/files, Gists, skills.sh, npx commands, raw markdown/JSON, webpages)
  const SKILL_IGNORED_PATH_RE =
    /(?:^|\/)(?:\.git|\.github|node_modules|dist|build|\.next|coverage|__pycache__|\.venv|venv)(?:\/|$)/i;
  const SKILL_BINARY_EXT_RE =
    /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff|pdf|zip|tar|gz|7z|rar|exe|dll|so|dylib|bin|wasm|woff2?|ttf|eot|otf|mp4|mov|webm|mkv|avi|mp3|wav|ogg|m4a|flac|aac|pyc|class|jar|lock)$/i;
  const SKILL_LOCKFILE_RE = /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/i;
  const SKILL_NOISE_ROOT_FILES_RE =
    /^(?:readme\.md|license(?:\.[a-z]+)?|changelog\.md|contributing\.md|code_of_conduct\.md|security\.md|package\.json|tsconfig\.json|\.eslintrc.*|\.prettierrc.*)$/i;

  const isCompanionSkillFile = (relPath: string): boolean => {
    const lower = relPath.toLowerCase();
    if (SKILL_IGNORED_PATH_RE.test(lower) || SKILL_BINARY_EXT_RE.test(lower) || SKILL_LOCKFILE_RE.test(lower)) {
      return false;
    }
    if (/(?:^|\/)skill\.md$/i.test(lower)) return true;
    if (/(?:^|\/)(?:references|scripts|examples|resources|rules|prompts)\/[^/]+$/i.test(lower)) {
      return true;
    }
    return /\.(?:md|markdown|json|txt)$/i.test(lower);
  };

  const fetchTextWithTimeout = async (targetUrl: string, headers: Record<string, string> = {}, maxBytes = 260_000): Promise<{ ok: boolean; status: number; contentType: string; text: string }> => {
    const safeUrl = isSafePublicUrl(targetUrl);
    if (!safeUrl) {
      throw new Error('Blocked unsafe or local network URL.');
    }
    const resp = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(12_000),
      headers: {
        'User-Agent': 'AEGIS-Skill-Importer/1.0',
        Accept: 'application/json, text/plain, text/markdown, text/html, */*',
        ...headers,
      },
    });
    if (resp.url) {
      const redirectedSafe = isSafePublicUrl(resp.url);
      if (!redirectedSafe) {
        throw new Error('Redirected URL targets an unsafe or private address.');
      }
    }
    const contentType = resp.headers.get('content-type') || '';
    const buf = await resp.arrayBuffer();
    const sliced = buf.byteLength > maxBytes ? buf.slice(0, maxBytes) : buf;
    const text = new TextDecoder('utf-8', { fatal: false }).decode(sliced);
    return { ok: resp.ok, status: resp.status, contentType, text };
  };

  app.post('/api/skills/import-url', async (req, res) => {
    try {
      const rawInput = String(req.body?.url ?? req.body?.input ?? '').trim();
      if (!rawInput) {
        res.status(400).json({ error: 'Please enter a valid Skill URL or GitHub owner/repo.' });
        return;
      }

      // Extract optional `--skill <name>` flag when user pastes `npx skills add ...`
      let requestedSkillSlug = '';
      const skillFlagMatch = rawInput.match(/(?:--skill|-s)\s+["']?([a-zA-Z0-9._-]+)["']?/i);
      if (skillFlagMatch) {
        requestedSkillSlug = skillFlagMatch[1].trim().toLowerCase();
      }

      // Clean CLI wrappers like `npx skills add ...` or `git clone ...`
      let candidate = rawInput
        .replace(/^(?:npx\s+(?:-y\s+)?(?:skills|add-skill)\s+(?:add|install)\s+|git\s+clone\s+|curl\s+(?:-[A-Za-z]+\s+)*)/i, '')
        .split(/\s+/)[0]
        .replace(/^["']|["']$/g, '')
        .replace(/\.git$/i, '')
        .trim();

      // Convert `owner/repo` shorthand to full GitHub URL
      if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+(?:\/.*)?$/.test(candidate) && !/^https?:\/\//i.test(candidate)) {
        const parts = candidate.split('/').filter(Boolean);
        if (parts.length === 2) {
          candidate = `https://github.com/${parts[0]}/${parts[1]}`;
        } else {
          candidate = `https://github.com/${parts[0]}/${parts[1]}/tree/main/${parts.slice(2).join('/')}`;
        }
      } else if (!/^https?:\/\//i.test(candidate)) {
        candidate = `https://${candidate}`;
      }

      const parsedUrl = isSafePublicUrl(candidate);
      if (!parsedUrl) {
        res.status(400).json({ error: 'Only public http/https URLs or GitHub owner/repo paths are allowed.' });
        return;
      }

      const hostname = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
      const ghHeaders: Record<string, string> = {
        Accept: 'application/vnd.github+json',
      };

      // Handle GitHub Gist URLs
      if (hostname === 'gist.github.com') {
        const gistParts = parsedUrl.pathname.split('/').filter(Boolean);
        const gistId = gistParts.length >= 2 ? gistParts[1] : gistParts[0];
        if (gistId && /^[a-f0-9]+$/i.test(gistId)) {
          const gistRes = await fetchTextWithTimeout(`https://api.github.com/gists/${gistId}`, ghHeaders, 500_000);
          if (gistRes.ok) {
            const gistJson = JSON.parse(gistRes.text) as {
              files?: Record<string, { filename?: string; content?: string; raw_url?: string }>;
            };
            const files: Array<{ path: string; content: string }> = [];
            for (const entry of Object.values(gistJson.files ?? {})) {
              const fname = entry.filename || 'SKILL.md';
              if (SKILL_BINARY_EXT_RE.test(fname)) continue;
              if (typeof entry.content === 'string' && entry.content.trim()) {
                files.push({ path: fname, content: entry.content });
              } else if (entry.raw_url) {
                try {
                  const raw = await fetchTextWithTimeout(entry.raw_url);
                  if (raw.ok && raw.text.trim()) files.push({ path: fname, content: raw.text });
                } catch {
                  // Ignore failed gist raw file
                }
              }
              if (files.length >= 20) break;
            }
            if (files.length > 0) {
              res.json({ ok: true, sourceUrl: parsedUrl.toString(), files });
              return;
            }
          }
        }
      }

      // Map `skills.sh/owner/repo[/skillSlug]` into GitHub lookup if not handled directly
      let githubTargetPath = '';
      if (hostname === 'skills.sh') {
        const shParts = parsedUrl.pathname.split('/').filter(Boolean);
        if (shParts.length >= 2) {
          const owner = shParts[0];
          const repo = shParts[1];
          if (shParts.length >= 3 && !requestedSkillSlug) {
            requestedSkillSlug = shParts[2].toLowerCase();
          }
          githubTargetPath = `/${owner}/${repo}`;
        }
      } else if (hostname === 'github.com') {
        githubTargetPath = parsedUrl.pathname;
      }

      // Handle GitHub repo, tree subfolder, or blob file
      if (githubTargetPath) {
        const parts = githubTargetPath.split('/').filter(Boolean);
        const owner = parts[0];
        const repo = parts[1]?.replace(/\.git$/i, '');

        if (!owner || !repo) {
          res.status(400).json({ error: 'Invalid GitHub repository URL. Expected github.com/owner/repo.' });
          return;
        }

        // Case 1: Direct GitHub file (`/owner/repo/blob/branch/path/to/SKILL.md`)
        if (parts[2] === 'blob' && parts.length >= 5) {
          const branch = parts[3];
          const filePath = parts.slice(4).join('/');
          const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${filePath}`;
          const rawRes = await fetchTextWithTimeout(rawUrl);
          if (!rawRes.ok) {
            res.status(404).json({ error: `Could not fetch GitHub file (${rawRes.status}). Check that the repo and branch are public.` });
            return;
          }
          res.json({
            ok: true,
            sourceUrl: parsedUrl.toString(),
            files: [{ path: filePath, content: rawRes.text }],
          });
          return;
        }

        // Case 2: GitHub repository root or `/owner/repo/tree/branch[/subpath]`
        let branch = '';
        let subpath = '';
        if (parts[2] === 'tree' && parts.length >= 4) {
          branch = decodeURIComponent(parts[3]);
          subpath = parts.slice(4).map((s) => decodeURIComponent(s)).join('/').replace(/^\/+|\/+$/g, '');
        }

        if (!branch) {
          try {
            const metaRes = await fetchTextWithTimeout(
              `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
              ghHeaders,
              120_000
            );
            if (metaRes.ok) {
              const meta = JSON.parse(metaRes.text) as { default_branch?: string };
              branch = meta.default_branch || 'main';
            }
          } catch {
            // Fall through to branch probing
          }
        }

        const candidateBranches = branch ? [branch] : ['main', 'master'];
        let treeItems: Array<{ path: string; type: string; size?: number }> = [];
        let resolvedBranch = candidateBranches[0];
        let apiBlocked = false;

        for (const tryBranch of candidateBranches) {
          try {
            const treeRes = await fetchTextWithTimeout(
              `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(tryBranch)}?recursive=1`,
              ghHeaders,
              1_500_000
            );
            if (treeRes.ok) {
              const treeJson = JSON.parse(treeRes.text) as {
                tree?: Array<{ path?: string; type?: string; size?: number }>;
              };
              treeItems = (treeJson.tree ?? [])
                .filter((item): item is { path: string; type: string; size?: number } =>
                  Boolean(item.path && item.type === 'blob')
                );
              resolvedBranch = tryBranch;
              break;
            }
            if (treeRes.status === 403 || treeRes.status === 429) {
              apiBlocked = true;
              break;
            }
          } catch {
            // Try next branch
          }
        }

        // Fallback when GitHub Tree API hits rate limit: probe direct raw SKILL.md paths
        if (treeItems.length === 0) {
          const directCandidates: string[] = [];
          if (subpath) {
            directCandidates.push(`${subpath}/SKILL.md`, subpath);
          } else if (requestedSkillSlug) {
            directCandidates.push(
              `skills/${requestedSkillSlug}/SKILL.md`,
              `${requestedSkillSlug}/SKILL.md`,
              `SKILL.md`
            );
          } else {
            directCandidates.push('SKILL.md', 'skills/SKILL.md', 'README.md');
          }

          const probedFiles: Array<{ path: string; content: string }> = [];
          for (const tryBranch of candidateBranches) {
            for (const rel of directCandidates) {
              try {
                const rawRes = await fetchTextWithTimeout(
                  `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(tryBranch)}/${rel}`
                );
                if (rawRes.ok && rawRes.text.trim()) {
                  probedFiles.push({ path: rel, content: rawRes.text });
                  break;
                }
              } catch {
                // Continue probing
              }
            }
            if (probedFiles.length > 0) break;
          }

          if (probedFiles.length > 0) {
            res.json({ ok: true, sourceUrl: parsedUrl.toString(), files: probedFiles });
            return;
          }

          if (hostname === 'github.com') {
            res.status(apiBlocked ? 429 : 404).json({
              error: apiBlocked
                ? 'GitHub API rate limit reached temporarily. Try a direct raw SKILL.md URL or upload the folder directly.'
                : `No readable skill files found in ${owner}/${repo}${subpath ? `/${subpath}` : ''}. Make sure the repository is public.`,
            });
            return;
          }
        }

        if (treeItems.length > 0) {
          const normalizedSub = subpath.toLowerCase();
          let matchingBlobs = treeItems.filter((item) => {
            if ((item.size ?? 0) > 180_000) return false;
            const lower = item.path.toLowerCase();
            if (normalizedSub && lower !== normalizedSub && !lower.startsWith(`${normalizedSub}/`)) {
              return false;
            }
            return isCompanionSkillFile(item.path);
          });

          // If `--skill <slug>` or `skills.sh/owner/repo/<slug>` was requested, narrow to matching folder
          if (requestedSkillSlug) {
            const bySlug = matchingBlobs.filter((item) =>
              item.path.toLowerCase().split('/').includes(requestedSkillSlug)
            );
            if (bySlug.length > 0) {
              matchingBlobs = bySlug;
            }
          }

          // Identify directories that explicitly contain a SKILL.md
          const skillDirs = new Set<string>();
          for (const item of matchingBlobs) {
            if (/(?:^|\/)skill\.md$/i.test(item.path)) {
              const dir = item.path.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : '';
              skillDirs.add(dir.toLowerCase());
            }
          }

          let selectedBlobs: typeof matchingBlobs;
          if (skillDirs.size > 0) {
            selectedBlobs = matchingBlobs.filter((item) => {
              const lower = item.path.toLowerCase();
              for (const dir of skillDirs) {
                if (!dir && !lower.includes('/')) return true;
                if (dir && (lower === `${dir}/skill.md` || lower.startsWith(`${dir}/`))) {
                  return true;
                }
              }
              return false;
            });
          } else {
            selectedBlobs = matchingBlobs.filter((item) => !SKILL_NOISE_ROOT_FILES_RE.test(item.path));
            if (selectedBlobs.length === 0) {
              selectedBlobs = matchingBlobs.filter((item) => /\.(?:md|markdown|json|txt)$/i.test(item.path));
            }
          }

          // Prioritize SKILL.md files first so multi-skill repos always fetch every SKILL.md within the cap
          selectedBlobs.sort((a, b) => {
            const aIsSkill = /(?:^|\/)skill\.md$/i.test(a.path) ? 0 : 1;
            const bIsSkill = /(?:^|\/)skill\.md$/i.test(b.path) ? 0 : 1;
            if (aIsSkill !== bIsSkill) return aIsSkill - bIsSkill;
            return a.path.localeCompare(b.path);
          });

          const cappedBlobs = selectedBlobs.slice(0, 28);
          const downloaded: Array<{ path: string; content: string }> = [];

          for (let i = 0; i < cappedBlobs.length; i += 6) {
            const batch = cappedBlobs.slice(i, i + 6);
            const results = await Promise.all(
              batch.map(async (blob) => {
                const encodedSegments = blob.path.split('/').map((seg) => encodeURIComponent(seg)).join('/');
                const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(resolvedBranch)}/${encodedSegments}`;
                try {
                  const resRaw = await fetchTextWithTimeout(rawUrl, {}, 160_000);
                  if (resRaw.ok && resRaw.text.trim()) {
                    return { path: blob.path, content: resRaw.text };
                  }
                } catch {
                  // Ignore single file download error
                }
                return null;
              })
            );
            for (const entry of results) {
              if (entry) downloaded.push(entry);
            }
          }

          if (downloaded.length > 0) {
            res.json({
              ok: true,
              sourceUrl: parsedUrl.toString(),
              files: downloaded,
            });
            return;
          }
        }
      }

      // Case 3: Direct raw SKILL.md / JSON / TXT URL or general public webpage
      const directRes = await fetchTextWithTimeout(parsedUrl.toString(), {}, 320_000);
      if (!directRes.ok) {
        res.status(directRes.status >= 400 && directRes.status < 600 ? directRes.status : 400).json({
          error: `Could not fetch skill from URL (HTTP ${directRes.status}).`,
        });
        return;
      }

      const ct = directRes.contentType.toLowerCase();
      const looksHtml =
        ct.includes('text/html') ||
        ct.includes('application/xhtml') ||
        /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(directRes.text.slice(0, 400));

      if (!looksHtml) {
        const lastSegment = parsedUrl.pathname.split('/').filter(Boolean).pop() || 'SKILL.md';
        const safePath = /\.(?:md|markdown|json|txt)$/i.test(lastSegment) ? lastSegment : `${lastSegment}.md`;
        res.json({
          ok: true,
          sourceUrl: parsedUrl.toString(),
          files: [{ path: safePath, content: directRes.text }],
        });
        return;
      }

      const pageData = await fetchWebsiteContentForAi(parsedUrl.toString());
      if (!pageData || !pageData.summaryText.trim()) {
        res.status(400).json({ error: 'The URL returned a webpage without readable skill instructions.' });
        return;
      }

      const pageSlug =
        (pageData.title || hostname)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'imported-web-skill';

      const mdContent = `---\nname: ${pageSlug}\ndescription: "Imported from ${parsedUrl.toString()}"\n---\n\n# ${pageData.title || parsedUrl.hostname}\n\n${pageData.summaryText.trim()}\n`;
      res.json({
        ok: true,
        sourceUrl: parsedUrl.toString(),
        files: [{ path: `${pageSlug}.md`, content: mdContent }],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to import skill from URL.';
      res.status(400).json({ error: msg });
    }
  });

  // Static safety audit + AI safe script synthesis
  app.post('/api/scripts/audit', (req, res) => {
    const { code = '' } = req.body ?? {};
    res.json(auditLocalScript(String(code)));
  });

  app.post('/api/scripts/generate', async (req, res) => {
    try {
      const { prompt, platform = 'macos', shell = 'bash', skillsInstruction = '' } = req.body ?? {};
      if (!prompt || typeof prompt !== 'string') {
        res.status(400).json({ error: 'Script prompt is required.' });
        return;
      }

      const scriptSys =
        'You are a security-first automation engineer. Produce clean, well-commented, safe scripts for Windows PowerShell, macOS AppleScript/Bash, Linux Bash, or Android ADB.';
      const buildScriptReq = (modelName: string) =>
        ai.interactions.create({
          model: modelName,
          input: `Generate a safe, non-destructive ${shell} script for ${platform} to accomplish: ${prompt}. Never include destructive commands or remote pipe-to-shell patterns.`,
          system_instruction: String(skillsInstruction || '').trim()
            ? `${scriptSys}\n\n${String(skillsInstruction).trim()}`
            : scriptSys,
          generation_config: { thinking_level: 'low' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                code: { type: 'string' },
                explanation: { type: 'string' },
              },
              required: ['title', 'code', 'explanation'],
            },
          },
        });

      const { result: interaction } = await runWithFreeModelFallback(buildScriptReq);

      const rawScript = (interaction.output_text || getFullInteractionText(interaction) || '{}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/, '')
        .trim();
      const parsed = JSON.parse(rawScript);
      const audit = auditLocalScript(String(parsed.code || ''));
      res.json({
        title: parsed.title || 'Automation Script',
        code: parsed.code || '',
        explanation: parsed.explanation || '',
        ...audit,
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  // Analyze Docs & Files (.pdf, .docx, .xlsx, .pptx) using gemini-helium (supports chunked uploadId up to 200MB)
  app.post('/api/docs/analyze', async (req, res) => {
    try {
      const {
        fileName = 'document',
        mimeType,
        base64Data,
        uploadId,
        mode = 'summarize',
        question = '',
        previousInteractionId,
        personaName = 'J.A.R.V.I.S.',
        personaSystemInstruction = '',
        skillsInstruction = '',
      } = req.body ?? {};

      if (!previousInteractionId && (!mimeType || (!base64Data && !uploadId))) {
        res.status(400).json({ error: 'Uploaded document file and MIME type are required.' });
        return;
      }

      if (mimeType && !ALLOWED_DOC_MIMES.has(mimeType)) {
        res.status(400).json({
          error: `Unsupported file type (${mimeType}). Supported formats: .pdf, .docx, .xlsx, .pptx.`,
        });
        return;
      }

      let promptText = '';
      if (mode === 'summarize') {
        promptText = `Analyze "${fileName}" thoroughly. Provide: 1) Executive Summary, 2) Key Findings & Metrics, and 3) Recommended Actions.`;
      } else if (mode === 'extract') {
        promptText = `Extract all structured entities, tables, dates, figures, and action items from "${fileName}" as clean Markdown tables and JSON-ready bullet sections.`;
      } else {
        promptText = question.trim() || `Answer questions grounded strictly in "${fileName}".`;
      }

      const baseDocPrefix = personaSystemInstruction
        ? `${personaSystemInstruction}\nAdopt the concise voice and personality of ${personaName}, while remaining 100% strictly grounded in the uploaded file and never fabricating figures.`
        : 'You are an expert document analyst. Ground every answer strictly in the attached PDF, Word, Excel, or PowerPoint file. Never fabricate figures.';
      const personaPrefix = String(skillsInstruction || '').trim()
        ? `${baseDocPrefix}\n\n${String(skillsInstruction).trim()}`
        : baseDocPrefix;

      if (previousInteractionId && question) {
        const buildFollowUp = (modelName: string) =>
          ai.interactions.create({
            model: modelName,
            previous_interaction_id: String(previousInteractionId),
            input: question,
            system_instruction: `${personaPrefix}\nAnswer strictly grounded in the uploaded document. Cite page numbers, sections, sheets, or slides when visible.`,
          });
        const { result: followUp } = await runWithFreeModelFallback(buildFollowUp);
        res.json({
          output: getFullInteractionText(followUp),
          interactionId: followUp.id,
        });
        return;
      }

      const resolved = await resolveAttachmentBinary(
        {
          name: String(fileName),
          mimeType: String(mimeType),
          dataBase64: base64Data,
          uploadId,
        },
        String(fileName),
        String(mimeType)
      );

      if (resolved.byteLength <= 0) {
        res.status(400).json({ error: 'Uploaded document file is empty or expired. Please re-upload.' });
        return;
      }
      if (resolved.byteLength > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'Document must be 200 MB or smaller.' });
        return;
      }

      const rawBuf = resolved.buffer ?? (resolved.filePath ? await fs.readFile(resolved.filePath) : Buffer.alloc(0));
      let documentPart:
        | { type: 'document'; mime_type: string; data: string }
        | { type: 'document'; mime_type: string; uri: string };

      if (rawBuf.length > 15 * 1024 * 1024) {
        const blob = new Blob([new Uint8Array(rawBuf)], { type: mimeType });
        const uploaded = await ai.files.upload({
          file: blob,
          config: { mimeType, displayName: fileName },
        });
        documentPart = {
          type: 'document',
          uri: uploaded.uri!,
          mime_type: mimeType,
        };
      } else {
        documentPart = {
          type: 'document',
          mime_type: mimeType,
          data: rawBuf.toString('base64'),
        };
      }

      const buildDocInteraction = (modelName: string) =>
        ai.interactions.create({
          model: modelName,
          input: [
            documentPart,
            {
              type: 'text',
              text: promptText,
            },
          ],
          system_instruction: personaPrefix,
        });

      const { result: interaction } = await runWithFreeModelFallback(buildDocInteraction);

      res.json({
        output: getFullInteractionText(interaction),
        interactionId: interaction.id,
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  // Web-grounded research using default Gemini free model (gemini-helium) with graceful synthesis fallback
  app.post('/api/research/start', async (req, res) => {
    try {
      const {
        query,
        collaborativePlanning = false,
        personaName = 'J.A.R.V.I.S.',
        personaSystemInstruction = '',
        skillsInstruction = '',
      } = req.body ?? {};
      if (!query || typeof query !== 'string') {
        res.status(400).json({ error: 'Research topic is required.' });
        return;
      }

      const personaDirective = personaSystemInstruction
        ? `${personaSystemInstruction}\nYou are speaking as ${personaName} delivering a clear, spoken-friendly research briefing alongside structured verified facts.`
        : '';

      const instruction = [
        personaDirective,
        String(skillsInstruction || '').trim(),
        collaborativePlanning
          ? 'First outline a concise 4-step research plan, then conduct thorough research and synthesize a structured report with verifiable facts.'
          : 'Conduct thorough research and present a structured synthesis with clear sections and verifiable facts.',
      ]
        .filter(Boolean)
        .join('\n\n');

      let searchNote = '';
      let interaction;
      const liveCitations: Array<{ url: string; title?: string }> = [];

      if (Date.now() > googleSearchCooldownUntil) {
        try {
          interaction = await Promise.race([
            ai.interactions.create({
              model: 'gemini-helium',
              input: query,
              tools: [{ type: 'google_search' }, { type: 'url_context' }],
              system_instruction: instruction,
              store: false,
            }),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('429_OR_TIMEOUT')), 5000)),
          ]);
        } catch (err) {
          const { status } = extractApiError(err);
          if (status === 429 || status === 503 || String(err).includes('429_OR_TIMEOUT')) {
            googleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
          } else {
            throw err;
          }
        }
      }

      if (!interaction) {
        const liveLookup = await liveHttpWebLookup(query);
        liveCitations.push(...liveLookup.citations);
        searchNote = liveLookup.snippets
          ? 'Synthesized using free Gemini 3.5 Flash Lite grounded on live web search results.'
          : 'Synthesized using free Gemini 3.5 Flash Lite.';
        const promptInput = liveLookup.snippets
          ? `Topic: "${query}"\n\nLive web search findings:\n${liveLookup.snippets}\n\nSynthesize a structured research report grounded in these findings.`
          : query;
        interaction = await runWithRetry(
          () =>
            ai.interactions.create({
              model: 'gemini-3.5-flash-lite',
              input: promptInput,
              system_instruction: instruction,
              store: false,
            }),
          2
        );
      }

      const thoughts: string[] = [];
      const citations: Array<{ url: string; title?: string }> = [...liveCitations];
      for (const step of interaction.steps ?? []) {
        if (step.type === 'thought' && Array.isArray(step.summary)) {
          const text = step.summary
            .filter((c): c is { type: 'text'; text: string } => c.type === 'text' && Boolean(c.text))
            .map((c) => c.text)
            .join('');
          if (text) thoughts.push(text);
        } else if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url && !citations.some((c) => c.url === ann.url)) {
                  citations.push({ url: ann.url, title: ann.title });
                }
              }
            }
          }
        }
      }

      res.json({
        interactionId: interaction.id,
        status: 'completed',
        thoughts,
        output: getFullInteractionText(interaction),
        citations,
        searchNote,
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  app.get('/api/research/status/:id', async (req, res) => {
    try {
      const result = await ai.interactions.get(req.params.id);
      const thoughts: string[] = [];
      const citations: Array<{ url: string; title?: string }> = [];

      for (const step of result.steps ?? []) {
        if (step.type === 'thought' && Array.isArray(step.summary)) {
          const text = step.summary
            .filter((c): c is { type: 'text'; text: string } => c.type === 'text' && Boolean(c.text))
            .map((c) => c.text)
            .join('');
          if (text) thoughts.push(text);
        } else if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url) {
                  if (!citations.some((c) => c.url === ann.url)) {
                    citations.push({ url: ann.url, title: ann.title });
                  }
                }
              }
            }
          }
        }
      }

      res.json({
        id: result.id,
        status: result.status,
        thoughts,
        output: getFullInteractionText(result),
        citations,
        error: result.errors?.map((e) => e.message).filter(Boolean).join('; ') || undefined,
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  // Grounded Web Search via gemini-helium + google_search (with graceful fallback)
  app.post('/api/research/standard', async (req, res) => {
    try {
      const { query, skillsInstruction = '' } = req.body ?? {};
      if (!query || typeof query !== 'string') {
        res.status(400).json({ error: 'Research query is required.' });
        return;
      }
      const stdSys = [
        'Conduct thorough web-grounded research and present a structured synthesis with clear sections and verifiable facts.',
        String(skillsInstruction || '').trim(),
      ]
        .filter(Boolean)
        .join('\n\n');

      let interaction;
      const liveCitations: Array<{ url: string; title?: string }> = [];

      if (Date.now() > googleSearchCooldownUntil) {
        try {
          interaction = await Promise.race([
            ai.interactions.create({
              model: 'gemini-helium',
              input: query,
              tools: [{ type: 'google_search' }, { type: 'url_context' }],
              system_instruction: stdSys,
              store: false,
            }),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('429_OR_TIMEOUT')), 5000)),
          ]);
        } catch (err) {
          const { status } = extractApiError(err);
          if (status === 429 || status === 503 || String(err).includes('429_OR_TIMEOUT')) {
            googleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
          } else {
            throw err;
          }
        }
      }

      if (!interaction) {
        const liveLookup = await liveHttpWebLookup(query);
        liveCitations.push(...liveLookup.citations);
        const promptInput = liveLookup.snippets
          ? `Query: "${query}"\n\nLive web search results:\n${liveLookup.snippets}\n\nPresent a structured research synthesis with clear sections and verifiable facts.`
          : query;
        interaction = await runWithRetry(
          () =>
            ai.interactions.create({
              model: 'gemini-3.5-flash-lite',
              input: promptInput,
              system_instruction: stdSys,
              store: false,
            }),
          2
        );
      }

      const citations: Array<{ url: string; title?: string }> = [...liveCitations];
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url && !citations.some((c) => c.url === ann.url)) {
                  citations.push({ url: ann.url, title: ann.title });
                }
              }
            }
          }
        }
      }

      res.json({
        output: getFullInteractionText(interaction),
        citations,
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  // Smart Search & Match using gemini-embedding-2 (text, image, audio cosine similarity)
  app.post('/api/search/match', async (req, res) => {
    try {
      const { queryText = '', queryMediaBase64, queryMediaMimeType, items = [], skillsInstruction = '' } = req.body ?? {};
      if (!queryText.trim() && !queryMediaBase64) {
        res.status(400).json({ error: 'Provide a text query, image, or audio clip to match.' });
        return;
      }
      if (!Array.isArray(items) || items.length === 0) {
        res.json({ matches: [] });
        return;
      }

      const queryParts: Array<string | { inlineData: { data: string; mimeType: string } }> = [];
      if (queryText.trim()) {
        const skillHint = String(skillsInstruction || '').trim().slice(0, 320);
        queryParts.push(skillHint ? `${queryText.trim()}\n${skillHint}` : queryText.trim());
      }
      if (queryMediaBase64 && queryMediaMimeType) {
        queryParts.push({
          inlineData: { data: queryMediaBase64, mimeType: queryMediaMimeType },
        });
      }

      const queryEmbeddingRes = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: queryParts,
      });
      const queryVec = queryEmbeddingRes.embeddings?.[0]?.values ?? [];

      const ranked = await Promise.all(
        items.map(
          async (item: {
            id: string;
            kind: string;
            title: string;
            content: string;
            tags?: string[];
            imageBase64?: string;
            imageMimeType?: string;
            audioBase64?: string;
            audioMimeType?: string;
          }) => {
            const itemContents: Array<string | { inlineData: { data: string; mimeType: string } }> = [
              `${item.title}\n${item.content}\nTags: ${(item.tags ?? []).join(', ')}`,
            ];
            if (item.imageBase64 && item.imageMimeType) {
              itemContents.push({ inlineData: { data: item.imageBase64, mimeType: item.imageMimeType } });
            }
            if (item.audioBase64 && item.audioMimeType) {
              itemContents.push({ inlineData: { data: item.audioBase64, mimeType: item.audioMimeType } });
            }
            const itemEmb = await ai.models.embedContent({
              model: 'gemini-embedding-2',
              contents: itemContents,
            });
            const vec = itemEmb.embeddings?.[0]?.values ?? [];
            const similarity = cosineSimilarity(queryVec, vec);
            return {
              id: item.id,
              kind: item.kind,
              title: item.title,
              content: item.content,
              tags: item.tags ?? [],
              similarity,
            };
          }
        )
      );

      ranked.sort((a, b) => b.similarity - a.similarity);
      res.json({ matches: ranked });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  // AI Image Studio: Enhance prompt with photorealistic DSLR skin texture, lighting & natural environment
  app.post('/api/images/enhance', async (req, res) => {
    try {
      const {
        prompt = '',
        mode = 'text2img',
        stylePreset = 'Cinematic Film',
        cameraPreset = 'Auto',
        lightingPreset = 'Auto',
        skillsInstruction = '',
      } = req.body ?? {};
      if (!String(prompt).trim()) {
        res.status(400).json({ error: 'Prompt text is required to enhance.' });
        return;
      }

      const enhanceSys =
        'You are a candid real-world photographer and live-action visual director writing ultra-photorealistic image prompts with realistic skin pores, physical surface textures, accurate multi-subject composition, and natural lighting.';
      const buildReq = (modelName: string) =>
        ai.interactions.create({
          model: modelName,
          input: `Expand and polish this ${mode} visual prompt into a hyper-detailed, photorealistic real-world photograph or live-action scene description (70-105 words) unless the user explicitly requested cartoon, anime, vector, or illustration. Base idea: "${prompt}". Style: ${stylePreset}. Framing: ${cameraPreset}. Lighting: ${lightingPreset}. Preserve EVERY character, creature, deity, monster, pose, and action from the base idea. Describe natural human skin pores, individual hair/fur strands, authentic lighting/shadows, and rich physical environment textures without mentioning camera body or lens hardware names. Return ONLY the final enhanced prompt text without quotes or markdown.`,
          system_instruction: String(skillsInstruction || '').trim()
            ? `${enhanceSys}\n\n${String(skillsInstruction).trim()}`
            : enhanceSys,
          store: false,
        });

      const { result: interaction } = await runWithFreeModelFallback(buildReq);

      res.json({ enhancedPrompt: getFullInteractionText(interaction).trim() || prompt });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // AI Image Studio: Parse natural voice command into studio controls & generation trigger
  app.post('/api/images/voice-intent', async (req, res) => {
    try {
      const { spokenCommand = '', currentMode = 'text2img', skillsInstruction = '' } = req.body ?? {};
      if (!String(spokenCommand).trim()) {
        res.status(400).json({ error: 'Spoken command is required.' });
        return;
      }

      const intentSys =
        'Parse a voice command for an AI Image Studio (modes: text2img, img2img, faceswap). Decide action: "generate" (default when user describes an image or asks to create/make/generate/swap/transform), "edit" (when user asks to modify/change/tweak/add/remove on the last generated image), "enhance" (enhance prompt), or "configure" (only switching mode/settings without generating). Allowed aspectRatio: "", "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "4:5", "21:9". Allowed resolution: "", "1K", "2K", "4K".';
      const buildReq = (modelName: string) =>
        ai.interactions.create({
          model: modelName,
          input: `Current Image Studio mode: ${currentMode}. User voice command: "${spokenCommand}". Extract structured studio actions.`,
          system_instruction: String(skillsInstruction || '').trim()
            ? `${intentSys}\n\n${String(skillsInstruction).trim()}`
            : intentSys,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                action: { type: 'string', description: 'generate | edit | enhance | configure' },
                mode: { type: 'string', description: 'text2img | img2img | faceswap | keep' },
                prompt: { type: 'string', description: 'Clean visual prompt or edit instruction extracted from speech' },
                aspectRatio: { type: 'string' },
                resolution: { type: 'string' },
                stylePreset: { type: 'string' },
                cameraPreset: { type: 'string' },
                lightingPreset: { type: 'string' },
                spokenAck: { type: 'string', description: 'Concise 1-sentence confirmation to speak back' },
              },
              required: ['action', 'mode', 'prompt', 'spokenAck'],
            },
          },
        });

      const { result: interaction } = await runWithFreeModelFallback(buildReq);

      const raw = (interaction.output_text || getFullInteractionText(interaction) || '{}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/, '')
        .trim();
      res.json(JSON.parse(raw));
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // AI Image Studio: Photorealistic Text-to-Image, Image-to-Image, Face Swap & Multi-Turn Editing (No API Key Required)
  app.post('/api/images/generate', async (req, res) => {
    try {
      const {
        mode = 'text2img',
        prompt = '',
        negativePrompt = '',
        aspectRatio = '1:1',
        imageSize = '1K',
        model = 'aegis-photoreal',
        stylePreset = 'None',
        cameraPreset = 'Auto',
        lightingPreset = 'Auto',
        strength = 'Balanced',
        swapFidelity = 'Exact Identity',
        sourceImageBase64,
        sourceImageMimeType = 'image/png',
        targetImageBase64,
        targetImageMimeType = 'image/png',
        faceImageBase64,
        faceImageMimeType = 'image/png',
        previousPrompt,
        previousImageBase64,
        previousImageMimeType = 'image/jpeg',
        previousInteractionId,
        useWebGrounding = false,
        skillsInstruction = '',
      } = req.body ?? {};

      const cleanPrompt = String(prompt).trim();
      if (mode === 'text2img' && !cleanPrompt) {
        res.status(400).json({ error: 'Enter or speak a prompt to generate an image.' });
        return;
      }
      if (mode === 'img2img' && !sourceImageBase64) {
        res.status(400).json({ error: 'Upload a reference image for Image-to-Image transformation.' });
        return;
      }
      if (mode === 'faceswap' && (!targetImageBase64 || !faceImageBase64)) {
        res.status(400).json({ error: 'Upload both a Target Scene image and a Source Face identity image for Face Swap.' });
        return;
      }

      const artDirectionParts = [
        stylePreset && stylePreset !== 'None' ? `Aesthetic style: ${stylePreset}` : '',
        cameraPreset && cameraPreset !== 'Auto' ? `Camera & framing: ${cameraPreset}` : '',
        lightingPreset && lightingPreset !== 'Auto' ? `Lighting: ${lightingPreset}` : '',
        negativePrompt && String(negativePrompt).trim() ? `Strictly avoid: ${String(negativePrompt).trim()}` : '',
        String(skillsInstruction || '').trim()
          ? `Active visual skills direction:\n${String(skillsInstruction).trim().slice(0, 1800)}`
          : '',
      ].filter(Boolean);

      const composedDirection = artDirectionParts.length > 0 ? `\n\nArt direction:\n${artDirectionParts.join('\n')}` : '';

      // Explicit Vector SVG mode only when specifically selected by user
      if (model === 'gemini-3.5-flash-lite-vector') {
        const aspectDims: Record<string, [number, number]> = {
          '1:1': [960, 960],
          '16:9': [1280, 720],
          '9:16': [720, 1280],
          '4:3': [1080, 810],
          '3:4': [810, 1080],
          '3:2': [1200, 800],
          '2:3': [800, 1200],
          '4:5': [864, 1080],
          '21:9': [1400, 600],
        };
        const [w, h] = aspectDims[aspectRatio] ?? [960, 960];

        let inputPayload:
          | string
          | Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mime_type: string }>;

        if (mode === 'img2img') {
          inputPayload = [
            { type: 'image', data: String(sourceImageBase64), mime_type: String(sourceImageMimeType || 'image/png') },
            { type: 'text', text: `Transform the attached reference image according to: ${cleanPrompt || 'Enhance visual quality.'}${composedDirection}` },
          ];
        } else if (mode === 'faceswap') {
          inputPayload = [
            { type: 'image', data: String(targetImageBase64), mime_type: String(targetImageMimeType || 'image/png') },
            { type: 'image', data: String(faceImageBase64), mime_type: String(faceImageMimeType || 'image/png') },
            { type: 'text', text: `Combine Image 1 pose/scene with Image 2 likeness.${cleanPrompt ? ` ${cleanPrompt}` : ''}${composedDirection}` },
          ];
        } else {
          inputPayload = `${cleanPrompt}${composedDirection}`;
        }

        const vectorInstruction = [
          'You are an award-winning vector illustrator and art director.',
          `Generate a crisp, rich, multi-layered SVG artwork (xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}") using <defs> (<linearGradient>, <radialGradient>, <filter>), layered depth silhouettes, highlights, and fine path craftsmanship.`,
          'Return ONLY valid raw <svg ...>...</svg> XML markup. No explanations, no markdown fences.',
        ].join(' ');

        const svgTaskSuffix = `\n\nTarget dimensions: viewBox="0 0 ${w} ${h}". Keep total shapes clean and concise (16-24 crisp layered SVG elements).`;
        const vectorInput =
          typeof inputPayload === 'string'
            ? `${inputPayload}${svgTaskSuffix}`
            : [
                ...inputPayload.slice(0, -1),
                {
                  type: 'text' as const,
                  text: `${(inputPayload[inputPayload.length - 1] as { text: string }).text}${svgTaskSuffix}`,
                },
              ];

        const createVector = (usePrev: boolean) =>
          ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            input: vectorInput,
            ...(usePrev && previousInteractionId && mode === 'text2img'
              ? { previous_interaction_id: String(previousInteractionId) }
              : {}),
            system_instruction: vectorInstruction,
            generation_config: { thinking_level: 'minimal', max_output_tokens: 5500 },
            store: true,
          });

        let vectorInteraction;
        try {
          vectorInteraction = await runWithRetry(() => createVector(true), 1);
        } catch {
          vectorInteraction = await runWithRetry(() => createVector(false), 1);
        }

        const rawOut = getFullInteractionText(vectorInteraction)
          .trim()
          .replace(/^```(?:svg|xml)?\s*/i, '')
          .replace(/```\s*$/, '')
          .trim();
        let svgMatch = rawOut.match(/<svg[\s\S]*<\/svg>/i);
        if (!svgMatch?.[0] && /<svg\b/i.test(rawOut)) {
          const openStart = rawOut.search(/<svg\b/i);
          const partial = rawOut.slice(openStart);
          const lastTagEnd = partial.lastIndexOf('>');
          if (lastTagEnd > 20) {
            svgMatch = [`${partial.slice(0, lastTagEnd + 1)}</svg>`];
          }
        }
        if (!svgMatch?.[0]) {
          res.status(502).json({ error: 'Vector SVG generator did not return valid SVG markup. Switch to Photoreal AI or rephrase prompt.' });
          return;
        }
        let svgMarkup = svgMatch[0];
        if (!/xmlns=/i.test(svgMarkup)) {
          svgMarkup = svgMarkup.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
        }
        const svgBase64 = Buffer.from(svgMarkup, 'utf-8').toString('base64');
        res.json({
          imageBase64: svgBase64,
          mimeType: 'image/svg+xml',
          imageUrl: `data:image/svg+xml;base64,${svgBase64}`,
          interactionId: vectorInteraction.id,
          modelUsed: 'gemini-3.5-flash-lite-vector (Vector SVG)',
          effectivePrompt: cleanPrompt,
        });
        return;
      }

      const photorealParams: PhotorealGenerateParams = {
        mode: mode as 'text2img' | 'img2img' | 'faceswap',
        prompt: cleanPrompt,
        negativePrompt: String(negativePrompt || ''),
        aspectRatio: String(aspectRatio || '1:1'),
        imageSize: String(imageSize || '1K'),
        stylePreset: String(stylePreset || 'None'),
        cameraPreset: String(cameraPreset || 'Auto'),
        lightingPreset: String(lightingPreset || 'Auto'),
        strength: String(strength || 'Balanced'),
        swapFidelity: String(swapFidelity || 'Exact Identity'),
        sourceImageBase64,
        sourceImageMimeType,
        targetImageBase64,
        targetImageMimeType,
        faceImageBase64,
        faceImageMimeType,
        previousPrompt,
        previousImageBase64,
        previousImageMimeType,
        previousInteractionId,
        useWebGrounding: Boolean(useWebGrounding),
        skillsInstruction: String(skillsInstruction || ''),
      };

      // Optional Gemini image models try fast and automatically fall back to keyless Photoreal Diffusion on free-tier 429
      if (model === 'gemini-nano-banana-3' || model === 'gemini-3.1-flash-lite-image') {
        try {
          const isNano3 = model === 'gemini-nano-banana-3';
          const allowedAspect =
            isNano3 || !['1:4', '1:8', '4:1', '8:1'].includes(aspectRatio) ? aspectRatio : '1:1';
          const safeImageSize = imageSize === '2K' || imageSize === '4K' ? imageSize : '1K';
          const geminiInput =
            mode === 'img2img' && sourceImageBase64
              ? [
                  { type: 'image' as const, data: String(sourceImageBase64), mime_type: String(sourceImageMimeType || 'image/png') },
                  { type: 'text' as const, text: `Photorealistic transform (${strength}): ${cleanPrompt}${composedDirection}` },
                ]
              : mode === 'faceswap' && targetImageBase64 && faceImageBase64
                ? [
                    { type: 'image' as const, data: String(targetImageBase64), mime_type: String(targetImageMimeType || 'image/png') },
                    { type: 'image' as const, data: String(faceImageBase64), mime_type: String(faceImageMimeType || 'image/png') },
                    { type: 'text' as const, text: `Photorealistic face swap (${swapFidelity}): ${cleanPrompt}${composedDirection}` },
                  ]
                : `Photorealistic natural photograph, real human skin pores and natural lighting: ${cleanPrompt}${composedDirection}`;

          const interaction = await Promise.race([
            ai.interactions.create({
              model,
              input: geminiInput,
              ...(previousInteractionId && mode === 'text2img'
                ? { previous_interaction_id: String(previousInteractionId) }
                : {}),
              response_format: {
                type: 'image',
                aspect_ratio: allowedAspect,
                ...(isNano3 ? { image_size: safeImageSize } : {}),
              },
              ...(isNano3 && useWebGrounding
                ? { tools: [{ type: 'google_search', search_types: ['web_search', 'image_search'] }] }
                : {}),
              store: true,
            }),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('429_IMAGE_FALLBACK')), 8000)),
          ]);

          let imageData = interaction.output_image?.data || '';
          let imageMime = interaction.output_image?.mime_type || 'image/png';
          if (!imageData) {
            for (const step of interaction.steps ?? []) {
              if (step.type === 'model_output') {
                for (const block of step.content ?? []) {
                  if (block.type === 'image' && block.data) {
                    imageData = block.data;
                    imageMime = block.mime_type || 'image/png';
                  }
                }
              }
            }
          }
          if (imageData) {
            res.json({
              imageBase64: imageData,
              mimeType: imageMime,
              imageUrl: `data:${imageMime};base64,${imageData}`,
              interactionId: interaction.id,
              modelUsed: model,
              effectivePrompt: cleanPrompt,
            });
            return;
          }
        } catch {
          // Seamless automatic fallback to keyless Photorealistic Diffusion below
        }
      }

      const photorealResult = await executeGeneratePhotorealImage(photorealParams);
      res.json({
        imageBase64: photorealResult.imageBase64,
        mimeType: photorealResult.mimeType,
        imageUrl: photorealResult.imageUrl,
        clientRenderUrl: photorealResult.clientRenderUrl,
        targetWidth: photorealResult.targetWidth,
        targetHeight: photorealResult.targetHeight,
        modelUsed: photorealResult.modelUsed,
        effectivePrompt: photorealResult.effectivePrompt,
      });
    } catch (err) {
      const parsed = extractApiError(err);
      res.status(parsed.status).json({ error: parsed.message, requiresPaidKey: parsed.requiresPaidKey });
    }
  });

  // WebSocket Servers (noServer: true so Vite HMR WS upgrades are untouched)
  const liveWss = new WebSocketServer({ noServer: true });
  const translateWss = new WebSocketServer({ noServer: true });
  const devicesWss = new WebSocketServer({ noServer: true });

  // 1. Live Voice Assistant (gemini-4-live)
  liveWss.on('connection', async (clientWs: WebSocket, req) => {
    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    const voiceName = url.searchParams.get('voice') || 'en-gb-training-1';
    const personaName = url.searchParams.get('persona') || 'J.A.R.V.I.S.';
    const languageName = url.searchParams.get('language') || 'English';
    const roomId = url.searchParams.get('room') || 'default';
    const customInstruction = url.searchParams.get('instruction') || '';

    const webSearchDecl: FunctionDeclaration = {
      name: 'webSearch',
      description:
        'Search the live web for real-time facts, news, weather, tutorials, prices, documentation, or general answers. Call this whenever the user says search, look up, find, or asks a factual question.',
      behavior: Behavior.BLOCKING,
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: { type: Type.STRING, description: 'Clear web search query' },
        },
        required: ['query'],
      },
    };

    const buildCodeOrAppDecl: FunctionDeclaration = {
      name: 'buildCodeOrApp',
      description:
        'Make, build, create, edit, update, or fix complete working code in ANY language (HTML, CSS, JavaScript, TypeScript, React/TSX, Python, SVG, SQL, JSON, Markdown, Java, C++, C, C#, Go, Rust, PHP, Ruby, Bash, PowerShell, etc.). Posts the full code artifact to the user Context Console & Live Code Lab.',
      behavior: Behavior.BLOCKING,
      parameters: {
        type: Type.OBJECT,
        properties: {
          prompt: { type: Type.STRING, description: 'What app, website, script, edit, or bug fix to build in code' },
          targetLanguage: {
            type: Type.STRING,
            description: 'Language or framework such as html, css, javascript, typescript, react, python, svg, sql, json, markdown, java, cpp, go, rust, bash, powershell, or auto',
          },
          targetPlatform: {
            type: Type.STRING,
            description: 'web, windows, macos, android, linux, or cross-platform',
          },
        },
        required: ['prompt'],
      },
    };

    const checkSystemHealthDecl: FunctionDeclaration = {
      name: 'checkSystemHealth',
      description:
        'Check AEGIS backend server status, AI voice engine, web search engine, code builder readiness, and connected device count.',
      behavior: Behavior.BLOCKING,
      parameters: {
        type: Type.OBJECT,
        properties: {},
      },
    };

    const controlDeviceDecl: FunctionDeclaration = {
      name: 'controlDevice',
      description:
        'ONLY for direct device hardware/app actions on a paired PC, Mac, Android, or iOS device: open_url, play_youtube (opens YouTube and auto-plays the requested song/video directly), launch_app, set_volume, media_control, send_clipboard, toggle_focus. NEVER call for web search or coding requests.',
      behavior: Behavior.BLOCKING,
      parameters: {
        type: Type.OBJECT,
        properties: {
          targetPlatform: { type: Type.STRING, description: 'windows, macos, android, ios, linux, or all' },
          action: { type: Type.STRING, description: 'play_youtube, open_url, launch_app, set_volume, media_control, send_clipboard, toggle_focus' },
          parameter: { type: Type.STRING, description: 'Song/video search query for play_youtube, https:// URL, app/software name, volume 0-100, play_pause/next/previous, or clipboard text' },
        },
        required: ['targetPlatform', 'action', 'parameter'],
      },
    };

    const triggerWorkflowDecl: FunctionDeclaration = {
      name: 'triggerWorkflow',
      description: 'Run a cross-platform multi-device workflow.',
      behavior: Behavior.BLOCKING,
      parameters: {
        type: Type.OBJECT,
        properties: {
          workflowName: { type: Type.STRING },
        },
        required: ['workflowName'],
      },
    };

    const createMusicOrSongDecl: FunctionDeclaration = {
      name: 'createMusicOrSong',
      description:
        'Compose and render a playable, downloadable song with lyrics/vocals, instrumental music track, or beat loop whenever the user asks to make, compose, or generate music or a song.',
      behavior: Behavior.BLOCKING,
      parameters: {
        type: Type.OBJECT,
        properties: {
          prompt: { type: Type.STRING, description: 'Style, vibe, instruments, or topic of the song or track' },
          mode: { type: Type.STRING, description: 'song, music, or loop' },
          genre: { type: Type.STRING, description: 'Optional musical genre' },
          lyricsHint: { type: Type.STRING, description: 'Optional lyrics topic or theme' },
        },
        required: ['prompt'],
      },
    };

    const createCustomVoiceSpeechDecl: FunctionDeclaration = {
      name: 'createCustomVoiceSpeech',
      description:
        'Synthesize a downloadable custom character voice or cloned-style spoken recording whenever the user asks for a custom voice or downloadable voice clip.',
      behavior: Behavior.BLOCKING,
      parameters: {
        type: Type.OBJECT,
        properties: {
          text: { type: Type.STRING, description: 'Exact words/lines to speak' },
          voiceStylePrompt: { type: Type.STRING, description: 'Vocal tone, accent, pitch, and style instructions' },
          baseVoice: { type: Type.STRING, description: 'Kore, Charon, Zephyr, Puck, or Fenrir' },
          title: { type: Type.STRING },
        },
        required: ['text'],
      },
    };

    const generateImageDecl: FunctionDeclaration = {
      name: 'generateImage',
      description:
        'Generate or edit a photorealistic, natural-looking photograph or picture (real human skin texture, natural lighting, real environment) whenever the user asks to make, create, draw, generate, show, or edit any pic, photo, portrait, selfie, wallpaper, or picture without any API key.',
      behavior: Behavior.BLOCKING,
      parameters: {
        type: Type.OBJECT,
        properties: {
          prompt: { type: Type.STRING, description: 'Detailed visual description of subject, pose, clothing, setting, lighting, and natural realism' },
          aspectRatio: { type: Type.STRING, description: '1:1, 16:9, 9:16, 4:3, 3:4, 3:2, or 2:3' },
          stylePreset: { type: Type.STRING, description: 'Optional style preset such as None, Fashion Editorial, Cinematic Film, Analog 35mm' },
        },
        required: ['prompt'],
      },
    };

    const writeAndEditAppDecl: FunctionDeclaration = {
      name: 'writeAndEditApp',
      description:
        'Open or focus Notepad, VS Code, Word, or any active chat/editor window AND write, type, edit, or fix complete code, scripts, notes, letters, essays, or chat messages like a senior IT engineer and master typist. ALWAYS use this (NOT controlDevice launch_app alone) when user asks to open Notepad/editor and write/edit/fix anything.',
      behavior: Behavior.BLOCKING,
      parameters: {
        type: Type.OBJECT,
        properties: {
          app: { type: Type.STRING, description: 'Target app: notepad, vscode, word, or active' },
          text: { type: Type.STRING, description: 'COMPLETE ready-to-write or fixed code/text' },
          task: { type: Type.STRING },
          mode: { type: Type.STRING, description: 'write, edit_replace, or type_in_chat' },
          language: { type: Type.STRING },
          title: { type: Type.STRING },
          submit: { type: Type.BOOLEAN },
          targetPlatform: { type: Type.STRING },
        },
        required: ['app', 'text'],
      },
    };

    const liveSystemInstruction = [
      customInstruction || `You are ${personaName}, an advanced cross-platform voice assistant.`,
      `Respond naturally in ${languageName} or whichever language the user speaks (supporting all 7,170 living languages).`,
      'MULTIMODAL & CODE RULES:',
      '- Follow any ACTIVE AGENT SKILLS pushed to session context whenever relevant or mentioned via @Skill.',
      '- When the user uploads images, videos (including video sound, music & dialogue), audio/music/voice clips, documents/code files, or shares website links in Live Audio Channel, their full visual, audio, and readable contents are injected directly into this session. You can SEE pics, WATCH videos and HEAR their sound/music/voices, LISTEN to audio/music, READ files, and READ website links. If they uploaded without giving instructions yet, briefly confirm what you see/hear and ask what they would like you to do; otherwise answer directly.',
      '- When the user asks to MAKE, CREATE, GENERATE, DRAW, or EDIT any pic, photo, portrait, selfie, wallpaper, or picture -> ALWAYS call generateImage immediately (NEVER buildCodeOrApp or SVG) so a real photorealistic photograph with authentic human skin, natural lighting, and real environment is generated and shown to them.',
      '- When the user asks to OPEN Notepad, VS Code, Word, or any editor/chat AND WRITE, TYPE, EDIT, or FIX errors in code or text -> ALWAYS call writeAndEditApp with the COMPLETE, clean, bug-free text or code (acting like a senior software engineer & typing master; NEVER just call controlDevice launch_app alone!).',
      '- When the user asks to OPEN YouTube and PLAY a song or video (e.g. "open youtube and play ...", "play ... on youtube") -> ALWAYS call controlDevice(targetPlatform: "all", action: "play_youtube", parameter: "<song or video query>") so it opens and auto-plays directly — NEVER tell the user to click play manually.',
      '- When the user ONLY asks to open a website or launch an empty app (e.g. "open youtube", "set volume 50", "pause music") -> call controlDevice.',
      '- When the user asks to MAKE, COMPOSE, or CREATE a song, music track, or beat -> ALWAYS call createMusicOrSong and confirm it is ready to play & download.',
      '- When the user asks to GENERATE a custom voice or cloned-style voice clip -> ALWAYS call createCustomVoiceSpeech.',
      '- When the user asks to SEARCH, find info, look up news/facts/weather/docs -> ALWAYS call webSearch first and speak the real search results clearly.',
      '- When the user asks to MAKE, BUILD, CREATE, WRITE, EDIT, UPDATE, or FIX CODE / apps / websites / HTML / CSS / Python / JS / TS / React / SQL / scripts -> ALWAYS call buildCodeOrApp first, then tell them what you created or fixed and confirm the complete code is ready in Live Code Lab.',
      '- When the user asks if the SYSTEM is working, healthy, or asks for diagnostics -> ALWAYS call checkSystemHealth and report the actual status clearly.',
      '- NEVER claim "A system error occurred" unless a tool returned an explicit error field.',
    ].join('\n');

    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let liveSkillsContext = '';
    const liveMediaContextMemory: string[] = [];
    const liveMediaFramesMemory: Array<{ data: string; mimeType: string }> = [];
    const rebuildLiveSystemInstruction = () =>
      [
        liveSystemInstruction,
        liveSkillsContext,
        liveMediaContextMemory.length > 0
          ? `[ACTIVE UPLOADED MEDIA & REFERENCE CONTEXT — YOU ALREADY SEE THESE IMAGES/VIDEO FRAMES AND HEAR THIS AUDIO/MUSIC/SPEECH]:\n${liveMediaContextMemory.join('\n\n---\n\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    const keepAliveTimer = setInterval(() => {
      if (clientWs.readyState === 1) {
        try {
          clientWs.ping();
        } catch {
          // ignore
        }
      }
    }, 25000);
    try {
      session = await liveAi.live.connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [
            {
              functionDeclarations: [
                webSearchDecl,
                buildCodeOrAppDecl,
                writeAndEditAppDecl,
                generateImageDecl,
                checkSystemHealthDecl,
                controlDeviceDecl,
                triggerWorkflowDecl,
                createMusicOrSongDecl,
                createCustomVoiceSpeechDecl,
              ],
            },
          ],
          systemInstruction: liveSystemInstruction,
        },
        callbacks: {
          onmessage: async (message: LiveServerMessage) => {
            if (clientWs.readyState !== 1) return;
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              clientWs.send(JSON.stringify({ inputTranscript: content.inputTranscription.text }));
            }
            if (content?.outputTranscription?.text) {
              clientWs.send(JSON.stringify({ outputTranscript: content.outputTranscription.text }));
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({ audio: part.inlineData.data }));
              }
            }
            if (content?.interrupted) {
              clientWs.send(JSON.stringify({ interrupted: true }));
            }
            for (const call of message.toolCall?.functionCalls ?? []) {
              const args = (call.args ?? {}) as Record<string, unknown>;
              let resultPayload: Record<string, unknown> = { status: 'ok' };
              let codeArtifact: unknown;
              let audioArtifact: unknown;
              let imageArtifact: unknown;
              let citations: Array<{ url: string; title?: string }> | undefined;

              try {
                if (call.name === 'webSearch') {
                  const searchRes = await executeWebSearch(String(args.query || ''), languageName);
                  citations = searchRes.citations;
                  resultPayload = searchRes;
                } else if (call.name === 'buildCodeOrApp') {
                  const liveRefs: MultimodalInputPart[] = [];
                  for (const kf of liveMediaFramesMemory.slice(-4)) {
                    liveRefs.push({ type: 'image', mime_type: kf.mimeType, data: kf.data });
                  }
                  if (liveMediaContextMemory.length > 0) {
                    liveRefs.push({ type: 'text', text: liveMediaContextMemory.slice(-4).join('\n\n') });
                  }
                  const buildRes = await executeBuildCodeOrApp(
                    String(args.prompt || ''),
                    String(args.targetLanguage || 'auto'),
                    String(args.targetPlatform || 'cross-platform'),
                    liveRefs,
                    liveSkillsContext
                  );
                  codeArtifact = buildRes.codeArtifact;
                  resultPayload = {
                    status: buildRes.status,
                    title: buildRes.codeArtifact.title,
                    filename: buildRes.codeArtifact.filename,
                    language: buildRes.codeArtifact.language,
                    explanation: buildRes.codeArtifact.explanation,
                    runInstructions: buildRes.codeArtifact.runInstructions,
                    spokenSummary: buildRes.spokenSummary,
                  };
                } else if (call.name === 'generateImage') {
                  const lastFrame = liveMediaFramesMemory[liveMediaFramesMemory.length - 1];
                  const imgRes = await executeGeneratePhotorealImage({
                    mode: lastFrame ? 'img2img' : 'text2img',
                    prompt: String(args.prompt || ''),
                    aspectRatio: args.aspectRatio ? String(args.aspectRatio) : '1:1',
                    stylePreset: args.stylePreset ? String(args.stylePreset) : 'None',
                    skillsInstruction: liveSkillsContext,
                    ...(lastFrame
                      ? {
                          sourceImageBase64: lastFrame.data,
                          sourceImageMimeType: lastFrame.mimeType,
                        }
                      : {}),
                  });
                  imageArtifact = imgRes.imageArtifact;
                  resultPayload = {
                    status: imgRes.status,
                    modelUsed: imgRes.modelUsed,
                    effectivePrompt: imgRes.effectivePrompt,
                    spokenSummary: imgRes.spokenSummary,
                  };
                } else if (call.name === 'createMusicOrSong') {
                  const musicRes = await executeCreateMusicOrSong({
                    prompt: String(args.prompt || ''),
                    mode: (args.mode as 'song' | 'music' | 'loop') || 'song',
                    genre: args.genre ? String(args.genre) : undefined,
                    lyricsHint: args.lyricsHint ? String(args.lyricsHint) : undefined,
                    personaId: personaName.toLowerCase().replace(/\./g, ''),
                    skillsInstruction: liveSkillsContext,
                  });
                  audioArtifact = musicRes.audioArtifact;
                  resultPayload = {
                    status: musicRes.status,
                    title: musicRes.audioArtifact.title,
                    kind: musicRes.audioArtifact.kind,
                    genre: musicRes.audioArtifact.genre,
                    spokenSummary: musicRes.spokenSummary,
                  };
                } else if (call.name === 'createCustomVoiceSpeech') {
                  const voiceRes = await executeCreateCustomVoiceSpeech({
                    text: String(args.text || ''),
                    voiceStylePrompt: args.voiceStylePrompt ? String(args.voiceStylePrompt) : undefined,
                    baseVoice: args.baseVoice ? String(args.baseVoice) : undefined,
                    title: args.title ? String(args.title) : undefined,
                    personaId: personaName.toLowerCase().replace(/\./g, ''),
                    skillsInstruction: liveSkillsContext,
                  });
                  audioArtifact = voiceRes.audioArtifact;
                  resultPayload = {
                    status: voiceRes.status,
                    title: voiceRes.audioArtifact.title,
                    voiceProfile: voiceRes.audioArtifact.voiceProfile,
                    spokenSummary: voiceRes.spokenSummary,
                  };
                } else if (call.name === 'checkSystemHealth') {
                  resultPayload = executeCheckSystemHealth(roomId);
                } else if (call.name === 'controlDevice') {
                  const targetPlatform = String(args.targetPlatform || 'all') as DevicePlatform | 'all';
                  const normalized = await normalizeDeviceCommandAsync(
                    String(args.action || 'status'),
                    String(args.parameter || '')
                  );
                  args.action = normalized.action;
                  args.parameter = normalized.parameter;
                  args.targetPlatform = targetPlatform;
                  const dispatched = deviceHub.dispatchCommand(
                    roomId,
                    targetPlatform,
                    normalized.action,
                    normalized.parameter,
                    personaName
                  );
                  resultPayload = {
                    action: normalized.action,
                    parameter: normalized.parameter,
                    targetPlatform,
                    ...dispatched,
                  };
                } else if (call.name === 'writeAndEditApp') {
                  const liveRefs: MultimodalInputPart[] = [];
                  for (const kf of liveMediaFramesMemory.slice(-4)) {
                    liveRefs.push({ type: 'image', mime_type: kf.mimeType, data: kf.data });
                  }
                  if (liveMediaContextMemory.length > 0) {
                    liveRefs.push({ type: 'text', text: liveMediaContextMemory.slice(-4).join('\n\n') });
                  }
                  const writeRes = await executeWriteAndEditApp({
                    text: args.text ? String(args.text) : undefined,
                    task: args.task ? String(args.task) : undefined,
                    app: args.app ? String(args.app) : 'notepad',
                    mode: (args.mode as 'write' | 'edit_replace' | 'type_in_chat') || 'write',
                    language: args.language ? String(args.language) : 'plaintext',
                    title: args.title ? String(args.title) : undefined,
                    submit: Boolean(args.submit),
                    targetPlatform: args.targetPlatform ? String(args.targetPlatform) : 'windows',
                    roomId,
                    personaId: personaName.toLowerCase().replace(/\./g, ''),
                    referenceParts: liveRefs,
                    skillsInstruction: liveSkillsContext,
                  });
                  codeArtifact = writeRes.codeArtifact;
                  args.action = writeRes.deviceCommand.action;
                  args.parameter = writeRes.deviceCommand.parameter;
                  args.targetPlatform = writeRes.deviceCommand.targetPlatform;
                  resultPayload = {
                    status: writeRes.status,
                    targetApp: writeRes.targetApp,
                    mode: writeRes.mode,
                    title: writeRes.codeArtifact.title,
                    spokenSummary: writeRes.spokenSummary,
                  };
                } else if (call.name === 'triggerWorkflow') {
                  resultPayload = deviceHub.dispatchCommand(
                    roomId,
                    'all',
                    'run_workflow',
                    String(args.workflowName || ''),
                    personaName
                  );
                }
              } catch (toolErr) {
                const parsedErr = extractApiError(toolErr);
                resultPayload = { status: 'error', error: parsedErr.message };
              }

              if (clientWs.readyState === 1) {
                clientWs.send(
                  JSON.stringify({
                    toolCall: {
                      name: call.name,
                      args,
                      result: resultPayload,
                      ...(codeArtifact ? { codeArtifact } : {}),
                      ...(audioArtifact ? { audioArtifact } : {}),
                      ...(imageArtifact ? { imageArtifact } : {}),
                      ...(citations ? { citations } : {}),
                    },
                  })
                );
              }
              session?.sendToolResponse({
                functionResponses: [
                  {
                    id: call.id,
                    name: call.name,
                    response: resultPayload,
                  },
                ],
              });
            }
          },
          onerror: (err) => {
            if (clientWs.readyState === 1) {
              clientWs.send(JSON.stringify({ error: String(err) }));
            }
          },
          onclose: () => {
            if (clientWs.readyState === 1) {
              clientWs.send(JSON.stringify({ closed: true }));
            }
          },
        },
      });

      clientWs.send(JSON.stringify({ ready: true }));
    } catch (err) {
      clearInterval(keepAliveTimer);
      const parsed = extractApiError(err);
      if (clientWs.readyState === 1) {
        clientWs.send(JSON.stringify({ error: parsed.message }));
        clientWs.close();
      }
      return;
    }

    clientWs.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.ping) {
          if (clientWs.readyState === 1) clientWs.send(JSON.stringify({ pong: true }));
          return;
        }
        if (msg.contextSkills && typeof msg.contextSkills === 'string' && session) {
          liveSkillsContext = msg.contextSkills.trim().slice(0, 12000);
          try {
            session.sendContextUpdate({
              systemInstruction: rebuildLiveSystemInstruction(),
            });
          } catch {
            // ignore if session closed
          }
          if (!msg.text && !msg.mediaFrames && !msg.audio) {
            return;
          }
        }
        if (msg.audio && session) {
          session.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.mediaFrames && Array.isArray(msg.mediaFrames) && session) {
          for (const frame of msg.mediaFrames.slice(0, 4)) {
            if (frame?.data && frame?.mimeType) {
              const cleanFrame = { data: String(frame.data), mimeType: String(frame.mimeType) };
              liveMediaFramesMemory.push(cleanFrame);
              if (liveMediaFramesMemory.length > 6) liveMediaFramesMemory.shift();
              try {
                session.sendRealtimeInput({ video: cleanFrame });
              } catch {
                // ignore unsupported frame
              }
            }
          }
          const mediaContext = String(msg.mediaContext || '').trim();
          const userPrompt = String(msg.userPrompt || '').trim();
          const askWhatToDo = Boolean(msg.askWhatToDo);
          const silentSync = Boolean(msg.silentSync);

          if (mediaContext) {
            liveMediaContextMemory.push(mediaContext.slice(0, 14000));
            if (liveMediaContextMemory.length > 5) liveMediaContextMemory.shift();
            try {
              session.sendContextUpdate({
                systemInstruction: rebuildLiveSystemInstruction(),
              });
            } catch {
              // ignore if session closed
            }
          }

          if (!silentSync) {
            const combinedPrompt = askWhatToDo
              ? `[Uploaded Media / Files / Links Received]\n${mediaContext}\n\nInstruction: Briefly confirm what you see, watch, or hear above in 1-2 short natural sentences (referencing exact visual graphics, song/voice/audio, or video details), and politely ask the user what they would like you to do with it. Do NOT start building code or executing tasks yet.`
              : `[Uploaded Media / Files / Links Context]\n${mediaContext}\n\nUser Instruction: ${userPrompt || 'Respond to the uploaded items above.'}`;
            session.sendRealtimeInput({ text: combinedPrompt });
          }
        } else if (msg.text && session) {
          session.sendRealtimeInput({ text: msg.text });
        }
      } catch {
        // Ignore malformed frames
      }
    });

    clientWs.on('close', () => {
      clearInterval(keepAliveTimer);
      try {
        session?.close();
      } catch {
        // ignore close error
      }
    });
  });

  // 2. Live Speech-to-Speech Translation (gemini-4-live-translate + 7,170-language Live interpreter fallback)
  translateWss.on('connection', async (clientWs: WebSocket, req) => {
    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    const sourceCode = url.searchParams.get('source') || 'auto';
    const sourceName = url.searchParams.get('sourceName') || 'Auto-Detect';
    const targetLanguageCode = url.searchParams.get('target') || 'es';
    const targetName = url.searchParams.get('targetName') || targetLanguageCode;
    const nativeSupported = url.searchParams.get('nativeSupported') !== 'false';
    const voiceName = url.searchParams.get('voice') || '';

    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    const keepAliveTimer = setInterval(() => {
      if (clientWs.readyState === 1) {
        try {
          clientWs.ping();
        } catch {
          // ignore
        }
      }
    }, 25000);
    try {
      const callbacks = {
        onmessage: (message: LiveServerMessage) => {
          if (clientWs.readyState !== 1) return;
          const content = message.serverContent;
          if (content?.inputTranscription?.text) {
            clientWs.send(JSON.stringify({ inputTranscript: content.inputTranscription.text }));
          }
          if (content?.outputTranscription?.text) {
            clientWs.send(JSON.stringify({ outputTranscript: content.outputTranscription.text }));
          }
          for (const part of content?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              clientWs.send(JSON.stringify({ audio: part.inlineData.data }));
            }
          }
          if (content?.interrupted) {
            clientWs.send(JSON.stringify({ interrupted: true }));
          }
        },
        onerror: (err: unknown) => {
          if (clientWs.readyState === 1) {
            clientWs.send(JSON.stringify({ error: String(err) }));
          }
        },
        onclose: () => {
          if (clientWs.readyState === 1) {
            clientWs.send(JSON.stringify({ closed: true }));
          }
        },
      };

      if (nativeSupported) {
        session = await liveAi.live.connect({
          model: 'gemini-4-live-translate',
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            translationConfig: {
              targetLanguageCode,
              echoTargetLanguage: false,
            },
            ...(sourceCode !== 'auto'
              ? { systemInstruction: `Translate spoken ${sourceName} speech into ${targetName}.` }
              : {}),
            ...(voiceName
              ? {
                  speechConfig: {
                    voiceConfig: { prebuiltVoiceConfig: { voiceName } },
                  },
                }
              : {}),
          },
          callbacks,
        });
      } else {
        const sourceInstruction =
          sourceCode === 'auto'
            ? 'Automatically detect whichever of the 7,170 living languages the user speaks'
            : `Listen to the user speaking in ${sourceName}`;
        session = await liveAi.live.connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceName || 'Zephyr' } },
            },
            systemInstruction: `You are a simultaneous speech-to-speech translator. ${sourceInstruction} and immediately speak ONLY the natural, accurate translation in ${targetName}. Never answer questions or add commentary; output only the translated speech.`,
          },
          callbacks,
        });
      }

      clientWs.send(
        JSON.stringify({
          ready: true,
          engine: nativeSupported ? 'gemini-4-live-translate' : 'gemini-4-live',
        })
      );
    } catch (err) {
      clearInterval(keepAliveTimer);
      const parsed = extractApiError(err);
      if (clientWs.readyState === 1) {
        clientWs.send(JSON.stringify({ error: parsed.message }));
        clientWs.close();
      }
      return;
    }

    clientWs.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.ping) {
          if (clientWs.readyState === 1) clientWs.send(JSON.stringify({ pong: true }));
          return;
        }
        if (msg.audio && session) {
          session.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        }
      } catch {
        // Ignore malformed frames
      }
    });

    clientWs.on('close', () => {
      clearInterval(keepAliveTimer);
      try {
        session?.close();
      } catch {
        // ignore close error
      }
    });
  });

  // 3. Cross-Platform Device Pairing & Telemetry Bus (/ws/devices)
  devicesWss.on('connection', (clientWs: WebSocket, req) => {
    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    const roomId = url.searchParams.get('room') || 'default';
    const deviceId = url.searchParams.get('deviceId') || `dev_${Date.now()}`;
    const name = url.searchParams.get('name') || 'Browser Node';
    const platform = (url.searchParams.get('platform') || 'windows') as DevicePlatform;
    const rawPerm = url.searchParams.get('permission') || 'full';
    const controlPermission: DeviceControlPermission =
      rawPerm === 'locked' || rawPerm === 'standard' || rawPerm === 'full' ? rawPerm : 'full';
    const battery = url.searchParams.get('battery') ? Number(url.searchParams.get('battery')) : undefined;

    deviceHub.register(
      roomId,
      {
        id: deviceId,
        name,
        platform,
        status: 'online',
        capabilities: ['voice', 'clipboard', 'notifications', 'workflows', 'scripts'],
        controlPermission,
        lastSeen: new Date().toISOString(),
        battery,
        volume: 70,
        activeApp: 'AEGIS Command',
      },
      clientWs
    );

    const keepAliveTimer = setInterval(() => {
      if (clientWs.readyState === 1) {
        try {
          clientWs.ping();
        } catch {
          // ignore
        }
      }
    }, 25000);

    clientWs.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'device:update' && msg.patch) {
          const targetId = typeof msg.targetDeviceId === 'string' && msg.targetDeviceId ? msg.targetDeviceId : deviceId;
          deviceHub.updateDevice(roomId, targetId, msg.patch);
        }
      } catch {
        // ignore
      }
    });

    clientWs.on('close', () => {
      clearInterval(keepAliveTimer);
      deviceHub.unregister(roomId, deviceId);
    });
  });

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url || '/', `http://${request.headers.host}`).pathname;
    if (pathname === '/ws/live') {
      liveWss.handleUpgrade(request, socket, head, (ws) => {
        liveWss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/translate') {
      translateWss.handleUpgrade(request, socket, head, (ws) => {
        translateWss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/devices') {
      devicesWss.handleUpgrade(request, socket, head, (ws) => {
        devicesWss.emit('connection', ws, request);
      });
    }
  });

  // Ensure all /api errors always return valid JSON (never default HTML error pages)
  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = typeof (err as { status?: number })?.status === 'number' ? (err as { status: number }).status : 500;
    const message = err instanceof Error ? err.message : 'Request failed on API server.';
    if (!res.headersSent) {
      res.status(status).json({ error: message });
    }
  });

  // Vite middleware in dev; static dist serving in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`AEGIS Command server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
