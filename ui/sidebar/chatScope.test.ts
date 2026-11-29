import assert from "node:assert/strict";
import test from "node:test";
import { CHAT_SCOPE_KEY, persistChatScope, readChatScope, scopedSessions } from "./chatScope.ts";

test("the chat scope reads tickets only from its key", () => {
  assert.equal(readChatScope({ getItem: () => null }), "all");
  assert.equal(readChatScope({ getItem: () => "other" }), "all");
  assert.equal(readChatScope({ getItem: () => "tickets" }), "tickets");
  assert.equal(readChatScope({ getItem() { throw new Error("blocked"); } }), "all");
});

test("persisting the chat scope writes its key and survives a blocked storage", () => {
  const saved = new Map<string, string>();
  assert.equal(persistChatScope("tickets", { setItem: (key, value) => saved.set(key, value) }), "tickets");
  assert.equal(saved.get(CHAT_SCOPE_KEY), "tickets");
  assert.equal(persistChatScope("all", { setItem() { throw new Error("blocked"); } }), "all");
});

test("the tickets scope keeps ticket chats and open chats", () => {
  const sessions = [{ id: "ticket" }, { id: "open" }, { id: "plain" }, { id: "unlinked" }];
  const tickets = { ticket: [{ id: 1 }], unlinked: [] };
  const open = new Set(["open"]);
  assert.deepEqual(scopedSessions(sessions, "all", tickets, open), sessions);
  assert.deepEqual(scopedSessions(sessions, "tickets", tickets, open).map((session) => session.id), ["ticket", "open"]);
  assert.deepEqual(scopedSessions(sessions, "tickets", undefined, new Set()), []);
});
