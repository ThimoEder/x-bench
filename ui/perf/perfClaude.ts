// The fake Claude adapter of the load run: the fake agent on stdin and stdout, on the store file it reads once.
// It never writes the store back: with a long chat in it, a save per message would cost more than the streams.
// Run: node ui/perf/perfClaude.ts <store.json>

import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { CLAUDE_DIALECT, createFakeAgent, type FakeStore } from "../../bridge/testing/fakeAgent.ts";

const store = JSON.parse(readFileSync(process.argv[2] ?? "", "utf8")) as FakeStore;
const handle = createFakeAgent(CLAUDE_DIALECT, store, {
  send: (message) => process.stdout.write(`${JSON.stringify(message)}\n`),
  crash: () => process.exit(1),
});
createInterface({ input: process.stdin }).on("line", (line) => {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  handle(message as Parameters<typeof handle>[0]);
});
