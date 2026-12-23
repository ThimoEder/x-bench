// Pure helpers of the load run: summaries of samples, and CPU and memory by process from `ps`.

export interface Summary {
  n: number;
  p50: number;
  p95: number;
  max: number;
}

export function summarize(values: number[]): Summary {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? 0;
  return { n: sorted.length, p50: round(at(0.5)), p95: round(at(0.95)), max: round(sorted.at(-1) ?? 0) };
}

export function round(value: number): number {
  return Math.round(value * 10) / 10;
}

// Frame gaps over 50 ms are frames the user sees drop. Intervals come from requestAnimationFrame.
export function frameGaps(intervals: number[]) {
  return { ...summarize(intervals), over50: intervals.filter((gap) => gap > 50).length, over100: intervals.filter((gap) => gap > 100).length };
}

export interface Proc {
  pid: number;
  ppid: number;
  cpuSeconds: number;
  rssMb: number;
  role: string;
}

// `ps -A -o pid=,ppid=,time=,rss=,command=`: time is [[dd-]hh:]mm:ss.cc of CPU, rss in KiB.
export function parsePs(output: string): Proc[] {
  const procs: Proc[] = [];
  for (const line of output.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const [, pid, ppid, time, rss, command] = match;
    procs.push({ pid: Number(pid), ppid: Number(ppid), cpuSeconds: cpuSeconds(time ?? ""), rssMb: Number(rss) / 1024, role: roleOf(command ?? "") });
  }
  return procs;
}

export function cpuSeconds(time: string): number {
  const [days, clock] = time.includes("-") ? time.split("-") : ["0", time];
  return (clock ?? "").split(":").reduce((sum, part) => sum * 60 + Number(part), 0) + Number(days) * 86400;
}

export function roleOf(command: string): string {
  if (command.includes("server/index.ts")) return "host";
  if (command.includes("--type=renderer")) return "renderer";
  if (command.includes("--type=gpu-process")) return "gpu";
  if (command.includes("--type=")) return "browser-helper";
  if (/perfClaude\.ts|claude-agent|\/claude(\s|$)/.test(command)) return "agent";
  if (/Chromium|chrome|headless_shell/i.test(command)) return "browser";
  return "other";
}

// The processes below root, root included.
export function treeOf(procs: Proc[], root: number): Proc[] {
  const inside = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const proc of procs) {
      if (!inside.has(proc.pid) && inside.has(proc.ppid)) {
        inside.add(proc.pid);
        grew = true;
      }
    }
  }
  return procs.filter((proc) => inside.has(proc.pid));
}

// CPU in percent of one core between two samples, and the larger resident memory, summed by role.
// A process that is missing from either sample is left out of the CPU.
export function usageByRole(before: Proc[], after: Proc[], seconds: number): Record<string, { cpu: number; rssMb: number }> {
  const start = new Map(before.map((proc) => [proc.pid, proc]));
  const roles: Record<string, { cpu: number; rssMb: number }> = {};
  for (const proc of after) {
    const role = (roles[proc.role] ??= { cpu: 0, rssMb: 0 });
    const earlier = start.get(proc.pid);
    if (earlier) role.cpu += ((proc.cpuSeconds - earlier.cpuSeconds) / seconds) * 100;
    role.rssMb += proc.rssMb;
  }
  const memoryBefore: Record<string, number> = {};
  for (const proc of before) memoryBefore[proc.role] = (memoryBefore[proc.role] ?? 0) + proc.rssMb;
  for (const [name, rssMb] of Object.entries(memoryBefore)) {
    const role = (roles[name] ??= { cpu: 0, rssMb: 0 });
    role.rssMb = Math.max(role.rssMb, rssMb);
  }
  for (const role of Object.values(roles)) {
    role.cpu = Math.round(role.cpu);
    role.rssMb = Math.round(role.rssMb);
  }
  return roles;
}

// What one round of one activity recorded. Times are in milliseconds, a switch that timed out is NaN.
export interface Recorded {
  frames: number[];
  keys: number[];
  longTasks: number[];
  toShort: number[];
  toLong: number[];
  hostLoop: { p50: number; p95: number; p99: number; max: number };
  processes: Record<string, { cpu: number; rssMb: number }>;
}

// Pools the samples of every round. The host's loop delay takes the median round's p99 and the worst max,
// CPU the mean of the rounds and memory the largest.
export function combine(rounds: Recorded[]) {
  const pooled = (pick: (round: Recorded) => number[]) => rounds.flatMap(pick);
  const switches = [...pooled((round) => round.toShort), ...pooled((round) => round.toLong)];
  const longTasks = pooled((round) => round.longTasks);
  const roles = [...new Set(rounds.flatMap((round) => Object.keys(round.processes)))];
  return {
    inputToPaint: summarize(pooled((round) => round.keys)),
    switchToShort: summarize(pooled((round) => round.toShort).filter(Number.isFinite)),
    switchToLong: summarize(pooled((round) => round.toLong).filter(Number.isFinite)),
    switchTimeouts: switches.filter((ms) => !Number.isFinite(ms)).length,
    frames: frameGaps(pooled((round) => round.frames)),
    longTasks: { count: longTasks.length, totalMs: Math.round(longTasks.reduce((sum, ms) => sum + ms, 0)), maxMs: round(Math.max(0, ...longTasks)) },
    hostLoop: { p99: summarize(rounds.map((one) => one.hostLoop.p99)).p50, max: Math.max(0, ...rounds.map((one) => one.hostLoop.max)) },
    processes: Object.fromEntries(
      roles.map((role) => {
        const usage = rounds.map((one) => one.processes[role] ?? { cpu: 0, rssMb: 0 });
        return [role, { cpu: Math.round(usage.reduce((sum, one) => sum + one.cpu, 0) / usage.length), rssMb: Math.max(...usage.map((one) => one.rssMb)) }];
      }),
    ),
  };
}
