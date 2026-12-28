export interface ClientRenderImagePayload {
  imageUrl?: string;
  clientRenderUrl?: string;
  targetWidth?: number;
  targetHeight?: number;
  mimeType?: string;
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Unable to decode generated photograph in browser.'));
    };
    img.src = objectUrl;
  });
}

/**
 * Resolves a generated image payload into a clean, borderless base64 data URL.
 * When the server delegates rendering to `clientRenderUrl` (due to shared cloud egress cooldown),
 * the browser fetches directly from Pollinations (CORS-enabled) and crops the bottom 48px
 * watermark strip onto an offscreen canvas cleanly.
 */
export async function resolveGeneratedImageUrl(
  payload: ClientRenderImagePayload,
  onStatus?: (msg: string) => void
): Promise<{ imageUrl: string; mimeType: string }> {
  if (payload.imageUrl && payload.imageUrl.startsWith('data:')) {
    return {
      imageUrl: payload.imageUrl,
      mimeType: payload.mimeType || 'image/jpeg',
    };
  }

  const targetUrl = payload.clientRenderUrl || payload.imageUrl;
  if (!targetUrl) {
    throw new Error('No generated image data or URL returned.');
  }

  let blob: Blob | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    onStatus?.(attempt === 0 ? 'Rendering photorealistic photograph...' : 'Finalizing photorealistic detail...');
    const res = await fetch(targetUrl, { mode: 'cors' });
    if (res.status === 402 || res.status === 429) {
      const txt = await res.text().catch(() => '');
      const m = txt.match(/Retry after (\d+)s/i);
      const waitSec = Math.min(48, Math.max(4, m ? Number(m[1]) + 1 : 12));
      if (attempt < 2) {
        onStatus?.(`Photorealistic renderer cooldown — waiting ${waitSec}s...`);
        await new Promise((r) => setTimeout(r, waitSec * 1000));
        continue;
      }
      throw new Error('Image renderer cooldown reached. Wait a few seconds and try again.');
    }
    if (!res.ok) {
      throw new Error(`Photorealistic renderer returned HTTP ${res.status}.`);
    }
    const fetchedBlob = await res.blob();
    if (!fetchedBlob.type.startsWith('image/') || fetchedBlob.size < 1000) {
      throw new Error('Photorealistic renderer did not return a valid image frame.');
    }
    blob = fetchedBlob;
    break;
  }

  if (!blob) {
    throw new Error('Unable to fetch rendered photograph.');
  }

  const img = await loadImageFromBlob(blob);
  const natW = img.naturalWidth || payload.targetWidth || 1024;
  const natH = img.naturalHeight || ((payload.targetHeight || 1024) + 48);
  const cropH = Math.max(64, natH - 48);
  const outW = payload.targetWidth || natW;
  const outH = payload.targetHeight || cropH;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas unavailable.');
  }
  ctx.drawImage(img, 0, 0, natW, cropH, 0, 0, outW, outH);
  return {
    imageUrl: canvas.toDataURL('image/jpeg', 0.94),
    mimeType: 'image/jpeg',
  };
}
