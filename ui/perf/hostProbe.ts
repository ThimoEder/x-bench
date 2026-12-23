// Loaded into the host with --import by the load run. Each SIGUSR2 writes the event loop delay since the last one
// to the file X_BENCH_PERF_PROBE names, and starts over. Processes the host starts do not inherit the probe.

import { writeFileSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";

const file = process.env.X_BENCH_PERF_PROBE;
delete process.env.X_BENCH_PERF_PROBE;
if (file) {
  const delay = monitorEventLoopDelay({ resolution: 10 });
  delay.enable();
  let seq = 0;
  const ms = (ns: number) => Math.round(ns / 1e5) / 10;
  process.on("SIGUSR2", () => {
    seq += 1;
    writeFileSync(file, JSON.stringify({ seq, p50: ms(delay.percentile(50)), p95: ms(delay.percentile(95)), p99: ms(delay.percentile(99)), max: ms(delay.max) }));
    delay.reset();
  });
}
