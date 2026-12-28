export type CharacterGender = 'female' | 'male' | 'neutral';
export type CharacterAgeGroup = 'child' | 'teenager' | 'young_adult' | 'adult' | 'elderly';
export type CharacterArchetype =
  | 'child_girl'
  | 'child_boy'
  | 'teen_girl'
  | 'teen_boy'
  | 'young_woman'
  | 'young_man'
  | 'adult_woman'
  | 'adult_man'
  | 'elderly_woman'
  | 'elderly_man'
  | 'narrator';

export interface VoiceCastProfile {
  id: string;
  displayName: string;
  gender: CharacterGender;
  ageGroup: CharacterAgeGroup;
  pitchDesc: string;
  naturalStyle: string;
}

export const REAL_VOICE_ROSTER: VoiceCastProfile[] = [
  // Female / Girl voices (verified on gemini-4-live & TTS)
  {
    id: 'leda',
    displayName: 'Leda (Sweet Girl / Child)',
    gender: 'female',
    ageGroup: 'child',
    pitchDesc: 'Youthful bright high pitch',
    naturalStyle: 'Warm, innocent, natural young girl voice with playful genuine curiosity and clear youthful timbre',
  },
  {
    id: 'achernar',
    displayName: 'Achernar (Gentle Girl)',
    gender: 'female',
    ageGroup: 'child',
    pitchDesc: 'Soft soothing high pitch',
    naturalStyle: 'Soft, calm, expressive young girl voice with natural breath pauses and gentle warmth',
  },
  {
    id: 'aoede',
    displayName: 'Aoede (Teen Girl)',
    gender: 'female',
    ageGroup: 'teenager',
    pitchDesc: 'Breezy lively medium-high pitch',
    naturalStyle: 'Authentic expressive teenage girl voice, bright natural cadence, lively conversational energy',
  },
  {
    id: 'despina',
    displayName: 'Despina (Young Woman)',
    gender: 'female',
    ageGroup: 'young_adult',
    pitchDesc: 'Warm lively medium pitch',
    naturalStyle: 'Natural young woman in her early 20s, expressive genuine tone and relatable human flow',
  },
  {
    id: 'kore',
    displayName: 'Kore (Adult Woman Lead)',
    gender: 'female',
    ageGroup: 'adult',
    pitchDesc: 'Clear warm balanced pitch',
    naturalStyle: 'Clear, empathetic, articulate woman with rich natural conversational inflection',
  },
  {
    id: 'callirrhoe',
    displayName: 'Callirrhoe (Mature Woman)',
    gender: 'female',
    ageGroup: 'adult',
    pitchDesc: 'Composed gentle medium pitch',
    naturalStyle: 'Warm, grounded motherly adult woman with calm realistic pacing and soft reassurance',
  },
  {
    id: 'erinome',
    displayName: 'Erinome (Composed Woman)',
    gender: 'female',
    ageGroup: 'adult',
    pitchDesc: 'Crisp poised medium pitch',
    naturalStyle: 'Confident, intelligent adult woman with natural studio clarity and steady warmth',
  },
  {
    id: 'gacrux',
    displayName: 'Gacrux (Grandmother / Elderly Woman)',
    gender: 'female',
    ageGroup: 'elderly',
    pitchDesc: 'Wise warm weathered pitch',
    naturalStyle: 'Affectionate, wise 70-year-old grandmother voice, slightly slower natural cadence, gentle weathered warmth',
  },
  {
    id: 'sulafat',
    displayName: 'Sulafat (Elder Aunt / Older Woman)',
    gender: 'female',
    ageGroup: 'elderly',
    pitchDesc: 'Rich seasoned warm pitch',
    naturalStyle: 'Experienced older woman in her 60s-70s, heartfelt natural wisdom and calm human delivery',
  },

  // Male / Boy / Man / Old Man voices (verified on gemini-4-live & TTS)
  {
    id: 'puck',
    displayName: 'Puck (Boy / Child)',
    gender: 'male',
    ageGroup: 'child',
    pitchDesc: 'Bright energetic youthful pitch',
    naturalStyle: 'Playful, curious young boy voice, lively innocent enthusiasm and quick natural inflection',
  },
  {
    id: 'zephyr',
    displayName: 'Zephyr (Teen Boy)',
    gender: 'male',
    ageGroup: 'teenager',
    pitchDesc: 'Light breezy adolescent pitch',
    naturalStyle: 'Natural teenage boy voice, relaxed modern cadence, candid expressive youthful energy',
  },
  {
    id: 'achird',
    displayName: 'Achird (Young Man)',
    gender: 'male',
    ageGroup: 'young_adult',
    pitchDesc: 'Friendly approachable lower-middle pitch',
    naturalStyle: 'Warm, approachable young man in his 20s, relaxed everyday conversational tone',
  },
  {
    id: 'orus',
    displayName: 'Orus (Adult Man)',
    gender: 'male',
    ageGroup: 'adult',
    pitchDesc: 'Steady natural baritone',
    naturalStyle: 'Grounded everyday adult man in his 30s, natural conversational pacing and clear sincerity',
  },
  {
    id: 'algieba',
    displayName: 'Algieba (Polished Man / Father)',
    gender: 'male',
    ageGroup: 'adult',
    pitchDesc: 'Smooth warm low-medium pitch',
    naturalStyle: 'Relaxed, reassuring fatherly man in his 40s, warm chest resonance and natural poise',
  },
  {
    id: 'alnilam',
    displayName: 'Alnilam (Commanding Man)',
    gender: 'male',
    ageGroup: 'adult',
    pitchDesc: 'Firm direct baritone',
    naturalStyle: 'Confident, decisive adult man with crisp natural authority and human warmth',
  },
  {
    id: 'charon',
    displayName: 'Charon (Deep Adult Man)',
    gender: 'male',
    ageGroup: 'adult',
    pitchDesc: 'Deep resonant voice',
    naturalStyle: 'Deep, calm, emotionally grounded man with rich natural breath and steady cadence',
  },
  {
    id: 'fenrir',
    displayName: 'Fenrir (Rugged Older Man)',
    gender: 'male',
    ageGroup: 'elderly',
    pitchDesc: 'Strong weathered low pitch',
    naturalStyle: 'Seasoned older man in his 60s, rugged expressive delivery and rich natural storytelling warmth',
  },
  {
    id: 'algenib',
    displayName: 'Algenib (Grandfather / Elderly Man)',
    gender: 'male',
    ageGroup: 'elderly',
    pitchDesc: 'Gravelly wise low pitch',
    naturalStyle: 'Wise 75-year-old grandfather voice, gentle gravelly weathered timbre, unhurried affectionate pacing',
  },
];

