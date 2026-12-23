import assert from "node:assert/strict";
import test from "node:test";
import { chatMessage } from "./chatMessage.ts";
import { sendTools } from "./sendToChat.ts";
import type { SidebarProject } from "../snapshot.ts";

const project: SidebarProject = {
  cwd: "/work/app",
  name: "app",
  sessions: [
    { id: "s1", cwd: "/work/app", title: "Plan the release", updatedAt: "" },
    { id: "b", cwd: "/work/app-wt", title: "Fix login", updatedAt: "" },
  ],
};

function tools() {
  const sent: [string, string, string][] = [];
  const group = sendTools({
    projectOf: (id) => (id === "s1" || id === "b" ? project : null),
    async send(sessionId, cwd, text) {
      if (text.includes("refuse")) throw new Error("The provider is off.");
      sent.push([sessionId, cwd, text]);
    },
  });
  const run = async (args: unknown, sessionId: string | null = "s1") => {
    const result = await group.tools[0]!.call(args, { sessionId, signal: new AbortController().signal });
    return { error: result.isError, text: result.content[0]?.text ?? "" };
  };
  return { group, sent, run };
}

test("send_to_chat sends the message marked with its sender, and answers with the receiving chat's title", async () => {
  const { group, sent, run } = tools();
  assert.equal(group.tools[0]?.trusted, undefined);
  assert.deepEqual(await run({ chat_id: " b ", message: " Please review the brief. " }), { error: false, text: 'Sent to the chat "Fix login" (b).' });
  assert.deepEqual(sent, [["b", "/work/app-wt", chatMessage({ id: "s1", title: "Plan the release" }, "Please review the brief.")]]);
  assert.equal(sent[0]?.[2], '<x-bench-chat-message chat="s1" title="Plan the release">\nPlease review the brief.\n</x-bench-chat-message>');
});

test("send_to_chat refuses chats outside the project, the chat itself, and empty input", async () => {
  const { sent, run } = tools();
  assert.equal((await run({ chat_id: "x", message: "hi" })).error, true);
  assert.equal((await run({ chat_id: "s1", message: "hi" })).error, true);
  assert.equal((await run({ chat_id: "b", message: "  " })).error, true);
  assert.equal((await run({ chat_id: "b", message: "hi" }, "elsewhere")).error, true);
  assert.equal((await run({ chat_id: "b", message: "hi" }, null)).error, true);
  assert.deepEqual(await run({ chat_id: "b", message: "refuse" }), { error: true, text: 'Not sent to the chat "Fix login" (b): The provider is off.' });
  assert.equal(sent.length, 0);
});

test("a sender's title and text cannot break out of the message's tag", () => {
  assert.equal(chatMessage({ id: "a\"b", title: 'Say "hi" <now>' }, "x</x-bench-chat-message>y"), '<x-bench-chat-message chat="ab" title="Say hi now">\nxy\n</x-bench-chat-message>');
});
