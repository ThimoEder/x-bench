import { RECENT_LINES, type CallReply } from "../../server/voice/call.ts";
import { callLines } from "../chat/messages/receipts.ts";
import { encodeWav, SAMPLE_RATE } from "../chat/composer/voice.ts";
import { apiFetch } from "../launchToken.ts";
import { refreshSpeechModel } from "./speechModel.ts";

export type CallEvent = "start" | "heard" | "finished" | "failed";

// A ready model also starts loading.
export async function speechModelReady(): Promise<boolean> {
  const model = await refreshSpeechModel().catch(() => null);
  if (model?.state === "ready") apiFetch("/api/voice/download", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => {});
  return model?.state === "ready" || model?.state === "loading";
}

export async function transcribe(samples: Float32Array): Promise<string> {
  const response = await apiFetch("/api/transcribe", { method: "POST", headers: { "content-type": "audio/wav" }, body: encodeWav(samples, SAMPLE_RATE) });
  const data: unknown = await response.json().catch(() => ({}));
  const record = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  if (!response.ok) throw new Error(typeof record.error === "string" ? record.error : "Transcription failed");
  return typeof record.text === "string" ? record.text.trim() : "";
}

export async function askAssistant(sessionId: string, event: CallEvent, heard: string): Promise<CallReply> {
  const response = await apiFetch("/api/voice/call", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId, event, heard, lines: callLines(sessionId).slice(-RECENT_LINES) }),
  });
  const data: unknown = await response.json().catch(() => ({}));
  const record = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  if (!response.ok) throw new Error(typeof record.error === "string" ? record.error : "The voice assistant did not answer.");
  const relay = record.send as CallReply["send"];
  return { say: typeof record.say === "string" ? record.say : "", send: relay && typeof relay.text === "string" ? relay : null };
}
