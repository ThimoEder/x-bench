import { test } from "node:test";
import assert from "node:assert/strict";
import { personsWords } from "./wordCheck.ts";

test("words the assistant is saying itself are its echo, and any other word is the person's", () => {
  const saying = "I found two bugs. Both are in the parser!";
  assert.deepEqual(personsWords("both are in the", saying), []);
  assert.deepEqual(personsWords("", saying), []);
  assert.deepEqual(personsWords("wait, stop", saying), ["wait", "stop"]);
  assert.deepEqual(personsWords("Two bugs? Where", saying), ["where"]);
});
