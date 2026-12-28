import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { GoogleGenAI } from '@google/genai';

const execFileAsync = promisify(execFile);

export const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  m4v: 'video/mp4',
  '3gp': 'video/3gpp',
  wmv: 'video/x-ms-wmv',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  opus: 'audio/opus',
  amr: 'audio/amr',
  wma: 'audio/x-ms-wma',
  aiff: 'audio/aiff',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export function normalizeMediaMime(rawMime: string, filename = ''): string {
  const mime = String(rawMime || '').toLowerCase().trim().split(';')[0];
  const ext = filename.toLowerCase().split('.').pop() || '';

  if (mime === 'audio/mp3' || mime === 'audio/mpeg3' || mime === 'audio/x-mpeg') return 'audio/mpeg';
  if (mime === 'audio/x-wav' || mime === 'audio/wave') return 'audio/wav';
  if (mime === 'audio/x-m4a' || mime === 'audio/m4a') return 'audio/mp4';
  if (mime === 'audio/x-aac') return 'audio/aac';
  if (mime === 'audio/x-flac') return 'audio/flac';
  if (mime === 'video/x-m4v') return 'video/mp4';
  if (mime === 'image/jpg') return 'image/jpeg';

  if (mime && mime !== 'application/octet-stream') return mime;
  return EXT_TO_MIME[ext] || mime || 'application/octet-stream';
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  } else if (ipVersion === 6) {
    if (host === '::1' || host === '::' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
      return true;
    }
  }
  return false;
}

export function isSafePublicUrl(rawUrl: string): URL | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (isPrivateOrBlockedHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"'`)\]]+/gi) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,!?;:'")\]>]+$/, '');
    const valid = isSafePublicUrl(cleaned);
    if (valid && !seen.has(valid.toString())) {
      seen.add(valid.toString());
      out.push(valid.toString());
      if (out.length >= 4) break;
    }
  }
  return out;
}

function decodeHtmlText(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractReadableFromHtml(html: string): {
  title: string;
  description: string;
  bodyText: string;
  mediaHints: string[];
} {
  const titleMatch =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);

  const title = decodeHtmlText(titleMatch?.[1] || '');
  const description = decodeHtmlText(descMatch?.[1] || '');

  const mediaHints: string[] = [];
  for (const m of html.matchAll(/<(?:video|audio|source|iframe)[^>]+src=["']([^"']+)["']/gi)) {
    if (m[1]) mediaHints.push(m[1].slice(0, 220));
    if (mediaHints.length >= 6) break;
  }

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<(br|p|div|li|h[1-6]|tr|section|article)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const lines = stripped
    .split('\n')
    .map((l) => decodeHtmlText(l))
    .filter((l) => l.length > 0);

  const bodyText = lines.join('\n').slice(0, 9000);
  return { title, description, bodyText, mediaHints };
}

