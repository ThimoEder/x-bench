import assert from "node:assert/strict";
import os from "node:os";
import test from "node:test";
import { promptSender } from "./promptSender.ts";
import type { SidebarState } from "../sidebar/sidebar.ts";

type Needs = Parameters<typeof promptSender>[0];

function sender({ enabled = true, open = false, running = false, starts = true } = {}) {
  const calls: string[] = [];
  let sidebar = { archived: ["b"], promptedAt: {} } as unknown as SidebarState;
  const session = () => (open ? { status: running ? "running" : "idle", transcript: [] } : undefined);
  const provider = {
    label: "Agent",
    getSession: session,
    async loadSession(id: string, folder: string) {
      calls.push(`load ${id} ${folder}`);
      open = true;
    },
    async prompt(id: string, text: string) {
      calls.push(`prompt ${id} ${text}`);
    },
    async followUp(id: string, text: string) {
      calls.push(`followUp ${id} ${text}`);
    },
  };
  const store = { goneFolders: new Map(), switching: new Map(), loading: new Map<string, Promise<void>>(), unsent: new Set(["b"]) };
  const needs = {
    providers: { forSession: () => provider, isEnabled: () => enabled },
    store,
    chatRecords: { get: () => undefined, save() {} },
    publish: () => calls.push("publish"),
    presentedOpen: () => [],
    activity: () => ({}),
    catalogSnapshot: () => ({}),
    changeSidebar: (change: (state: SidebarState) => SidebarState) => {
      sidebar = change(sidebar);
    },
    ensureProvider: async () => {
      if (!starts) throw new Error("Agent failed to start");
    },
    providerError() {},
    sessionError: () => () => {},
    sessionRules: () => "",
  } as unknown as Needs;
  return { ...promptSender(needs), calls, store, sidebar: () => sidebar };
}

const settled = () => new Promise((resolve) => {
  setImmediate(resolve);
});

test("a message opens a closed chat, unarchives it and goes in as a prompt", async () => {
  const { deliver, calls, store, sidebar } = sender();
  await deliver("b", "hi", { folder: os.tmpdir() });
  await settled();
  assert.deepEqual(calls, [`load b ${os.tmpdir()}`, "publish", "prompt b hi"]);
  assert.equal(store.unsent.has("b"), false);
  assert.deepEqual(sidebar().archived, []);
  assert.ok(sidebar().promptedAt.b);
});

test("a message for a busy chat waits behind its turn", async () => {
  const { deliver, calls } = sender({ open: true, running: true });
  await deliver("b", "hi");
  await settled();
  assert.deepEqual(calls, ["publish", "followUp b hi"]);
});

test("a message for a switching chat waits for the new model, even when the old provider is off", async () => {
  const { deliver, refusal, calls, store } = sender({ enabled: false });
  const run = { held: [] as unknown[] };
  store.switching.set("b", run);
  assert.equal(refusal("b"), null);
  await deliver("b", "hi", { folder: os.tmpdir(), note: "spoken" });
  assert.deepEqual(run.held, [{ text: "hi", attachments: undefined, note: "spoken" }]);
  assert.deepEqual(calls, ["publish"]);
});

test("a message for a chat that is still loading waits until it is loaded", async () => {
  const { deliver, calls, store } = sender({ open: true });
  let loaded = () => {};
  store.loading.set("b", new Promise<void>((resolve) => {
    loaded = resolve;
  }));
  const sent = deliver("b", "hi", { folder: os.tmpdir() });
  await settled();
  assert.deepEqual(calls, []);
  loaded();
  await sent;
  await settled();
  assert.deepEqual(calls, ["publish", "prompt b hi"]);
});

test("a provider that fails to start fails the send to an open chat", async () => {
  const { deliver, calls, sidebar } = sender({ open: true, starts: false });
  await assert.rejects(deliver("b", "hi", { folder: os.tmpdir() }), /failed to start/);
  assert.deepEqual(calls, []);
  assert.deepEqual(sidebar().archived, ["b"]);
});

test("a chat whose folder is gone or whose provider is off takes no message", async () => {
  const off = sender({ enabled: false });
  assert.equal(off.refusal("b"), "Agent is off. Turn it on in Settings to send.");
  const gone = sender();
  gone.store.goneFolders.set("b", {});
  assert.match(gone.refusal("b") ?? "", /folder is gone/);
  await assert.rejects(gone.deliver("b", "hi", { folder: "/no/such/folder" }), /folder is gone/);
  assert.deepEqual(gone.calls, []);
});
