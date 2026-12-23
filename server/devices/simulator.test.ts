import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { RunCommand } from "../runProcess.ts";
import { createSimulator, type SimDevice } from "./simulator.ts";

const IPHONE: SimDevice = { id: "16CCC597-962C-4BF1-902E-8C412D8C45C2", platform: "ios", name: "iPhone 17 Pro", os: "iOS 26.2", booted: true, state: "booted" };
// A JPEG that says it is 1206×2622.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x0a, 0x3e, 0x04, 0xb6, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);

function setup() {
  const ran: string[] = [];
  const run: RunCommand = async (command, args) => {
    const line = [path.basename(command), ...args].join(" ");
    ran.push(line);
    if (line.startsWith("xcrun simctl io")) writeFileSync(args.at(-1) ?? "", JPEG);
    return { stdout: Buffer.from(line.startsWith("plutil") ? "3\n" : line.startsWith("xcrun simctl list devicetypes") ? '{"devicetypes":[]}' : "{}") };
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x-bench-sim-"));
  const simulator = createSimulator({ run, logDir: dir, helpers: { path: () => null, get: () => Promise.reject(new Error("no helper")) }, android: { emulator: "/missing/emulator" } });
  test.after(() => {
    simulator.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { simulator, ran };
}

test("a frame is the screen simctl wrote with its size in points, and pages asking at once share one", async () => {
  const { simulator, ran } = setup();
  const [first, second] = await Promise.all([simulator.frame(IPHONE), simulator.frame(IPHONE)]);
  assert.equal(first, second);
  assert.deepEqual([first.width, first.height], [402, 874]);
  assert.equal(ran.filter((line) => line.startsWith("xcrun simctl io")).length, 1);
  await simulator.frame(IPHONE);
  assert.equal(ran.filter((line) => line.startsWith("xcrun simctl io")).length, 2);
});

test("a device goes to its platform's driver only once it runs", async () => {
  const { simulator } = setup();
  assert.equal(simulator.driverOf(IPHONE).unit, "points");
  assert.equal(simulator.driverOf({ platform: "android" }).unit, "dp");
  await assert.rejects(simulator.tap({ ...IPHONE, booted: false }, { x: 1, y: 1 }), /is not running/);
  await assert.rejects(simulator.shake({ ...IPHONE, id: "emulator-5554", platform: "android" }), /iOS simulators only/);
});

test("closing a simulator shuts it down, and one that is already down counts as closed", async () => {
  const { simulator, ran } = setup();
  await simulator.shutdown(IPHONE);
  assert.deepEqual(ran, [`xcrun simctl shutdown ${IPHONE.id}`]);
  const failing = (reason: string) => {
    const made = createSimulator({ run: async () => Promise.reject(new Error(reason)), logDir: os.tmpdir(), android: { emulator: "/missing/emulator" } });
    test.after(() => made.close());
    return made.shutdown(IPHONE);
  };
  await failing("Unable to shutdown device in current state: Shutdown");
  await assert.rejects(failing("CoreSimulatorService connection became invalid"), /connection became invalid/);
});

test("a device takes nothing while it closes, and a physical phone cannot be closed", async () => {
  const { simulator, ran } = setup();
  const closed = simulator.shutdown(IPHONE);
  await assert.rejects(simulator.frame(IPHONE), /iPhone 17 Pro is closing/);
  await closed;
  await simulator.frame(IPHONE);
  ran.length = 0;
  await assert.rejects(simulator.shutdown({ id: "3A021JEHN02756", platform: "android", name: "Pixel 9" }), /physical device/);
  assert.deepEqual(ran, []);
});

test("two closes of one device share one shutdown", async () => {
  const { simulator, ran } = setup();
  await Promise.all([simulator.shutdown(IPHONE), simulator.shutdown(IPHONE)]);
  assert.deepEqual(ran, [`xcrun simctl shutdown ${IPHONE.id}`]);
  await simulator.shutdown(IPHONE);
  assert.equal(ran.length, 2);
});

test("a simulator closed while it starts does not count as started", async () => {
  const run: RunCommand = async (_command, args) => ({
    stdout: Buffer.from(args.includes("list") ? JSON.stringify({ devices: { "com.apple.CoreSimulator.SimRuntime.iOS-26-2": [{ udid: IPHONE.id, name: IPHONE.name, state: "Shutting Down" }] } }) : ""),
  });
  const simulator = createSimulator({ run, logDir: os.tmpdir(), android: { emulator: "/missing/emulator" } });
  test.after(() => simulator.close());
  await assert.rejects(simulator.boot({ ...IPHONE, booted: false, state: "shutdown" }), /iPhone 17 Pro was closed while it was starting/);
});
