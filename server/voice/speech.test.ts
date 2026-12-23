import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createSpeech, encodeWav } from "./speech.ts";

function scratch() {
  const dir = mkdtempSync(path.join(tmpdir(), "speech-"));
  const speech = createSpeech({
    settingsFile: path.join(dir, "speech.json"),
    modelsDir: path.join(dir, "models"),
  });
  return { dir, speech };
}

async function saved(file: string) {
  for (let i = 0; i < 50; i++) {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
    }
  }
  throw new Error("settings were not saved");
}

test("speech starts off with Kokoro, and nothing is downloaded in an empty home", () => {
  const { dir, speech } = scratch();
  try {
    const view = speech.view();
    assert.deepEqual(view.settings, { enabled: false, assistant: "fast", engine: "kokoro", voices: { kokoro: "af_heart" } });
    assert.deepEqual(
      view.engines.map((engine) => [engine.id, engine.installed, engine.installing]),
      [
        ["kokoro", false, null],
      ],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a settings change keeps known voices only and is saved for the next start", async () => {
  const { dir, speech } = scratch();
  try {
    speech.update({ enabled: true, assistant: "chat", engine: "kokoro", voice: "bm_george" });
    const view = speech.update({ voice: "nobody", assistant: "claude:haiku" });
    assert.deepEqual(view.settings, { enabled: true, assistant: "chat", engine: "kokoro", voices: { kokoro: "bm_george" } });
    assert.deepEqual(await saved(path.join(dir, "speech.json")), view.settings);
    const again = createSpeech({ settingsFile: path.join(dir, "speech.json"), modelsDir: path.join(dir, "models") });
    assert.deepEqual(again.view().settings, view.settings);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("speaking with an engine that is not downloaded fails with its name", async () => {
  const { dir, speech } = scratch();
  try {
    await assert.rejects(speech.speak("Hello."), /Kokoro is not downloaded/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a clip becomes 16-bit mono wav", () => {
  const wav = encodeWav(new Float32Array([0, 1, -1]), 24000);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(40), 6);
  assert.deepEqual([wav.readInt16LE(44), wav.readInt16LE(46), wav.readInt16LE(48)], [0, 32767, -32767]);
});
