import type { PresentedItem } from "../../server/present.ts";
import type { OpenChange, OpenSession } from "../../server/snapshot.ts";

// Unchanged items and sessions keep their identity.
export function applyOpenChanges(open: readonly OpenSession[], changes: readonly OpenChange[]): OpenSession[] {
  const held = new Map(open.map((session) => [session.id, session]));
  return changes.map((change) => {
    const before = held.get(change.id);
    if (before && Object.keys(change).length === 1) return before;
    const { from, edited, unset, transcript, ...fields } = change;
    const session = { ...before, ...fields } as OpenSession;
    for (const key of unset ?? []) Reflect.deleteProperty(session, key);
    let items = before?.transcript ?? [];
    if (edited?.length) {
      const byId = new Map(edited.map((item) => [item.id, item]));
      if (items.some((item) => byId.has(item.id))) items = items.map((item) => byId.get(item.id) ?? item);
    }
    const earlier = before?.earlier ?? 0;
    if (transcript && from !== undefined && before && from > earlier) items = [...items.slice(0, from - earlier), ...transcript];
    else if (transcript && from !== undefined) {
      items = transcript;
      session.earlier = from;
    } else if (transcript) items = transcript;
    session.transcript = items;
    return session;
  });
}

// Item ids can survive edits while disconnected. Only reuse history from the same revision.
export function keepOlder(held: readonly OpenSession[], fresh: readonly OpenSession[]): OpenSession[] {
  const byId = new Map(held.map((session) => [session.id, session]));
  return fresh.map((session) => {
    const before = byId.get(session.id);
    const cut = (session.earlier ?? 0) - (before?.earlier ?? 0);
    if (!before || before.revision !== session.revision || before.provider !== session.provider || cut <= 0 || before.transcript[cut]?.id !== session.transcript[0]?.id) return session;
    return { ...session, transcript: [...before.transcript.slice(0, cut), ...session.transcript], earlier: before.earlier };
  });
}

// Only a page that ends where the held items begin goes in front.
export function withOlder(session: OpenSession, from: number, items: readonly PresentedItem[]): OpenSession {
  if (from + items.length !== (session.earlier ?? 0) || !items.length) return session;
  return { ...session, transcript: [...items, ...session.transcript], earlier: from };
}