export async function fetchWebsiteContentForAi(rawUrl: string): Promise<{
  url: string;
  title: string;
  summaryText: string;
  ok: boolean;
}> {
  const parsed = isSafePublicUrl(rawUrl);
  if (!parsed) {
    return {
      url: rawUrl,
      title: rawUrl,
      summaryText: `[Link blocked or invalid URL: ${rawUrl}]`,
      ok: false,
    };
  }
  const finalUrl = parsed.toString();
  const isYoutube = /(?:youtube\.com|youtu\.be)$/i.test(parsed.hostname.replace(/^www\./, ''));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);

  try {
    let ytMetaLine = '';
    if (isYoutube) {
      try {
        const oembedRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(finalUrl)}&format=json`,
          { signal: controller.signal }
        );
        if (oembedRes.ok) {
          const oe = (await oembedRes.json()) as { title?: string; author_name?: string; provider_name?: string };
          ytMetaLine = `YouTube Video Title: "${oe.title || 'Unknown'}" · Channel/Creator: ${oe.author_name || 'Unknown'}`;
        }
      } catch {
        // ignore oembed failure
      }
    }

    const res = await fetch(finalUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8',
      },
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawBody = await res.text();
    clearTimeout(timer);

    if (!res.ok && !ytMetaLine) {
      return {
        url: finalUrl,
        title: parsed.hostname,
        summaryText: `[Website ${finalUrl} returned HTTP ${res.status}. ${extractReadableFromHtml(rawBody).bodyText.slice(0, 1200)}]`,
        ok: false,
      };
    }

    if (contentType.includes('application/json')) {
      return {
        url: finalUrl,
        title: `JSON · ${parsed.hostname}`,
        summaryText: `[Website JSON Response from ${finalUrl}]:\n${rawBody.slice(0, 9000)}`,
        ok: true,
      };
    }

    if (contentType.includes('text/plain') || contentType.includes('text/markdown') || contentType.includes('javascript')) {
      return {
        url: finalUrl,
        title: `${parsed.hostname}${parsed.pathname}`,
        summaryText: `[Raw Text/Code from ${finalUrl}]:\n${rawBody.slice(0, 9000)}`,
        ok: true,
      };
    }

    const extracted = extractReadableFromHtml(rawBody);
    const resolvedTitle = extracted.title || ytMetaLine || parsed.hostname;
    const parts = [
      `[Website Link Read: ${finalUrl}]`,
      `Page Title: ${resolvedTitle}`,
      ytMetaLine || '',
      extracted.description ? `Meta Description: ${extracted.description}` : '',
      extracted.mediaHints.length > 0 ? `Embedded Media URLs: ${extracted.mediaHints.join(', ')}` : '',
      extracted.bodyText ? `Visible Page Content:\n${extracted.bodyText}` : '',
    ].filter(Boolean);

    return {
      url: finalUrl,
      title: resolvedTitle,
      summaryText: parts.join('\n\n').slice(0, 10500),
      ok: true,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      url: finalUrl,
      title: parsed.hostname,
      summaryText: `[Could not directly download ${finalUrl} (${err instanceof Error ? err.message : 'network error'}). If needed, use webSearch with URL/domain "${finalUrl}".]`,
      ok: false,
    };
  }
}

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
const UPLOAD_STORE_DIR = path.join(os.tmpdir(), 'aegis-uploads');

interface StoredUploadMeta {
  filePath: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: number;
}

const uploadedFilesRegistry = new Map<string, StoredUploadMeta>();

async function cleanupExpiredUploads() {
  const cutoff = Date.now() - 90 * 60 * 1000;
  for (const [id, meta] of uploadedFilesRegistry.entries()) {
    if (meta.createdAt < cutoff) {
      uploadedFilesRegistry.delete(id);
      await fs.rm(meta.filePath, { force: true }).catch(() => undefined);
    }
  }
}

export async function registerUploadedChunk(params: {
  uploadId: string;
  chunkIndex: number;
  totalChunks: number;
  fileName: string;
  mimeType: string;
  chunkBuffer: Buffer;
}): Promise<{ completed: boolean; uploadId: string; fileName: string; mimeType: string; size: number }> {
  const safeId = String(params.uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId || safeId.length < 6 || safeId.length > 80) {
    throw new Error('Invalid upload identifier.');
  }
  const idx = Math.floor(Number(params.chunkIndex));
  const total = Math.floor(Number(params.totalChunks));
  if (!Number.isFinite(idx) || !Number.isFinite(total) || idx < 0 || total < 1 || total > 200 || idx >= total) {
    throw new Error('Invalid chunk index or count.');
  }
  if (!params.chunkBuffer || params.chunkBuffer.length === 0) {
    throw new Error('Uploaded file chunk is empty.');
  }

  await fs.mkdir(UPLOAD_STORE_DIR, { recursive: true });
  void cleanupExpiredUploads();

  const safeName =
    String(params.fileName || 'upload.bin')
      .replace(/[\r\n\0\/\\]+/g, '_')
      .slice(0, 140) || 'upload.bin';
  const normalizedMime = normalizeMediaMime(params.mimeType || '', safeName);
  const chunkDir = path.join(UPLOAD_STORE_DIR, `${safeId}.parts`);
  await fs.mkdir(chunkDir, { recursive: true });
  const partPath = path.join(chunkDir, `part_${String(idx).padStart(5, '0')}`);
  await fs.writeFile(partPath, params.chunkBuffer);

  const partFiles = await fs.readdir(chunkDir);
  if (partFiles.length < total) {
    return {
      completed: false,
      uploadId: safeId,
      fileName: safeName,
      mimeType: normalizedMime,
      size: params.chunkBuffer.length,
    };
  }

  const ext = (safeName.toLowerCase().split('.').pop() || 'bin').replace(/[^a-z0-9]/g, '') || 'bin';
  const finalPath = path.join(UPLOAD_STORE_DIR, `${safeId}.${ext}`);
  const outHandle = await fs.open(finalPath, 'w');
  let totalSize = 0;
  try {
    for (let i = 0; i < total; i++) {
      const p = path.join(chunkDir, `part_${String(i).padStart(5, '0')}`);
      const buf = await fs.readFile(p);
      totalSize += buf.length;
      if (totalSize > MAX_UPLOAD_BYTES) {
        throw new Error(`Uploaded file "${safeName}" exceeds the 200 MB limit.`);
      }
      await outHandle.write(buf);
    }
  } finally {
    await outHandle.close();
    await fs.rm(chunkDir, { recursive: true, force: true }).catch(() => undefined);
  }

  uploadedFilesRegistry.set(safeId, {
    filePath: finalPath,
    fileName: safeName,
    mimeType: normalizedMime,
    size: totalSize,
    createdAt: Date.now(),
  });

  return {
    completed: true,
    uploadId: safeId,
    fileName: safeName,
    mimeType: normalizedMime,
    size: totalSize,
  };
}

export async function resolveUploadedFile(uploadId: string): Promise<StoredUploadMeta | null> {
  const safeId = String(uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return null;
  const meta = uploadedFilesRegistry.get(safeId);
  if (!meta) return null;
  try {
    await fs.access(meta.filePath);
    return meta;
  } catch {
    uploadedFilesRegistry.delete(safeId);
    return null;
  }
}

export async function extractVideoKeyframesAndAudioFromPath(inPath: string): Promise<{
  keyframes: Array<{ data: string; mimeType: string }>;
  audioMp3Base64: string | null;
  proxyMp4Base64: string | null;
  durationSec: number | null;
}> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aegis-vid-'));
  const keyframes: Array<{ data: string; mimeType: string }> = [];
  let audioMp3Base64: string | null = null;
  let proxyMp4Base64: string | null = null;
  let durationSec: number | null = null;

  try {
    let sourceSize = 0;
    try {
      const stat = await fs.stat(inPath);
      sourceSize = stat.size;
    } catch {
      // ignore stat failure
    }

    try {
      const { stdout } = await execFileAsync(
        'ffprobe',
        ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', inPath],
        { timeout: 6000 }
      );
      const parsed = Number.parseFloat(String(stdout || '').trim());
      if (Number.isFinite(parsed) && parsed > 0) durationSec = parsed;
    } catch {
      // ignore duration probe errors
    }

    const dur = durationSec && durationSec > 0 ? durationSec : 4;
    const timestamps =
      dur <= 1.2
        ? [0.1, Math.max(0.2, dur * 0.5)]
        : [Math.min(0.25, dur * 0.1), dur * 0.28, dur * 0.56, Math.max(0.3, dur * 0.84)];

    await Promise.all([
      ...timestamps.map(async (ts, idx) => {
        const framePath = path.join(tempDir, `frame_${idx}.jpg`);
        try {
          await execFileAsync(
            'ffmpeg',
            [
              '-y',
              '-ss',
              ts.toFixed(2),
              '-i',
              inPath,
              '-frames:v',
              '1',
              '-vf',
              "scale='min(720,iw)':-2",
              '-q:v',
              '4',
              framePath,
            ],
            { timeout: 8000 }
          );
          const buf = await fs.readFile(framePath);
          if (buf.length > 0 && buf.length <= 2 * 1024 * 1024) {
            keyframes.push({ data: buf.toString('base64'), mimeType: 'image/jpeg' });
          }
        } catch {
          // ignore single frame extraction miss
        }
      }),
      (async () => {
        const outAudioPath = path.join(tempDir, 'audio.mp3');
        try {
          await execFileAsync(
            'ffmpeg',
            ['-y', '-i', inPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '64k', '-t', '240', outAudioPath],
            { timeout: 14000 }
          );
          const audioBuf = await fs.readFile(outAudioPath);
          if (audioBuf.length > 100 && audioBuf.length <= 10 * 1024 * 1024) {
            audioMp3Base64 = audioBuf.toString('base64');
          }
        } catch {
          // Video has no audio stream or audio codec unsupported
        }
      })(),
      (async () => {
        if (sourceSize > 11 * 1024 * 1024) {
          const proxyPath = path.join(tempDir, 'proxy.mp4');
          try {
            await execFileAsync(
              'ffmpeg',
              [
                '-y',
                '-i',
                inPath,
                '-t',
                '90',
                '-vf',
                "scale='min(640,iw)':-2",
                '-r',
                '10',
                '-c:v',
                'libx264',
                '-preset',
                'veryfast',
                '-crf',
                '32',
                '-c:a',
                'aac',
                '-b:a',
                '48k',
                '-movflags',
                '+faststart',
                proxyPath,
              ],
              { timeout: 22000 }
            );
            const proxyBuf = await fs.readFile(proxyPath);
            if (proxyBuf.length > 100 && proxyBuf.length <= 11.5 * 1024 * 1024) {
              proxyMp4Base64 = proxyBuf.toString('base64');
            }
          } catch {
            // Proxy compression best-effort; keyframes + audio still provide complete coverage
          }
        }
      })(),
    ]);
  } catch {
    // ffmpeg unavailable or unreadable file
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }

  return { keyframes, audioMp3Base64, proxyMp4Base64, durationSec };
}

export async function extractVideoKeyframesAndAudio(
  videoBuffer: Buffer,
  filename = 'video.mp4'
): Promise<{
  keyframes: Array<{ data: string; mimeType: string }>;
  audioMp3Base64: string | null;
  proxyMp4Base64: string | null;
  durationSec: number | null;
}> {
  const safeExt = (filename.toLowerCase().split('.').pop() || 'mp4').replace(/[^a-z0-9]/g, '') || 'mp4';
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aegis-vbuf-'));
  const inPath = path.join(tempDir, `input.${safeExt}`);
  try {
    await fs.writeFile(inPath, videoBuffer);
    return await extractVideoKeyframesAndAudioFromPath(inPath);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function normalizeAudioPathToMp3(inPath: string): Promise<{ dataBase64: string; mimeType: string } | null> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aegis-aud-'));
  const outPath = path.join(tempDir, 'normalized.mp3');
  try {
    await execFileAsync(
      'ffmpeg',
      ['-y', '-i', inPath, '-vn', '-ac', '1', '-ar', '24000', '-b:a', '96k', '-t', '300', outPath],
      { timeout: 14000 }
    );
    const outBuf = await fs.readFile(outPath);
    if (outBuf.length > 100 && outBuf.length <= 12 * 1024 * 1024) {
      return { dataBase64: outBuf.toString('base64'), mimeType: 'audio/mpeg' };
    }
  } catch {
    return null;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
  return null;
}

export async function normalizeAudioToMp3(
  audioBuffer: Buffer,
  filename = 'audio.bin'
): Promise<{ dataBase64: string; mimeType: string } | null> {
  const safeExt = (filename.toLowerCase().split('.').pop() || 'bin').replace(/[^a-z0-9]/g, '') || 'bin';
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aegis-abuf-'));
  const inPath = path.join(tempDir, `input.${safeExt}`);
  try {
    await fs.writeFile(inPath, audioBuffer);
    return await normalizeAudioPathToMp3(inPath);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export interface RawAttachmentInput {
  name?: unknown;
  mimeType?: unknown;
  kind?: unknown;
  uploadId?: unknown;
  dataBase64?: unknown;
  textContent?: unknown;
  url?: unknown;
}

export async function resolveAttachmentBinary(
  rawItem: RawAttachmentInput,
  fallbackName: string,
  resolvedMime: string
): Promise<{
  buffer: Buffer | null;
  filePath: string | null;
  byteLength: number;
  mimeType: string;
}> {
  if (typeof rawItem.uploadId === 'string' && rawItem.uploadId.trim()) {
    const meta = await resolveUploadedFile(rawItem.uploadId.trim());
    if (meta) {
      return {
        buffer: null,
        filePath: meta.filePath,
        byteLength: meta.size,
        mimeType: normalizeMediaMime(meta.mimeType || resolvedMime, fallbackName),
      };
    }
  }

  const rawB64Candidate =
    typeof rawItem.dataBase64 === 'string'
      ? rawItem.dataBase64
      : typeof (rawItem as { base64Data?: unknown }).base64Data === 'string'
        ? String((rawItem as { base64Data?: unknown }).base64Data)
        : '';
  const base64Raw = rawB64Candidate.replace(/^data:[^;]+;base64,/, '').trim();
  if (!base64Raw) {
    return { buffer: null, filePath: null, byteLength: 0, mimeType: resolvedMime };
  }
  const buffer = Buffer.from(base64Raw, 'base64');
  return {
    buffer,
    filePath: null,
    byteLength: buffer.length,
    mimeType: resolvedMime,
  };
}

export interface LiveIngestResult {
  perceptionSummary: string;
  mediaFrames: Array<{ data: string; mimeType: string }>;
  citations: Array<{ url: string; title?: string }>;
  itemLabels: string[];
}

export async function inspectMediaBatchForLive(params: {
  attachments: RawAttachmentInput[];
  promptUrls: string[];
  ai: GoogleGenAI;
  audioAi: GoogleGenAI;
  runWithFreeModelFallback: <T>(
    runner: (modelName: string) => Promise<T>,
    preferredModel?: string
  ) => Promise<{ result: T; modelUsed: string }>;
  getFullInteractionText: (interaction: {
    output_text?: string;
    steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  }) => string;
}): Promise<LiveIngestResult> {
  const { attachments, promptUrls, ai, audioAi, runWithFreeModelFallback, getFullInteractionText } = params;
  const sections: string[] = [];
  const mediaFrames: Array<{ data: string; mimeType: string }> = [];
  const citations: Array<{ url: string; title?: string }> = [];
  const itemLabels: string[] = [];
  const seenUrls = new Set<string>();

  for (const urlStr of promptUrls.slice(0, 4)) {
    if (seenUrls.has(urlStr)) continue;
    seenUrls.add(urlStr);
    const fetched = await fetchWebsiteContentForAi(urlStr);
    sections.push(fetched.summaryText);
    citations.push({ url: fetched.url, title: fetched.title });
    itemLabels.push(`${fetched.title} (link)`);
  }

  for (const rawItem of attachments.slice(0, 5)) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const safeName =
      String(rawItem.name || 'uploaded-item')
        .replace(/[\r\n\0\/\\]+/g, '_')
        .slice(0, 120) || 'uploaded-item';
    const rawMime = normalizeMediaMime(String(rawItem.mimeType || ''), safeName);
    const kind = String(rawItem.kind || '');

    if (kind === 'link' || typeof rawItem.url === 'string') {
      const targetUrl = String(rawItem.url || rawItem.textContent || '').trim();
      const safeUrl = isSafePublicUrl(targetUrl)?.toString() || targetUrl;
      if (safeUrl && !seenUrls.has(safeUrl)) {
        seenUrls.add(safeUrl);
        const fetched = await fetchWebsiteContentForAi(safeUrl);
        sections.push(fetched.summaryText);
        citations.push({ url: fetched.url, title: fetched.title });
        itemLabels.push(`${fetched.title} (link)`);
      }
      continue;
    }

    if (
      kind === 'text' ||
      (typeof rawItem.textContent === 'string' &&
        !rawMime.startsWith('image/') &&
        !rawMime.startsWith('video/') &&
        !rawMime.startsWith('audio/') &&
        !ALLOWED_DOC_MIMES.has(rawMime))
    ) {
      const textContent = String(rawItem.textContent || '').slice(0, 18000);
      if (textContent.trim()) {
        sections.push(`[Uploaded File "${safeName}" (${rawMime})]:\n\`\`\`\n${textContent}\n\`\`\``);
        itemLabels.push(`${safeName} (code/text)`);
      }
      continue;
    }

    const resolvedBin = await resolveAttachmentBinary(rawItem, safeName, rawMime);
    if (resolvedBin.byteLength <= 0) continue;
    if (resolvedBin.byteLength > MAX_UPLOAD_BYTES) {
      sections.push(`[Attachment "${safeName}" skipped: exceeds 200 MB limit.]`);
      continue;
    }

    const readResolvedBuffer = async () =>
      resolvedBin.buffer ?? (resolvedBin.filePath ? await fs.readFile(resolvedBin.filePath) : Buffer.alloc(0));

    const buildPart = async (partType: 'image' | 'video' | 'audio' | 'document', customB64?: string, mime = resolvedBin.mimeType) => {
      if (customB64) {
        return { type: partType, mime_type: mime, data: customB64 };
      }
      const buf = await readResolvedBuffer();
      if (buf.length > 12 * 1024 * 1024) {
        const uploaded = await ai.files.upload({
          file: new Blob([new Uint8Array(buf)], { type: mime }),
          config: { mimeType: mime, displayName: safeName },
        });
        return { type: partType, mime_type: mime, uri: uploaded.uri! };
      }
      return { type: partType, mime_type: mime, data: buf.toString('base64') };
    };

    try {
      if (resolvedBin.mimeType.startsWith('image/')) {
        const imgBuf = await readResolvedBuffer();
        const imgB64 = imgBuf.toString('base64');
        if (
          imgBuf.length <= 4 * 1024 * 1024 &&
          (resolvedBin.mimeType === 'image/jpeg' || resolvedBin.mimeType === 'image/png' || resolvedBin.mimeType === 'image/webp')
        ) {
          mediaFrames.push({ data: imgB64, mimeType: resolvedBin.mimeType });
        }
        const imgPart = await buildPart('image', imgBuf.length <= 12 * 1024 * 1024 ? imgB64 : undefined);
        const { result } = await runWithFreeModelFallback(
          (modelName) =>
            ai.interactions.create({
              model: modelName,
              input: [
                imgPart as never,
                {
                  type: 'text',
                  text: `Inspect this uploaded image "${safeName}" in complete detail. Describe every visual element, objects, people, UI layout, colors, and transcribe ALL visible text or code verbatim.`,
                },
              ],
              generation_config: { thinking_level: 'minimal' },
              store: false,
            }),
          'gemini-3.5-flash-lite'
        );
        const desc = (getFullInteractionText(result) || result.output_text || '').trim();
        sections.push(`[Uploaded Image "${safeName}" Visual Inspection]:\n${desc}`);
        itemLabels.push(`${safeName} (image)`);
      } else if (resolvedBin.mimeType.startsWith('video/')) {
        const extracted = resolvedBin.filePath
          ? await extractVideoKeyframesAndAudioFromPath(resolvedBin.filePath)
          : await extractVideoKeyframesAndAudio(await readResolvedBuffer(), safeName);

        for (const kf of extracted.keyframes.slice(0, 3)) {
          mediaFrames.push(kf);
        }

        const vidPromise = (async () => {
          try {
            const vidPart = extracted.proxyMp4Base64
              ? { type: 'video', mime_type: 'video/mp4', data: extracted.proxyMp4Base64 }
              : await buildPart('video');
            const { result } = await runWithFreeModelFallback(
              (modelName) =>
                ai.interactions.create({
                  model: modelName,
                  input: [
                    vidPart as never,
                    {
                      type: 'text',
                      text: `Watch ALL visual frames AND listen to ALL audio in this video "${safeName}"${
                        extracted.durationSec ? ` (~${extracted.durationSec.toFixed(1)}s)` : ''
                      }. Provide exact details:\n1) VISUALS, GRAPHICS & GAMEPLAY: art style, colors, characters, HUD/UI, objects, visible text.\n2) MOTION, ANIMATION & PHYSICS: exact movement mechanics, controls, speed, gravity/bouncing, collisions, enemy patterns, particle effects.\n3) VIDEO SOUND, MUSIC & SPEECH: transcribe spoken words/lyrics, voices, music genre, and SFX.`,
                    },
                  ],
                  generation_config: { thinking_level: 'minimal' },
                  store: false,
                }),
              'gemini-3.5-flash-lite'
            );
            return (getFullInteractionText(result) || result.output_text || '').trim();
          } catch {
            if (extracted.keyframes.length > 0) {
              const kfParts: Array<Record<string, unknown>> = extracted.keyframes.map((kf) => ({
                type: 'image',
                data: kf.data,
                mime_type: kf.mimeType,
              }));
              kfParts.push({
                type: 'text',
                text: `These are sequential keyframes extracted from video "${safeName}". Describe the visual graphics, UI, characters, inferred motion/physics, and gameplay in detail.`,
              });
              const { result } = await runWithFreeModelFallback(
                (modelName) =>
                  ai.interactions.create({
                    model: modelName,
                    input: kfParts as never,
                    generation_config: { thinking_level: 'minimal' },
                    store: false,
                  }),
                'gemini-3.5-flash-lite'
              );
              return (getFullInteractionText(result) || result.output_text || '').trim();
            }
            return '';
          }
        })();

        const audioPromise = (async () => {
          if (!extracted.audioMp3Base64) return '';
          let heardTranscript = '';
          let heardMusic = '';
          await Promise.all([
            (async () => {
              try {
                const tr = await audioAi.interactions.create({
                  model: 'gemini-3.5-transcribe',
                  input: [
                    { type: 'audio', data: extracted.audioMp3Base64!, mime_type: 'audio/mpeg' },
                    {
                      type: 'text',
                      text: 'Transcribe EVERY spoken line, dialogue, or song lyric heard in this video audio verbatim.',
                    },
                  ],
                  store: false,
                });
                heardTranscript = (getFullInteractionText(tr) || tr.output_text || '').trim();
              } catch {
                // ignore transcribe error
              }
            })(),
            (async () => {
              try {
                const { result } = await runWithFreeModelFallback(
                  (modelName) =>
                    ai.interactions.create({
                      model: modelName,
                      input: [
                        { type: 'audio', data: extracted.audioMp3Base64!, mime_type: 'audio/mpeg' },
                        {
                          type: 'text',
                          text: `Listen closely to the soundtrack of video "${safeName}". Describe any singing/spoken voices (gender, tone, words), music genre, instruments, tempo/beat, and game/video sound effects.`,
                        },
                      ],
                      generation_config: { thinking_level: 'minimal' },
                      store: false,
                    }),
                  'gemini-3.5-flash-lite'
                );
                heardMusic = (getFullInteractionText(result) || result.output_text || '').trim();
              } catch {
                // ignore audio analysis fallback error
              }
            })(),
          ]);
          return [
            heardTranscript ? `Extracted Soundtrack Transcript/Lyrics:\n${heardTranscript}` : '',
            heardMusic ? `Extracted Soundtrack Music & Audio Analysis:\n${heardMusic}` : '',
          ]
            .filter(Boolean)
            .join('\n\n');
        })();

        const [vidDesc, audDesc] = await Promise.all([vidPromise, audioPromise]);
        const combinedVideoReport = [vidDesc, audDesc].filter(Boolean).join('\n\n');
        sections.push(
          `[Uploaded Video "${safeName}" (Watched Visual Frames + Motion/Physics + Audio Track)]:\n${
            combinedVideoReport || 'Video received and keyframes attached.'
          }`
        );
        itemLabels.push(`${safeName} (video+audio)`);
      } else if (resolvedBin.mimeType.startsWith('audio/')) {
        let workB64 = '';
        let workMime = resolvedBin.mimeType;

        const needsMp3Normalization =
          (resolvedBin.mimeType !== 'audio/mpeg' && resolvedBin.mimeType !== 'audio/wav') ||
          resolvedBin.byteLength > 8 * 1024 * 1024;
        if (needsMp3Normalization) {
          const normalized = resolvedBin.filePath
            ? await normalizeAudioPathToMp3(resolvedBin.filePath)
            : await normalizeAudioToMp3(await readResolvedBuffer(), safeName);
          if (normalized) {
            workB64 = normalized.dataBase64;
            workMime = normalized.mimeType;
          }
        }
        if (!workB64) {
          workB64 = (await readResolvedBuffer()).toString('base64');
        }

        let verbatimTranscript = '';
        let audioAnalysis = '';

        await Promise.all([
          (async () => {
            if (Buffer.byteLength(workB64, 'base64') > 12 * 1024 * 1024) return;
            try {
              const tr = await audioAi.interactions.create({
                model: 'gemini-3.5-transcribe',
                input: [
                  { type: 'audio', data: workB64, mime_type: workMime },
                  {
                    type: 'text',
                    text: 'Transcribe EVERY spoken word and song lyric verbatim. Identify different speakers (Woman, Man, Child, Singer, etc.) and note singing or music.',
                  },
                ],
                store: false,
              });
              verbatimTranscript = (getFullInteractionText(tr) || tr.output_text || '').trim();
            } catch {
              // ignore transcribe error
            }
          })(),
          (async () => {
            try {
              const audPart = await buildPart('audio', workB64, workMime);
              const { result } = await runWithFreeModelFallback(
                (modelName) =>
                  ai.interactions.create({
                    model: modelName,
                    input: [
                      audPart as never,
                      {
                        type: 'text',
                        text: `Listen carefully to this audio/music/song/voice file "${safeName}". Describe everything you hear in full detail: music genre, instruments, tempo/BPM, melody, vocals (gender, pitch, emotion), full spoken words or song lyrics, and sound effects.`,
                      },
                    ],
                    generation_config: { thinking_level: 'minimal' },
                    store: false,
                  }),
                'gemini-3.5-flash-lite'
              );
              audioAnalysis = (getFullInteractionText(result) || result.output_text || '').trim();
            } catch (err) {
              audioAnalysis = `Audio analysis note: ${err instanceof Error ? err.message : 'fallback used'}`;
            }
          })(),
        ]);

        sections.push(
          `[Uploaded Audio/Music/Song/Voice "${safeName}"]:\n${
            verbatimTranscript ? `Verbatim Transcript/Lyrics Heard:\n${verbatimTranscript}\n\n` : ''
          }Music, Voice & Sound Analysis:\n${audioAnalysis}`
        );
        itemLabels.push(`${safeName} (audio/music)`);
      } else if (ALLOWED_DOC_MIMES.has(resolvedBin.mimeType)) {
        const docPart = await buildPart('document');
        const { result } = await runWithFreeModelFallback(
          (modelName) =>
            ai.interactions.create({
              model: modelName,
              input: [
                docPart as never,
                {
                  type: 'text',
                  text: `Read and extract the full key contents, headings, tables, figures, and any code or dialogue from "${safeName}" faithfully.`,
                },
              ],
              generation_config: { thinking_level: 'minimal' },
              store: false,
            }),
          'gemini-3.5-flash-lite'
        );
        const desc = (getFullInteractionText(result) || result.output_text || '').trim();
        sections.push(`[Uploaded Document "${safeName}"]:\n${desc.slice(0, 12000)}`);
        itemLabels.push(`${safeName} (document)`);
      }
    } catch (err) {
      sections.push(`[Could not fully decode "${safeName}": ${err instanceof Error ? err.message : 'processing error'}]`);
    }
  }

  return {
    perceptionSummary: sections.join('\n\n---\n\n'),
    mediaFrames,
    citations,
    itemLabels,
  };
}
