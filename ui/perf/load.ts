// npm run perf: types, scrolls and switches chats in X Bench's built page while fake agents stream, and reports
// input-to-paint, switch-to-content, frame gaps, the host's event loop delay and CPU and memory by process.
// Each phase starts a fresh host on a fresh seeded home. --repo measures another checkout of X Bench with this
// checkout's workload, so main and a branch run the same thing on the same machine.
//
//   npm run perf -- [--repo <checkout>] [--label <name>] [--turns 400] [--chats 400] [--projects 8] [--streams 4]
//                   [--switches 10] [--rounds 3] [--headed] [--no-build] [--profile] [--live]
//
// It builds the page with Vite first, which needs Electron's licenses: run `node node_modules/electron/install.js` once.
// --live runs only a phase with real Claude turns, on a new chat beside the first of them. It uses the Claude account of CLAUDE_CONFIG_DIR and spends tokens.

import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { chromium, type Browser, type Page } from "@playwright/test";
import { freePort } from "../testing/freePort.ts";
import { LONG_CHAT, seedPerfHome, type SeededHome, type Workload } from "./seed.ts";
import { combine, parsePs, round, treeOf, usageByRole, type Proc, type Recorded, type Summary } from "./stats.ts";

const here = import.meta.dirname;
const LIVE_PROMPT = "Write a detailed 1500-word technical explainer, in Markdown with headings and two short TypeScript code blocks, on how a text editor keeps typing responsive while a background job streams output. Do not use any tools.";
// ONBOARDED_KEY of ui/onboarding/Onboarding.tsx, which Node cannot import.
const ONBOARDED_KEY = "x-bench-onboarded";
// Runs in which less of a stream than this reached the page fail: less work would read as a faster app.
const MIN_DELIVERY = 0.9;
const TYPED = "The quick brown fox jumps over the lazy dog while the agent keeps streaming. ".repeat(2).trim();

const { values: args } = parseArgs({
  options: {
    repo: { type: "string", default: path.resolve(here, "..", "..") },
    label: { type: "string" },
    turns: { type: "string", default: "400" },
    chats: { type: "string", default: "400" },
    projects: { type: "string", default: "8" },
    streams: { type: "string", default: "4" },
    switches: { type: "string", default: "10" },
    rounds: { type: "string", default: "3" },
    profile: { type: "boolean", default: false },
    headed: { type: "boolean", default: false },
    "no-build": { type: "boolean", default: false },
    live: { type: "boolean", default: false },
  },
});
const repo = realpathSync(args.repo);
const label = args.label ?? git("rev-parse", "--abbrev-ref", "HEAD");
const stamp = `${label.replaceAll("/", "-")}-${new Date().toISOString().replaceAll(":", "-")}`;
const outDir = path.join(here, "..", "..", "node_modules", ".cache", "x-bench-perf");
// Host CPU profiles for --profile, one per phase and round. Chrome's DevTools open them.
const profiles = path.join(outDir, `${stamp}-profiles`);
const workload: Workload = { turns: Number(args.turns), chats: Number(args.chats), projects: Number(args.projects), streams: args.live ? Math.min(2, Number(args.streams)) : Number(args.streams) };

interface Phase {
  name: string;
  streams: number;
  live?: boolean;
}

interface PageSample {
  frames: number[];
  keys: number[];
  longTasks: number[];
}

declare global {
  interface Window {
    __perf: { take(): Promise<PageSample>; watch(marker: string): void; switched(): Promise<number> };
  }
}

