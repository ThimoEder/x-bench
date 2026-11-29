export type ChatScope = "all" | "tickets";

export const CHAT_SCOPE_KEY = "x-bench-chat-scope";

export function readChatScope(storage: Pick<Storage, "getItem"> | null | undefined = globalThis.localStorage): ChatScope {
  try {
    return storage?.getItem(CHAT_SCOPE_KEY) === "tickets" ? "tickets" : "all";
  } catch {
    return "all";
  }
}

export function persistChatScope(scope: ChatScope, storage: Pick<Storage, "setItem"> | null | undefined = globalThis.localStorage): ChatScope {
  try {
    storage?.setItem(CHAT_SCOPE_KEY, scope);
  } catch {
    // The choice still applies for this visit.
  }
  return scope;
}

// The Tickets view keeps the chats open on the desk, so a new chat stays listed while it is open.
export function scopedSessions<T extends { id: string }>(sessions: T[], scope: ChatScope, ticketed: Record<string, unknown[]> | undefined, openIds: Set<string>): T[] {
  if (scope === "all") return sessions;
  return sessions.filter((session) => openIds.has(session.id) || Boolean(ticketed?.[session.id]?.length));
}
