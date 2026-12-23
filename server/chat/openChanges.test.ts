import assert from "node:assert/strict";
import test from "node:test";
import { TAIL, olderItems, openTracker, tail } from "./openChanges.ts";
import type { PresentedItem } from "../present.ts";
import type { OpenSession } from "../snapshot.ts";

function text(id: string, value = id): PresentedItem {
  return { id, type: "assistant", text: value, streaming: false };
}

function session(transcript: PresentedItem[], extra: Partial<OpenSession> = {}): OpenSession {
  return {
    id: "s1", cwd: "/repo", status: "running", stopReason: null, error: null, revision: 0, modelId: null, reasoningEffort: null,
    configOptions: [], commands: [], plan: null, planDoc: null, usage: null, context: null, pendingPermission: null, pendingPlan: null, pendingQuestion: null,
    mentions: [], transcript, modeId: "full", activity: null, backgroundTasks: [], queue: [], suggestion: null, title: "Chat",
    provider: "grok", suggestions: [], ...extra,
  };
}

const long = Array.from({ length: 250 }, (_, index) => text(`i${index}`));

test("a chat opens with its last items, and a chunk sends only the item it grew", () => {
  const changes = openTracker();
  const [first] = changes([session(long)]) ?? [];
  assert.equal(first?.earlier, 250 - TAIL);
  assert.equal(first?.transcript?.length, TAIL);
  assert.equal(first?.title, "Chat");

  const grown = [...long.slice(0, -1), text("i249", "i249 and more")];
  assert.deepEqual(changes([session(grown, { revision: 1 })]), [{ id: "s1", revision: 1, edited: [text("i249", "i249 and more")] }]);
  assert.deepEqual(changes([session([...grown, text("new")], { revision: 1 })]), [{ id: "s1", from: 250, transcript: [text("new")] }]);
  assert.equal(changes([session([...grown, text("new")], { revision: 1 })]), null);
});

test("a field that goes away is named, and a chat that closes leaves the list", () => {
  const changes = openTracker();
  changes([session([], { start: null }), session([], { id: "s2" })]);
  assert.deepEqual(changes([session([])]), [{ id: "s1", unset: ["start"] }]);
});

test("more new items than a page holds start the page over", () => {
  const changes = openTracker();
  changes([session(long.slice(0, 10))]);
  const [change] = changes([session(long)]) ?? [];
  assert.equal(change?.from, undefined);
  assert.equal(change?.earlier, 250 - TAIL);
});

test("older pages end where the page's items begin", () => {
  const open = session(long);
  assert.deepEqual(olderItems(open, tail(open).earlier ?? 0), { from: 50, items: long.slice(50, 150) });
  assert.deepEqual(olderItems(open, 30), { from: 0, items: long.slice(0, 30) });
});

test("a page starts at the earliest tool row still running, so its subagent's steps fold under it", () => {
  const agent: PresentedItem = { id: "agent", type: "tool", toolCallId: "c1", title: "Agent", role: "subagent", kind: "think", status: "in_progress", rawInput: null, diffs: [], outputPreview: "" };
  const transcript = [...long.slice(0, 20), agent, ...long.slice(20)];
  assert.equal(tail(session(transcript)).earlier, 20);
  const background = { ...agent, status: "completed" };
  const task = { id: "t1", kind: "local_agent", status: "running", label: "Agent", toolCallId: "c1" };
  assert.equal(tail(session([...long.slice(0, 20), background, ...long.slice(20)], { backgroundTasks: [task] })).earlier, 20);
  assert.equal(tail(session([...long.slice(0, 20), background, ...long.slice(20)])).earlier, 251 - TAIL);
  const far = [agent, ...Array.from({ length: 6 * TAIL }, (_, index) => text(`f${index}`))];
  assert.equal(tail(session(far)).earlier, far.length - TAIL);
});
