const TARGET_RATE = 16_000;

/** Linear downsample to the 16 kHz mono stream the dictation helper expects. */
export function createDownsampler(fromRate: number) {
  let pending = new Float32Array(0);
  let origin = 0;
  let nextOut = 0;
  const step = fromRate / TARGET_RATE;
  return (chunk: Float32Array): Float32Array => {
    const input = new Float32Array(pending.length + chunk.length);
    input.set(pending, 0);
    input.set(chunk, pending.length);
    const base = origin;
    const out: number[] = [];
    while (nextOut + 1 < base + input.length) {
      const local = nextOut - base;
      const index = Math.floor(local);
      const fraction = local - index;
      out.push(input[index] * (1 - fraction) + input[index + 1] * fraction);
      nextOut += step;
    }
    const keep = Math.max(0, Math.floor(nextOut - base));
    pending = input.slice(keep);
    origin = base + keep;
    return Float32Array.from(out);
  };
}

export const DICTATION_LEVEL_COUNT = 64;

/** Shift a loudness sample into the waveform history. 0 is silence. 1 is full. */
export function noteDictationLevel(history: number[], samples: Float32Array) {
  let sum = 0;
  const count = samples.length || 1;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / count);
  history.copyWithin(0, 1);
  history[history.length - 1] = Math.min(1, rms * 14);
}

/** Plain Enter sends the draft while dictation is listening. */
export function dictationEnterShouldSend(
  event: {
    key: string;
    shiftKey: boolean;
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    isComposing: boolean;
  },
  listening: boolean,
): boolean {
  if (!listening || event.key !== "Enter" || event.isComposing) return false;
  return !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
}

/** Committed sentences stay solid. The uncommitted tail is its own live bubble. */
export function dictationBubbles(stable: string, text: string): { text: string; live: boolean }[] {
  const committed = stable.trim();
  const live = (text.startsWith(stable) ? text.slice(stable.length) : text).trim();
  const bubbles: { text: string; live: boolean }[] = [];
  if (committed) {
    for (const sentence of committed.split(/(?<=[.!?])\s+/)) {
      const trimmed = sentence.trim();
      if (trimmed) bubbles.push({ text: trimmed, live: false });
    }
  }
  if (live) bubbles.push({ text: live, live: true });
  return bubbles;
}

export async function startDictationMic(
  onPcm: (samples: Float32Array) => void,
  onLevel?: (samples: Float32Array) => void,
): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const context = new AudioContext();
  if (context.state === "suspended") await context.resume();
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;
  const downsample = createDownsampler(context.sampleRate);
  let stopped = false;
  const keepAlive = () => {
    if (stopped || context.state === "closed") return;
    if (context.state === "suspended") void context.resume();
  };
  context.addEventListener("statechange", keepAlive);
  processor.onaudioprocess = (event) => {
    keepAlive();
    const raw = event.inputBuffer.getChannelData(0);
    onLevel?.(raw);
    const down = downsample(raw);
    if (down.length > 0) onPcm(down);
  };
  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);
  return () => {
    stopped = true;
    context.removeEventListener("statechange", keepAlive);
    processor.onaudioprocess = null;
    processor.disconnect();
    source.disconnect();
    mute.disconnect();
    for (const track of stream.getTracks()) track.stop();
    void context.close();
  };
}
