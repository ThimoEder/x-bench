import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { TranscriptSession } from "../chat/Transcript.tsx";

const WAITING_LINES = {
  permission: "I need your approval on screen for the next step.",
  plan: "I've put a plan on screen for you to approve.",
  question: "I have a question for you on screen.",
};

export function useCallEvents(session: TranscriptSession, latest: RefObject<{ tell(event: "finished" | "failed"): void; announce(line: string): void }>) {
  const started = useRef(false);
  const running = session.status === "running";
  const failed = Boolean(session.error);
  useEffect(() => {
    if (running) started.current = true;
    else if (started.current) {
      started.current = false;
      latest.current.tell(failed ? "failed" : "finished");
    }
  }, [running, failed, latest]);

  const card = session.pendingPermission ? "permission" : session.pendingPlan ? "plan" : session.pendingQuestion ? "question" : null;
  useEffect(() => {
    if (card) latest.current.announce(WAITING_LINES[card]);
  }, [card, latest]);
}