const POOL_BY_ARCHETYPE: Record<CharacterArchetype, string[]> = {
  child_girl: ['leda', 'achernar', 'aoede'],
  teen_girl: ['aoede', 'despina', 'leda', 'achernar'],
  young_woman: ['despina', 'kore', 'aoede', 'erinome'],
  adult_woman: ['kore', 'callirrhoe', 'erinome', 'despina'],
  elderly_woman: ['gacrux', 'sulafat', 'callirrhoe'],
  child_boy: ['puck', 'zephyr'],
  teen_boy: ['zephyr', 'puck', 'achird'],
  young_man: ['achird', 'orus', 'zephyr', 'algieba'],
  adult_man: ['orus', 'algieba', 'charon', 'alnilam', 'achird'],
  elderly_man: ['algenib', 'fenrir', 'charon', 'algieba'],
  narrator: ['algieba', 'erinome', 'kore', 'charon'],
};

const ALL_FEMALE_VOICES = REAL_VOICE_ROSTER.filter((v) => v.gender === 'female').map((v) => v.id);
const ALL_MALE_VOICES = REAL_VOICE_ROSTER.filter((v) => v.gender === 'male').map((v) => v.id);

export function getArchetypeForGenderAge(gender: CharacterGender, ageGroup: CharacterAgeGroup): CharacterArchetype {
  if (gender === 'female') {
    if (ageGroup === 'child') return 'child_girl';
    if (ageGroup === 'teenager') return 'teen_girl';
    if (ageGroup === 'young_adult') return 'young_woman';
    if (ageGroup === 'elderly') return 'elderly_woman';
    return 'adult_woman';
  }
  if (gender === 'male') {
    if (ageGroup === 'child') return 'child_boy';
    if (ageGroup === 'teenager') return 'teen_boy';
    if (ageGroup === 'young_adult') return 'young_man';
    if (ageGroup === 'elderly') return 'elderly_man';
    return 'adult_man';
  }
  return 'narrator';
}

