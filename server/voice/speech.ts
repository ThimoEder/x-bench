import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { createKokoro, installKokoro, KOKORO_BYTES, KOKORO_NAME, KOKORO_VOICES, kokoroReady, removeKokoro } from "./kokoro.ts";

export const MAX_SPEAK_CHARS = 1200;

export type SpeechEngineId = "kokoro";

export interface Clip {
  samples: Float32Array;
  sampleRate: number;
}

export interface SpeechVoiceInfo {
  id: string;
  label: string;
  detail: string;
}

export interface SpeechSettings {
  enabled: boolean;
  assistant: "fast" | "chat";
  engine: SpeechEngineId;
  voices: Record<SpeechEngineId, string>;
}

export interface SpeechEngineView {
  id: SpeechEngineId;
  label: string;
  bytes: number;
  supported: boolean;
  installed: boolean;
  installing: { label: string; done?: number; total?: number } | null;
  error: string | null;
  voices: SpeechVoiceInfo[];
}

export interface SpeechView {
  settings: SpeechSettings;
  engines: SpeechEngineView[];
}

export interface Speech {
  view(): SpeechView;
  update(change: { enabled?: unknown; assistant?: unknown; engine?: unknown; voice?: unknown }): SpeechView;
  install(engine: SpeechEngineId): void;
  cancel(engine: SpeechEngineId): void;
  remove(engine: SpeechEngineId): Promise<void>;
  speak(text: string, options?: { engine?: SpeechEngineId; voice?: string }): Promise<Buffer>;
  stream(text: string, options: { engine?: SpeechEngineId; voice?: string; signal?: AbortSignal }, onChunk: (clip: Clip) => void): Promise<void>;
}

export interface SpeechOptions {
  settingsFile: string;
  modelsDir: string;
}

const DEFAULTS: SpeechSettings = { enabled: false, assistant: "fast", engine: "kokoro", voices: { kokoro: "af_heart" } };

function isAssistant(value: unknown): value is SpeechSettings["assistant"] {
  return value === "fast" || value === "chat";
}

export function isSpeechEngine(value: unknown): value is SpeechEngineId {
  return value === "kokoro";
}

export function createSpeech({ settingsFile, modelsDir }: SpeechOptions): Speech {
  const kokoroDir = path.join(modelsDir, KOKORO_NAME);
  const kokoro = createKokoro(kokoroDir);
  const installing = new Map<SpeechEngineId, SpeechEngineView["installing"]>();
  const errors = new Map<SpeechEngineId, string>();
  const aborts = new Map<SpeechEngineId, AbortController>();
  let settings = readSettings(settingsFile);
  // Kokoro uses every core, so clips are made one at a time.
  let queue: Promise<unknown> = Promise.resolve();

  function installed() {
    return kokoroReady(kokoroDir);
  }

  function view(): SpeechView {
    return {
      settings,
      engines: [
        {
          id: "kokoro",
          label: "Kokoro",
          bytes: KOKORO_BYTES,
          supported: true,
          voices: KOKORO_VOICES,
          installed: installed(),
          installing: installing.get("kokoro") ?? null,
          error: errors.get("kokoro") ?? null,
        },
      ],
    };
  }

  function update(change: { enabled?: unknown; assistant?: unknown; engine?: unknown; voice?: unknown }) {
    const engine = isSpeechEngine(change.engine) ? change.engine : settings.engine;
    const voices = { ...settings.voices };
    if (typeof change.voice === "string" && KOKORO_VOICES.some((voice) => voice.id === change.voice)) voices[engine] = change.voice;
    settings = {
      enabled: typeof change.enabled === "boolean" ? change.enabled : settings.enabled,
      assistant: isAssistant(change.assistant) ? change.assistant : settings.assistant,
      engine,
      voices,
    };
    fs.mkdir(path.dirname(settingsFile), { recursive: true })
      .then(() => fs.writeFile(settingsFile, `${JSON.stringify(settings, null, 2)}\n`))
      .catch((error: unknown) => console.error(`speech settings: ${error instanceof Error ? error.message : String(error)}`));
    return view();
  }

  function install(id: SpeechEngineId) {
    if (installing.has(id)) return;
    errors.delete(id);
    installing.set(id, { label: "Starting" });
    const abort = new AbortController();
    aborts.set(id, abort);
    // A cancelled install reports nothing more, so a late step does not bring its progress back.
    const step = (next: NonNullable<SpeechEngineView["installing"]>) => {
      if (!abort.signal.aborted) installing.set(id, next);
    };
    installKokoro(kokoroDir, (done, total) => step({ label: "Downloading", done, total }), abort.signal)
      .catch((error: unknown) => {
        if (!abort.signal.aborted) errors.set(id, error instanceof Error ? error.message : "The download failed");
      })
      .finally(() => {
        if (aborts.get(id) === abort) {
          aborts.delete(id);
          installing.delete(id);
        }
      });
  }

  function cancel(id: SpeechEngineId) {
    aborts.get(id)?.abort();
    aborts.delete(id);
    installing.delete(id);
  }

  async function remove(id: SpeechEngineId) {
    cancel(id);
    errors.delete(id);
    await removeKokoro(kokoroDir);
    if (settings.engine === id && settings.enabled) update({ enabled: false });
  }

  function stream(text: string, options: { engine?: SpeechEngineId; voice?: string; signal?: AbortSignal }, onChunk: (clip: Clip) => void) {
    const engine = options.engine ?? settings.engine;
    const voice = options.voice ?? settings.voices[engine];
    const { signal } = options;
    const job = queue.then(async () => {
      if (signal?.aborted) return;
      if (!installed()) throw new Error("Kokoro is not downloaded");
      onChunk(await kokoro.speak(text, voice));
    });
    queue = job.catch(() => {});
    return job;
  }

  async function speak(text: string, options: { engine?: SpeechEngineId; voice?: string } = {}) {
    const pieces: Float32Array[] = [];
    let rate = 24_000;
    await stream(text, options, (clip) => {
      pieces.push(clip.samples);
      rate = clip.sampleRate;
    });
    const samples = new Float32Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
    let at = 0;
    for (const piece of pieces) {
      samples.set(piece, at);
      at += piece.length;
    }
    return encodeWav(samples, rate);
  }

  return {
    view,
    update,
    install,
    cancel,
    remove,
    speak,
    stream,
  };
}

function readSettings(file: string): SpeechSettings {
  try {
    const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof saved !== "object" || saved === null) return DEFAULTS;
    const record = saved as Record<string, unknown>;
    const voices = typeof record.voices === "object" && record.voices !== null ? (record.voices as Record<string, unknown>) : {};
    return {
      enabled: record.enabled === true,
      assistant: isAssistant(record.assistant) ? record.assistant : DEFAULTS.assistant,
      engine: isSpeechEngine(record.engine) ? record.engine : DEFAULTS.engine,
      voices: {
        kokoro: typeof voices.kokoro === "string" ? voices.kokoro : DEFAULTS.voices.kokoro,
      },
    };
  } catch {
    return DEFAULTS;
  }
}

export function encodeWav(samples: Float32Array, sampleRate: number): Buffer {
  const out = Buffer.alloc(44 + samples.length * 2);
  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(36 + samples.length * 2, 4);
  out.write("WAVE", 8, "ascii");
  out.write("fmt ", 12, "ascii");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36, "ascii");
  out.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i] ?? 0));
    out.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  return out;
}