// Runs in the page before its own scripts. Times every keydown to the end of the next frame, every frame, every
// long task, and from the last pointerdown to the frame that first shows a given text in a pane.
function probePage() {
  let frames: number[] = [];
  let keys: number[] = [];
  let longTasks: number[] = [];
  let last = 0;
  let pointerAt = 0;
  let switched: Promise<number> = Promise.resolve(0);
  const afterPaint = (then: () => void) =>
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = then;
      channel.port2.postMessage(0);
    });
  const tick = (now: number) => {
    if (last) frames.push(now - last);
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  addEventListener("keydown", (event) => afterPaint(() => keys.push(performance.now() - event.timeStamp)), true);
  addEventListener("pointerdown", (event) => (pointerAt = event.timeStamp), true);
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) longTasks.push(entry.duration);
  }).observe({ type: "longtask" });
  window.__perf = {
    async take() {
      // The keys pressed last record their time after the next paint.
      await new Promise<void>((resolve) => {
        afterPaint(resolve);
      });
      const sample = { frames, keys, longTasks };
      frames = [];
      keys = [];
      longTasks = [];
      last = 0;
      return sample;
    },
    watch(marker) {
      switched = new Promise((resolve) => {
        const shows = (node: Node) => node.textContent?.includes(marker) && (node instanceof Element ? node : node.parentElement)?.closest("[data-testid=pane]");
        const observer = new MutationObserver((records) => {
          if (!records.some((record) => shows(record.target) || [...record.addedNodes].some(shows))) return;
          observer.disconnect();
          afterPaint(() => resolve(performance.now() - pointerAt));
        });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      });
    },
    switched: () => switched,
  };
}

async function startHost(home: string, seeded: SeededHome, live: boolean) {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const probe = path.join(home, "host-probe.json");
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: home,
    PORT: String(port),
    TMPDIR: process.env.TMPDIR,
    X_BENCH_UI: "dist",
    X_BENCH_ROUTINES: "off",
    X_BENCH_PERF_PROBE: probe,
  };
  if (live) {
    // Claude reads its sign-in from the login keychain, which it finds by the user and under HOME.
    Object.assign(env, { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), USER: process.env.USER });
    mkdirSync(path.join(home, "Library"));
    symlinkSync(path.join(os.homedir(), "Library", "Keychains"), path.join(home, "Library", "Keychains"));
  } else env.X_BENCH_CLAUDE_ADAPTER = JSON.stringify([process.execPath, path.join(here, "perfClaude.ts"), seeded.store]);
  const host = spawn(process.execPath, [...(args.profile ? ["--cpu-prof", "--cpu-prof-dir", profiles] : []), "--import", path.join(here, "hostProbe.ts"), path.join(repo, "server", "index.ts")], { cwd: home, env, stdio: ["ignore", "pipe", "pipe"] });
  const ended = once(host, "exit");
  let output = "";
  await new Promise<void>((resolve, reject) => {
    const read = (chunk: Buffer) => {
      output += chunk;
      if (output.includes(url)) resolve();
    };
    host.stdout.on("data", read);
    host.stderr.on("data", read);
    host.on("exit", (code) => reject(new Error(`The host stopped with code ${code} before it listened:\n${output}`)));
  });
  const token = readFileSync(path.join(home, ".x-bench", `launch-token-${port}`), "utf8").trim();
  let seq = 0;
  return {
    url,
    async stop() {
      host.kill("SIGTERM");
      await ended;
    },
    async api(route: string, body: unknown): Promise<Record<string, unknown>> {
      const res = await fetch(`${url}${route}`, { method: "POST", headers: { "content-type": "application/json", "x-bench-token": token }, body: JSON.stringify(body) });
      const reply = (await res.json()) as Record<string, unknown>;
      if (!res.ok) throw new Error(`${route}: ${res.status} ${JSON.stringify(reply)}`);
      return reply;
    },
    // The event loop delay since the last call.
    async loopDelay() {
      host.kill("SIGUSR2");
      seq += 1;
      for (let tries = 0; tries < 100; tries++) {
        try {
          const read = JSON.parse(readFileSync(probe, "utf8")) as { seq: number; p50: number; p95: number; p99: number; max: number };
          if (read.seq === seq) return { p50: read.p50, p95: read.p95, p99: read.p99, max: read.max };
        } catch {
          // Not written yet.
        }
        await sleep(20);
      }
      throw new Error("The host probe did not answer");
    },
  };
}

function processes(): Proc[] {
  return treeOf(parsePs(execFileSync("ps", ["-A", "-o", "pid=,ppid=,time=,rss=,command="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })), process.pid);
}

type Host = Awaited<ReturnType<typeof startHost>>;

