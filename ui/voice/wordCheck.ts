import { transcribe } from "./callApi.ts";
import type { CallTake } from "./callTake.ts";
const CHECK_MS = 450;

// Words in what was heard that the assistant is not saying itself: what is left of its voice after echo
// cancellation can be heard as its own words.
export function personsWords(heard: string, saying: string): string[] {
  const said = new Set(wordsOf(saying));
  return wordsOf(heard).filter((word) => !said.has(word));
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
}

// With `seconds`, only the take's last seconds: a cut take's text starts with … in place of its first, likely cut word.
export function watchTake(take: CallTake, onText: (text: string) => boolean, seconds = Infinity): () => void {
  let stopped = false;
  let busy = false;
  const timer = setInterval(() => {
    if (stopped || busy) return;
    busy = true;
    const { samples, cut } = take.sofar(seconds);
    transcribe(samples)
      .then((text) => {
        if (!stopped && onText(cut ? `…${text.trim().replace(/^\S+\s*/, "")}` : text)) stop();
      })
      .catch(() => {})
      .finally(() => {
        busy = false;
      });
  }, CHECK_MS);
  function stop() {
    stopped = true;
    clearInterval(timer);
  }
  return stop;
}

export function watchForWords(take: CallTake, saying: () => string, onWords: () => void): () => void {
  return watchTake(take, (text) => {
    if (personsWords(text, saying()).length === 0) return false;
    onWords();
    return true;
  });
}