export function castVoiceForCharacter(params: {
  name: string;
  gender: CharacterGender;
  ageGroup: CharacterAgeGroup;
  archetype?: CharacterArchetype;
  usedVoices: Set<string>;
  overrideVoiceId?: string;
}): { voiceId: string; voiceDisplayName: string; archetype: CharacterArchetype; actingDirection: string } {
  const { gender, ageGroup, usedVoices, overrideVoiceId } = params;
  const archetype = params.archetype || getArchetypeForGenderAge(gender, ageGroup);

  if (overrideVoiceId) {
    const manual = REAL_VOICE_ROSTER.find((v) => v.id.toLowerCase() === overrideVoiceId.toLowerCase());
    if (manual) {
      usedVoices.add(manual.id);
      return {
        voiceId: manual.id,
        voiceDisplayName: manual.displayName,
        archetype,
        actingDirection: buildAgeGenderActingStyle(gender, ageGroup, manual.naturalStyle),
      };
    }
  }

  const primaryPool = POOL_BY_ARCHETYPE[archetype] || POOL_BY_ARCHETYPE.narrator;
  const genderFallbackPool =
    gender === 'female'
      ? ALL_FEMALE_VOICES
      : gender === 'male'
        ? ALL_MALE_VOICES
        : [...ALL_MALE_VOICES, ...ALL_FEMALE_VOICES];

  const candidateIds = [...primaryPool, ...genderFallbackPool];
  let chosenId = candidateIds.find((id) => !usedVoices.has(id));
  if (!chosenId) {
    // Only reuse within the STRICT same gender if all distinct voices of that gender are already cast
    chosenId = primaryPool[usedVoices.size % primaryPool.length] || genderFallbackPool[0] || 'kore';
  }
  usedVoices.add(chosenId);

  const profile = REAL_VOICE_ROSTER.find((v) => v.id === chosenId) || REAL_VOICE_ROSTER[4];
  return {
    voiceId: profile.id,
    voiceDisplayName: profile.displayName,
    archetype,
    actingDirection: buildAgeGenderActingStyle(gender, ageGroup, profile.naturalStyle),
  };
}

export function buildAgeGenderActingStyle(
  gender: CharacterGender,
  ageGroup: CharacterAgeGroup,
  baseStyle: string
): string {
  const ageCue: Record<CharacterAgeGroup, string> = {
    child:
      gender === 'female'
        ? 'Speak like a real 7-to-10-year-old little girl: bright, sweet, innocent youthful pitch, natural childlike pauses and lively inflection.'
        : 'Speak like a real 7-to-10-year-old little boy: energetic, curious, bright youthful voice with genuine childlike enthusiasm.',
    teenager:
      gender === 'female'
        ? 'Speak like a real 15-to-18-year-old teenage girl: natural casual cadence, expressive genuine emotion, warm youthful tone.'
        : 'Speak like a real 15-to-18-year-old teenage boy: relaxed natural adolescent tone, authentic casual phrasing.',
    young_adult:
      gender === 'female'
        ? 'Speak like a real woman in her early 20s: natural human breath, expressive warm tone, lifelike rhythm.'
        : 'Speak like a real young man in his 20s: natural conversational confidence, authentic everyday pacing.',
    adult:
      gender === 'female'
        ? 'Speak like a real adult woman in her 30s-40s: warm, empathetic, clear natural human articulation.'
        : 'Speak like a real adult man in his 30s-40s: grounded, natural chest resonance, authentic human rhythm.',
    elderly:
      gender === 'female'
        ? 'Speak like a real 70-to-80-year-old grandmother: soft, warm, slightly slower affectionate pacing, gentle weathered timbre.'
        : 'Speak like a real 70-to-80-year-old grandfather: wise, warm gravelly weathered timbre, calm unhurried human cadence.',
  };
  return `${ageCue[ageGroup]} (${baseStyle})`;
}

/**
 * Extracts raw 24kHz mono 16-bit signed LE PCM bytes from either a RIFF WAV buffer
 * or raw 24kHz PCM buffer. Performs linear resampling if the WAV sample rate != 24000.
 */
