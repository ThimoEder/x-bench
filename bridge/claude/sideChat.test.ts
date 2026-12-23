import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatActivity, openClaudeSideChat } from "./sideChat.ts";

const FAKE = `#!/usr/bin/env node
const args = process.argv.slice(2);
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const text = JSON.parse(line).message.content;
  if (text === "fail") return console.log(JSON.stringify({ type: "result", is_error: true, result: "it broke" }));
  if (text === "exit") process.exit(1);
  console.log(JSON.stringify({ type: "system" }));
  console.log(JSON.stringify({ type: "result", result: args.slice(0, 2).join(" ") + " | " + text }));
});
`;

test("a Claude side chat keeps one process for its questions, and starts again after it stops", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "side-chat-"));
  const executable = path.join(dir, "claude");
  writeFileSync(executable, FAKE);
  chmodSync(executable, 0o755);
  const chat = openClaudeSideChat({ executable, env: process.env, model: "haiku", instructions: "Be brief." });
  try {
    assert.deepEqual(await Promise.all([chat.ask("one"), chat.ask("two")]), ["-p --model | one", "-p --model | two"]);
    await assert.rejects(chat.ask("fail"), /it broke/);
    await assert.rejects(chat.ask("exit"), /stopped before it answered/);
    assert.equal(await chat.ask("again"), "-p --model | again");
  } finally {
    chat.close();
    rmSync(dir, { recursive: true, force: true });
  }
  await assert.rejects(chat.ask("closed"), /closed/);
});

test("the side chat reads the chat's recent activity, shortened, and what waits on screen", () => {
  const long = "word ".repeat(400);
  const text = chatActivity({
    status: "running",
    pendingPermission: { title: "Run npm test" } as never,
    pendingPlan: null,
    pendingElicitation: null,
    transcript: [
      { id: "u1", type: "user", text: "fix the parser", streaming: false },
      { id: "u2", type: "user", text: "board rules", streaming: false, hidden: true },
      { id: "t1", type: "tool", title: "Read parser.ts" } as never,
      { id: "a1", type: "assistant", text: long, streaming: false },
    ],
  });
  assert.match(text, /Person: fix the parser\nAgent ran: Read parser\.ts\nAgent: (word ){10}/);
  assert.doesNotMatch(text, /board rules/);
  assert.ok(text.includes("…\n\nThe agent is working now. It waits on screen for approval: Run npm test."));
});

test("a side chat whose claude cannot start fails each question, without hanging", async () => {
  const chat = openClaudeSideChat({ executable: path.join(tmpdir(), "no-such-claude"), env: process.env, model: "haiku", instructions: "" });
  try {
    await assert.rejects(chat.ask("one"), /ENOENT/);
    await assert.rejects(chat.ask("two"), /ENOENT/);
  } finally {
    chat.close();
  }
});
