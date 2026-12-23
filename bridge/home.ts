import { realpathSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// An absolute path for one a person typed with ~.
export function expandHome(value: string): string {
  if (value === "~") return os.homedir();
  if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
  return path.resolve(value);
}

// ~/… for a path in the home folder, as a person would type it.
export function collapseHome(value: string, home = os.homedir()): string {
  if (value === home) return "~";
  return value.startsWith(`${home}${path.sep}`) ? `~${value.slice(home.length)}` : value;
}

let realPaths: Map<string, string> | null = null;

export function canonicalCwd(folder: string): string {
  const known = realPaths?.get(folder);
  if (known !== undefined) return known;
  let real = path.resolve(folder);
  try {
    // realpath throws for a folder that is gone, which costs far more than this stat.
    if (statSync(real, { throwIfNoEntry: false })) real = realpathSync(real);
  } catch {
  }
  realPaths?.set(folder, real);
  return real;
}

// Work must be synchronous.
export function withRealPaths<Result>(work: () => Result): Result {
  if (realPaths) return work();
  realPaths = new Map();
  try {
    return work();
  } finally {
    realPaths = null;
  }
}