async function measure(page: Page, host: Host, activity: () => Promise<Partial<Recorded>>): Promise<Recorded> {
  await host.loopDelay();
  await page.evaluate(() => window.__perf.take());
  const before = processes();
  const started = performance.now();
  const switches = await activity();
  const sample = await page.evaluate(() => window.__perf.take());
  const usage = usageByRole(before, processes(), (performance.now() - started) / 1000);
  return { toShort: [], toLong: [], ...switches, ...sample, hostLoop: await host.loopDelay(), processes: usage };
}

async function typeInto(page: Page, pane: number) {
  const box = page.getByTestId("pane").nth(pane).getByRole("textbox").first();
  await box.click();
  await page.keyboard.type(TYPED, { delay: 40 });
  return {};
}

async function scroll(page: Page, pane: number) {
  const bounds = await page.getByTestId("pane").nth(pane).boundingBox();
  if (!bounds) throw new Error("The pane has no box");
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height * 0.4);
  const transcript = page.getByTestId("pane").nth(pane).getByTestId("transcript");
  const top = () => transcript.evaluate((element) => element.scrollTop);
  const start = await top();
  for (const direction of [-1, 1]) {
    for (let step = 0; step < 30; step++) {
      await page.mouse.wheel(0, direction * 300);
      await sleep(30);
    }
    if (direction < 0 && (await top()) >= start) throw new Error("The transcript did not scroll");
  }
  return {};
}

async function switchTo(page: Page, title: string, marker: string): Promise<number> {
  await page.evaluate((text) => window.__perf.watch(text), marker);
  await page.getByRole("complementary").getByText(title, { exact: true }).click();
  return Math.round(await Promise.race([page.evaluate(() => window.__perf.switched()), sleep(15_000, Number.NaN, { ref: false })]));
}

// Opens short chats from the sidebar, going back to the long chat after each. The streams run in the background.
async function switchChats(page: Page, seeded: SeededHome) {
  await page.getByTestId("pane").first().click({ position: { x: 20, y: 60 } });
  const shown = [];
  for (const chat of seeded.chats) {
    if (shown.length >= Number(args.switches)) break;
    if (await page.getByRole("complementary").getByText(chat.title, { exact: true }).isVisible()) shown.push(chat);
  }
  if (shown.length < Number(args.switches)) throw new Error(`The sidebar shows ${shown.length} of the ${args.switches} chats to switch to`);
  const toShort: number[] = [];
  const toLong: number[] = [];
  for (const chat of shown) {
    toShort.push(await switchTo(page, chat.title, chat.marker));
    toLong.push(await switchTo(page, LONG_CHAT, "End of the long chat."));
  }
  return { toShort, toLong };
}

interface Stream {
  id: string;
  start: number;
  promptedAt: number;
}

// The share of a STREAM reply that a pane shows, against the 50 steps a second the agent sends. A STREAM names its
// step in a tool call every 60 steps, so the share counts from the last one and may miss up to 60.
async function delivered(page: Page, pane: number, stream: Stream): Promise<number> {
  const text = (await page.getByTestId("pane").nth(pane).textContent()) ?? "";
  const shown = Math.max(0, ...[...text.matchAll(/part-(\d+)\.ts/g)].map((match) => Number(match[1])));
  return (shown + 60 - stream.start) / ((Date.now() - stream.promptedAt) / 20);
}

