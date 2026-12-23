import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { installDom, wait } from "../testing/dom.ts";
import type { TranscriptSession } from "../chat/Transcript.tsx";
import type { CallStatus } from "./VoiceMode.tsx";

const RATE = 48_000;

const dom = installDom();
const { createRoot } = await import("react-dom/client");
const { VoiceMode } = await import("./VoiceMode.tsx");
const { setVoiceMode } = await import("./voiceMode.ts");

type Processor = { onaudioprocess?: (event: { inputBuffer: { getChannelData: () => Float32Array } }) => void };

let microphones: Processor[] = [];
let spoken: { onend?: () => void }[] = [];
let heard: string[] = [];
let transcript = "";
let status: CallStatus | null = null;
let root: Root;

const node = () => ({ connect() {}, disconnect() {}, gain: { value: 1, setTargetAtTime() {} }, fftSize: 32, getFloatTimeDomainData() {} });

class FakeAudioContext {
  sampleRate = RATE;
  state = "running";
  currentTime = 0;
  audioWorklet = { addModule: () => Promise.reject(new Error("no worklets")) };
  createMediaStreamSource = node;
  createGain = node;
  createAnalyser = node;
  createScriptProcessor() {
    const processor = node() as Processor;
    microphones.push(processor);
    return processor;
  }
  close = () => Promise.resolve();
}

Object.assign(globalThis, {
  AudioContext: FakeAudioContext,
  SpeechSynthesisUtterance: class {},
});
Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => ({ getTracks: () => [] }) }, configurable: true });
Object.defineProperty(window, "speechSynthesis", { value: { getVoices: () => [], cancel() {}, speak: (utterance: { onend?: () => void }) => spoken.push(utterance) }, configurable: true });

globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url === "/api/voice") return Response.json({ state: "ready", received: 0, total: 0, size: 1, error: null });
  if (url === "/api/transcribe") return Response.json({ text: transcript });
  if (url === "/api/speech") return Response.json({ settings: { enabled: true, assistant: "fast", engine: "kokoro", voices: { kokoro: "af" } }, engines: [{ id: "kokoro", installed: true, installing: null, voices: [] }] });
  if (url === "/api/voice/call") {
    const body = JSON.parse(String(init?.body)) as { event: string; heard: string };
    if (body.event === "heard") heard.push(body.heard);
    return Response.json({ say: "", send: null });
  }
  return Response.json({});
};

const session = (id: string, change: Partial<TranscriptSession> = {}): TranscriptSession => ({ id, cwd: "/repo", title: "Chat", transcript: [], status: "idle", configOptions: [], queue: [], revision: 1, modeId: "auto", ...change });

async function show(chat: TranscriptSession) {
  await act(async () => {
    root.render(createElement(VoiceMode, { key: chat.id, pane: { current: null }, onStatus: (next) => (status = next), session: chat, send: { current: null } }));
    await wait(30);
  });
}

async function record(seconds: number, level: number) {
  await act(async () => {
    const samples = new Float32Array(RATE / 10).fill(level);
    for (let at = 0; at < Math.round(seconds * 10); at++) microphones.at(-1)?.onaudioprocess?.({ inputBuffer: { getChannelData: () => samples } });
    await wait(30);
  });
}

beforeEach(() => {
  microphones = [];
  spoken = [];
  heard = [];
  transcript = "";
  root = createRoot(document.body.appendChild(document.createElement("div")));
  setVoiceMode(true);
});

afterEach(async () => {
  setVoiceMode(false);
  await act(async () => root.unmount());
});

after(async () => {
  await dom.happyDOM.abort();
  dom.close();
});

test("a muted call stays muted in the next chat, and the next call starts with the microphone on", async () => {
  await show(session("one"));
  assert.equal(microphones.length, 1);
  await act(async () => status?.toggleMute());

  await show(session("two"));
  assert.equal(microphones.length, 1);
  assert.deepEqual([status?.label, status?.muted], ["Muted", true]);

  setVoiceMode(false);
  setVoiceMode(true);
  await show(session("three"));
  assert.equal(microphones.length, 2);
  assert.equal(status?.muted, false);
});

async function talkAcrossTheEnd(id: string, text: string) {
  await show(session(id));
  await show(session(id, { pendingPlan: { toolCallId: "plan", plan: "Fix the tests", planMissing: false } }));
  assert.match(status?.label ?? "", /^Speaking/);
  await record(0.4, 0.1);
  await act(async () => {
    spoken.at(-1)?.onend?.();
    await wait(30);
  });
  assert.equal(status?.label, "Listening…");
  transcript = text;
  await record(1.5, 0);
}

test("the assistant's own last words are not taken as the person's when the take ends after it stops speaking", async () => {
  await talkAcrossTheEnd("echo", "for you to approve");
  assert.deepEqual(heard, []);
  assert.equal(status?.label, "Listening…");
  assert.equal(microphones.length, 3);
});

test("the person's words in a take that began while the assistant spoke are answered", async () => {
  await talkAcrossTheEnd("person", "the plan sounds good");
  assert.deepEqual(heard, ["the plan sounds good"]);
});
