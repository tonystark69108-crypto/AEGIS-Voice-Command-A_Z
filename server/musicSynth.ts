export interface ComposedMusicSpec {
  bpm: number;
  chords: string[];
  melodyMidi: number[];
  bassMidi: number[];
  drumPattern: 'pop' | 'hiphop' | 'rock' | 'edm' | 'ambient';
  leadInstrument: 'synth' | 'piano' | 'guitar' | 'bell' | 'brass';
  durationSec: number;
}

const NOTE_SEMITONES: Record<string, number> = {
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
};

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function parseChordToMidi(chord: string, octaveBase = 48): number[] {
  const m = String(chord || 'C').trim().match(/^([A-G](?:#|b)?)(m|min|dim|maj7|m7|7)?/i);
  if (!m) return [octaveBase, octaveBase + 4, octaveBase + 7];
  const rootName = m[1][0].toUpperCase() + m[1].slice(1);
  const semi = NOTE_SEMITONES[rootName] ?? 0;
  const quality = (m[2] || '').toLowerCase();
  const root = octaveBase + semi;
  if (quality === 'dim') return [root, root + 3, root + 6];
  if (quality === 'm7') return [root, root + 3, root + 7, root + 10];
  if (quality === 'maj7') return [root, root + 4, root + 7, root + 11];
  if (quality === '7') return [root, root + 4, root + 7, root + 10];
  if (quality.startsWith('m')) return [root, root + 3, root + 7];
  return [root, root + 4, root + 7];
}

function synthVoiceSample(
  phase: number,
  tNote: number,
  instrument: ComposedMusicSpec['leadInstrument']
): number {
  const twoPiPhase = phase * Math.PI * 2;
  if (instrument === 'piano') {
    const body =
      0.65 * Math.sin(twoPiPhase) +
      0.24 * Math.sin(twoPiPhase * 2) +
      0.11 * Math.sin(twoPiPhase * 3);
    const decay = Math.exp(-tNote * 4.2);
    return body * decay;
  }
  if (instrument === 'bell') {
    const chim =
      0.6 * Math.sin(twoPiPhase) +
      0.25 * Math.sin(twoPiPhase * 2.756) +
      0.15 * Math.sin(twoPiPhase * 5.4);
    return chim * Math.exp(-tNote * 5.5);
  }
  if (instrument === 'guitar') {
    const pluck =
      0.55 * Math.sin(twoPiPhase) +
      0.3 * Math.sin(twoPiPhase * 2) +
      0.15 * Math.sin(twoPiPhase * 3);
    return pluck * Math.exp(-tNote * 4.8);
  }
  if (instrument === 'brass') {
    const saw = 2 * (phase - Math.floor(phase + 0.5));
    return (0.55 * saw + 0.45 * Math.sin(twoPiPhase)) * Math.min(1, tNote / 0.045);
  }
  // Warm analog synth lead
  const saw = 2 * (phase - Math.floor(phase + 0.5));
  const sub = Math.sin(twoPiPhase * 0.5);
  return 0.45 * Math.sin(twoPiPhase) + 0.35 * saw + 0.2 * sub;
}

export function synthesizeBackingTrack24k(spec: ComposedMusicSpec): Float32Array {
  const sampleRate = 24000;
  const bpm = Math.max(60, Math.min(175, Number(spec.bpm) || 112));
  const durationSec = Math.max(10, Math.min(45, Number(spec.durationSec) || 20));
  const totalSamples = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(totalSamples);

  const beatSec = 60 / bpm;
  const stepSec = beatSec / 2; // eighth-note grid
  const chords = spec.chords.length > 0 ? spec.chords : ['C', 'G', 'Am', 'F'];
  const melody =
    spec.melodyMidi.length >= 4 ? spec.melodyMidi : [72, 74, 76, 79, 76, 74, 72, 71];
  const bass =
    spec.bassMidi.length >= 4
      ? spec.bassMidi
      : chords.map((c) => parseChordToMidi(c, 36)[0]);

  const totalSteps = Math.ceil(durationSec / stepSec);
  let noiseSeed = 1337;
  const nextNoise = () => {
    noiseSeed = (noiseSeed * 1664525 + 1013904223) >>> 0;
    return (noiseSeed / 0xffffffff) * 2 - 1;
  };

  for (let stepIdx = 0; stepIdx < totalSteps; stepIdx++) {
    const startSample = Math.floor(stepIdx * stepSec * sampleRate);
    const stepSamples = Math.min(Math.floor(stepSec * sampleRate), totalSamples - startSample);
    if (stepSamples <= 0) break;

    const barIndex = Math.floor(stepIdx / 8);
    const stepInBar = stepIdx % 8;
    const chordName = chords[barIndex % chords.length];
    const chordNotes = parseChordToMidi(chordName, 48);

    // 1. Warm Chord Pad & Arpeggio
    const chordVol = spec.drumPattern === 'ambient' ? 0.16 : 0.12;
    for (let i = 0; i < stepSamples; i++) {
      const t = (stepIdx * stepSec) + i / sampleRate;
      const barLocalT = (stepInBar * stepSec) + i / sampleRate;
      const env = Math.min(1, barLocalT / 0.04) * Math.exp(-barLocalT * 0.65);
      let pad = 0;
      for (let n = 0; n < chordNotes.length; n++) {
        const f = midiToFreq(chordNotes[n]);
        pad += Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t);
      }
      out[startSample + i] += (pad / chordNotes.length) * env * chordVol;
    }

    // 2. Bassline (root groove)
    const bassMidi = bass[stepIdx % bass.length] || chordNotes[0] - 12;
    const bassFreq = midiToFreq(Math.max(30, Math.min(55, bassMidi)));
    const playBass =
      spec.drumPattern === 'ambient'
        ? stepInBar === 0
        : stepInBar === 0 || stepInBar === 3 || stepInBar === 4 || stepInBar === 6;
    if (playBass) {
      for (let i = 0; i < stepSamples; i++) {
        const tLocal = i / sampleRate;
        const env = Math.min(1, tLocal / 0.01) * Math.exp(-tLocal * 5.2);
        const s =
          0.75 * Math.sin(2 * Math.PI * bassFreq * tLocal) +
          0.25 * Math.sin(4 * Math.PI * bassFreq * tLocal);
        out[startSample + i] += s * env * 0.26;
      }
    }

    // 3. Lead Melody Hook
    const leadNote = melody[stepIdx % melody.length];
    const leadFreq = midiToFreq(Math.max(58, Math.min(88, leadNote)));
    const playLead = spec.drumPattern === 'ambient' ? stepInBar % 2 === 0 : stepInBar !== 7;
    if (playLead) {
      for (let i = 0; i < stepSamples; i++) {
        const tLocal = i / sampleRate;
        const env = Math.min(1, tLocal / 0.012) * Math.exp(-tLocal * 3.8);
        const phase = (leadFreq * tLocal) % 1;
        out[startSample + i] += synthVoiceSample(phase, tLocal, spec.leadInstrument) * env * 0.19;
      }
    }

    // 4. Drum Kit (Kick, Snare, Hi-Hat)
    if (spec.drumPattern !== 'ambient') {
      const isKick =
        spec.drumPattern === 'edm'
          ? stepInBar % 2 === 0
          : spec.drumPattern === 'hiphop'
            ? stepInBar === 0 || stepInBar === 3 || stepInBar === 5
            : stepInBar === 0 || stepInBar === 4 || stepInBar === 5;
      const isSnare = stepInBar === 2 || stepInBar === 6;
      const isHat = spec.drumPattern === 'hiphop' ? true : stepInBar % 2 === 1;

      if (isKick) {
        const kickLen = Math.min(stepSamples, Math.floor(0.18 * sampleRate));
        let phaseAcc = 0;
        for (let i = 0; i < kickLen; i++) {
          const tLocal = i / sampleRate;
          const freq = 46 + 115 * Math.exp(-tLocal * 28);
          phaseAcc += freq / sampleRate;
          const env = Math.exp(-tLocal * 15);
          out[startSample + i] += Math.sin(2 * Math.PI * phaseAcc) * env * 0.36;
        }
      }
      if (isSnare) {
        const snareLen = Math.min(stepSamples, Math.floor(0.15 * sampleRate));
        for (let i = 0; i < snareLen; i++) {
          const tLocal = i / sampleRate;
          const body = Math.sin(2 * Math.PI * 190 * tLocal) * Math.exp(-tLocal * 22);
          const snap = nextNoise() * Math.exp(-tLocal * 18);
          out[startSample + i] += (0.4 * body + 0.6 * snap) * 0.24;
        }
      }
      if (isHat) {
        const hatLen = Math.min(stepSamples, Math.floor(0.055 * sampleRate));
        for (let i = 0; i < hatLen; i++) {
          const tLocal = i / sampleRate;
          out[startSample + i] += nextNoise() * Math.exp(-tLocal * 55) * 0.08;
        }
      }
    }
  }

  // Subtle slapback delay / studio warmth + soft-clip limiter
  const delaySamples = Math.floor(0.19 * sampleRate);
  const finalBuf = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    const delayed = i >= delaySamples ? out[i - delaySamples] * 0.18 : 0;
    const mixed = out[i] + delayed;
    finalBuf[i] = Math.tanh(mixed * 0.95);
  }
  return finalBuf;
}

export function extractPcm24kFromWav(wavBuffer: Buffer): Float32Array {
  if (wavBuffer.length < 44) return new Float32Array(0);
  const headerSampleRate = wavBuffer.readUInt32LE(24) || 24000;
  const numChannels = wavBuffer.readUInt16LE(22) || 1;
  const bitsPerSample = wavBuffer.readUInt16LE(34) || 16;

  // Locate 'data' subchunk safely
  let offset = 12;
  let dataOffset = 44;
  let dataLength = wavBuffer.length - 44;
  while (offset + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataLength = Math.min(chunkSize, wavBuffer.length - dataOffset);
      break;
    }
    offset += 8 + chunkSize;
  }

  if (bitsPerSample !== 16 || dataLength <= 0) {
    return new Float32Array(0);
  }

  const frameBytes = 2 * numChannels;
  const frameCount = Math.floor(dataLength / frameBytes);
  const mono = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    let acc = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      acc += wavBuffer.readInt16LE(dataOffset + i * frameBytes + ch * 2) / 32768;
    }
    mono[i] = acc / numChannels;
  }

  if (headerSampleRate === 24000) return mono;

  // Resample linearly to 24kHz so vocals lock cleanly onto 24kHz backing track
  const ratio = headerSampleRate / 24000;
  const targetLen = Math.max(1, Math.floor(mono.length / ratio));
  const resampled = new Float32Array(targetLen);
  for (let i = 0; i < targetLen; i++) {
    const srcIdx = i * ratio;
    const lo = Math.floor(srcIdx);
    const hi = Math.min(mono.length - 1, lo + 1);
    const frac = srcIdx - lo;
    resampled[i] = mono[lo] * (1 - frac) + mono[hi] * frac;
  }
  return resampled;
}