async function runPhase(phase: Phase): Promise<{ recorded: Record<string, Recorded>; streamed: number; delivery: number[]; chromium: string }> {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "x-bench-perf-")));
  mkdirSync(path.join(home, ".x-bench"));
  let host: Host | undefined;
  let browser: Browser | undefined;
  try {
    const seeded = seedPerfHome(home, workload);
    host = await startHost(home, seeded, Boolean(phase.live));
    const { api } = host;
    browser = await chromium.launch({ headless: !args.headed });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", colorScheme: "light" });
    await context.addInitScript(([key]) => localStorage.setItem(key ?? "", "1"), [ONBOARDED_KEY]);
    await context.addInitScript(probePage);
    const page = await context.newPage();
    await page.goto(host.url);
    await page.getByRole("complementary").getByText(LONG_CHAT, { exact: true }).waitFor();

    const newChat = async () => String((await api("/api/session", { cwd: seeded.project, background: true })).sessionId);
    const prompt = (sessionId: string) => api("/api/prompt", { sessionId, text: phase.live ? LIVE_PROMPT : "STREAM" });
    // The right pane shows the first stream, on the same chat in every phase. The left one shows the long chat, or a
    // new chat when live, because real Claude cannot load the seeded chats.
    const right = phase.live ? await newChat() : seeded.streamId;
    if (phase.live) {
      await prompt(right);
      await api("/api/session", { cwd: seeded.project });
    } else await api("/api/load", { sessionId: seeded.longId, cwd: seeded.project });
    await api("/api/load", { sessionId: right, cwd: seeded.project, beside: true });
    const streams: Stream[] = [];
    const stream = async (id: string, start: number) => {
      await prompt(id);
      streams.push({ id, start, promptedAt: Date.now() });
    };
    if (phase.streams && !phase.live) await stream(right, seeded.streamStart);
    for (let index = 1; index < phase.streams; index++) await stream(await newChat(), 1);
    const transcript = page.getByTestId("pane").nth(1).getByTestId("transcript");
    if (!phase.live) await page.getByTestId("pane").first().getByText("End of the long chat.").waitFor();
    // Claude thinks before it writes, so a live phase waits until its reply fills the pane.
    for (const until = Date.now() + 180_000; !(await transcript.evaluate((element) => element.scrollHeight > element.clientHeight * 1.5)); await sleep(250)) {
      if (Date.now() > until) throw new Error(`The right pane did not fill: ${await transcript.innerText()}`);
    }
    await sleep(3000);

    // How much text reached the right pane while the split was open, which tells that the streams streamed.
    const streamedText = () => page.getByTestId("pane").nth(1).evaluate((pane) => pane.textContent?.length ?? 0);
    const before = await streamedText();
    const result: Record<string, Recorded> = {};
    result.typing = await measure(page, host, () => typeInto(page, 0));
    await page.getByTestId("pane").first().getByRole("textbox").first().fill("");
    if (!phase.live) result.scrollLong = await measure(page, host, () => scroll(page, 0));
    result.scrollStream = await measure(page, host, () => scroll(page, 1));
    const streamed = (await streamedText()) - before;
    if (phase.live && streamed <= 0) throw new Error("Claude wrote nothing while the run typed and scrolled");
    const delivery = streams[0] ? [await delivered(page, 1, streams[0])] : [];
    // Last, because a chat opened from the sidebar takes the whole desk and closes the split.
    if (!phase.live) result.switching = await measure(page, host, () => switchChats(page, seeded));
    // A background stream shows only once its chat opens.
    for (const one of streams) {
      await api("/api/load", { sessionId: one.id, cwd: seeded.project });
      const until = Date.now() + 5000;
      let share = await delivered(page, 0, one);
      while (share < MIN_DELIVERY && Date.now() < until) {
        await sleep(250);
        share = await delivered(page, 0, one);
      }
      delivery.push(share);
    }
    if (delivery.some((share) => share < MIN_DELIVERY)) throw new Error(`A stream fell behind, so the run is not comparable: ${delivery.map((share) => `${Math.round(share * 100)}%`).join(", ")} arrived`);
    return { recorded: result, streamed, delivery, chromium: browser.version() };
  } finally {
    await browser?.close();
    await host?.stop();
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  }
}

function git(...gitArgs: string[]) {
  return execFileSync("git", ["-C", repo, ...gitArgs], { encoding: "utf8" }).trim();
}

function row(phase: string, activity: string, data: ReturnType<typeof combine>) {
  const cpu = Object.entries(data.processes)
    .filter(([, usage]) => usage.cpu >= 1)
    .sort((a, b) => b[1].cpu - a[1].cpu)
    .map(([role, usage]) => `${role} ${usage.cpu}%`)
    .join(", ");
  const ms = (summary: Summary) => (summary.n ? `${summary.p50} / ${summary.p95}` : "none");
  const timeouts = data.switchTimeouts ? `, ${data.switchTimeouts} timed out` : "";
  const switched = data.switchToShort.n + data.switchToLong.n + data.switchTimeouts;
  const input = switched ? `${ms(data.switchToShort)} (long chat ${ms(data.switchToLong)}${timeouts})` : data.inputToPaint.n ? ms(data.inputToPaint) : "";
  return `| ${phase} | ${activity} | ${input} | ${data.frames.p95} / ${data.frames.max} (${data.frames.over50}) | ${data.longTasks.count} / ${data.longTasks.maxMs} | ${data.hostLoop.p99} / ${data.hostLoop.max} | ${cpu} |`;
}

