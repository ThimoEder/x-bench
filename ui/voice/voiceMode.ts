import { useEffect, useState } from "react";
import { apiFetch } from "../launchToken.ts";

let on = false;
let muted = false;
const listeners = new Set<(on: boolean) => void>();
let call: string | null = null;

function players(pause: boolean, id: string) {
  apiFetch("/api/voice/players", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ call: id, pause }), keepalive: true }).catch(() => {});
}

function endCall() {
  if (call) players(false, call);
  call = null;
}

export function setVoiceMode(next: boolean) {
  if (next === on) return;
  on = next;
  muted = false;
  if (on) {
    call = crypto.randomUUID();
    players(true, call);
    window.addEventListener("pagehide", endCall);
  } else {
    endCall();
    window.removeEventListener("pagehide", endCall);
  }
  for (const listener of listeners) listener(on);
}

export function callMuted() {
  return muted;
}

export function useCallMute() {
  const [value, setValue] = useState(muted);
  function setMuted(next: boolean) {
    muted = next;
    setValue(next);
  }
  return [value, setMuted] as const;
}

export function useVoiceMode(): boolean {
  const [value, setValue] = useState(on);
  useEffect(() => {
    listeners.add(setValue);
    setValue(on);
    return () => {
      listeners.delete(setValue);
    };
  }, []);
  return value;
}
