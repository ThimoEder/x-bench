// The home a load run starts on: a long chat in one project, and many short chats across several projects for a large
// sidebar. Every transcript comes from the fake agent's STREAM steps, so the same sizes give the same home.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { emptyStore, streamUpdate } from "../../bridge/testing/fakeAgent.ts";
import type { IndexedSession } from "../../server/chat/sessionIndex.ts";
import type { SidebarState } from "../../server/sidebar/sidebar.ts";

export interface Workload {
  // Turns in the long chat, each a question and a reply of 80 stream steps.
  turns: number;
  // Short chats in the sidebar, spread over the projects.
  chats: number;
  projects: number;
  // Chats streaming at once in the streaming phases.
  streams: number;
}

export const LONG_CHAT = "Long chat";
const STREAM_TURNS = 20;

export interface SeededHome {
  store: string;
  project: string;
  longId: string;
  // The chat of the right pane, with enough history to scroll before it streams.
  streamId: string;
  // The step its STREAM reply starts on: the history it holds, the prompt included.
  streamStart: number;
  // The short chats, the most recent first, with the text their transcript ends on.
  chats: { id: string; title: string; marker: string }[];
}

export function seedPerfHome(home: string, workload: Workload): SeededHome {
  const store = emptyStore();
  const sessions: IndexedSession[] = [];
  const base = Date.parse("2026-01-15T10:00:00.000Z");
  const add = (title: string, cwd: string, turns: number, steps: number, marker: string) => {
    const id = `fake-${store.next++}`;
    const history: unknown[] = [];
    const push = (update: Record<string, unknown>) => history.push({ jsonrpc: "2.0", method: "session/update", params: { sessionId: id, update } });
    for (let turn = 0; turn < turns; turn++) {
      push({ sessionUpdate: "user_message_chunk", content: { type: "text", text: `Question ${turn + 1}: how does the parser recover after a dropped line?` } });
      for (let step = 0; step < steps; step++) push(streamUpdate(turn * steps + step));
    }
    push({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: `\n\n${marker}` } });
    store.sessions[id] = { cwd, history, mode: "default", config: {}, open: false };
    const at = new Date(base - sessions.length * 60_000).toISOString();
    sessions.push({ id, provider: "claude", harnessId: id, cwd, title, createdAt: at, updatedAt: at });
    return id;
  };

  const folders = Array.from({ length: workload.projects }, (_, index) => path.join(home, index === 0 ? "atlas" : `project-${index + 1}`));
  for (const folder of folders) mkdirSync(folder, { recursive: true });
  const project = folders[0] ?? home;
  const longId = add(LONG_CHAT, project, workload.turns, 80, "End of the long chat.");
  const streamId = add("Stream chat", project, STREAM_TURNS, 80, "End of the stream chat.");
  const chats = Array.from({ length: workload.chats }, (_, index) => {
    const title = `Chat ${index + 1}`;
    const marker = `Marker of chat ${index + 1}.`;
    return { id: add(title, folders[index % folders.length] ?? project, 3, 40, marker), title, marker };
  });

  const dir = path.join(home, ".x-bench");
  mkdirSync(path.join(dir, "chat"), { recursive: true });
  writeFileSync(path.join(dir, "sessions.json"), JSON.stringify({ sessions }));
  const sidebar: Partial<SidebarState> = { promptedAt: Object.fromEntries(sessions.map((session) => [session.id, session.updatedAt])) };
  writeFileSync(path.join(dir, "sidebar.json"), JSON.stringify(sidebar));
  writeFileSync(path.join(dir, "providers.json"), JSON.stringify({ defaultProvider: "claude", providers: { grok: { enabled: false }, chatgpt: { enabled: false } } }));
  const file = path.join(home, "perf-claude.json");
  writeFileSync(file, JSON.stringify(store));
  return { store: file, project, longId, streamId, streamStart: (store.sessions[streamId]?.history.length ?? 0) + 1, chats };
}
