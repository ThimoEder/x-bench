import { useCallback, useRef, useState } from "react";
import type { RefObject } from "react";
import type { CallReply } from "../../server/voice/call.ts";
import type { TranscriptSession } from "../chat/Transcript.tsx";
import { addCallLine } from "../chat/messages/receipts.ts";
import { askAssistant, transcribe } from "./callApi.ts";
import { CallSpeaker } from "./callSpeaker.ts";
import { CallMicrophone } from "./callMicrophone.ts";
import { activeEngine, useSpeech } from "./useSpeech.ts";
import { useCallLifecycle } from "./useCallLifecycle.ts";
import { useCallEvents } from "./useCallEvents.ts";
import { useCallInterruptions } from "./useCallInterruptions.ts";
import { callMuted, useCallMute } from "./voiceMode.ts";
import { personsWords } from "./wordCheck.ts";

const UNSENT = "I couldn't send that. Your words are in the message box.";

type Phase = "listening" | "hearing" | "thinking" | "speaking" | "paused";

const LABELS: Record<Phase, string> = {
  listening: "Listening…",
  hearing: "Listening…",
  thinking: "Thinking…",
  speaking: "Speaking… talk or press Esc to interrupt",
  paused: "Muted",
};

export type CallSend = (text: string, when: "now" | "later") => Promise<void>;

export interface CallStatus {
  label: string;
  muted: boolean;
  toggleMute: () => void;
}

export interface VoiceModeProps {
  pane: RefObject<HTMLElement | null>;
  onStatus: (status: CallStatus | null) => void;
  session: TranscriptSession;
  drafting?: boolean;
  send: RefObject<CallSend | null>;
}

