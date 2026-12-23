import type { SideChat } from "./sideChat.ts";

const IDLE_MS = 10 * 60_000;

export interface SideChats {
  take(sessionId: string, open: () => SideChat): SideChat;
  closeAll(): void;
}

export function createSideChats(idleMs = IDLE_MS): SideChats {
  const open = new Map<string, { chat: SideChat; timer: ReturnType<typeof setTimeout> }>();

  function close(sessionId: string) {
    const entry = open.get(sessionId);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.chat.close();
    open.delete(sessionId);
  }

  return {
    take(sessionId, opener) {
      const entry = open.get(sessionId);
      if (entry) clearTimeout(entry.timer);
      const chat = entry?.chat ?? opener();
      const timer = setTimeout(() => close(sessionId), idleMs);
      timer.unref?.();
      open.set(sessionId, { chat, timer });
      return chat;
    },
    closeAll() {
      for (const sessionId of [...open.keys()]) close(sessionId);
    },
  };
}
