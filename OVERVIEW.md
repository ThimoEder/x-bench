# X Bench at a glance

X Bench is a Mac app around the coding agents a developer already has installed: **Grok Build, Claude Code and Codex**. It never replaces the agent. It starts it, talks to it over one open protocol, and draws every agent's session the same way. Around the chat it adds what a builder needs: git review, a terminal, a shared browser, iOS and Android devices, project boards, routines, voice and a phone remote.

> **The one-sentence pitch:** one window, one session shape, any agent, with your board and your tools wired in.

---

## 1. The big picture

```mermaid
flowchart TB
  You(("You"))
  Phone["Phone"]
  subgraph app ["X Bench, one Mac app"]
    Shell["Electron shell · desktop/<br/>window, browser pane, Unity view"]
    Page["React page · ui/"]
    Host["Node host · server/ + bridge/"]
    Shell --> Page
    Page <-->|"commands · live snapshot"| Host
  end
  subgraph agents ["Agents, installed on their own"]
    Grok["Grok Build"]
    Claude["Claude Code"]
    Codex["Codex"]
  end
  subgraph world ["What the work touches"]
    Git["git, gh, shells"]
    Dev["Simulators, emulators"]
    Boards["Local board, Trello, Jira"]
  end
  You --> Shell
  Phone -.->|"tunnel"| Host
  Host <-->|"ACP out · MCP tools back"| agents
  Host --> world
```

| Layer | Folder | Job | Size |
| --- | --- | --- | --- |
| UI | `ui/` | Draws the snapshot, posts commands. Holds no server state. | ~33k lines |
| Host | `server/` | HTTP API, guards, the snapshot, every feature that runs on the Mac. | ~30k lines |
| Bridge | `bridge/` | The provider contract, the shared ACP client, the session reducer, one folder per agent. | ~9k lines |
| Desktop | `desktop/` | Electron: window, browser pane, Unity view, native device helpers, packaging. | ~4k lines |

Each layer has **one folder per feature** (`server/board/`, `ui/board/`, …). The top of each layer holds only the shared shell.

---

## 2. Three ideas carry the whole app

| Idea | What it means | Where |
| --- | --- | --- |
| **One snapshot** | The host keeps one `Snapshot` object with everything the page draws and streams its changes over SSE. The page renders it and posts commands back. | `server/snapshot.ts`, `server/app.ts`, `ui/useSnapshot.ts` |
| **One session shape** | Every agent is wrapped by a provider that turns its harness into the same `SessionState`. The page knows nothing about Grok, Claude or Codex. | `bridge/provider.ts`, `bridge/reducer.ts` |
| **Features run in the host** | Git, files, terminals, boards, devices and voice run in the Node host and start no agent. Agents reach them through the host's own MCP server. | `server/<feature>/`, `server/mcp/mcp.ts` |

---

## 3. The abstraction: a neutral core with adapters at every edge

This is the picture to explain the architecture with. The core speaks only neutral shapes. Every outside system plugs in through one interface, with one implementation per vendor or platform.

```mermaid
flowchart LR
  Page["UI · ui/"]
  subgraph core ["Host core: neutral shapes only"]
    Snap["Snapshot"]
    Sess["SessionState"]
    BoardPayload["Board payload<br/>+ capability flags"]
    Screen["Screen tree, points,<br/>H.264 frames"]
  end
  subgraph agentSeam ["Provider · bridge/provider.ts"]
    GP["GrokProvider"]
    CP["ClaudeProvider"]
    XP["ChatGptProvider"]
  end
  subgraph boardSeam ["BoardAdapter · server/board/boardAdapter.ts"]
    SA["sakAdapter"]
    TA["trelloAdapter"]
    JA["jiraAdapter"]
  end
  subgraph deviceSeam ["PlatformDriver · server/devices/simulator.ts"]
    ID["iosDriver"]
    AD["androidDriver"]
  end
  subgraph toolSeam ["McpGroup · server/mcp/mcp.ts"]
    TG["board, browser, simulator,<br/>plan, task, routine, queue tools"]
  end
  Page <-->|"SSE /api/events<br/>POST /api/*"| core
  core <--> agentSeam
  core <--> boardSeam
  core <--> deviceSeam
  toolSeam -->|"agents call back in"| core
```

| Seam | Interface | Implementations | What gets normalized |
| --- | --- | --- | --- |
| **Agents** | `Provider` | Grok, Claude, ChatGPT (Codex) | Transcript, tool calls, permissions, questions, plans, modes, models, usage, into one `SessionState`. Optional methods (`steer`, `sideQuestion`, …) exist only where the agent has the feature, plus `capabilities` flags. |
| **Boards** | `BoardAdapter` | SAK (local), Trello, Jira | One board payload. `BoardCapabilities` flags tell the page what to hide (labels, relations, due dates, wiki markup, …). Ticket ids route by shape: number → SAK, 24 hex → Trello, `APP-12` → Jira. |
| **Devices** | `PlatformDriver` | iOS (simctl + Swift helper), Android (adb + scrcpy) | Points in, pixels out; one accessibility tree with refs; one H.264 stream to the Device tab. |
| **Agent → app** | `McpGroup` | One group per feature | One MCP server `x_bench` for every agent. Each group adds its tools and one system-prompt line. A per-session key tells every call which chat it came from. |
| **Page ↔ host** | `Snapshot` + routes | One route module per feature | One state object, sent as deltas. Every request passes the same guard chain. |