export function VoiceMode({ pane, onStatus, session, drafting = false, send }: VoiceModeProps) {
  const speech = useSpeech();
  const engine = activeEngine(speech);
  const [phase, setPhaseState] = useState<Phase>("listening");
  const [note, setNote] = useState("");
  const [live, setLive] = useState("");
  const [muted, setMuted] = useCallMute();
  const phaseRef = useRef(phase);
  const sessionRef = useLatest(session);
  const draftingRef = useLatest(drafting);
  const voiceRef = useLatest({ engine: engine?.id, voice: engine && speech ? speech.settings.voices[engine.id] : "" });
  const glow = useRef<HTMLDivElement>(null);
  const speaker = useRef<CallSpeaker | null>(null);
  // Counts what the call starts, so an answer or a take that comes back after the person moved on is dropped.
  const token = useRef(0);
  const saying = useRef("");
  const waiting = useRef<"finished" | "failed" | null>(null);

  function setPhase(next: Phase) {
    phaseRef.current = next;
    setPhaseState(next);
    if (next !== "hearing") setLive("");
  }

  function setLevel(level: number) {
    glow.current?.style.setProperty("--level", Math.min(1, Math.max(0, level)).toFixed(3));
  }

  function voice() {
    return (speaker.current ??= new CallSpeaker(() => voiceRef.current, setLevel));
  }

  const mic = useRef<CallMicrophone | null>(null);
  mic.current ??= new CallMicrophone({
    speaking: () => phaseRef.current === "speaking",
    saying: () => saying.current,
    onHearing: () => setPhase("hearing"),
    onTalkOver: () => speaker.current?.duck(true),
    onWords: () => interrupt(),
    onLevel: (level) => {
      if (phaseRef.current !== "speaking") setLevel(level);
    },
    onLive: (text) => {
      if (phaseRef.current === "hearing") setLive(text);
    },
    onTake: (samples, echo) => void (phaseRef.current === "speaking" ? overheard(samples) : heard(samples, token.current, echo)),
  });

  function stop() {
    token.current += 1;
    mic.current?.close();
    speaker.current?.stop();
    setLevel(0);
  }

  // A take still open from while the assistant spoke goes on.
  async function listen() {
    token.current += 1;
    speaker.current?.stop();
    setLevel(0);
    const mine = token.current;
    setPhase("listening");
    setNote("");
    if (waiting.current) {
      mic.current?.close();
      void ask(waiting.current);
      return;
    }
    if (callMuted() || mic.current?.isOpen) return;
    if (!(await mic.current?.open()) && mine === token.current) {
      setPhase("paused");
      setNote("The microphone is off. Allow it in System Settings → Privacy & Security → Microphone.");
    }
  }

  async function heard(samples: Float32Array, mine: number, echo: boolean) {
    setLevel(0);
    setPhase("thinking");
    let text: string;
    try {
      text = await transcribe(samples);
    } catch (error) {
      if (mine === token.current) pause(error instanceof Error ? error.message : "Transcription failed");
      return;
    }
    if (mine === token.current) await respond(echo && personsWords(text, saying.current).length === 0 ? "" : text, mine);
  }

  async function overheard(samples: Float32Array) {
    const mine = token.current;
    const text = await transcribe(samples).catch(() => "");
    if (mine !== token.current) return;
    if (personsWords(text, saying.current).length === 0) {
      speaker.current?.duck(false);
      if (phaseRef.current === "speaking" && !callMuted()) void mic.current?.open();
      return;
    }
    token.current += 1;
    speaker.current?.stop();
    setPhase("thinking");
    await respond(text, token.current);
  }

  async function respond(text: string, mine: number) {
    if (!text) void listen();
    else if (!draftingRef.current) await ask("heard", text);
    else {
      if (!(await passOn(send, text, "now"))) await unsent(mine);
      else if (mine === token.current) void listen();
    }
  }

  async function ask(event: "heard" | "finished" | "failed", text = "") {
    if (event !== "heard") waiting.current = null;
    const mine = token.current;
    setPhase("thinking");
    let reply: CallReply;
    try {
      reply = await askAssistant(sessionRef.current.id, event, text);
    } catch (error) {
      if (mine === token.current) await say(error instanceof Error ? error.message : "The voice assistant did not answer.", mine);
      return;
    }
    if (mine !== token.current) return;
    const relay = reply.send;
    if (relay) {
      if (!(await relayShown(send, sessionRef, relay))) return void (await unsent(mine));
      if (mine !== token.current) return;
    } else if (text) addCallLine(sessionRef.current.id, sessionRef.current, "person", text);
    if (reply.say) addCallLine(sessionRef.current.id, sessionRef.current, "assistant", reply.say);
    await say(reply.say, mine);
  }

  async function unsent(mine: number) {
    if (mine !== token.current) return;
    addCallLine(sessionRef.current.id, sessionRef.current, "assistant", UNSENT);
    await say(UNSENT, mine);
  }

  async function say(text: string, mine: number) {
    if (text) {
      saying.current = text;
      setPhase("speaking");
      if (!callMuted() && !mic.current?.isOpen) void mic.current?.open();
      await voice().say(text);
    }
    if (mine !== token.current) return;
    if (mic.current?.isChecking) {
      mic.current.stopChecking();
      setPhase("hearing");
      mic.current.showLive();
      return;
    }
    void listen();
  }

  function tell(event: "finished" | "failed") {
    waiting.current = event;
    if (phaseRef.current !== "listening") return;
    stop();
    void ask(event);
  }

  function announce(line: string) {
    addCallLine(sessionRef.current.id, sessionRef.current, "assistant", line);
    if (phaseRef.current !== "listening") return;
    stop();
    void say(line, token.current);
  }

  function pause(reason = "") {
    stop();
    setPhase("paused");
    setNote(reason);
  }

  function mute() {
    setMuted(true);
    mic.current?.close();
    speaker.current?.duck(false);
    if (phaseRef.current === "hearing") void listen();
  }

  function toggleMute() {
    if (!callMuted() && phaseRef.current !== "paused") return mute();
    setMuted(false);
    if (phaseRef.current === "paused" || phaseRef.current === "listening") void listen();
    else if (phaseRef.current === "speaking") void mic.current?.open();
  }

  function interrupt() {
    token.current += 1;
    mic.current?.stopChecking();
    speaker.current?.stop();
    setLevel(0);
    if (callMuted()) return void listen();
    setPhase(mic.current?.isOpen ? "hearing" : "listening");
    if (!mic.current?.isOpen) void mic.current?.open();
    else mic.current.showLive();
  }

  const latest = useLatest({ listen, pause, mute, tell, announce, toggleMute, interrupt });
  const isListening = useCallback(() => phaseRef.current === "listening", []);
  useCallInterruptions(pane, phase === "speaking", isListening, latest);

  useCallLifecycle({
    label: phase === "paused" && note ? note : muted && phase === "listening" ? LABELS.paused : phase === "hearing" && live ? tail(live) : LABELS[phase],
    muted: muted || phase === "paused",
    onStatus,
    warmAssistant: () => {
      if (!draftingRef.current) void askAssistant(sessionRef.current.id, "start", "").catch(() => {});
    },
    end: () => {
      token.current += 1;
      mic.current?.close();
      speaker.current?.close();
    },
    latest,
  });
  useCallEvents(session, latest);

  return <div ref={glow} className={`call-glow is-${phase}`} aria-hidden="true" />;
}

function useLatest<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

async function relayShown(send: RefObject<CallSend | null>, session: RefObject<TranscriptSession>, relay: NonNullable<CallReply["send"]>) {
  const before = lastUserItem(session.current);
  if (!(await passOn(send, relay.text, relay.when))) return false;
  if (relay.when === "now") await until(() => lastUserItem(session.current) !== before, 3000);
  return true;
}

function passOn(send: RefObject<CallSend | null>, text: string, when: "now" | "later") {
  return send.current ? send.current(text, when).then(() => true, () => false) : Promise.resolve(false);
}

// A posted message shows once the host's snapshot comes back, and the answer has to land below it.
function lastUserItem(session: TranscriptSession) {
  return session.transcript.findLast((item) => item.type === "user")?.id;
}

async function until(done: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
}

function tail(text: string, max = 90): string {
  if (text.length <= max) return text;
  const end = text.slice(-max);
  return `…${end.slice(end.indexOf(" ") + 1)}`;
}
