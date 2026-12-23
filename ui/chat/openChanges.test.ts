import assert from "node:assert/strict";
import test from "node:test";
import { applyOpenChanges, keepOlder, withOlder } from "./openChanges.ts";
import { olderItems, openTracker, tail } from "../../server/chat/openChanges.ts";
import type { PresentedItem } from "../../server/present.ts";
import type { OpenSession } from "../../server/snapshot.ts";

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

function host() {
  const changes = openTracker();
  let page: OpenSession[] = [];
  return {
    send(open: OpenSession[]) {
      const sent = changes(open);
      if (sent) page = applyOpenChanges(page, JSON.parse(JSON.stringify(sent)));
      return page;
    },
    older(open: OpenSession) {
      const [held] = page;
      if (!held) return page;
      const { from, items } = olderItems(open, held.earlier ?? 0);
      page = [withOlder(held, from, items)];
      return page;
    },
  };
}

const long = Array.from({ length: 250 }, (_, index) => text(`i${index}`));

test("the page holds the host's last items through chunks, edits and new items, and keeps the ones nothing changed", () => {
  const link = host();
  let transcript = long;
  const [opened] = link.send([session(transcript)]);
  assert.deepEqual(opened, tail(session(transcript)));

  transcript = [...long.slice(0, 200), text("i200", "changed"), ...long.slice(201), text("new")];
  const [next] = link.send([session(transcript, { status: "idle" })]);
  assert.deepEqual(next, { ...session(transcript.slice(150), { status: "idle" }), earlier: 150 });
  assert.equal(next?.transcript[0], opened?.transcript[0]);
  assert.notEqual(next?.transcript[50], opened?.transcript[50]);

  // An item from before the page's items changes nothing the page holds.
  transcript = [text("i0", "changed"), ...transcript.slice(1)];
  assert.equal(link.send([session(transcript, { status: "idle" })])[0]?.transcript, next?.transcript);
});

test("a chat that replays in small steps ends with its last items and without its loading mark", () => {
  const link = host();
  for (const count of [0, 60, 140, 200]) link.send([session(long.slice(0, count), { status: "idle", loading: true })]);
  const [loaded] = link.send([session(long, { status: "idle" })]);
  assert.deepEqual(loaded, tail(session(long, { status: "idle" })));
});

test("older items go in front, and the page holds the whole chat once they reach the start", () => {
  const link = host();
  const open = session(long);
  link.send([open]);
  link.older(open);
  const [whole] = link.older(open);
  assert.equal(whole?.earlier, 0);
  assert.deepEqual(whole?.transcript, long);

  const [trimmed] = link.send([session(long.slice(0, 120))]);
  assert.deepEqual(trimmed?.transcript, long.slice(0, 120));
});

test("a page of older items that no longer fits is dropped", () => {
  const held = { ...session(long.slice(150)), earlier: 150 };
  assert.equal(withOlder(held, 40, long.slice(40, 140)), held);
});

test("after a reconnect the older items the page loaded stay in front where they still meet the new ones", () => {
  const link = host();
  const open = session(long);
  link.send([open]);
  const [held] = link.older(open);
  assert.ok(held);
  const grown = session([...long, text("new")]);
  const [kept] = keepOlder([held], [tail(grown)]);
  assert.equal(kept?.earlier, 50);
  assert.deepEqual(kept?.transcript, grown.transcript.slice(50));
  assert.equal(kept?.transcript[0], held.transcript[0]);
  const rewritten = session(Array.from({ length: 250 }, (_, index) => text(`n${index}`)));
  assert.deepEqual(keepOlder([held], [tail(rewritten)]), [tail(rewritten)]);
});

test("reconnecting after an offline edit drops stale history even if the boundary id matches", () => {
  const held = session(long);
  const updated = tail(session([text("i0", "changed"), ...long.slice(1)], { revision: 1 }));
  assert.deepEqual(keepOlder([held], [updated]), [updated]);
});
