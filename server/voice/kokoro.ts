import { spawn } from "node:child_process";
import { createWriteStream, statSync } from "node:fs";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { Readable } from "node:stream";
import type { Clip, SpeechVoiceInfo } from "./speech.ts";

export const KOKORO_NAME = "kokoro-multi-lang-v1_0";
export const KOKORO_URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/${KOKORO_NAME}.tar.bz2`;
export const KOKORO_BYTES = 350_000_000;

const FILES = ["model.onnx", "voices.bin", "tokens.txt", "lexicon-us-en.txt", "lexicon-gb-en.txt"];

const VOICES: Record<string, { sid: number; label: string; gender: "female" | "male"; accent: "us" | "gb" }> = {
  af_heart: { sid: 3, label: "Heart", gender: "female", accent: "us" },
  af_bella: { sid: 2, label: "Bella", gender: "female", accent: "us" },
  af_nicole: { sid: 6, label: "Nicole", gender: "female", accent: "us" },
  af_sarah: { sid: 9, label: "Sarah", gender: "female", accent: "us" },
  bf_emma: { sid: 21, label: "Emma", gender: "female", accent: "gb" },
  am_michael: { sid: 16, label: "Michael", gender: "male", accent: "us" },
  am_puck: { sid: 18, label: "Puck", gender: "male", accent: "us" },
  am_fenrir: { sid: 14, label: "Fenrir", gender: "male", accent: "us" },
  bm_george: { sid: 26, label: "George", gender: "male", accent: "gb" },
  bm_fable: { sid: 25, label: "Fable", gender: "male", accent: "gb" },
};

export const KOKORO_VOICES: SpeechVoiceInfo[] = Object.entries(VOICES).map(([id, voice]) => ({
  id,
  label: voice.label,
  detail: `${voice.gender === "female" ? "Female" : "Male"} · ${voice.accent === "gb" ? "British" : "American"}`,
}));

interface Tts {
  generateAsync(request: { text: string; sid: number; speed: number; enableExternalBuffer?: boolean }): Promise<Clip>;
}

export function kokoroReady(dir: string) {
  return FILES.every((name) => {
    try {
      return statSync(path.join(dir, name)).isFile();
    } catch {
      return false;
    }
  });
}

export function createKokoro(dir: string) {
  // One engine per accent: the lexicon is fixed when the engine loads.
  const engines = new Map<"us" | "gb", Promise<Tts>>();

  function engine(accent: "us" | "gb") {
    let tts = engines.get(accent);
    if (!tts) {
      tts = load(dir, accent).catch((error: unknown) => {
        engines.delete(accent);
        throw error;
      });
      engines.set(accent, tts);
    }
    return tts;
  }

  async function speak(text: string, voice: string): Promise<Clip> {
    const chosen = VOICES[voice] ?? VOICES.af_heart!;
    const tts = await engine(chosen.accent);
    // Electron's V8 sandbox refuses buffers that point at native memory.
    return tts.generateAsync({ text, sid: chosen.sid, speed: 1, enableExternalBuffer: false });
  }

  return { speak };
}

async function load(dir: string, accent: "us" | "gb"): Promise<Tts> {
  const require = createRequire(import.meta.url);
  const sherpa: typeof import("sherpa-onnx-node") = require("sherpa-onnx-node");
  return sherpa.OfflineTts.createAsync({
    model: {
      kokoro: {
        model: path.join(dir, "model.onnx"),
        voices: path.join(dir, "voices.bin"),
        tokens: path.join(dir, "tokens.txt"),
        dataDir: path.join(dir, "espeak-ng-data"),
        lexicon: path.join(dir, `lexicon-${accent}-en.txt`),
      },
      numThreads: 4,
      provider: "cpu",
      debug: 0,
    },
    maxNumSentences: 1,
  });
}

export async function installKokoro(dir: string, onProgress: (done: number, total: number) => void, signal?: AbortSignal) {
  const parent = path.dirname(dir);
  await fs.mkdir(parent, { recursive: true });
  const archive = path.join(parent, `${KOKORO_NAME}.tar.bz2`);
  const response = await fetch(KOKORO_URL, { signal });
  if (!response.ok || !response.body) throw new Error(`Kokoro download failed (${response.status})`);
  const total = Number(response.headers.get("content-length")) || KOKORO_BYTES;
  let done = 0;
  const count = new Transform({
    transform(chunk: Buffer, _encoding, next) {
      done += chunk.length;
      onProgress(done, total);
      next(null, chunk);
    },
  });
  // The DOM and Node typings of ReadableStream disagree on BYOB readers; it is the same object.
  const partial = `${dir}.partial`;
  try {
    await pipeline(Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>), count, createWriteStream(archive), { signal });
    await fs.rm(partial, { recursive: true, force: true });
    await fs.mkdir(partial);
    await run("tar", ["-xjf", archive, "-C", partial], signal);
    const unpacked = path.join(partial, KOKORO_NAME);
    if (!kokoroReady(unpacked)) throw new Error("The Kokoro download was incomplete");
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rename(unpacked, dir);
  } finally {
    await fs.unlink(archive).catch(() => {});
    await fs.rm(partial, { recursive: true, force: true }).catch(() => {});
  }
}

export async function removeKokoro(dir: string) {
  await fs.rm(dir, { recursive: true, force: true });
}

function run(command: string, args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { signal });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `${command} exited ${code}`));
    });
  });
}
