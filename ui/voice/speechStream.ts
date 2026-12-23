import { apiFetch } from "../launchToken.ts";

// The speaker's context runs at this rate, since the worklet does not resample.
export const SPEECH_RATE = 24_000;

export class SpokenClip {
  rate = SPEECH_RATE;
  pieces: Float32Array[] = [];
  done = false;
  failed: Error | null = null;
  private abort = new AbortController();
  private waiting: (() => void)[] = [];

  constructor(text: string, engine: string | undefined, voice: string) {
    void this.load(text, engine, voice);
  }

  private async load(text: string, engine: string | undefined, voice: string) {
    try {
      const response = await apiFetch("/api/speak/stream", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, engine, voice }),
        signal: this.abort.signal,
      });
      if (!response.ok) throw new Error("Speech failed");
      this.rate = Number(response.headers.get("x-sample-rate")) || this.rate;
      const reader = response.body?.getReader();
      // A sample can be split between two network chunks; its first byte waits for the second.
      let carry: number | null = null;
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        let bytes = value;
        if (carry !== null) {
          const joined = new Uint8Array(bytes.length + 1);
          joined[0] = carry;
          joined.set(bytes, 1);
          bytes = joined;
          carry = null;
        }
        if (bytes.length % 2) {
          carry = bytes[bytes.length - 1] ?? 0;
          bytes = bytes.subarray(0, bytes.length - 1);
        }
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const piece = new Float32Array(bytes.length / 2);
        for (let i = 0; i < piece.length; i++) piece[i] = view.getInt16(i * 2, true) / 32768;
        if (piece.length) this.pieces.push(piece);
        this.wake();
      }
    } catch (error) {
      if (!this.abort.signal.aborted) this.failed = error instanceof Error ? error : new Error("Speech failed");
    }
    this.done = true;
    this.wake();
  }

  private wake() {
    const waiting = this.waiting;
    this.waiting = [];
    for (const resolve of waiting) resolve();
  }

  changed() {
    return new Promise<void>((resolve) => {
      if (this.done) resolve();
      else this.waiting.push(resolve);
    });
  }

  cancel() {
    this.abort.abort();
  }
}

export interface Playback {
  ended: Promise<void>;
  stop(): void;
}

const players = new WeakMap<BaseAudioContext, Promise<void>>();

function loadPlayer(context: BaseAudioContext) {
  let loaded = players.get(context);
  if (!loaded) {
    loaded = context.audioWorklet.addModule(new URL("./speech-worklet.js", import.meta.url));
    players.set(context, loaded);
  }
  return loaded;
}

// Pieces played as buffers of their own click where they meet, so they all go through one worklet, which does
// not resample: the context must run at the clip's rate.
export function playClip(clip: SpokenClip, context: BaseAudioContext, output: AudioNode): Playback {
  let player: AudioWorkletNode | null = null;
  let stopped = false;

  async function run() {
    await loadPlayer(context);
    if (stopped) return;
    const node = new AudioWorkletNode(context, "speech-player", { numberOfInputs: 0, outputChannelCount: [1] });
    player = node;
    const ended = new Promise<void>((resolve) => {
      node.port.onmessage = () => resolve();
    });
    node.connect(output);
    try {
      let index = 0;
      for (;;) {
        if (stopped) return;
        while (index < clip.pieces.length) node.port.postMessage(clip.pieces[index++]);
        if (clip.done) break;
        await clip.changed();
      }
      if (clip.failed && !index) throw clip.failed;
      node.port.postMessage("done");
      await ended;
    } finally {
      node.disconnect();
    }
  }

  if (context instanceof AudioContext && context.state === "suspended") context.resume().catch(() => {});
  return {
    ended: run(),
    stop() {
      stopped = true;
      player?.disconnect();
      player?.port.close();
    },
  };
}
