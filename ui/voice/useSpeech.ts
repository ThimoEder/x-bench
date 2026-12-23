import { useEffect, useState } from "react";
import type { SpeechEngineId, SpeechSettings, SpeechView } from "../../server/voice/speech.ts";
import { apiFetch } from "../launchToken.ts";
import { setVoiceMode } from "./voiceMode.ts";

let current: SpeechView | null = null;
const listeners = new Set<(view: SpeechView) => void>();
let polling: ReturnType<typeof setInterval> | 0 = 0;

function publish(view: SpeechView) {
  current = view;
  for (const listener of listeners) listener(view);
  if (!activeEngine(view)) setVoiceMode(false);
  const busy = view.engines.some((engine) => engine.installing);
  if (busy && !polling) polling = setInterval(() => void refresh(), 1000);
  if (!busy && polling) {
    clearInterval(polling);
    polling = 0;
  }
}

async function send(path: string, body?: unknown): Promise<SpeechView> {
  const response = await apiFetch(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data: unknown = await response.json();
  if (!response.ok) throw new Error(typeof data === "object" && data !== null && "error" in data ? String(data.error) : "Voice settings failed");
  publish(data as SpeechView);
  return data as SpeechView;
}

function refresh() {
  return send("/api/speech").catch(() => current);
}

export function speechView() {
  return current;
}

export function updateSpeech(change: { enabled?: boolean; assistant?: SpeechSettings["assistant"]; engine?: SpeechEngineId; voice?: string }) {
  return send("/api/speech/settings", change);
}

export function installSpeech(engine: SpeechEngineId) {
  return send("/api/speech/install", { engine });
}

export function cancelSpeech(engine: SpeechEngineId) {
  return send("/api/speech/cancel", { engine });
}

export function removeSpeech(engine: SpeechEngineId) {
  return send("/api/speech/remove", { engine });
}

// Another window can change the settings, so they are read again whenever this one comes to the front.
function onFocus() {
  void refresh();
}

export function useSpeech(): SpeechView | null {
  const [view, setView] = useState(current);
  useEffect(() => {
    listeners.add(setView);
    if (listeners.size === 1) window.addEventListener("focus", onFocus);
    if (!current) void refresh();
    return () => {
      listeners.delete(setView);
      if (!listeners.size) window.removeEventListener("focus", onFocus);
    };
  }, []);
  return view;
}

export function activeEngine(view: SpeechView | null) {
  if (!view?.settings.enabled) return null;
  const engine = view.engines.find((item) => item.id === view.settings.engine);
  return engine?.installed ? engine : null;
}

let previewAudio: { context: AudioContext; source: AudioBufferSourceNode | null } | null = null;
let previewTurn = 0;

export async function playPreview(engine: SpeechEngineId, voice: string, text: string, onStart?: () => void) {
  previewAudio ??= { context: new AudioContext(), source: null };
  const audio = previewAudio;
  stopPreview();
  const turn = previewTurn;
  const response = await apiFetch("/api/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, engine, voice }) });
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => ({}));
    throw new Error(typeof data === "object" && data !== null && "error" in data ? String(data.error) : "The sample failed");
  }
  const buffer = await audio.context.decodeAudioData(await response.arrayBuffer());
  if (turn !== previewTurn) return;
  const source = audio.context.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.context.destination);
  audio.source = source;
  if (audio.context.state === "suspended") await audio.context.resume();
  source.start();
  onStart?.();
  await new Promise<void>((resolve) => {
    source.onended = () => resolve();
  });
}

export function stopPreview() {
  previewTurn += 1;
  if (!previewAudio?.source) return;
  previewAudio.source.stop();
  previewAudio.source = null;
}