if (!args["no-build"]) execFileSync(path.join(repo, "node_modules", ".bin", "vite"), ["build", "--logLevel", "warn"], { cwd: repo, stdio: "inherit" });

const phases: Phase[] = args.live
  ? [{ name: "live Claude", streams: workload.streams, live: true }]
  : [
      { name: "idle", streams: 0 },
      { name: "one stream", streams: 1 },
      { name: `${workload.streams} streams`, streams: workload.streams },
    ];
// Rounds go through every phase in turn, so a busy moment on the machine spreads over the phases.
const recorded: Record<string, Record<string, Recorded[]>> = {};
const loadAverage: number[] = [];
const streamed: Record<string, number[]> = {};
const deliveries: number[] = [];
let chromiumVersion = "";
for (let pass = 1; pass <= Number(args.rounds); pass++) {
  for (const phase of phases) {
    console.log(`Round ${pass}: ${phase.name}…`);
    loadAverage.push(round(os.loadavg()[0] ?? 0));
    const { recorded: activities, streamed: chars, delivery, chromium } = await runPhase(phase);
    deliveries.push(...delivery);
    (streamed[phase.name] ??= []).push(chars);
    chromiumVersion = chromium;
    for (const [activity, data] of Object.entries(activities)) ((recorded[phase.name] ??= {})[activity] ??= []).push(data);
  }
}
const results = Object.fromEntries(Object.entries(recorded).map(([phase, activities]) => [phase, Object.fromEntries(Object.entries(activities).map(([activity, rounds]) => [activity, { ...combine(rounds), rounds: rounds.map((one) => combine([one])) }]))]));

const idleFrames = results.idle?.typing?.frames.p50 ?? 0;
const report = {
  label,
  at: new Date().toISOString(),
  versions: { commit: git("rev-parse", "--short", "HEAD"), subject: git("log", "-1", "--format=%s"), node: process.version, chromium: chromiumVersion, os: `${os.type()} ${os.release()}`, cpu: os.cpus()[0]?.model, cores: os.cpus().length, memoryGb: Math.round(os.totalmem() / 2 ** 30) },
  refreshHz: idleFrames ? Math.round(1000 / idleFrames) : null,
  headed: args.headed,
  rounds: Number(args.rounds),
  loadAverage,
  workload,
  streamedChars: streamed,
  lowestDelivery: deliveries.length ? Math.min(...deliveries) : null,
  results,
};
mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, `${stamp}.json`);
writeFileSync(file, JSON.stringify(report, null, 2));

console.log(`\n${report.label} at ${report.versions.commit}: ${report.versions.subject}`);
console.log(`${report.versions.os}, ${report.versions.cpu}, ${report.versions.cores} cores, ${report.versions.memoryGb} GB, Node ${report.versions.node}, Chromium ${report.versions.chromium}, ${report.refreshHz} Hz${args.headed ? ", headed" : ", headless"}`);
console.log(`${workload.turns} turns in the long chat, ${workload.chats} sidebar chats in ${workload.projects} projects, ${workload.streams} streams, ${report.rounds} rounds, load average ${loadAverage.join(" ")}\n`);
console.log("| Phase | Activity | Input or switch to paint p50 / p95 ms | Frame gap p95 / max ms (>50 ms) | Long tasks / max ms | Host loop p99 / max ms | CPU by process |");
console.log("|---|---|---|---|---|---|---|");
for (const [phase, activities] of Object.entries(results)) {
  for (const [activity, data] of Object.entries(activities)) console.log(row(phase, activity, data));
}
console.log(`\nCharacters that reached the right pane while typing and scrolling: ${Object.entries(streamed).map(([phase, chars]) => `${phase} ${chars.join(", ")}`).join("; ")}`);
if (deliveries.length) console.log(`Every stream reached the page, the slowest at ${Math.round(Math.min(...deliveries) * 100)}% of its rate`);
console.log(`\nSaved ${file}${args.profile ? ` and the host's CPU profiles in ${profiles}` : ""}`);