**The payoff:** adding a fourth agent, a fourth board or a new device platform means writing one adapter. The UI, the sidebar, the review dock and the MCP tools stay as they are.

---

## 4. Zoom in: the agent abstraction

All three agents speak the [Agent Client Protocol](https://agentclientprotocol.com) (ACP). Claude and Codex need an ACP adapter process in front of them; Grok speaks it natively.

```mermaid
classDiagram
  class Provider {
    <<interface>>
    +capabilities
    +detect()
    +createSession()
    +loadSession()
    +prompt()
    +cancel()
    +answerPermission()
    +setMode()
    +onSession()
    +steer?()
    +sideQuestion?()
  }
  class AcpClient {
    +rpc
    +reducerPerSession
    +reconnectLoop
    +heldFollowUps
  }
  class AdapterClient {
    +stdioProcess
    +signInState
    +notices
  }
  AcpClient ..|> Provider
  GrokProvider --|> AcpClient
  AdapterClient --|> AcpClient
  ClaudeProvider --|> AdapterClient
  ChatGptProvider --|> AdapterClient
```

How one agent's dialect becomes the neutral session:

```mermaid
flowchart TB
  subgraph dialects ["Each agent's dialect"]
    G["Grok · grok agent serve<br/>WebSocket, x.ai extensions"]
    C["Claude Code · claude-agent-acp<br/>stdio, session and claude extensions"]
    X["Codex · codex-acp<br/>stdio, session and subagent extensions"]
  end
  subgraph perAgent ["Per-agent folder · bridge/grok, claude, chatgpt"]
    Tools["tools.ts: tool names → roles"]
    Modes["mode map"]
    Usage["usage.ts: usage windows"]
  end
  Acp["bridge/acp.ts · AcpClient<br/>JSON-RPC, reconnect, held follow-ups"]
  Red["bridge/protocol.ts + reducer.ts<br/>session/update → SessionState"]
  Snap["server/present.ts<br/>PresentedSession → Snapshot → page"]
  dialects --> Acp
  perAgent -.->|"hooks"| Acp
  Acp --> Red --> Snap
```

Neutral names the page uses, mapped inside each provider:

| App mode | Grok | Claude | Codex |
| --- | --- | --- | --- |
| `ask` | – | `default` | `read-only` |
| `acceptEdits` | `acceptEdits` | `acceptEdits` | `workspace-write` |
| `plan` | `plan` | `plan` | `collaboration_mode = plan` |
| `auto` | – | `auto` | `agent` (Auto review) |
| `full` | `agent` | `bypassPermissions` | `agent-full-access` |

Tool calls get the same treatment: each provider's `tools.ts` reads its agent's tool names into neutral **roles** (edit, shell, read, search, web, list, subagent, other) in `bridge/tools.ts`, so a tool row looks the same for every agent.

**Switching agents mid-chat.** `chatView` (`server/chat/chatIds.ts`) wraps each provider and maps the chat's stable id to whichever harness session it runs on now. A chat can move from Claude to Grok to Codex; the new agent gets a handoff (the conversation as text, or a summary) with its first message.

---

## 5. A message, end to end

```mermaid
sequenceDiagram
  participant U as Composer (ui)
  participant H as Host /api/prompt
  participant P as Provider (bridge)
  participant A as Agent
  U->>H: POST text + attachments
  H-->>U: 202 Accepted
  H->>P: prompt()
  P->>A: session/prompt
  loop while the turn runs
    A-->>P: session/update (text, tools, plan)
    P->>P: reducer → SessionState
    P->>H: onSession
    H-->>U: changed snapshot fields over SSE
  end
  A-->>P: turn ends
```

Permissions, questions and plan approvals run the same loop backwards: the agent asks, the reducer stores the request, the page draws a card, the person answers through `/api/permission`, `/api/question` or `/api/plan`, and the provider answers the waiting JSON-RPC request.

---

## 6. The other direction: agents using the app

The host serves one MCP server, `x_bench`, at `/api/mcp/<key>`. Every session gets its own key, so every tool call knows its chat. This is how an agent moves a ticket, drives the browser pane, taps a simulator or suggests a follow-up task.

```mermaid
sequenceDiagram
  participant A as Agent
  participant M as MCP endpoint
  participant U as Page
  participant F as Board, browser or device
  A->>M: tool call (e.g. browser_click)
  alt mode is Auto or Always approve
    M->>F: act
  else other modes
    M->>U: permission card in the chat
    U->>M: allowed
    M->>F: act
  end
  F-->>A: result + fresh screen refs
```

Board tools hand `handleBoard` the same request the page would send, so the folder's board binding, adapter and settings apply exactly as they do for a person. The agent never holds the launch token.

---

## 7. Where state lives

| Owner | What | Where |
| --- | --- | --- |
| **The agents** | Transcripts, logins, models | `~/.grok`, Claude Code's config folder, `~/.codex` |
| **X Bench, on disk** | Which provider and harness session each chat runs on | `~/.x-bench/sessions.json` |
| | Sidebar, ticket links, board settings, routines, queues, suggestions | `~/.x-bench/*.json` |
| | Worktrees, speech model, the key that seals board and ngrok tokens | `~/.x-bench/worktrees/`, `models/`, `secret-key` |
| **X Bench, in memory** | Live sessions, the snapshot, terminal shells | Providers and the host process |
| **The page** | Layout, preferences, each chat's dock | `localStorage`, `x-bench-*` keys |

The app never reads or stores an agent's tokens. Board tokens and the ngrok token are sealed with AES-256-GCM under a key the macOS Keychain wraps.

---

## 8. Safety boundary

Agents run with broad permissions on the same machine, so the host trusts nothing by default.

```mermaid
flowchart TB
  Req["Request"] --> A{"Host and Origin<br/>are local?"}
  A --> B{"Launch token?<br/>(new on every start)"}
  B --> C{"Body type and size"}
  C --> D{"Zod schema<br/>per route"}
  D --> E{"Session on the desk?"}
  E --> F["Feature handler"]
```

- The page runs under a strict Content-Security-Policy, so agent or ticket text that slips past the Markdown sanitizer cannot run script or read the token.
- The browser pane lives in its own partition and cannot reach the host.
- Phone access goes through a pairing cookie and gets a reduced route set (no terminal, devices, MCP or WebSockets).

---

## 9. Feature map

| Feature | Host | Page | Plugs in through |
| --- | --- | --- | --- |
| Chat, queue, steer, `/btw`, switch agent | `server/chat/` | `ui/chat/` | `Provider` |
| Sidebar: projects, folders, pins, archive | `server/sidebar/` | `ui/sidebar/` | Snapshot |
| Review dock: Changes, Files, PR status | `server/git/`, `server/folder/` | `ui/git/`, `ui/folder/`, `ui/dock/` | Snapshot + routes |
| Worktrees | `server/git/worktree.ts` | composer checkbox | — |
| Terminal | `server/terminal/` | `ui/terminal/` | WebSocket |
| Project boards | `server/board/` | `ui/board/` | `BoardAdapter` + `board_*` tools |
| Browser pane | `server/browser/` | `ui/browser/` | `desktop/browser/` + `browser_*` tools |
| iOS and Android devices | `server/devices/` | `ui/devices/` | `PlatformDriver` + `simulator_*` tools |
| Unity Game view | — | `ui/unity/` | `desktop/unity/` (native addon) |
| Routines (scheduled prompts) | `server/routines/` | `ui/routines/` | `routine_*` tools |
| Queue runs (sub-tickets in order) | `server/queue/` | `ui/queue/` | Board threads + `queue_*` tools |
| Needs you (every waiting card) | `server/needs/` | `ui/needs/` | Snapshot |
| Voice dictation (on-device) | `server/voice/` | `ui/voice/` | — |
| Phone remote | `server/remote/` | `ui/phone/`, `ui/remote/` | Tunnel → same guard |

---

## 10. Glossary

| Term | Meaning |
| --- | --- |
| **Harness** | The agent program itself: Grok Build, Claude Code, Codex. Owns its loop, tools, login and transcripts. |
| **Provider** | X Bench's wrapper around one harness (`bridge/<name>/provider.ts`). |
| **ACP** | Agent Client Protocol: JSON-RPC between X Bench (client) and the agent. |
| **MCP** | Model Context Protocol: how the agent calls X Bench's own tools. |
| **Snapshot** | The single state object the host streams to every page. |
| **Desk** | The chat panes visible right now (one or two). |
| **Surface** | Builder (projects, dock, boards) or Chat (plain chats in `~/.x-bench/chat`). |
| **Dock** | The review pane on the right: Plan, Changes, Files, Terminal, Browser, Device, Unity. |
| **Board thread** | A chat started from a ticket, usually in its own git worktree. |
| **SAK** | The local board engine, shown as "Local" in the app. |

---

## Explain it in 60 seconds

1. **X Bench is a cockpit, the agent is the pilot.** We start Grok, Claude or Codex as they come and never touch their logins.
2. **One protocol in, one shape out.** Every agent speaks ACP to us; a provider per agent translates its quirks into one `SessionState`, so the UI is written once.
3. **One state object.** The host holds a snapshot and streams changes; the page is a pure view that posts commands.
4. **Adapters at every edge.** Agents (`Provider`), boards (`BoardAdapter`), devices (`PlatformDriver`) and agent tools (`McpGroup`) each plug in through one interface.
5. **Agents use the app back.** Through our MCP server they move tickets, drive the browser and tap simulators, with permission cards where it matters.
6. **Local and guarded.** Everything runs on the Mac behind a per-launch token, a strict CSP and sealed secrets.

For the full detail, see [architecture.md](architecture.md) and [docs/provider-support.md](docs/provider-support.md).
