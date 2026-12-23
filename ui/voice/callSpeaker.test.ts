import { test } from "node:test";
import assert from "node:assert/strict";
import { sentences } from "./callSpeaker.ts";

test("a line is said sentence by sentence", () => {
  assert.deepEqual(sentences("It found two bugs. Both are in the parser! Want me to fix them?"), ["It found two bugs.", "Both are in the parser!", "Want me to fix them?"]);
  assert.deepEqual(sentences("No end mark"), ["No end mark"]);
  assert.deepEqual(sentences("  "), []);
});
