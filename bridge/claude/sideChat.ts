import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import os from "node:os";
import { createInterface } from "node:readline";
import type { SessionState } from "../reducer.ts";

export interface SideChat {
  ask(text: string): Promise<string>;
  warm(): void;
  close(): void;
}

export interface ClaudeSideChatOptions {
  executable: string;
  env: NodeJS.ProcessEnv;
  model: string;
  instructions: string;
  timeoutMs?: number;
}

export function openClaudeSideChat({ executable, env, model, instructions, timeoutMs = 60_000 }: ClaudeSideChatOptions): SideChat {
  let child: ChildProcessWithoutNullStreams | null = null;
  let waiting: { from: ChildProcessWithoutNullStreams; resolve: (text: string) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let closed = false;

  function settle(from: ChildProcessWithoutNullStreams | null, error: Error | null, answer = "") {
    const current = waiting;
    if (!current || (from && current.from !== from)) return;
    waiting = null;
    clearTimeout(current.timer);
    if (error) current.reject(error);
    else current.resolve(answer);
  }

  function drop(started: ChildProcessWithoutNullStreams, error: Error) {
    if (child === started) child = null;
    settle(started, error);
    started.kill();
  }

  function start() {
    const args = ["-p", "--model", model, "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--system-prompt", instructions];
    const started = spawn(executable, args, { cwd: os.tmpdir(), env, stdio: ["pipe", "pipe", "pipe"] });
    child = started;
    started.stderr.resume();
    started.on("error", (error) => drop(started, error));
    started.stdin.on("error", (error) => drop(started, error));
    started.on("exit", () => drop(started, new Error("Claude stopped before it answered")));
    createInterface({ input: started.stdout }).on("line", (line) => {
      let event: unknown;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (typeof event !== "object" || event === null || (event as { type?: unknown }).type !== "result") return;
      const result = event as { result?: unknown; is_error?: unknown };
      if (result.is_error === true || typeof result.result !== "string") settle(started, new Error(typeof result.result === "string" ? result.result : "Claude gave no answer"));
      else settle(started, null, result.result);
    });
    return started;
  }

  function askNow(text: string): Promise<string> {
    if (closed) return Promise.reject(new Error("The side chat is closed"));
    const running = child ?? start();
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => drop(running, new Error("Claude did not answer in time")), timeoutMs);
      waiting = { from: running, resolve, reject, timer };
      running.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`);
    });
  }

  return {
    ask(text) {
      const answer = queue.then(() => askNow(text));
      queue = answer.catch(() => {});
      return answer;
    },
    warm() {
      if (!closed) child ??= start();
    },
    close() {
      closed = true;
      settle(null, new Error("The side chat is closed"));
      child?.kill();
      child = null;
    },
  };
}

const ACTIVITY_ITEMS = 40;
const ACTIVITY_TEXT = 700;
const ACTIVITY_CHARS = 9000;

export function chatActivity(session: Pick<SessionState, "transcript" | "status" | "pendingPermission" | "pendingPlan" | "pendingElicitation">): string {
  const lines: string[] = [];
  for (const item of session.transcript.slice(-ACTIVITY_ITEMS)) {
    if (item.type === "tool") lines.push(`Agent ran: ${item.title}`);
    else if (item.type === "user" && !item.hidden) lines.push(`Person: ${clip(item.text)}`);
    else if (item.type === "assistant") lines.push(`Agent: ${clip(item.text)}`);
  }
  let text = lines.join("\n");
  if (text.length > ACTIVITY_CHARS) text = `…${text.slice(-ACTIVITY_CHARS)}`;
  const state = [session.status === "running" ? "The agent is working now." : "The agent is idle."];
  if (session.pendingPermission) state.push(`It waits on screen for approval: ${session.pendingPermission.title}.`);
  if (session.pendingPlan) state.push("It waits on screen for a plan to be approved.");
  if (session.pendingElicitation) state.push("It waits on screen for an answer to its question.");
  return `The chat so far, latest last:\n${text || "Nothing yet."}\n\n${state.join(" ")}`;
}

function clip(text: string) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > ACTIVITY_TEXT ? `${flat.slice(0, ACTIVITY_TEXT)}…` : flat;
}
