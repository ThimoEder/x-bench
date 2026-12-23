import { useEffect } from "react";
import type { RefObject } from "react";
import type { CallStatus } from "./VoiceMode.tsx";
import { speechModelReady } from "./callApi.ts";
import { openSpeechModel } from "./speechModel.ts";

export interface CallLifecycle {
  label: string;
  muted: boolean;
  onStatus: (status: CallStatus | null) => void;
  warmAssistant: () => void;
  end: () => void;
  latest: RefObject<{ listen(): void; pause(reason?: string): void; toggleMute(): void }>;
}

export function useCallLifecycle({ label, muted, onStatus, warmAssistant, end, latest }: CallLifecycle) {
  useEffect(() => {
    onStatus({ label, muted, toggleMute: () => latest.current.toggleMute() });
  }, [label, muted, onStatus, latest]);
  useEffect(() => () => onStatus(null), [onStatus]);

  useEffect(() => {
    let ended = false;
    void speechModelReady().then((ready) => {
      if (ended) return;
      if (!ready) {
        openSpeechModel();
        latest.current.pause("Download the speech model, then unmute to talk.");
        return;
      }
      warmAssistant();
      latest.current.listen();
    });
    return () => {
      ended = true;
      end();
    };
    // The call starts and ends once, with the component.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
