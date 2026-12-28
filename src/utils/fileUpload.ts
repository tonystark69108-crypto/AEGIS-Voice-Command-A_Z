export const MAX_CLIENT_UPLOAD_BYTES = 200 * 1024 * 1024;
export const CHUNKED_UPLOAD_THRESHOLD_BYTES = Math.floor(1.5 * 1024 * 1024);
export const UPLOAD_CHUNK_SIZE_BYTES = 2 * 1024 * 1024;

export function inferClientMime(name: string, rawType?: string): string {
  const clean = (rawType || '').toLowerCase().trim();
  if (clean && clean !== 'application/octet-stream') return clean;
  const ext = name.toLowerCase().split('.').pop() || '';
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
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
  return map[ext] || clean || 'application/octet-stream';
}

/**
 * Safely parse a fetch Response body as JSON without crashing with
 * "Unexpected token '<', <html><head>... is not valid JSON" when an upstream proxy returns HTML (e.g. 413 / 502 / 504).
 */
export async function safeReadJson<T = Record<string, unknown>>(res: Response): Promise<T> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`Request failed with HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}.`);
    }
    return {} as T;
  }

  const looksHtml = /^<!doctype\s+html|^<html\b|^<head\b|^<body\b/i.test(trimmed);
  if (looksHtml) {
    if (res.status === 413) {
      throw new Error('Request payload exceeded proxy limit (HTTP 413). Please retry so the file streams in smaller chunks.');
    }
    if (res.status === 504 || res.status === 502 || res.status === 503) {
      throw new Error(`Server is busy or timed out (HTTP ${res.status}). Please retry in a moment.`);
    }
    throw new Error(`Server returned an unexpected web page (HTTP ${res.status}). Please refresh or retry.`);
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const snippet = trimmed.replace(/\s+/g, ' ').slice(0, 140);
    throw new Error(
      !res.ok
        ? `HTTP ${res.status}: ${snippet || 'Invalid server response'}`
        : `Invalid response format from server: ${snippet}`
    );
  }
}

export async function uploadFileInChunks(
  file: File,
  resolvedMime: string,
  onProgress?: (percent: number) => void
): Promise<string> {
  if (file.size > MAX_CLIENT_UPLOAD_BYTES) {
    throw new Error(`"${file.name}" exceeds the 200 MB upload limit.`);
  }

  const uploadId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const totalChunks = Math.max(1, Math.ceil(file.size / UPLOAD_CHUNK_SIZE_BYTES));

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const start = chunkIndex * UPLOAD_CHUNK_SIZE_BYTES;
    const end = Math.min(file.size, start + UPLOAD_CHUNK_SIZE_BYTES);
    const sliceBuf = await file.slice(start, end).arrayBuffer();

    const params = new URLSearchParams({
      uploadId,
      chunkIndex: String(chunkIndex),
      totalChunks: String(totalChunks),
      fileName: file.name,
      mimeType: resolvedMime || 'application/octet-stream',
    });

    const res = await fetch(`/api/upload/chunk?${params.toString()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
      },
      body: sliceBuf,
    });

    const data = await safeReadJson<{ ok?: boolean; complete?: boolean; uploadId?: string; error?: string }>(res);
    if (!res.ok) {
      throw new Error(data.error || `Failed uploading "${file.name}" (chunk ${chunkIndex + 1}/${totalChunks}).`);
    }

    onProgress?.(Math.min(100, Math.round(((chunkIndex + 1) / totalChunks) * 100)));
  }

  return uploadId;
}
