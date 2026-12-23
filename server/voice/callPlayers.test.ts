import { test } from "node:test";
import assert from "node:assert/strict";
import { createCallPlayers } from "./callPlayers.ts";

test("a call pauses the players that play and plays only those again when it ends", async () => {
  const scripts: string[] = [];
  const players = createCallPlayers({
    platform: "darwin",
    run: async (_command, args) => {
      const script = args[1] ?? "";
      scripts.push(script);
      return { stdout: Buffer.from(script.includes("pause\n") && script.includes('"Spotify"') ? "paused\n" : "") };
    },
  });
  await players.pause("call-1");
  await players.pause("call-1");
  assert.equal(scripts.length, 2);
  await players.resume("call-1");
  assert.equal(scripts.length, 3);
  assert.match(scripts[2] ?? "", /tell application "Spotify"[\s\S]*if player state is paused then play/);
  await players.resume("call-1");
  assert.equal(scripts.length, 3);
});

test("off a Mac a call touches no player", async () => {
  let ran = 0;
  const players = createCallPlayers({
    platform: "linux",
    run: async () => {
      ran += 1;
      return { stdout: Buffer.from("") };
    },
  });
  await players.pause("call-1");
  await players.resume("call-1");
  assert.equal(ran, 0);
});
