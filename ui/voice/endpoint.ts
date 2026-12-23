const FRAME_MS = 30;
const START_MS = 120;
// The room level follows a quieter room within a fraction of a second, a louder one only over seconds.
const FALL_MS = 250;
const RISE_MS = 4000;
// The room level a take starts from at most. A person who already talks when the microphone opens would
// otherwise set it to their own voice.
const START_ROOM = 0.003;

export interface EndpointOptions {
  endQuietMs: number;
  onTalking: () => void;
  onEnd: () => void;
}

export interface EndpointState {
  room: number;
  peak: number;
  talking: boolean;
  quietMs: number;
}

export function createEndpoint({ endQuietMs, onTalking, onEnd }: EndpointOptions) {
  let room = 0;
  let peak = 0;
  let talking = false;
  let loudMs = 0;
  let quietMs = 0;
  let ended = false;
  let frameSum = 0;
  let frameCount = 0;

  function frame(level: number) {
    if (!room) room = Math.min(level, START_ROOM) || 1e-5;
    if (!talking) {
      const loud = level > Math.max(0.004, room * 4);
      loudMs = loud ? loudMs + FRAME_MS : Math.max(0, loudMs - FRAME_MS / 2);
      if (!loud) room += (level - room) * (1 - Math.exp(-FRAME_MS / (level < room ? FALL_MS : RISE_MS)));
      if (loudMs >= START_MS) {
        talking = true;
        peak = level;
        onTalking();
      }
      return;
    }
    // Quiet after speech is measured against the speech, so a room that sounds louder afterwards still counts.
    const quiet = level < Math.max(0.003, room * 3, peak * 0.12);
    if (quiet) quietMs += FRAME_MS;
    else {
      quietMs = 0;
      peak = Math.max(peak * 0.98, level);
    }
    if (quietMs >= endQuietMs && !ended) {
      ended = true;
      onEnd();
    }
  }

  function push(chunk: Float32Array, sampleRate: number) {
    const frameSize = Math.max(1, Math.round((sampleRate * FRAME_MS) / 1000));
    for (const sample of chunk) {
      frameSum += sample * sample;
      frameCount += 1;
      if (frameCount >= frameSize) {
        frame(Math.sqrt(frameSum / frameCount));
        frameSum = 0;
        frameCount = 0;
      }
    }
  }

  function state(): EndpointState {
    return { room, peak, talking, quietMs };
  }

  return { push, state };
}
