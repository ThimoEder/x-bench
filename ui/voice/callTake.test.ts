import { test } from "node:test";
import assert from "node:assert/strict";
import { lastChunks } from "./callTake.ts";

const RATE = 48_000;
const take = (seconds: number) => Array.from({ length: Math.round(seconds * 10) }, () => new Float32Array(RATE / 10));

test("a take up to the window's length, lead-in included, is kept whole and not cut", () => {
  for (const seconds of [7.5, 7.8, 8]) {
    const last = lastChunks(take(seconds), RATE * 8);
    assert.equal(last.chunks.length, seconds * 10);
    assert.equal(last.cut, false);
  }
});

test("a take longer than the window keeps only its last seconds and is cut", () => {
  const last = lastChunks(take(12), RATE * 8);
  assert.equal(last.chunks.length, 80);
  assert.equal(last.cut, true);
});

test("without a window the whole take is kept", () => {
  const last = lastChunks(take(30), Infinity);
  assert.equal(last.chunks.length, 300);
  assert.equal(last.cut, false);
});
