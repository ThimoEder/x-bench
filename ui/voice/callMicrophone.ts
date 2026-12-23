import { startTake, type CallTake } from "./callTake.ts";
import { watchForWords, watchTake } from "./wordCheck.ts";

// The live text covers more than the composer's line shows, and each pass costs the same however long the take.
const LIVE_S = 8;

export interface MicrophoneHandlers {
  speaking(): boolean;
  saying(): string;
  onHearing(): void;
  onTalkOver(): void;
  onWords(): void;
  onLevel(level: number): void;
  onLive(text: string): void;
  onTake(samples: Float32Array, echo: boolean): void;
}

export class CallMicrophone {
  private take: CallTake | null = null;
  private opening = false;
  private echo = false;
  // Counts takes, so one that opens after it was given up is closed.
  private run = 0;
  private stopCheck: (() => void) | null = null;
  private stopLive: (() => void) | null = null;
  private handlers: MicrophoneHandlers;

  constructor(handlers: MicrophoneHandlers) {
    this.handlers = handlers;
  }

  get isOpen() {
    return this.take !== null || this.opening;
  }

  get isChecking() {
    return this.stopCheck !== null;
  }

  stopChecking() {
    this.stopCheck?.();
    this.stopCheck = null;
  }

  showLive() {
    if (!this.take || this.stopLive) return;
    this.stopLive = watchTake(
      this.take,
      (text) => {
        this.handlers.onLive(text);
        return false;
      },
      LIVE_S,
    );
  }

  private hideLive() {
    this.stopLive?.();
    this.stopLive = null;
  }

  close() {
    this.run += 1;
    this.opening = false;
    this.stopChecking();
    this.hideLive();
    this.take?.close();
    this.take = null;
  }

  async open(): Promise<boolean> {
    const run = ++this.run;
    const { handlers } = this;
    this.opening = true;
    try {
      const opened = await startTake({
        onTalking: () => {
          this.echo = handlers.speaking();
          if (!this.echo) {
            handlers.onHearing();
            return this.showLive();
          }
          handlers.onTalkOver();
          if (this.take && !this.stopCheck) {
            this.stopCheck = watchForWords(this.take, handlers.saying, () => {
              this.echo = false;
              handlers.onWords();
            });
          }
        },
        onLevel: handlers.onLevel,
        onDone: (samples) => {
          if (this.take !== opened) return;
          this.take = null;
          this.stopChecking();
          this.hideLive();
          handlers.onTake(samples, this.echo);
        },
      });
      if (run === this.run) this.take = opened;
      else opened.close();
      return true;
    } catch {
      return run !== this.run;
    } finally {
      if (run === this.run) this.opening = false;
    }
  }
}
