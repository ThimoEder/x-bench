import { levelOf } from "./microphone.ts";
import { playClip, SPEECH_RATE, SpokenClip } from "./speechStream.ts";
import type { Playback } from "./speechStream.ts";
import { isGerman, voiceFor } from "./voiceReading.ts";

export interface SpeakerVoice {
  engine?: string;
  voice: string;
}

export class CallSpeaker {
  private queue: string[] = [];
  private clips = new Map<string, SpokenClip>();
  private playing: Playback | null = null;
  private audio: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private gain: GainNode | null = null;
  private frame = 0;
  private timer: ReturnType<typeof setTimeout> | 0 = 0;
  private token = 0;
  private done: (() => void) | null = null;
  private voice: () => SpeakerVoice;
  private onLevel: (level: number) => void;

  constructor(voice: () => SpeakerVoice, onLevel: (level: number) => void) {
    this.voice = voice;
    this.onLevel = onLevel;
  }

  get busy() {
    return this.done !== null;
  }

  say(text: string): Promise<void> {
    this.stop();
    this.queue = sentences(text);
    return new Promise((resolve) => {
      this.done = resolve;
      this.next(this.token);
    });
  }

  duck(on: boolean) {
    const gain = this.gain;
    if (!gain || !this.audio) return;
    gain.gain.setTargetAtTime(on ? 0.3 : 1, this.audio.currentTime, 0.04);
  }

  stop() {
    this.token += 1;
    this.duck(false);
    this.queue = [];
    clearTimeout(this.timer);
    cancelAnimationFrame(this.frame);
    window.speechSynthesis?.cancel();
    this.playing?.stop();
    this.playing = null;
    for (const clip of this.clips.values()) clip.cancel();
    this.clips.clear();
    this.onLevel(0);
    const done = this.done;
    this.done = null;
    done?.();
  }

  close() {
    this.stop();
    this.audio?.close().catch(() => {});
    this.audio = null;
  }

  private next(mine: number) {
    if (mine !== this.token) return;
    cancelAnimationFrame(this.frame);
    this.playing = null;
    this.onLevel(0);
    const text = this.queue.shift();
    if (text === undefined) {
      const done = this.done;
      this.done = null;
      done?.();
      return;
    }
    const next = () => this.next(mine);
    // The engine makes one clip at a time, so the sentence to say now is asked for before the one after it.
    const current = isGerman(text) ? null : this.clip(text);
    const following = this.queue[0];
    if (following && !isGerman(following)) this.clip(following);
    if (!current) {
      this.systemVoice(text, next, mine);
      return;
    }
    const context = (this.audio ??= new AudioContext({ sampleRate: SPEECH_RATE }));
    if (!this.analyser) {
      this.gain = context.createGain();
      this.gain.connect(context.destination);
      this.analyser = context.createAnalyser();
      this.analyser.connect(this.gain);
    }
    const playback = playClip(current, context, this.analyser);
    this.playing = playback;
    this.followLevel(mine);
    playback.ended.then(next, () => {
      if (mine === this.token) this.systemVoice(text, next, mine);
    });
  }

  private clip(text: string) {
    const { engine, voice } = this.voice();
    const key = `${engine}:${voice}:${text}`;
    let found = this.clips.get(key);
    if (!found) {
      found = new SpokenClip(text, engine, voice);
      this.clips.set(key, found);
    }
    return found;
  }

  private followLevel(mine: number) {
    const node = this.analyser;
    if (!node) return;
    const data = new Float32Array(node.fftSize);
    const tick = () => {
      if (mine !== this.token || !this.playing) return;
      node.getFloatTimeDomainData(data);
      this.onLevel(levelOf(data) * 4);
      this.frame = requestAnimationFrame(tick);
    };
    tick();
  }

  private systemVoice(text: string, next: () => void, mine: number) {
    if (!window.speechSynthesis || typeof SpeechSynthesisUtterance !== "function") {
      this.timer = setTimeout(next, Math.max(1400, text.length * 60));
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voiceFor(text);
    utterance.lang = utterance.voice?.lang ?? "";
    utterance.onend = next;
    utterance.onerror = next;
    window.speechSynthesis.speak(utterance);
    const tick = () => {
      if (mine !== this.token) return;
      this.onLevel(0.25 + Math.abs(Math.sin(Date.now() / 140)) * 0.35);
      this.frame = requestAnimationFrame(tick);
    };
    tick();
  }
}

export function sentences(text: string): string[] {
  return (text.match(/[^.!?]+(?:[.!?]+["')\]]*|$)\s*/g) ?? [])
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}