export function mixVoiceOverMusic24k(backing: Float32Array, vocalWavBase64: string): Float32Array {
  const vocal = extractPcm24kFromWav(Buffer.from(vocalWavBase64, 'base64'));
  if (vocal.length === 0) return backing;

  const introOffset = 24000; // 1-second musical intro before vocals enter
  const neededLen = Math.max(backing.length, introOffset + vocal.length + 24000);
  const master = new Float32Array(neededLen);

  // Tile backing track seamlessly if vocals run longer than initial backing loop
  for (let i = 0; i < neededLen; i++) {
    master[i] = backing[i % backing.length];
  }

  for (let i = 0; i < vocal.length; i++) {
    const idx = introOffset + i;
    const v = vocal[i];
    // Gentle sidechain ducking on backing bed when voice sings
    master[idx] = Math.tanh(master[idx] * 0.58 + v * 0.92);
  }

  // Smooth 0.4s fade-out at tail
  const fadeSamples = Math.min(9600, Math.floor(master.length * 0.1));
  for (let i = 0; i < fadeSamples; i++) {
    const pos = master.length - 1 - i;
    master[pos] *= i / fadeSamples;
  }
  return master;
}

export function encodePcm24kWav(samples: Float32Array): string {
  const sampleRate = 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const pcmBuffer = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    pcmBuffer.writeInt16LE(Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff), i * 2);
  }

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
