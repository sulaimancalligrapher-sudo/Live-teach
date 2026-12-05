// Lightweight client-side WebM/OGG Opus decoder fallback for Safari & iOS
// Used when hosted on serverless environments without ffmpeg (e.g. Vercel)

function readEbmlVint(buf: Uint8Array, offset: number, maskLeadingBit: boolean): {
  value: number;
  length: number;
  isUnknown: boolean;
} | null {
  if (offset >= buf.length) return null;
  const first = buf[offset];
  if (first === 0) return null;

  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > buf.length) return null;

  const firstVal = maskLeadingBit ? first & (mask - 1) : first;
  let value = firstVal;
  let allOnes = firstVal === mask - 1;

  for (let i = 1; i < length; i += 1) {
    const b = buf[offset + i];
    value = value * 256 + b;
    if (b !== 0xff) allOnes = false;
  }

  return { value, length, isUnknown: maskLeadingBit && allOnes };
}

function splitLacedFrames(payload: Uint8Array, flags: number): Uint8Array[] {
  const lacing = (flags >> 1) & 0x03;
  if (lacing === 0) {
    return payload.length > 0 ? [payload] : [];
  }
  if (payload.length < 2) return [];
  const frameCount = payload[0] + 1;
  let pos = 1;

  if (lacing === 2) {
    // Fixed-size lacing
    const bodyLen = payload.length - pos;
    const frameSize = Math.floor(bodyLen / frameCount);
    if (frameSize <= 0) return [];
    const out: Uint8Array[] = [];
    for (let i = 0; i < frameCount; i += 1) {
      out.push(payload.subarray(pos, pos + frameSize));
      pos += frameSize;
    }
    return out;
  }

  const sizes: number[] = [];
  if (lacing === 1) {
    // Xiph lacing
    for (let i = 0; i < frameCount - 1; i += 1) {
      let sz = 0;
      while (pos < payload.length) {
        const b = payload[pos++];
        sz += b;
        if (b !== 255) break;
      }
      sizes.push(sz);
    }
  } else if (lacing === 3) {
    // EBML lacing
    const first = readEbmlVint(payload, pos, true);
    if (!first) return [payload];
    pos += first.length;
    let prev = first.value;
    sizes.push(prev);
    for (let i = 1; i < frameCount - 1; i += 1) {
      const deltaVint = readEbmlVint(payload, pos, true);
      if (!deltaVint) return [payload];
      pos += deltaVint.length;
      const bias = Math.pow(2, 7 * deltaVint.length - 1) - 1;
      prev += deltaVint.value - bias;
      sizes.push(Math.max(0, prev));
    }
  }

  const frames: Uint8Array[] = [];
  for (const sz of sizes) {
    if (pos + sz > payload.length) break;
    frames.push(payload.subarray(pos, pos + sz));
    pos += sz;
  }
  if (pos < payload.length) {
    frames.push(payload.subarray(pos));
  }
  return frames;
}

export function extractWebmAudioFrames(bytes: Uint8Array): {
  frames: Uint8Array[];
  codecId: string;
} {
  const frames: Uint8Array[] = [];
  let codecId = '';

  const walk = (start: number, end: number) => {
    let pos = start;
    while (pos < end) {
      const idToken = readEbmlVint(bytes, pos, false);
      if (!idToken) break;
      pos += idToken.length;

      const sizeToken = readEbmlVint(bytes, pos, true);
      if (!sizeToken) break;
      pos += sizeToken.length;

      const elemEnd = sizeToken.isUnknown ? end : Math.min(end, pos + sizeToken.value);
      const id = idToken.value;

      // Container elements: Segment (0x18538067), Tracks (0x1654AE6B), TrackEntry (0xAE),
      // Cluster (0x1F43B675), BlockGroup (0xA0)
      if (
        id === 0x18538067 ||
        id === 0x1654ae6b ||
        id === 0xae ||
        id === 0x1f43b675 ||
        id === 0xa0
      ) {
        walk(pos, elemEnd);
      } else if (id === 0x86) {
        // CodecID ASCII string
        try {
          codecId = new TextDecoder().decode(bytes.subarray(pos, elemEnd)).replace(/\0/g, '').trim();
        } catch {}
      } else if (id === 0xa3 || id === 0xa1) {
        // SimpleBlock (0xA3) or Block (0xA1)
        const trackVint = readEbmlVint(bytes, pos, true);
        if (trackVint) {
          const headerLen = trackVint.length + 3; // Track VINT + int16 timecode + uint8 flags
          if (pos + headerLen < elemEnd) {
            const flags = bytes[pos + trackVint.length + 2];
            const payload = bytes.subarray(pos + headerLen, elemEnd);
            const split = splitLacedFrames(payload, flags);
            for (const f of split) {
              if (f.length > 0) frames.push(f);
            }
          }
        }
      }

      pos = elemEnd;
    }
  };

  walk(0, bytes.length);
  return { frames, codecId };
}

export async function decodeWebmOrOggToAudioBuffer(
  arrBuf: ArrayBuffer,
  ctx: AudioContext
): Promise<AudioBuffer | null> {
  const bytes = new Uint8Array(arrBuf);
  if (bytes.length < 16) return null;

  const isWebm =
    bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  const isOgg =
    bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53;

  if (!isWebm && !isOgg) return null;

  let channelData: Float32Array[] = [];
  let sampleRate = 48000;
  let samplesDecoded = 0;

  if (isOgg) {
    const { OggOpusDecoder } = await import('ogg-opus-decoder');
    const decoder = new OggOpusDecoder();
    try {
      await decoder.ready;
      const decoded = await decoder.decodeFile(bytes);
      channelData = decoded.channelData;
      sampleRate = decoded.sampleRate || 48000;
      samplesDecoded = decoded.samplesDecoded;
    } finally {
      decoder.free();
    }
  } else {
    const { frames, codecId } = extractWebmAudioFrames(bytes);
    if (frames.length === 0 || (codecId && codecId !== 'A_OPUS')) {
      return null;
    }
    const { OpusDecoder } = await import('opus-decoder');
    const decoder = new OpusDecoder();
    try {
      await decoder.ready;
      const decoded = decoder.decodeFrames(frames);
      channelData = decoded.channelData;
      sampleRate = decoded.sampleRate || 48000;
      samplesDecoded = decoded.samplesDecoded;
    } finally {
      decoder.free();
    }
  }

  if (!samplesDecoded || channelData.length === 0) return null;
  const outBuf = ctx.createBuffer(channelData.length, samplesDecoded, sampleRate);
  for (let ch = 0; ch < channelData.length; ch += 1) {
    outBuf.copyToChannel(new Float32Array(channelData[ch]), ch);
  }
  return outBuf;
}
