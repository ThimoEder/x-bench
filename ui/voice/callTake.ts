import { createEndpoint } from "./endpoint.ts";
import { levelOf, openMicrophone, type MicrophoneTake } from "./microphone.ts";
import { downsample, mergeFloats, SAMPLE_RATE } from "../chat/composer/voice.ts";

const END_QUIET_MS = 1300;
const MAX_TAKE_MS = 90_000;
const PRE_ROLL_S = 0.6;

export interface TakeHandlers {
  onTalking(): void;
  onLevel(level: number): void;
  onDone(samples: Float32Array): void;
}

export interface CallTake {
  sofar(seconds?: number): { samples: Float32Array; cut: boolean };
  finish(): void;
  close(): void;
}

export async function startTake(handlers: TakeHandlers): Promise<CallTake> {
  let rate = 48_000;
  const kept: Float32Array[] = [];
  let keptLength = 0;
  let talkedAt = 0;
  let open = true;
  let mic: MicrophoneTake | null = null;
  const endpoint = createEndpoint({
    endQuietMs: END_QUIET_MS,
    onTalking: () => {
      talkedAt = Date.now();
      handlers.onTalking();
    },
    onEnd: () => finish(),
  });
  mic = await openMicrophone(
    (chunk) => {
      if (!open) return;
      kept.push(chunk);
      keptLength += chunk.length;
      const talking = endpoint.state().talking;
      while (!talking && kept.length > 1 && keptLength - (kept[0]?.length ?? 0) >= rate * PRE_ROLL_S) keptLength -= kept.shift()?.length ?? 0;
      handlers.onLevel(levelOf(chunk) * 8);
      endpoint.push(chunk, rate);
      if (talking && Date.now() - talkedAt >= MAX_TAKE_MS) finish();
    },
    { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
  );
  rate = mic.sampleRate;
  // The take can end while the microphone is still opening.
  if (!open) mic.close();

  function close() {
    open = false;
    mic?.close();
  }

  function finish() {
    if (!open) return;
    const samples = downsample(mergeFloats(kept), rate, SAMPLE_RATE);
    close();
    handlers.onDone(samples);
  }

  function sofar(seconds = Infinity) {
    const last = lastChunks(kept, rate * seconds);
    return { samples: downsample(mergeFloats(last.chunks), rate, SAMPLE_RATE), cut: last.cut };
  }

  return { sofar, finish, close };
}

export function lastChunks(chunks: Float32Array[], length: number): { chunks: Float32Array[]; cut: boolean } {
  let from = chunks.length;
  let held = 0;
  while (from > 0 && held < length) held += chunks[--from]?.length ?? 0;
  return { chunks: chunks.slice(from), cut: from > 0 };
}
