export function floatTo16BitPCMBase64(float32Array: Float32Array): string {
  const buffer = new ArrayBuffer(float32Array.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function downsampleAndEncodePcm16k(input: Float32Array, sourceRate: number): string {
  if (!sourceRate || sourceRate === 16000) {
    return floatTo16BitPCMBase64(input);
  }
  const ratio = sourceRate / 16000;
  const targetLen = Math.max(1, Math.round(input.length / ratio));
  const resampled = new Float32Array(targetLen);
  for (let i = 0; i < targetLen; i++) {
    const srcIdx = i * ratio;
    const low = Math.floor(srcIdx);
    const high = Math.min(input.length - 1, low + 1);
    const frac = srcIdx - low;
    resampled[i] = input[low] * (1 - frac) + input[high] * frac;
  }
  return floatTo16BitPCMBase64(resampled);
}

export function createSafeInputAudioContext(): AudioContext {
  try {
    return new AudioContext({ sampleRate: 16000 });
  } catch {
    return new AudioContext();
  }
}

export class PcmAudioPlayer {
  private ctx: AudioContext | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      try {
        this.ctx = new AudioContext({ sampleRate: 24000 });
      } catch {
        this.ctx = new AudioContext();
      }
      this.nextStartTime = this.ctx.currentTime;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  playBase64Pcm24k(base64Pcm: string) {
    const ctx = this.ensureContext();
    const binary = atob(base64Pcm);
    const byteLen = binary.length;
    const sampleCount = Math.floor(byteLen / 2);
    if (sampleCount === 0) return;

    const bytes = new Uint8Array(byteLen);
    for (let i = 0; i < byteLen; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const view = new DataView(bytes.buffer);
    const floatData = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      floatData[i] = view.getInt16(i * 2, true) / 32768;
    }

    const audioBuffer = ctx.createBuffer(1, sampleCount, 24000);
    audioBuffer.copyToChannel(floatData, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    if (this.nextStartTime < now) {
      this.nextStartTime = now + 0.02;
    }
    source.start(this.nextStartTime);
    this.nextStartTime += audioBuffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
    };
  }

  interrupt() {
    for (const source of this.activeSources) {
      try {
        source.stop();
      } catch {
        // ignore already stopped
      }
    }
    this.activeSources.clear();
    if (this.ctx) {
      this.nextStartTime = this.ctx.currentTime;
    }
  }

  close() {
    this.interrupt();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
  }
}

export function playBase64Wav(base64Wav: string): HTMLAudioElement {
  const audio = new Audio(`data:audio/wav;base64,${base64Wav}`);
  void audio.play();
  return audio;
}

export function playBase64WavWithDsp(
  base64Wav: string,
  options: { dspPreset?: 'jarvis_rp' | 'ultron_metallic'; onEnded?: () => void } = {}
): { stop: () => void } {
  const { dspPreset, onEnded } = options;

  if (!dspPreset) {
    const audio = playBase64Wav(base64Wav);
    if (onEnded) {
      audio.onended = onEnded;
      audio.onerror = onEnded;
    }
    return {
      stop: () => {
        try {
          audio.pause();
          audio.currentTime = 0;
        } catch {
          // ignore
        }
      },
    };
  }

  try {
    const binary = atob(base64Wav);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const ctx = new AudioContext();
    let stopped = false;
    let sourceNode: AudioBufferSourceNode | null = null;

    void ctx.decodeAudioData(bytes.buffer.slice(0)).then((decoded) => {
      if (stopped) {
        void ctx.close();
        return;
      }
      sourceNode = ctx.createBufferSource();
      sourceNode.buffer = decoded;

      if (dspPreset === 'ultron_metallic') {
        // Matched to Ultron 85-220 Hz deliberate cadence & deep metallic rumble
        sourceNode.playbackRate.value = 0.92;

        const lowShelf = ctx.createBiquadFilter();
        lowShelf.type = 'lowshelf';
        lowShelf.frequency.value = 120;
        lowShelf.gain.value = 5.5;

        const midScoop = ctx.createBiquadFilter();
        midScoop.type = 'peaking';
        midScoop.frequency.value = 520;
        midScoop.Q.value = 1.1;
        midScoop.gain.value = -2.2;

        const presence = ctx.createBiquadFilter();
        presence.type = 'peaking';
        presence.frequency.value = 2200;
        presence.Q.value = 1.4;
        presence.gain.value = 2.6;

        const dryGain = ctx.createGain();
        dryGain.gain.value = 0.86;

        const metalDelayA = ctx.createDelay(0.1);
        metalDelayA.delayTime.value = 0.013;
        const metalDelayB = ctx.createDelay(0.1);
        metalDelayB.delayTime.value = 0.024;
        const metalGainA = ctx.createGain();
        metalGainA.gain.value = 0.16;
        const metalGainB = ctx.createGain();
        metalGainB.gain.value = 0.09;

        sourceNode.connect(lowShelf);
        lowShelf.connect(midScoop);
        midScoop.connect(presence);

        presence.connect(dryGain);
        dryGain.connect(ctx.destination);

        presence.connect(metalDelayA);
        metalDelayA.connect(metalGainA);
        metalGainA.connect(ctx.destination);

        presence.connect(metalDelayB);
        metalDelayB.connect(metalGainB);
        metalGainB.connect(ctx.destination);
      } else {
        // Matched to J.A.R.V.I.S. 100-240 Hz smooth mid-range British RP poise
        sourceNode.playbackRate.value = 0.99;

        const midWarmth = ctx.createBiquadFilter();
        midWarmth.type = 'peaking';
        midWarmth.frequency.value = 210;
        midWarmth.Q.value = 0.9;
        midWarmth.gain.value = 2.0;

        const clarity = ctx.createBiquadFilter();
        clarity.type = 'peaking';
        clarity.frequency.value = 3000;
        clarity.Q.value = 1.2;
        clarity.gain.value = 2.2;

        sourceNode.connect(midWarmth);
        midWarmth.connect(clarity);
        clarity.connect(ctx.destination);
      }

      sourceNode.onended = () => {
        if (!stopped) {
          void ctx.close();
          onEnded?.();
        }
      };
      sourceNode.start(0);
    }).catch(() => {
      if (!stopped) {
        const audio = playBase64Wav(base64Wav);
        if (onEnded) {
          audio.onended = onEnded;
          audio.onerror = onEnded;
        }
      }
    });

    return {
      stop: () => {
        stopped = true;
        try {
          sourceNode?.stop();
        } catch {
          // ignore
        }
        if (ctx.state !== 'closed') {
          void ctx.close();
        }
      },
    };
  } catch {
    const audio = playBase64Wav(base64Wav);
    if (onEnded) {
      audio.onended = onEnded;
      audio.onerror = onEnded;
    }
      return {
      stop: () => {
        try {
          audio.pause();
          audio.currentTime = 0;
        } catch {
          // ignore
        }
      },
    };
  }
}

export function wrapPcm24kChunksAsWavBase64(base64Chunks: string[]): string | null {
  if (!Array.isArray(base64Chunks) || base64Chunks.length === 0) return null;
  const decodedBuffers: Uint8Array[] = [];
  let totalBytes = 0;

  for (const b64 of base64Chunks) {
    if (!b64) continue;
    try {
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        arr[i] = bin.charCodeAt(i);
      }
      decodedBuffers.push(arr);
      totalBytes += arr.length;
    } catch {
      // skip invalid chunk
    }
  }
  if (totalBytes === 0) return null;

  const sampleRate = 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);

  const wavBytes = new Uint8Array(44 + totalBytes);
  const view = new DataView(wavBytes.buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) wavBytes[offset + i] = s.charCodeAt(i);
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, totalBytes, true);

  let pos = 44;
  for (const chunk of decodedBuffers) {
    wavBytes.set(chunk, pos);
    pos += chunk.length;
  }

  let binary = '';
  const sliceSize = 0x8000;
  for (let i = 0; i < wavBytes.length; i += sliceSize) {
    binary += String.fromCharCode(...wavBytes.subarray(i, i + sliceSize));
  }
  return btoa(binary);
}

export function base64ToBlobUrl(base64Data: string, mimeType = 'audio/wav'): string {
  const clean = base64Data.replace(/^data:[^;]+;base64,/, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

export function downloadBase64AudioFile(base64Data: string, mimeType: string, filename: string) {
  const url = base64ToBlobUrl(base64Data, mimeType);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}



