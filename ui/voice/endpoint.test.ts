import assert from "node:assert/strict";
import test from "node:test";
import { createEndpoint } from "./endpoint.ts";

const RATE = 48_000;

function sound(level: number, ms: number) {
  const samples = new Float32Array(Math.round((RATE * ms) / 1000));
  for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 7) * level * Math.SQRT2;
  const pieces: Float32Array[] = [];
  for (let at = 0; at < samples.length; at += 128) pieces.push(samples.subarray(at, at + 128));
  return pieces;
}

function run(parts: [number, number][], endQuietMs = 1300) {
  const events: string[] = [];
  let elapsed = 0;
  const endpoint = createEndpoint({
    endQuietMs,
    onTalking: () => events.push(`talking@${Math.round(elapsed)}`),
    onEnd: () => events.push(`end@${Math.round(elapsed)}`),
  });
  for (const [level, ms] of parts) {
    for (const piece of sound(level, ms)) {
      endpoint.push(piece, RATE);
      elapsed += (piece.length / RATE) * 1000;
    }
  }
  return { events, state: endpoint.state() };
}

test("speech in a quiet room starts talking and a pause ends the message", () => {
  const { events } = run([
    [0.0001, 1000],
    [0.04, 1500],
    [0.0001, 2000],
  ]);
  assert.equal(events.length, 2);
  const [talking, end] = events.map((event) => Number(event.split("@")[1]));
  assert.ok(talking! >= 1100 && talking! <= 1250, events.join());
  assert.ok(end! >= 3700 && end! <= 3900, events.join());
});

test("short gaps between words do not end the message", () => {
  const { events } = run([
    [0.0001, 500],
    [0.05, 600],
    [0.0001, 400],
    [0.03, 600],
    [0.0001, 500],
    [0.04, 500],
    [0.0001, 1500],
  ]);
  assert.deepEqual(
    events.map((event) => event.split("@")[0]),
    ["talking", "end"],
  );
  assert.ok(Number(events[1]!.split("@")[1]) >= 4300, events.join());
});

test("a room that gets louder after speech still ends the message", () => {
  const { events } = run([
    [0.0002, 800],
    [0.08, 1200],
    [0.006, 1600],
  ]);
  assert.deepEqual(
    events.map((event) => event.split("@")[0]),
    ["talking", "end"],
  );
});

test("a click or a cough does not count as talking", () => {
  const { events } = run([
    [0.0001, 800],
    [0.1, 60],
    [0.0001, 2000],
  ]);
  assert.deepEqual(events, []);
});

test("steady room noise does not count as talking", () => {
  const { events, state } = run([[0.01, 4000]]);
  assert.deepEqual(events, []);
  assert.ok(state.room > 0.006, String(state.room));
});

test("talking as the microphone opens still counts as talking", () => {
  const { events } = run([
    [0.04, 1500],
    [0.0001, 1600],
  ]);
  assert.deepEqual(
    events.map((event) => event.split("@")[0]),
    ["talking", "end"],
  );
});
