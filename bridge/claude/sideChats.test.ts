import { test } from "node:test";
import assert from "node:assert/strict";
import { createSideChats } from "./sideChats.ts";
import type { SideChat } from "./sideChat.ts";

function fakeChat(closed: string[], name: string): SideChat {
  return { ask: async (text) => `${name}: ${text}`, warm() {}, close: () => closed.push(name) };
}

test("each chat keeps one warm side chat, closed once unused", async () => {
  const closed: string[] = [];
  let opened = 0;
  const chats = createSideChats(30);
  const open = () => fakeChat(closed, `chat${++opened}`);
  const first = chats.take("s1", open);
  assert.equal(chats.take("s1", open), first);
  assert.notEqual(chats.take("s2", open), first);
  assert.equal(opened, 2);
  await new Promise((resolve) => {
    setTimeout(resolve, 60);
  });
  assert.deepEqual(closed.sort(), ["chat1", "chat2"]);
  chats.take("s1", open);
  chats.closeAll();
  assert.deepEqual(closed.sort(), ["chat1", "chat2", "chat3"]);
});
