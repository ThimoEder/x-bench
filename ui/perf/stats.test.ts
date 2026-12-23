import assert from "node:assert/strict";
import { test } from "node:test";
import { combine, cpuSeconds, frameGaps, parsePs, summarize, treeOf, usageByRole, type Recorded } from "./stats.ts";

test("a summary takes the nearest rank for its percentiles", () => {
  assert.deepEqual(summarize([5, 1, 4, 2, 3, 6, 7, 8, 9, 10]), { n: 10, p50: 5, p95: 10, max: 10 });
  assert.deepEqual(summarize([]), { n: 0, p50: 0, p95: 0, max: 0 });
  assert.equal(frameGaps([16.7, 60, 120]).over50, 2);
});

test("ps CPU times add up minutes, hours and days", () => {
  assert.equal(cpuSeconds("0:01.50"), 1.5);
  assert.equal(cpuSeconds("61:00.00"), 3660);
  assert.equal(cpuSeconds("1-01:00:00"), 90000);
});

test("CPU and memory sum by role over the processes below the run", () => {
  const ps = (cpu: string) =>
    [
      `  10     1 ${cpu} 1024 node ui/perf/load.ts`,
      `  11    10 ${cpu} 2048 node --import ui/perf/hostProbe.ts /repo/server/index.ts`,
      `  12    11 ${cpu} 1024 node /repo/ui/perf/perfClaude.ts store.json`,
      `  13    10 ${cpu} 4096 /cache/chromium/Chromium --type=renderer --lang=en`,
      `  14    10 0:00.00 512 /cache/chromium/Chromium --type=gpu-process`,
      `  20     1 ${cpu} 1024 /usr/bin/unrelated`,
    ].join("\n");
  const before = treeOf(parsePs(ps("0:01.00")), 10);
  const after = treeOf(parsePs(ps("0:02.00")), 10);
  assert.deepEqual(after.map((proc) => proc.role), ["other", "host", "agent", "renderer", "gpu"]);
  assert.deepEqual(usageByRole(before, after, 2), {
    other: { cpu: 50, rssMb: 1 },
    host: { cpu: 50, rssMb: 2 },
    agent: { cpu: 50, rssMb: 1 },
    renderer: { cpu: 50, rssMb: 4 },
    gpu: { cpu: 0, rssMb: 1 },
  });
});

test("memory keeps the larger sample when a process shrinks or exits", () => {
  const proc = (pid: number, role: string, rssMb: number) => ({ pid, ppid: 1, cpuSeconds: 1, rssMb, role });
  const usage = usageByRole([proc(1, "host", 300), proc(2, "agent", 80)], [proc(1, "host", 200)], 1);
  assert.deepEqual(usage, { host: { cpu: 0, rssMb: 300 }, agent: { cpu: 0, rssMb: 80 } });
});

test("rounds pool their samples, and the host's loop takes the median p99 and the worst max", () => {
  const recorded = (keys: number[], p99: number, max: number, cpu: number): Recorded => ({
    frames: [16.7],
    keys,
    longTasks: [60],
    toShort: [],
    toLong: [Number.NaN],
    hostLoop: { p50: 10, p95: 12, p99, max },
    processes: { host: { cpu, rssMb: cpu * 10 } },
  });
  const combined = combine([recorded([1, 2], 20, 100, 10), recorded([3], 30, 900, 20), recorded([4], 90, 200, 30)]);
  assert.deepEqual(combined.inputToPaint, { n: 4, p50: 2, p95: 4, max: 4 });
  assert.equal(combined.switchToShort.n, 0);
  assert.equal(combined.switchTimeouts, 3);
  assert.deepEqual(combined.longTasks, { count: 3, totalMs: 180, maxMs: 60 });
  assert.deepEqual(combined.hostLoop, { p99: 30, max: 900 });
  assert.deepEqual(combined.processes, { host: { cpu: 20, rssMb: 300 } });
});
