import { useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useMediaMatch } from "../useMediaMatch.ts";
import { slideThumb, useThumb } from "../useThumb.ts";
import type { ChatScope } from "./chatScope.ts";
import { BoardIcon, ListIcon } from "./icons.tsx";

export function useBottomHover(margin = 90) {
  const touch = useMediaMatch("(hover: none)");
  const [near, setNear] = useState(false);
  return {
    shown: touch || near,
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType === "mouse") setNear(event.clientY > event.currentTarget.getBoundingClientRect().bottom - margin);
    },
    onPointerLeave: () => setNear(false),
  };
}

interface ChatScopeSwitchProps {
  scope: ChatScope;
  shown: boolean;
  onScope: (scope: ChatScope) => void;
}

export function ChatScopeSwitch({ scope, shown, onScope }: ChatScopeSwitchProps) {
  const switchRef = useRef<HTMLDivElement>(null);
  useThumb(switchRef, "x", `[data-scope="${scope}"]`);
  return (
    <div
      ref={switchRef}
      className={shown ? "surface-switch scope-switch" : "surface-switch scope-switch is-hidden"}
      role="tablist"
      aria-label="Chats shown"
      data-testid="chat-scope"
      onPointerDown={(event) => slideThumb(event, "x", ":scope > button", (button) => onScope(button.dataset.scope === "tickets" ? "tickets" : "all"))}
    >
      <button type="button" role="tab" data-scope="all" aria-label="All" title="All chats" aria-selected={scope === "all"} onClick={() => onScope("all")}>
        <ListIcon />
      </button>
      <button type="button" role="tab" data-scope="tickets" aria-label="Tickets" title="Ticket chats" aria-selected={scope === "tickets"} onClick={() => onScope("tickets")}>
        <BoardIcon />
      </button>
      <span className="surface-switch-thumb" data-thumb aria-hidden="true" />
    </div>
  );
}
