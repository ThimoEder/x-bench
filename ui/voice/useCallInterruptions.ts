import { useEffect } from "react";
import type { RefObject } from "react";

// Esc interrupts the assistant; typing in the message box mutes the microphone while the call listens.
export function useCallInterruptions(pane: RefObject<HTMLElement | null>, speaking: boolean, listening: () => boolean, latest: RefObject<{ interrupt(): void; mute(): void }>) {
  useEffect(() => {
    const root = pane.current;
    if (!root) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || !speaking) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.interrupt();
    }
    function onInput(event: Event) {
      if (event.target instanceof HTMLTextAreaElement && listening()) latest.current.mute();
    }
    window.addEventListener("keydown", onKey, true);
    root.addEventListener("input", onInput, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      root.removeEventListener("input", onInput, true);
    };
  }, [pane, speaking, listening, latest]);
}
