import type { PresentedItem } from "../present.ts";
import type { OpenChange, OpenSession } from "../snapshot.ts";

export const TAIL = 100;

const LIVE = new Set(["in_progress", "pending", "running"]);

export function tail(session: OpenSession): OpenSession {
  const earlier = tailStart(session);
  return { ...session, transcript: session.transcript.slice(earlier), earlier };
}

// Starts at the earliest tool row still running, up to 5 * TAIL back, so its subagent's steps stay folded under it.
function tailStart({ transcript, backgroundTasks }: OpenSession): number {
  const start = Math.max(0, transcript.length - TAIL);
  const reach = Math.max(0, transcript.length - 5 * TAIL);
  const background = new Set(backgroundTasks.flatMap((task) => (task.status === "running" && task.toolCallId ? [task.toolCallId] : [])));
  for (let index = reach; index < start; index++) {
    const item = transcript[index];
    if (item?.type === "tool" && (LIVE.has(item.status) || background.has(item.toolCallId))) return index;
  }
  return start;
}

export function olderItems(session: OpenSession, before: number): { from: number; items: PresentedItem[] } {
  const end = Math.min(Math.max(0, Math.trunc(before)), session.transcript.length);
  const from = Math.max(0, end - TAIL);
  return { from, items: session.transcript.slice(from, end) };
}

interface Sent {
  fields: Map<string, string>;
  ids: string[];
  items: string[];
}

export function openTracker() {
  let sent = new Map<string, Sent>();
  // An unchanged item keeps its identity (server/present.ts), so each is stringified once.
  const itemJson = new WeakMap<PresentedItem, string>();
  const jsonOf = (item: PresentedItem) => {
    let json = itemJson.get(item);
    if (json === undefined) {
      json = JSON.stringify(item);
      itemJson.set(item, json);
    }
    return json;
  };
  return function changes(open: readonly OpenSession[]): OpenChange[] | null {
    const next = new Map<string, Sent>();
    let changed = open.map((session) => session.id).join("\0") !== [...sent.keys()].join("\0");
    const result = open.map((session) => {
      const before = sent.get(session.id);
      const change: OpenChange = { id: session.id };
      const fields = new Map<string, string>();
      for (const [key, value] of Object.entries(session)) {
        if (key === "id" || key === "transcript" || value === undefined) continue;
        const json = JSON.stringify(value);
        fields.set(key, json);
        if (before?.fields.get(key) !== json) Object.assign(change, { [key]: value });
      }
      const unset = before ? [...before.fields.keys()].filter((key) => !fields.has(key)) : [];
      if (unset.length) change.unset = unset;
      const { transcript } = session;
      const ids = transcript.map((item) => item.id);
      const items = transcript.map(jsonOf);
      next.set(session.id, { fields, ids, items });
      const from = before ? firstMoved(before.ids, ids) : 0;
      // A loading chat arrives in steps that together pass TAIL.
      const replayed = before?.fields.has("loading") && from < ids.length && ids.length > TAIL;
      if (!before || replayed || transcript.length - from > TAIL) {
        change.earlier = tailStart(session);
        change.transcript = transcript.slice(change.earlier);
      } else {
        const edited = transcript.slice(0, from).filter((_, index) => items[index] !== before.items[index]);
        if (edited.length) change.edited = edited;
        if (from < ids.length || from < before.ids.length) {
          change.from = from;
          change.transcript = transcript.slice(from);
        }
      }
      if (Object.keys(change).length > 1) changed = true;
      return change;
    });
    sent = next;
    return changed ? result : null;
  };
}

function firstMoved(before: readonly string[], after: readonly string[]): number {
  let index = 0;
  while (index < before.length && index < after.length && before[index] === after[index]) index++;
  return index;
}