export function extractPcm24kMono(input: Buffer): Buffer {
  if (input.length < 44 || input.toString('ascii', 0, 4) !== 'RIFF' || input.toString('ascii', 8, 12) !== 'WAVE') {
    return input;
  }

  let sampleRate = 24000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataLen = 0;

  let offset = 12;
  while (offset + 8 <= input.length) {
    const chunkId = input.toString('ascii', offset, offset + 4);
    const chunkSize = input.readUInt32LE(offset + 4);
    const chunkDataStart = offset + 8;

    if (chunkId === 'fmt ' && chunkDataStart + 16 <= input.length) {
      numChannels = Math.max(1, input.readUInt16LE(chunkDataStart + 2));
      sampleRate = input.readUInt32LE(chunkDataStart + 4) || 24000;
      bitsPerSample = input.readUInt16LE(chunkDataStart + 14) || 16;
    } else if (chunkId === 'data') {
      dataStart = chunkDataStart;
      dataLen = Math.min(chunkSize, input.length - chunkDataStart);
      break;
    }

    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  if (dataStart < 0 || dataLen <= 0) {
    return input.subarray(44);
  }

  const rawData = input.subarray(dataStart, dataStart + dataLen);
  if (bitsPerSample === 16 && numChannels === 1 && sampleRate === 24000) {
    return rawData;
  }

  // Convert to mono float array and resample cleanly to 24kHz
  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
  const frameSize = bytesPerSample * numChannels;
  const frameCount = Math.floor(rawData.length / frameSize);
  if (frameCount <= 0) return Buffer.alloc(0);

  const mono = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const idx = i * frameSize + ch * bytesPerSample;
      const sample = bitsPerSample === 16 && idx + 2 <= rawData.length ? rawData.readInt16LE(idx) / 32768 : 0;
      sum += sample;
    }
    mono[i] = sum / numChannels;
  }

  const ratio = sampleRate / 24000;
  const outCount = Math.max(1, Math.round(frameCount / ratio));
  const outBuf = Buffer.alloc(outCount * 2);
  for (let i = 0; i < outCount; i++) {
    const srcPos = i * ratio;
    const low = Math.floor(srcPos);
    const high = Math.min(frameCount - 1, low + 1);
    const frac = srcPos - low;
    const val = mono[low] * (1 - frac) + mono[high] * frac;
    const clamped = Math.max(-1, Math.min(1, val));
    outBuf.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }
  return outBuf;
}

/**
 * Normalizes volume subtly across speakers so child, adult, and elderly turns sit comfortably
 * together, and joins them with crisp natural conversational silence gaps.
 */
export function stitchPcm24kDialogueTurns(pcmTurns: Buffer[], pauseMs = 260): Buffer {
  const validTurns = pcmTurns.filter((b) => b.length >= 4);
  if (validTurns.length === 0) return Buffer.alloc(0);

  const silenceSamples = Math.round((24000 * pauseMs) / 1000);
  const silenceGap = Buffer.alloc(silenceSamples * 2);
  const pieces: Buffer[] = [];

  for (let idx = 0; idx < validTurns.length; idx++) {
    const raw = validTurns[idx];
    const sampleCount = Math.floor(raw.length / 2);
    let peak = 0;
    let sumSq = 0;
    for (let i = 0; i < sampleCount; i++) {
      const s = Math.abs(raw.readInt16LE(i * 2)) / 32768;
      if (s > peak) peak = s;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, sampleCount));
    // Gentle leveling toward 0.16 RMS while never exceeding 0.90 peak
    let gain = rms > 0.005 ? 0.16 / rms : 1.0;
    if (peak * gain > 0.9) {
      gain = 0.9 / peak;
    }
    gain = Math.max(0.65, Math.min(2.2, gain));

    const leveled = Buffer.alloc(sampleCount * 2);
    for (let i = 0; i < sampleCount; i++) {
      const scaled = raw.readInt16LE(i * 2) * gain;
      const clamped = Math.max(-32767, Math.min(32767, Math.round(scaled)));
      leveled.writeInt16LE(clamped, i * 2);
    }

    pieces.push(leveled);
    if (idx < validTurns.length - 1) {
      pieces.push(silenceGap);
    }
  }

  return Buffer.concat(pieces);
}
