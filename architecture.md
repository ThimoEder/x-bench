# Architecture

X Bench is a local window over the coding agents installed on the Mac: Grok, Claude Code and Codex. Each agent keeps its own loop, tools, login and transcripts. X Bench starts the agent, speaks the [Agent Client Protocol](https://agentclientprotocol.com) (ACP) with it, and draws the session that comes back. Around the chat it adds what a builder works with: git review, a terminal, a shared browser, iOS and Android devices, a Unity Game view, project boards, voice input and access from a phone.

## The big picture

```mermaid
flowchart LR
  subgraph mac [The Mac]
    subgraph electron ["Electron app (desktop/)"]
      Main["Main process"]
      Native["Browser pane, Unity view"]
    end
    Page["React page (ui/)"]
    subgraph host ["Node host (server/ + bridge/)"]
      API["HTTP API, guards, snapshot"]
      Features["Feature modules"]
      Providers["Providers"]
    end
    Agents["grok, claude, codex"]
    Local["git, gh, shells, simulators, adb, SAK"]
  end
  Phone["Phone or another computer"]
  Cloud["Trello, Jira, ngrok"]

  Page -->|"POST /api/*"| API
  API -->|"snapshot over SSE /api/events"| Page
  API --> Features
  API --> Providers
  Providers -->|"ACP"| Agents
  Agents -->|"MCP tools /api/mcp"| API
  Features --> Local
  Features --> Cloud
  Main -->|"starts"| host
  Main -->|"shows"| Page
  Features -->|"browser link"| Main
  Main --- Native
  Phone -->|"remote tunnel"| API
```

Three ideas carry the whole app:

1. **One snapshot.** The host holds one `Snapshot` object with everything the page draws. The page renders it and posts commands back. The page holds no server state of its own.
2. **One session shape.** Every agent is wrapped by a provider that turns its harness into the same `SessionState`. The page knows nothing about Grok, Claude or Codex protocols.
3. **Features run in the host.** Git, files, terminals, boards, devices and voice run in the Node host and start no agent. Agents reach them through the host's MCP server.

### Ways to run it

| Command | Port | What runs |
| --- | --- | --- |
| `npm run dev` | 8787 | The host with Vite hot reload, opened in a browser tab. |
| The installed app | 8797 | The Electron app with the bundled host and the built page. |
| `npm run app`, `npm run app:dev` | first free from 8798 | X Bench Dev from a checkout, one window and profile per checkout. |

## Layers

| Layer | Folder | Job |
| --- | --- | --- |
| UI | `ui/` | Render the snapshot, post commands, keep layout in `localStorage`. |
| Host | `server/` | HTTP API and guards, the snapshot, the desk and sidebar, and every feature that runs on the Mac. |
| Bridge | `bridge/` | The provider contract, the shared ACP client, the session reducer, one folder per provider. |
| Desktop | `desktop/` | The Electron app: window, browser pane, Unity view, native device helpers, packaging. |

Each layer has one folder per feature (`server/board/`, `ui/board/`, `desktop/devices/`). The top level of a layer holds only what every feature shares: startup, routing, the snapshot, `App.tsx`, styles and helpers.

```mermaid
flowchart TB
  UI["ui/"] -->|"import type: Snapshot, PresentedSession"| Server["server/"]
  UI -.->|"pure helpers: boardLink, deviceMath"| Server
  Server --> Bridge["bridge/"]
  Desktop["desktop/"] -->|"forks"| Server
```

The page imports host types with `import type`, plus a few pure helpers such as `server/board/boardLink.ts`, `server/board/boardSettings.ts` and `server/devices/deviceMath.ts`. No Node code and no Zod reach the page bundle.

## A chat, end to end

```mermaid
sequenceDiagram
  participant C as Composer (ui)
  participant R as /api/prompt (server/chat)
  participant P as Provider (bridge)
  participant A as Agent
  participant S as Snapshot (server/app.ts)
  C->>R: POST session id, text, attachments
  R-->>C: 202
  R->>P: prompt, or followUp while a turn runs
  P->>A: session/prompt
  loop while the turn runs
    A-->>P: session/update (text, tool calls, plan)
    P->>P: reducer updates SessionState
    P->>S: onSession
    S-->>C: changed fields over /api/events
  end
  A-->>P: answer to session/prompt ends the turn
```

Permissions, plans and questions run the loop backwards: the agent sends `session/request_permission` or `elicitation/create`, the reducer stores it, the page draws a card, the person answers with `/api/permission`, `/api/plan` or `/api/question`, and the provider answers the waiting JSON-RPC request.

The client offers form elicitations, so Claude's `AskUserQuestion`, Codex's `request_user_input` and MCP servers' questions arrive as `elicitation/create`. `bridge/elicitation.ts` reads the form's JSON schema into fields for the question card, and the answer goes back with only the form's own fields. Grok asks with its own `_x.ai/ask_user_question`, which `bridge/grok/questions.ts` turns into the same fields. Stopping the turn answers a waiting question as cancelled.

A message sent during a turn follows the composer's follow-up choice: **Queue** holds it until the turn ends, **Next step** and **Steer** post `/api/steer` to slip it into the running turn. Providers without a native queue hold queued messages in `AcpClient`.

### Providers

```mermaid
classDiagram
  class Provider {
    <<interface>>
    detect()
    capabilities
    modes
    start() stop()
    createSession() loadSession()
    prompt() followUp() cancel()
    answerPermission() answerElicitation()
    setMode() setConfig()
    onSession() onStatus() onCatalog()
  }
  class AcpClient {
    rpc, reducer per session
    reconnect loop
    held follow-ups
  }
  AcpClient ..|> Provider
  GrokProvider --|> AcpClient
  AdapterClient --|> AcpClient
  ClaudeProvider --|> AdapterClient
  ChatGptProvider --|> AdapterClient
```

`bridge/provider.ts` is the contract between the host and one harness. Optional methods, such as `steer`, `sideQuestion`, `answerPlan` and `accountUsage`, exist when the harness has the feature. Grok keeps its own record of each session on disk, so it alone has `previewStoredSession`, `showStoredSession`, `moveSession`, `openTurns` and `followTurn`, and the host calls them where a provider has them. `capabilities` holds what the methods do not tell: reopening stored sessions, steering, steering at the next step and steering with attachments. The page's provider row adds `btw`, derived from `sideQuestion`. What each provider supports is in [docs/provider-support.md](docs/provider-support.md).

| Provider | Process | Transport | Login |
| --- | --- | --- | --- |
| Grok | `grok agent serve`, detached | ACP over a WebSocket with a per-start secret | `~/.grok` |
| Claude | `@agentclientprotocol/claude-agent-acp`, pinned and patched, running Claude Code | ACP over stdio | Claude Code's config folder, optionally chosen in `~/.x-bench/claude.json` |
| ChatGPT | `@agentclientprotocol/codex-acp` 2.7.0, pinned and patched, running `codex app-server` | ACP over stdio | `~/.codex` |

The app never reads or stores a harness's tokens.

Under `npm run dev` the host spawns each adapter as the leader of its own process group, which also holds the Claude Code processes it runs and their stdio MCP servers. The group gets SIGTERM when the adapter exits for any reason, so a server that ignores the end of its stdin stops too (`bridge/stdio.ts`). Inside the app, the main process stops each adapter's process tree instead (see Desktop app).

| Module | Role |
| --- | --- |
| `bridge/acp.ts` | `AcpClient`: standard ACP methods, one reducer per session, the reconnect loop, held follow-ups. Providers extend it through protected hooks. |
| `bridge/adapter.ts` | `AdapterClient`: what the Claude and Codex adapters on stdio share, such as sign-in state, notices and harness-started turns. |
| `bridge/reducer.ts` | Pure `SessionState`: transcript, permissions, questions, plan, queue, mode, tools, background tasks, suggestion, usage, last error. |
| `bridge/protocol.ts` | Standard `session/update` kinds to reducer events. Both ACP `plan` entries and structured `plan_update` items fill the step list; markdown `plan_update` fills the plan document. |
| `bridge/tools.ts` | What a tool call does, in neutral facts: `role` (edit, shell, read, search, web, list, subagent, other), `path`, `command`, `query`, `label`, `background`, a subagent's type and an MCP tool's arguments. Each provider's `tools.ts` reads its harness's tool names and inputs into them, and the reducer runs that classifier on every tool call and permission. The page reads only the facts. `rawInput` is for the detail view. |
| `bridge/elicitation.ts` | An agent's form (`elicitation/create`) to the fields the question card draws, and the answer back to the form's own fields. |
| `bridge/rpc.ts`, `bridge/stdio.ts` | One JSON-RPC peer, and an agent on stdin and stdout. |
| `bridge/grok/`, `bridge/claude/`, `bridge/chatgpt/` | One provider each: process, extensions, models, usage reads, tool facts. Grok's also reads and writes its files under `~/.grok`: session folders, update logs and the roster of open sessions. |
| `bridge/attachments.ts`, `usage.ts` | A prompt's text and attachments as ACP content, and a harness's usage windows as the meter's shape. |
| `bridge/command.ts`, `home.ts`, `jpeg.ts`, `lenient.ts`, `fileLock.ts` | Finding programs on `PATH`, `~` paths, JPEG thumbnails through `sips`, lenient Zod helpers, lock files. |
| `bridge/testing/` | Fake agents the contract suite runs every provider against. |

Modes and config keys have neutral names, mapped inside each provider:

| App name | Grok | Claude | ChatGPT (Codex) |
| --- | --- | --- | --- |
| `ask` | (not offered) | `default` | `read-only` |
| `acceptEdits` | `acceptEdits` | `acceptEdits` | `workspace-write` |
| `plan` | `plan` | `plan` | config `collaboration_mode` = `plan` |
| `auto` | (not offered) | `auto` | `agent` (Auto review) |
| `full` (Always approve) | `agent` | `bypassPermissions` | `agent-full-access` |
| config `model` | `model` | `model` | `model` |
| config `effort` | `reasoning_effort` | `effort` | `reasoning_effort` |

### Provider lifecycle

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> connecting: a session needs it
  connecting --> ready: initialize, reload open sessions
  ready --> reconnecting: connection drops or process exits
  reconnecting --> ready: reconnected
  reconnecting --> failed: 8 tries
  failed --> connecting: next request
  ready --> stopped: shutdown
```

Every provider that is on and installed starts when a page connects to `/api/events`, so the first chat opened finds its agent running. A session that opens, or `/api/warm` while a draft is typed, starts one that is not running. A provider turned off in Settings never starts. On reconnect the client reloads every open session, and a turn that was running ends with an error.

### Picking and switching providers

`server/providers/providers.ts` is the registry. `forSession(id)` finds the provider holding a session, else the one `~/.x-bench/sessions.json` remembers, else the one whose catalog lists it, else the default provider. The providers' order (Claude, Grok, ChatGPT) picks the default until Settings chooses one. A page that opens starts each provider once `detect()` has found it installed, and never one that is off. It also reads `~/.x-bench/providers.json` from the settings page and the first-launch onboarding (`ui/onboarding/`): which providers are on, the default provider and each default mode.

A chat can move to another provider's model mid-conversation:

```mermaid
flowchart LR
  A["Chat on Claude<br/>(chat id = first harness id)"] -->|"/api/switch"| B["switchChat"]
  B --> C["Freeze the current stretch<br/>in chats/ID.json"]
  B --> D["Load or create a session<br/>on the target provider"]
  B --> E["Build the handoff:<br/>whole, text, or summary"]
  C & D & E --> F["sessions.json: harnessId = new session"]
  F --> G["Next message carries the handoff"]
```

The chat keeps its first session's id. `chatView` (`server/chat/chatIds.ts`) wraps each provider and translates between that chat id and the harness session the chat runs on now, in both directions. The page shows earlier stretches above a wrinkled line where the model changed.

### Usage and errors

Plan usage per provider is read without a prompt: Grok through `_x.ai/billing`, ChatGPT through a temporary Codex app-server, Claude through the Agent SDK's `get_usage`. The host reads when a page connects, every five minutes, after each turn and after a meter's window resets. The last meters are saved to `~/.x-bench/usage.json`, so the next start opens with them.

A turn's failure lives in the session state and shows above that chat's composer. Failures of asynchronous prompts, steering and switches are kept by chat in the host. A provider startup failure shows in the window banner.

## The host

`server/index.ts` builds everything once (paths, stores, providers, desk, SAK, remote access, terminals, browser link, devices, voice, the MCP tools) and passes it to `createApp` in `server/app.ts`. Importing `app.ts` starts no server, so tests drive it directly.

### A request's path

```mermaid
flowchart TB
  Req["HTTP request"] --> Page{"refusePage<br/>Host and Origin"}
  Page -->|"/api/*"| Token{"refuseRequest<br/>launch token"}
  Page -->|"page and assets"| Static["Vite in dev,<br/>dist/ui when built"]
  Token --> Router["router.ts:<br/>first matching route"]
  Router --> Body{"refuseBody<br/>type and size"}
  Body --> Schema{"Route.body<br/>Zod schema"}
  Schema --> Guard{"deskGuard<br/>for session routes"}
  Guard --> Handler["*/routes.ts handler"]
  Handler --> HostObj["Host: store, providers,<br/>desk, publish, ..."]
  Up["WebSocket upgrade"] --> UpR["createUpgradeRouter"]
  UpR --> T["/api/terminal/stream"]
  UpR --> D["/api/devices/stream"]
  UpR --> B["/api/browser/link"]
  UpR --> V["Vite hot reload"]
```

The guard matters because agents run with broad permissions on the same machine. Every `/api` request and stream upgrade must pass:

| Check | Refusal |
| --- | --- |
| Host is `127.0.0.1:<port>` or `localhost:<port>`. | `403 Unknown host` |
| Origin, when sent, is `http://<Host>`. | `403 Foreign origin` |
| The launch token is in `X-Bench-Token`, or `?token=` on a GET and the streams. | `403 Missing or wrong launch token` |
| Writes send `application/json`, or the type the route names. | `415 Send application/json` |
| The body is at most 1 MB, or the route's `maxBody`. | `413 Request body is too large` |
| The body is JSON. | `400 Request body is not JSON` |
| The JSON body passes the route's schema. | `400 <field>: <first issue>` |

The launch token (`server/launchToken.ts`) is new on every start. The host writes it into the page as `<meta name="x-bench-token">` and to `~/.x-bench/launch-token-<port>` (mode 0600), where scripts read it:

```bash
curl -s -H "X-Bench-Token: $(cat ~/.x-bench/launch-token-8787)" http://127.0.0.1:8787/api/board/tasks/100
```

The page itself goes out with a Content-Security-Policy (`pagePolicy` in `server/staticUi.ts`), built and in dev. Scripts run only from the host's own files, plus the inline scripts of `index.html`, each allowed by its hash. The page connects only to its own host, and no other site may frame it. Agent, file and ticket text that slips past the Markdown, Mermaid and KaTeX sanitizers therefore cannot run script, read the token or call the API. In the window and the browser pane, links open only `http(s)` addresses (`route` in `desktop/host.js`, `paneUrl` in `desktop/browser/browserRules.js`), and the browser pane never opens the host's own page. A right-click on such a link in the window offers Open in External Browser, which hands it to the system's default browser, and Copy Link.

Board tokens and the ngrok authtoken are stored sealed (`server/secrets/secrets.ts`): AES-256-GCM under a key in `~/.x-bench/secret-key`, which the desktop main process wraps with Electron `safeStorage` (`desktop/secrets/secretKey.js`). Main sends the key to the host as its first `parentPort` message, and the host waits for it, then seals any plaintext secrets left in those files. `npm run dev` and X Bench Dev get no key: they keep their own secret files in `~/.x-bench/dev/` (`server/paths.ts`), in plaintext. When the installed app gets no key from the Keychain, it reads sealed secrets as signed out and refuses to save new ones.

Each route that reads a JSON body names a Zod schema in `Route.body`, and `route()` in `server/router.ts` types the handler's `body` from it. The schemas several groups share, such as `SessionId` and `Cwd`, live in `server/bodies.ts`. The MCP endpoint, recordings and ticket file uploads are `raw` routes that read their own bodies.

A route that acts on a session goes through `server/routeGuard.ts`: the session must be on the desk (or be a new chat's first message), and review routes refuse a chat whose folder is gone. The answers to a permission, a question and a plan also reach a chat off the desk while it is in the snapshot's `needsYou` list.

| Routes | Module |
| --- | --- |
| Event stream, sessions, new session, load, preview, leave, delete, relocate, surface, prompt, steer, queue, `/btw`, plan, permission, question, cancel, stopping a background task, mode, config, warm, mentions, skills, switching providers | `chat/routes.ts` |
| Sidebar: order, collapse, rename, pin, folders of chats, archive, remove a project | `sidebar/routes.ts` |
| Git status, diffs, revert, branches, checkout, worktrees, images, videos, files, pull request | `git/routes.ts` |
| The page's folder, browsing, opening a file, a draft's branches and checkout, new worktree | `folder/routes.ts` |
| Boards: `/api/board` (alias `/api/sak`), `/api/trello`, `/api/jira` | `board/routes.ts` |
| Starting or dismissing a suggested task | `board/suggestionRoutes.ts` |
| The agents' MCP endpoint `/api/mcp/<key>` | `mcp/routes.ts` |
| Browser pane controls and page thumbnails | `browser/routes.ts` |
| Terminal open and close | `terminal/routes.ts` |
| Devices, voice | `devices/routes.ts`, `voice/routes.ts` |
| Providers settings, remote access | `providers/routes.ts`, `remote/routes.ts` |
| Routines: create, change, delete, run | `routines/routes.ts`, checked in `routines/routineEdits.ts` |
| Queue runs: check a parent's sub-tickets, start a run, end it, start a failed ticket again | `queue/routes.ts` |
| App settings: keeping the Mac awake | `settings/routes.ts` |

### The snapshot and the event stream

`createApp` owns a store with the snapshot. `publish(partial)` merges a partial into it and writes it to every `/api/events` client: the whole snapshot when a page connects, then changed fields and per-chat edits (`?changes=2`). Older clients keep whole transcripts. The host caches presented items by identity. New clients receive the latest 100 items per chat, extending back up to 500 for running tools, and fetch older pages from `GET /api/transcript`. A page that accepts Brotli gets one compressor for the whole connection, so a streamed chunk costs about its own size. A running session publishes at most every 33 ms. Open sessions pass through `presentSession` (`server/present.ts`), which keeps the fields the page renders, puts each tool's facts on its row, and trims large tool inputs.

| Field | Content |
| --- | --- |
| `error` | An app or provider startup failure. |
| `providers` | Each provider's label, on or off, status, error, capabilities, modes and default mode. |
| `cwd`, `platform`, `surface` | The folder a new session starts in, the OS, the visible surface. |
| `open` | Presented sessions on the desk, each with its suggested tasks, its archive offer and a gone folder. |
| `projects`, `chats` | Sidebar rows: projects with their chats, and the chat surface's list. |
| `sessions` | Recent sessions in the current folder. |
| `working`, `attention`, `unread` | Sidebar marks. |
| `needsYou` | Every permission, question and plan a loaded chat waits on, the longest wait first, with the chat's title, folder and the request as its card draws it (`server/needs/needsYou.ts`). Chats off the desk and routine runs are in it. |
| `tickets` | Folders bound to a board, and the tickets linked to each session. |
| `usage`, `notices`, `composer` | Usage meters, service notices, every provider's models. |
| `terminals` | Each session's shells: name, whether a command runs, exit code. |
| `browser`, `deviceFocus` | The browser pane's tabs, and the device a launched app brought up. |
| `remote` | Each remote tunnel's switch, state and address. |
| `routines` | Every routine with its next run and newest runs, and which host runs the schedule. |
| `queues` | Every queue run: its parent ticket, finish mode, slots, sidebar folder, main chat, and each sub-ticket's state, chat and pull request. |
| `app` | Whether to keep the Mac awake, whether the plan tool is on, and whether this host runs in the app. |
| `reveal` | A session every page should open, from a click on a routine's notification. |

### Desk and surfaces

The window shows one surface at a time. `server/desk.ts` is the list of visible session ids. `server/surface.ts` parks the other surface's ids and puts them back on the next switch.

| Surface | Desk | Review dock | Sessions live in |
| --- | --- | --- | --- |
| `builder` (default) | Up to two panes. | Shown. | The project folder. |
| `chat` | One pane. | Hidden. | `~/.x-bench/chat`. |

Leaving a pane takes it off the desk; the turn keeps running and the session stays loaded. Opening a chat switches the pane at once and shows a skeleton, or for Grok its stored copy (`/api/preview`). `/api/load` puts the chat on the desk while `session/load` replays, marked `loading`: its history fills in, and its routes and composer wait until it has loaded. A failed load puts the desk back. Loads, new sessions and surface switches each `claim` the desk, and the last click wins: a load that a newer click overtook goes on off the desk.

Each Claude chat holds a Claude Code process of its own, so once a second the host closes idle chats (`server/chat/idleChats.ts`): any chat unseen for two hours, and past eight loaded per provider, chats unseen for half an hour, down to eight. It keeps chats on either surface's desk, and chats that run, wait on the person, or hold queued messages or a running background task. A closed chat loads again when it is opened.

### Sidebar

Sidebar rows are the sessions in `sessions.json`, joined with Grok's session summaries and the providers' live catalogs, and arranged by `~/.x-bench/sidebar.json` (`server/sidebar/sidebar.ts`). Chats group under their project home, in folders the person or an agent makes, with worktree chats under their checkout (`server/folder/projectHome.ts`). A chat started from a folder's menu sends that folder with `/api/session`, which files it there before the sidebar first lists it. Pinned chats lead, the rest follow by their last prompt. A new message takes an archived chat out of the archive. A once-a-second tick follows turns other Grok processes run, so they show as working and stream on screen when open (`openTurns` and `followTurn`, read from `bridge/grok/turns.ts` and `follow.ts`).

A chat whose folder no longer exists shows greyed. A removed worktree stays under its checkout (`server/folder/goneFolder.ts`). Opening it shows its transcript, refuses new prompts, review tabs and the terminal, and puts a card in the composer's place that calls `/api/relocate` to move it into a new worktree or another folder.

## The UI

```mermaid
flowchart LR
  subgraph shell [App.tsx]
    Sidebar["Sidebar<br/>projects, chats, marks"]
    subgraph work [Workspace]
      Bar["Top bar"]
      Desk["Desk: draft or 1-2 Transcript panes"]
      Panel["Terminal panel"]
    end
    Dock["Review dock<br/>Plan, Changes, Files, Terminal,<br/>Browser, Device, Unity"]
  end
  Board["ProjectBoard covers the desk"] -.-> Desk
  Routines["Routines page covers the desk"] -.-> Desk
  Needs["Needs you page covers the desk"] -.-> Desk
  Settings["Settings, CreateBoard overlays"] -.-> shell
```

`ui/main.tsx` mounts `App`, which holds its state in one hook per job. `useSnapshot` (`ui/useSnapshot.ts`) opens one `EventSource("/api/events?changes=2")`, applies chat edits and older pages through `ui/chat/openChanges.ts` and stores it through `shareEqual` (`ui/shareEqual.ts`), which reuses every unchanged object so memoised rows skip re-rendering. `Transcript` and `Composer` are memoised too, and `App` keeps the desk context and the panes' handlers stable, so a chunk re-renders only the pane it streams into, and leaves that pane's composer alone. `useCall` (`ui/useCall.ts`) sends every call through `apiFetch` with the launch token (`ui/launchToken.ts`) and keeps the banner's error. `useLayout` (`ui/useLayout.ts`) holds the widths, what shows and the drags that resize them, `useDraftSession` (`ui/chat/useDraftSession.ts`) a new session from its draft until the host lists it, and `useDock` (`ui/dock/useDock.ts`) the ways into the focused chat's dock. `useDeskActions` (`ui/useDeskActions.ts`) moves between pages and chats. `App` composes the regions: `WorkspaceBar.tsx`, `sidebar/SidebarColumn.tsx`, `chat/DeskPanes.tsx`, `board/BoardPage.tsx` and `dock/DockSlot.tsx`. The panes on the desk read that call, the snapshot's notices, tickets and projects, and the desk's actions from `DeskContext` (`ui/deskContext.ts`). The page opens two WebSockets: the terminal stream and the device stream.

What covers the desk lives in one view (`ui/navigation.ts`): the desk itself, a folder's board, Routines or Needs you, with Settings as an overlay. The address mirrors it, so a reload or Back lands on the same page.

A new session starts as a client-only draft. Sending it posts `/api/session`, then `/api/prompt`, after `/api/folder/worktree` when the worktree box is ticked. A draft left while it sends opens in the background. Layout, preferences and each chat's dock live in `localStorage` under `x-bench-*` keys.

Colours are variables in `ui/styles.css`, one set per theme and appearance, picked by `data-colors` (Studio or Classic) and `data-theme` (light or dark) on `<html>`. A choice stored in one window applies in the others through the `storage` event (`ui/useTheme.ts`).

| Piece | What it draws |
| --- | --- |
| `sidebar/Sidebar.tsx` | The sidebar's regions, title search, and the one menu open at a time (`sidebar/sidebarList.ts`), which closes once its row leaves the pages a project shows (`sidebar/projectRows.ts`). `ChatScopeSwitch.tsx` floats over the list's bottom edge and narrows the Builder's list to ticket chats and the chats open on the desk (`chatScope.ts`). `ProjectSection.tsx` draws a project and its drag to reorder (`useProjectDrag.ts`), `FolderGroup.tsx` a folder of chats, and for a queue run's folder its progress, the Main tag and the tickets still queued, and `ChatRow.tsx` a chat with its marks and menu. |
| `chat/Transcript.tsx` | One pane: header, messages, queue, composer, `/btw` window. |
| `chat/messages/MessageList.tsx` | The transcript, tool rows, page and app cards, and at its end the agent's waiting permission, question or plan as a card. Once answered, a receipt line takes the card's place. What was said on a voice call shows the same way, as lines with a wave icon. Both live in the page (`chat/messages/receipts.ts`). |
| `chat/composer/Composer.tsx` | The message box, attachments, mentions, slash commands, voice, model and mode menus. |
| `chat/markdown/MarkdownView.tsx` | Replies, plans and Markdown files, with Mermaid and KaTeX. |
| `dock/Dock.tsx` | The review dock and its icon rail, with one pane or two (`dock/dockPanes.ts`). Each chat remembers its own dock (`dock/dockMemory.ts`), a store the page reads through `useDockPlace`. |
| `git/`, `folder/`, `terminal/`, `browser/`, `devices/`, `unity/` | The dock's tabs. |
| `board/ProjectBoard.tsx`, `board/TicketDetail.tsx` | A folder's board and an open ticket. |
| `routines/Routines.tsx`, `routines/RoutineEditor.tsx` | The Routines page and the routine editor. |
| `needs/NeedsYou.tsx` | The Needs you page: one row per request in `needsYou`, which opens to the chat's own permission, question or plan card and to Open chat. The sidebar's Needs you row counts them. |
| `updater/UpdateCard.tsx` | Checking for and installing an update, from the settings gear in the sidebar's footer, and the waiting version that puts a dot on the gear. |
| `about/About.tsx` | The About window, from the info button at the rail's foot. |
| `licenses/LicensesPage.tsx` | Open Source Licenses at `/licenses`, from About. `licenses/licenses.ts` writes its list to `licenses.json` when Vite builds the page: the production packages electron-builder ships, the packages whose code ends up in the UI and host bundles, Electron, and vendored code. The dev server builds the page in memory for it. The desktop app opens it in its own window (`desktop/licenses/licensesWindow.js`). |
| `settings/Settings.tsx` | General, providers, voice, boards, devices and remote access. |
| `voice/VoiceMode.tsx` | The voice call's orb over the composer: listening, the assistant's answers read aloud, and the words it passes on to the agent. |
| `phone/` | Edge-drag panels, the keyboard viewport, and the tap that closes a menu sheet on a phone. |

## Features and how they connect

Every feature hangs off a chat. The review dock shows what the chat's folder looks like; the agent reaches features through MCP tools; the board links tickets to chats.

```mermaid
flowchart TB
  Chat(("Chat"))
  subgraph dock [Review dock: reads the chat's folder]
    Git["Changes, Revert, PR"]
    Files["Files"]
    Term["Terminal"]
  end
  subgraph tools [MCP server x_bench]
    Plan["update_plan"]
    Suggest["suggest_task"]
    Offer["offer_archive"]
    ChatId["chat_id"]
    BoardTools["board_*"]
    Browser["browser_*"]
    Sim["simulator_*"]
    PR["pr_status"]
    Folders["chat folders"]
    Send["send_to_chat"]
    Routines["routine_*"]
    Queues["queue_*"]
  end
  Agent["Agent"] --> tools
  Chat --- Agent
  Chat --- dock
  Browser --> Pane["Browser pane<br/>(desktop app)"]
  Sim --> Devices["Simulators and emulators"]
  Devices --> DeviceTab["Device tab"]
  Pane --> BrowserTab["Browser tab"]
  Browser & Sim -->|"ask first"| Card["Permission card in the chat"]
  Suggest --> Cards["Task cards under the chat"]
  Offer --> ArchiveRow["Archive row in the shelf"]
  Cards -->|"start"| WT["Worktree"] --> NewChat(("New chat"))
  ChatId --> Links["Ticket links"]
  Board["Project board"] -->|"start a chat on a card"| NewChat
  Links --- Board
  PR --> Git
  Voice["Voice"] --> Composer["Composer"] --> Chat
```

### Review dock

The dock belongs to the focused builder pane. Its work runs in the host (`server/git/localGit.ts`, `server/folder/localFiles.ts`) and starts no agent. Each git spawn blocks the host's event loop, so a read finds the repository with one `rev-parse` before any other git runs, and identical reads of one folder that run at the same moment share one git process.

- **Changes** diffs the session folder against HEAD (Uncommitted) or against where the branch left main (Branch), with image and video diffs. A chat opens on Branch when the person picked it or nothing is uncommitted, otherwise on Uncommitted. On main or master it stays on Uncommitted unless Branch was picked.
- **Revert** (`server/git/revert.ts`) restores the uncommitted files the tab listed, removes the new ones among them, and is refused while a turn runs or a merge is unresolved. A file changed after the list was read stays as it is.
- **Plan** shows a plan waiting for approval and the session's step list.
- **Files** is a tree of the session folder with a preview. A Markdown file switches between source and a rendered preview, here and in Changes.
- **Terminal**, **Browser**, **Device** and **Unity** are below.

The rail stays outside the dock, at the window's right edge, so it shows while the dock is closed: `App.tsx` renders its slot and the dock portals the rail into it. The slot holds About (`about/About.tsx`) at the rail's foot. In Builder the slot stays up without a chat, with the tabs greyed out. A board, the Routines page or the Needs you page takes the rail's place. Menus hide the native Browser and Unity views wherever they overlap them. Before the Browser view steps aside, the page lays a capture of it (`browser:freeze`) in the slot, so the menu draws over a still of the page. On a phone the rail is a row of tabs on top of the full-screen dock, which shows one pane and keeps a saved split for a wider screen. A rail icon dragged onto an edge of the dock opens its surface in a second pane there. Dropped on a pane, it replaces that pane, and a pane's head dropped on the rail closes it.

The shelf over the composer shows the branch and the pull request. Its branch menu runs `git checkout <ref> --`, so a name is never read as a path, and is refused while a turn runs in the same checkout. `server/git/pullRequest.ts` runs `gh pr view`, also for a branch whose upstream has another name, and boils it down to one status (merged, conflict, failing, running, ready and others). When `gh` is missing, signed out or finds no GitHub remote, it runs `glab mr view` with glab's own login and reads the merge request as merged, closed, draft, ready or blocked. Either way the result is served to the shelf through `/api/git/pr` and to the agent through `pr_status`.

### Worktrees

Sending a draft with the worktree box ticked adds a git worktree on a new branch named after the message (`server/git/worktree.ts`) in `~/.x-bench/worktrees/`, and the session starts there. Suggested tasks and board threads use the same code. A worktree without its own board binding uses its checkout's. The board response names the bound folder, and a new chat from the board starts there.

A chat also follows its agent into a worktree the agent enters itself. The provider calls `setSessionCwd` with the session's new folder, which moves the chat's branch, Changes pane, terminal, files and sidebar place there, and the next `session/load` opens the session in that folder. Grok reports the move in `_x.ai/sessions/changed`. For Claude, `bridge/claude/provider.ts` reads the folder from the result of EnterWorktree and ExitWorktree.

Deleting or archiving the only chat in such a worktree offers to remove the worktree too, with `git worktree remove`, which keeps the branch and deletes ignored files such as `.env`. Before it touches the chat, `/api/delete` or `/api/archive` reads the worktree's modified, staged and untracked files (`worktreeChanges`), and answers an error when git cannot read them. When there are any, it answers with them and changes nothing, and `ui/git/WorktreeDiscard.tsx` lists them as the Changes pane does: the person keeps the worktree, or discards the changes, which sends `discard` and removes it with `--force`.

A delete cannot be undone in the app: it removes the agent's copy of the chat (Grok's session folder, Claude's transcript; Codex moves it to its archive), its row in `sidebar.json` and its links in `tickets.json`, and the chat does not open again. Archive keeps all of it. The work survives a mistaken delete: the folder is left alone, a removed worktree comes back with `git worktree add <path> <branch>` with its commits, and the ticket stays on the board for a new chat to link.

### Terminal

`server/terminal/terminal.ts` runs one node-pty shell per tab: the login shell in the session's folder, without the host's own variables. Each shell also writes into a headless xterm that keeps its screen and scrollback, so a page that attaches gets the current screen first, then live output over `/api/terminal/stream`. Shells live in the host's memory: they keep running while the chat is off the desk and end with their tab, the chat or the host. The page draws them with xterm.js, in the dock or in a panel under the desk.

### Project boards

A folder can be bound to one board: a SAK project, a Trello board or a Jira board. The page and its messages call SAK "Local", or "the local board" in a sentence, and name SAK only in its Settings card. The code, routes, files and agent rules use `sak`. Every source implements `BoardAdapter` (`server/board/boardAdapter.ts`) and returns the same payload, with capability flags that tell the page what to leave out. Each source's folder holds its adapter and a `*Source.ts` with its binding parser and agent rules, registered by provider id in `board/sources.ts`. Its setup routes live under `/api/<provider>/`: `status`, `connection` and its board list.

```mermaid
flowchart LR
  Page["ProjectBoard, TicketDetail"] --> R["/api/board/* (alias /api/sak/*)"]
  R --> Sak["handleBoard (board/board.ts)"]
  Agent["Agent with board rules"] -->|"board_* tools (board/boardTools.ts)"| Sak
  Sak -->|"folder binding or id shape"| SA["sakAdapter"] --> SAK["SAK on 127.0.0.1:4345"]
  Sak --> TA["trelloAdapter"] --> Trello["api.trello.com"]
  Sak --> JA["jiraAdapter"] --> Jira["Jira Cloud"]
  Sak --> Links["ticketLinks: tickets.json"]
```

A folder route uses the folder's binding. A task route picks the adapter by the id's shape (`board/ticketId.ts`): a number is SAK's, 24 hex characters are Trello's, a key like `APP-12` is Jira's. The host starts `sak serve` itself when SAK is enabled and nothing answers (`board/sak/sakServe.ts`), with the website named in `sak.json`, or else a checkout's. A SAK without its website answers its pages with a 404, and the board then leaves out the links to them. Turning SAK on with no token first mints one into `~/.x-bench/sak.db`.

The board page draws a folder's board at once and loads it again behind it (`ui/board/useBoardLoad.ts`). It starts from the board `ui/board/boardCache.ts` kept from the last load and sends that board's activity stamp, so a source with `conditionalFetch` answers `unchanged` when nothing changed. With nothing kept since launch, it draws the host's saved copy (`/api/board/board?saved=1`), which carries no stamp, so the load after it is a full one. The host writes that copy for a board that is not local at each full load without a search, to `~/.x-bench/board-cache/` (`board/savedBoards.ts`), one file per bound folder, and removes it when the folder loses its board. A load that fails with a board on screen keeps the board, and the banner says why. The reload button in the board's bar loads the whole board without the stamp, and its tooltip tells when a load last answered. A Jira load reads the board, its configuration and its newest change in parallel, then the issue pages after the first in parallel.

Capabilities cover notes, labels, label colors, label deletes, labels without a ticket, ticket deletes, column colors, types, assignees, due dates, priority, sub-tasks, checklists, relations, comments and wiki markup. The relations capability lists the kinds a board takes, and the route refuses the others. SAK tickets relate as parent, blocks, follows, relates or duplicates. Jira writes parent through the issue's parent field and blocks, relates and duplicates as the site's Blocks, Relates and Duplicate link types, found by name; it has no follows. A Jira issue's sub-tasks also list its other children, such as an Epic's tasks, from a search for `parent = <key>`, because Jira's subtasks field holds only Sub-Task issues. Trello refuses relations. Each linked ticket the detail shows carries the kind that removes it, and the detail's Linked tickets section (`ui/board/Relations.tsx`) adds and removes relations. A ticket picks its labels from the board's (`ui/board/LabelPicker.tsx`), also while it is added, and the Labels sheet (`ui/board/LabelSheet.tsx`) adds a label, onto the open ticket when it was opened from one, and deletes one. SAK sets a label's color only when it creates the label. Jira keeps a label only on its issues, so its sheet adds one only from a ticket.

Board settings sit on top of what a source sends, per bound folder, in `~/.x-bench/board-settings.json` (`board/boardSettings.ts`, kept by `board/boardSettingsFile.ts`): each column's order, hidden, collapsed and color, and the column each automatic move goes to (new ticket, work starts, pull request, merge). A move without a picked column goes to the first column with one of the names it looks for, such as In Progress or Done. The board load answers them as `settings`, `PUT` and `DELETE /api/board/settings` change them, and a change updates the rules of the folder's open chats. The page applies them in `arrangedBoard` (`ui/board/boardData.ts`) and edits them in a pane that takes the open ticket's dock (`ui/board/BoardSettings.tsx`) and from a column's header, which collapses the column into a strip. A source with `columnColors` paints its own lists, and on the others the color stays in the settings. The rules name a column only when the person picked it in the settings or its name is one a move looks for, and a ticket created without a column goes to the one picked for new tickets.

The board shows as columns or as a list (`ui/board/BoardList.tsx`): one two-line row per ticket, last changed first, each sub-task under its parent from any column. The list draws the board the page already loaded, with the same filters, and leaves out what a ticket lacks. A switch in the board's bar picks the view, kept per folder in the page's `localStorage`.

Every source reads and adds comments at `/api/board/tasks/<id>/comments`, straight from the board with nothing cached, and a ticket read carries them too. Every source keeps files on a ticket at `/api/board/tasks/<id>/files`, with Trello's and Jira's attachments mapped onto SAK's file shape. An upload is the file's bytes as `application/octet-stream` with `?name=`, up to 100 MiB, held in memory on its way to the source. A read passes its `Range` on, and the host serves the bytes from its own origin with `nosniff` and `Content-Security-Policy: sandbox`, so a file opened there runs no script. The ticket detail draws its description, note and comments as Markdown. On a board with `wikiMarkup`, the page first turns the text's wiki markup into Markdown (`ui/board/wikiMarkup.ts`), and the edit field keeps the text as the source wrote it. An embed of a file's own url, and on a board with `wikiMarkup` an embed by the file's name (`!shot.png!`), loads from that route (`ui/board/ticketEmbeds.ts`). The ticket's file list tells a clip from a picture, and a clip's route ends in a video extension the route ignores, so it plays in the video player.

Boards and chats meet in six places:

- **Board rules** (`board/boardRules.ts`, each source's own in its `*Source.ts`) go into every new builder session in a bound folder and tell the agent to work the board with the board tools, naming each tool and the column each automatic move goes to. When a folder gets a board, its open chats get the rules through `updateRules` in `bridge/acp.ts`: every harness keeps a session's system prompt from its start, so the rules go with the chat's next plain prompt that starts a turn (a slash command goes unchanged), inside `<x-bench-board-rules>`, which the transcript, the queue and the title leave out. They wait through closing the chat, come back when a prompt fails, and go when the folder loses its board before they are sent.
- **Board tools** (`board/boardTools.ts`): the `x_bench` MCP server offers `board_read`, `board_read_ticket`, `board_create_ticket`, `board_edit_ticket`, `board_move_ticket`, `board_comment`, `board_relate`, `board_attach_file`, `board_files`, `board_read_file`, `board_delete_file`, `board_link_chat` and `board_start_ticket`. Each tool hands `handleBoard` the request the page would send, with the calling chat's folder and id, so the folder's binding, every source's adapter and the board settings apply as they do for the page, and the agent holds no launch token. `board_attach_file` reads a path on this machine and `board_delete_file` removes a file for good, so those two ask in the harness's own permission card. `board_read_file` saves the file under the name the board keeps into a new folder in the system's temporary folder and answers its path. `board_start_ticket` starts a ticket in a new chat the way the board's start sheet does: it reads the ticket's brief, has the host make a git worktree from the calling chat's folder in its checkout unless `worktree` is false, and posts `/api/board/threads` with that folder and the calling chat's provider. It asks in the app's permission card (`chat/prompts.ts`) with the whole prompt, unless the calling chat's mode is Auto or Always approve. A new chat that starts in Always approve asks from every other mode.
- **Links**: an agent links its chat with `board_link_chat`, and the page posts `/api/board/links`. Links live in `~/.x-bench/tickets.json` and show as ticket chips in the chat and chats on the ticket. A board load also keeps each linked ticket's column color with its link, the source's own or else the one the board settings keep, so the sidebar colors a chat's bar without loading a board. A link made or a ticket changed between loads takes its color at once: from the board settings, or for a source with its own colors from the columns of the folder's last full load, which the host keeps in memory. Chips and ticket links in a chat read the colors from the board `ui/board/boardCache.ts` keeps.
- **Done tickets**: a link whose ticket moves from Review to Done gets `cleanup` in `tickets.json`. Once every ticket of the chat is done and its turn has ended, `ui/board/TicketDone.tsx` offers in the composer shelf, below the pull request row, to archive the chat with the worktree it has to itself. Archiving the chat clears `cleanup` in `/api/archive`, and the × clears it through `DELETE /api/board/links/cleanup`. An agent raises the same row with `offer_archive` (`server/board/archiveOffer.ts`) once its work is finished, which a chat with no ticket needs: the offer is a session id in `~/.x-bench/archive-offers.json`, the row waits until every ticket of the chat is done, and `/api/archive`, the × through `/api/archive/keep` and a delete clear it.
- **Board offer**: once the first turn in the first chat of a project without a board has ended, `ui/board/BoardOffer.tsx` shows a card at the end of the chat that opens Create board. Either answer hides it for that project in `localStorage`.
- **Threads**: `/api/board/threads` starts a chat for a card in the background, optionally in a worktree named after the ticket, and links it.
- **Ticket links in text**: Markdown draws a link to a board ticket (`localBoardTarget`) as `ui/board/TicketLink.tsx`. Agents write the short form `[#<id>](?task=<id>)`, which a reply resolves against its chat's folder (`chatBoardHref`). A ticket link shows a ring in the color of the ticket's column, and the ticket on hover. `ui/board/boardCache.ts` loads each folder's board once for every link to it, reads a ticket the load leaves out on its own, and loads again after a board write in the snapshot's `tickets.changes` or when the window gets focus.

Every string in a board API reply, and the board text in the board rules and a thread's brief, is stripped of hidden characters (`board/boardText.ts`). In the desktop app, a board can also open signed in on its own site in a separate browser partition (`ui/board/BoardSite.tsx`).

### Agent tools (MCP)

The host serves one MCP server, `x_bench`, over Streamable HTTP at `/api/mcp/<key>` (`server/mcp/mcp.ts`). Each `session/new` and `session/load` gets a fresh key that names its session, so every tool call knows its chat. Tool groups plug in their tools and a line for the system prompt: `update_plan` (`server/chat/planTool.ts`), task suggestions, `offer_archive`, `chat_id`, the board (`server/board/boardTools.ts`), the browser, the simulators, `pr_status`, chat folders (`server/sidebar/folderTools.ts`), `send_to_chat` (`server/chat/sendToChat.ts`), routines (`server/routines/routineTools.ts`) and queue runs (`server/queue/queueTools.ts`). Chats on the chat surface show no review dock and have no board, so their keys offer neither the browser, the simulator, the board tools nor `offer_archive`, and their prompt leaves out those lines. A chat gets `update_plan` when `planTool` in `~/.x-bench/settings.json` is on as the chat opens (Settings › General › Chats), which it is by default. It keeps the session's step list in the host (`setPlan` on the ACP client), the same state an ACP `plan` update fills, so the composer shelf and the Plan tab show it and the transcript leaves out its rows. A subagent's call changes nothing, since the plan belongs to the main agent; its tool carries `_meta["anthropic/alwaysLoad"]` so Claude Code lists it upfront instead of behind tool search. While the setting is off, Claude Code starts with its own task tools turned on.

`send_to_chat` reaches a chat of the caller's sidebar project the way the queue runner tells its main chat, through the composer's own path (`server/chat/promptSender.ts`): it refuses a chat whose folder is gone or whose provider is off, holds the message while the chat switches providers, opens the chat when it is closed, prompts it when idle, and queues the message behind a running turn. The text goes inside `<x-bench-chat-message chat="…" title="…">` naming the sending chat, which the tool's system-prompt line tells agents to read as another agent's words, and which the page draws as a "From chat" chip above the bubble (`ui/chat/messages/reminders.ts`).

```mermaid
sequenceDiagram
  participant A as Agent
  participant M as MCP endpoint
  participant P as chat/prompts.ts
  participant U as Page
  participant F as Browser or device
  A->>M: browser_click
  alt mode is Auto or Always approve
    M->>F: act
  else other modes
    M->>P: ask
    P->>U: permission card in the chat
    U->>P: /api/permission
    P->>M: allowed
    M->>F: act
  end
  F-->>A: result, with fresh screen refs
```

"Always allow" covers one site or one device for the session. Routine changes ask the same way, with no "Always allow", and a create or change of a routine whose runs start in Always approve asks in every mode. Stopping the turn denies a waiting card.

**Suggested tasks.** `suggest_task(title, summary, prompt)` saves a follow-up in `~/.x-bench/suggestions.json`, and `ui/board/TaskCards.tsx` stacks it under the chat. Starting a card (`server/board/taskStart.ts`) opens a new chat in the background, in a new worktree from the latest main, on a `task/<slug>` branch in the project folder, or in the folder as it is. `startChat` (`server/chat/chatStart.ts`) readies the folder, creates and names the session, and sends the prompt, for these chats and for routine runs. A card can also become a ticket, or be dismissed.

### Browser pane

The desktop app has a browser the person and the agent share. `desktop/browser/browser.js` keeps each tab as a `WebContentsView` in its own partition, so pages share no cookies with the app. Each tab belongs to one chat. The page reports where the Browser tab's slot is through the preload, and the focused chat's current tab draws there.

```mermaid
flowchart LR
  Tools["browserTools.ts"] --> Link["browser.ts<br/>(host)"]
  Link <-->|"WebSocket /api/browser/link"| App["desktop/browser/browser.js"]
  App --> Views["WebContentsViews,<br/>Chrome DevTools commands"]
  PageUI["Browser tab"] -->|"preload: slot and chat"| App
  App -->|"tabs"| Link -->|"snapshot.browser"| PageUI
```

The tools navigate, read and find on the page, click, type, scroll, take screenshots, read the console and network (with secrets hidden), run JavaScript and set the viewport. A page opened in a new tab saves a thumbnail and shows as a card in the transcript. The pane's partition refuses every request to the host, because the page carries the launch token. Without the desktop app, the Browser tab opens addresses in a new window.

### Devices

```mermaid
flowchart LR
  Tab["Device tab"] -->|"frames, touches,<br/>WS /api/devices/stream"| Sim["simulator.ts"]
  Tools["simulatorTools.ts"] --> Sim
  Sim --> IosD["ios/iosDriver.ts"]
  Sim --> AndroidD["android/androidDriver.ts"]
  IosD --> simctl["xcrun simctl"]
  IosD --> iOS["xbench-sim helper<br/>(FBSimulatorControl)"]
  AndroidD --> adb["adb, scrcpy,<br/>xbench-android"]
  AndroidD --> Emu["Emulator gRPC +<br/>xbench-encode"]
```

`server/devices/devices.ts` keeps the Device tab's list of running devices and the device a launch brings up. Everything else goes through `simulator.ts`, which checks that a device runs and hands it to its platform's `PlatformDriver`. Positions are in points on iOS and dp on Android, and each driver scales them to pixels. The iOS driver uses simctl and `xbench-sim` (`desktop/devices/sim-helper`), a Swift helper per booted simulator, for input, the accessibility tree and the stream. The Android driver uses adb, scrcpy's server for input and the stream (X Bench ships it in `desktop/devices/android-helper/scrcpy`), the emulator's gRPC endpoint for an emulator's stream, and `xbench-android`, a small helper pushed to the device for screenshots and the UI tree. The Device tab streams H.264 over `/api/devices/stream`, decoded with WebCodecs, fanned out to every viewer by `videoFanout.ts`, and sends touches and keys back over the same socket. Its device menu starts devices through `/api/devices/boot` and closes them through `/api/devices/shutdown`, which runs `simctl shutdown` or `adb emu kill` and answers once the device has gone.

In the desktop app a device can move into a window of its own, one window per device. The main process (`desktop/devices/deviceWindows.js`) opens the page at `/device?id=<id>`, which draws the same `DeviceView` for that device alone, and tells the app's page which devices have a window. The Device tab leaves a detached device's stream to its window and offers Show window and Bring back. Closing the window returns the device to the tab, and the simulator or emulator keeps running.

The `simulator_*` tools list and boot devices, build with xcodebuild in the background, install, launch, read the screen's tree with refs, tap, swipe, type and press. Acting tools answer with the screen's controls and fresh refs, so the agent rarely needs a screenshot. `simulator_steps` runs a whole flow in one call. A launch focuses the Device tab for that chat through `snapshot.deviceFocus`.

### Unity view

The desktop app's Unity tab shows a running Unity Editor's Game view, without the host. X Bench's Unity package (`desktop/unity/package`) publishes the Game view over Syphon and takes touches. A native addon (`desktop/unity/unity-view`) draws each frame into a Metal layer over the page, placed where the tab's slot is. The page sends clicks and keys through the preload, and the main process forwards them to the Editor's Pipeline server for the chat's project (`desktop/unity/unityView.js`).

### Voice

The composer records a WAV and posts it to `/api/transcribe`. `server/voice/voice.ts` transcribes it locally with sherpa-onnx and the Parakeet Ultra model, in `~/.x-bench/models/`. The model downloads only when the user agrees in `ui/voice/SpeechModel.tsx`: `POST /api/voice/download` returns at once, the page polls `GET /api/voice` for the state (missing, downloading, unpacking, loading, ready or error), and the archive unpacks into a `.partial` folder that moves into place only once its weights are complete. The previous model's folder (Parakeet TDT 0.6B v3) is deleted once the new one is in place. While a take records, `server/voice/quietVolume.ts` turns the Mac's output volume down.

**Voice call.** `ui/voice/voiceMode.ts` holds whether a call is on for the window, and `ui/voice/VoiceMode.tsx` runs it in the active pane. Each take (`ui/voice/callTake.ts`, with end of speech from `ui/voice/endpoint.ts`) is transcribed through `/api/transcribe` and goes to `POST /api/voice/call` with the call's lines so far. The host asks the chat's agent a side question (`server/voice/call.ts`), with `fast` unless Settings → Voice picks the chat's own model, and parses the answer into what to say and whether to send the person's words now, later or not at all. A fast side question runs on the agent's small model: Claude keeps one warm `claude -p --model haiku` per chat with no tools and nothing saved (`bridge/claude/sideChat.ts`, `bridge/claude/sideChats.ts`), which reads a text summary of the chat; Codex switches its side question's fork to GPT-6 Luna at low effort; Grok has no smaller model and answers on the chat's. Only what the person said can send anything, and what goes on is always their transcribed words. The page passes it on by itself, leaving the composer's draft alone, as a prompt, a steer or a queued message with `voice: true`; `/api/prompt` and `/api/steer` give the call note to that one message (`MessageOptions.note`), which `bridge/acp.ts` and each provider's steer put ahead of it in an `<x-bench-voice-call>` tag that replays, the queue and titles leave out. When a turn ends the assistant is asked again and tells the person what the agent did, once they are not talking; a waiting permission, plan or question is announced with a fixed line. A call starts only once the speech model is on the Mac. Mute turns off only the microphone; the assistant still answers and speaks. It holds in every chat until the call ends. In a chat whose folder is gone the call waits, since the composer with its controls is not there. While the assistant speaks the microphone keeps recording (`ui/voice/callMicrophone.ts`): when it hears the person, the voice turns down, and once Parakeet finds words in the recording that the assistant is not saying itself (`ui/voice/wordCheck.ts`), the voice stops and the recording goes on as the person's message. While the person talks, the same check writes down the take's last eight seconds, and the composer's line shows their end. A call pauses Music and Spotify through AppleScript and plays them again when it ends (`server/voice/callPlayers.ts`). `ui/voice/callSpeaker.ts` says the lines with `/api/speak/stream`: `server/voice/speech.ts` makes one clip at a time with Kokoro in the host (sherpa-onnx) and streams it as PCM, and Settings → Voice downloads Kokoro. The page plays each clip's pieces through one AudioWorklet (`ui/voice/speech-worklet.js`) in a context at the clip's 24 kHz, so pieces join without clicks.

### Remote access

```mermaid
flowchart LR
  Phone["Phone browser"] --> N["ngrok tunnel"]
  Phone --> L["Local network TLS<br/>port + 1000"]
  N --> LN["Own loopback listener"]
  L --> LL["Own loopback listener"]
  LN & LL --> Check{"Paired device cookie?"}
  Check -->|"no"| Pair["Pair page"]
  Check -->|"yes"| Rewrite["Rewrite as a local request<br/>+ x-bench-remote: 1"]
  Rewrite --> Host["Same guard and routes"]
```

`server/remote/remote.ts` runs two tunnels that switch on independently: ngrok (`remoteTunnel.ts`) and a TLS listener on the local network (`localTunnel.ts`), whose certificate comes from a CA made once in `~/.x-bench/remote-ca`. Paired devices are hashes in `~/.x-bench/remote-devices.json`, read on every check, so a device removed in one X Bench process is refused by all. Remote pages get the built page without the launch token. The terminal, devices, browser controls, MCP, remote settings, the board's signed-in tab, and the routes that open a dialog or Finder on the Mac are refused, and so is every WebSocket. The page hides what remote pages cannot use (`remotePage` in `ui/launchToken.ts`).

### Routines

A routine is a prompt X Bench sends on a schedule, each run in a new chat off the desk: in a new worktree from the latest main on a `routine/<name>-<date>` branch, or in the folder as it is. Routines run while a host is open, and runs stay out of the sidebar.

```mermaid
flowchart LR
  Page["Routines page"] -->|"/api/routines"| Edits["routineEdits.ts:<br/>checks"]
  Agent["routine_* tools"] --> Edits
  Edits --> Store["routines.json"]
  Tick["Every 30 s (index.ts)"] --> Lock{"Holds routines.lock?"}
  Lock -->|"yes"| Sched["routineScheduler.ts:<br/>due slots, at most 3 running"]
  Sched --> Start["startChat"] --> Run(("Run chat"))
  Sched --> Runs["routine-runs.json"]
  Sched -->|"notify over the parent port"| Main["Desktop app"]
```

`routines/routineSchedule.ts` is the schedule math the page shares: manual, every N hours, days at a time, or once, in local time. One host at a time holds `~/.x-bench/routines.lock` (`routines/routineLock.ts`) and runs due slots. A missed slot from the last 7 days runs once as a catch-up, and a slot whose last run still works or waits is skipped. The scheduler follows each run to its end, records the outcome, notifies, and closes a finished run once it is on neither surface. Once an hour it removes the worktree of each run that ended a day ago with `git worktree remove`, which keeps the branch and refuses modified or untracked files, and skips a run whose chat works, waits or is open. The run records that its worktree went, or git's reason it stays. A gone folder or three failed starts in a row pause the routine. X Bench Dev hosts start with `X_BENCH_ROUTINES=off` unless started with `--routines`.

Keeping the Mac awake is a setting in `~/.x-bench/settings.json`. Every app host sends `keep-awake` over the parent port, and `desktop/main.js` holds a `powerSaveBlocker` while it is on.

### Queue runs

A queue run works through a parent ticket's sub-tickets: one chat per sub-ticket, each in a worktree of its own, started once every ticket it is blocked by or follows is finished. Run sub-tickets in a ticket's detail opens the start sheet (`ui/queue/QueueSheet.tsx`), which shows the order, picks the finish mode, the slots and the run's model and effort, and names every prerequisite outside the parent as queued in another run or not queued. A cycle among the sub-tickets refuses the start. Each row of the sheet picks a model and effort of its own for the main chat or one sub-ticket, and a sub-ticket's edit button opens the board's new-chat sheet (`ui/board/ThreadSheet.tsx`) on a sub-ticket's brief, to edit the prompt its chat starts with. The run keeps what differs from the run's model and the ticket's brief with the ticket.

```mermaid
flowchart LR
  Sheet["Start sheet"] -->|"/api/queues"| Runner["queueRunner.ts"]
  Tick["Every 30 s (index.ts)"] --> Runner
  Turns["A chat's turn ends or waits"] --> Runner
  Runner -->|"reads tickets, starts threads"| Board["/api/board/*"]
  Runner -->|"worktree per sub-ticket"| Git["git worktree"]
  Runner -->|"gh pr view"| PR["pullRequest.ts"]
  Runner --> Store["queues.json"]
  Runner -->|"finished, waits on the person"| Main(("Main chat"))
  Main -->|"queue_read, queue_chat_result"| Runner
```

The run starts a **main chat** in the board's folder, linked to the parent ticket, and files it with every sub-ticket's chat in one sidebar folder named after the parent. Each chat is a board thread (`/api/board/threads`) whose prompt is the ticket's brief as it reads when the chat starts, or the prompt the sheet edited, and the main chat's is the list of sub-tickets. The run's own lines go into each chat's system prompt after the board rules, at its start, at every load and when it moves to another provider (`rulesOf`): for the main chat what it is and which tools it has, and for a sub-ticket's chat to open a pull request, against the branch it stacks on. `queue/queuePlan.ts` holds the rules: a queued ticket starts when none of its needs is open, in the order of the board, while fewer chats work than the run has slots. A chat that works on after its ticket finished still counts, and a chat that waits on the person counts as not working, so its slot goes to the next ticket and only the tickets that wait on it stay queued. A start that fails marks its ticket, which the folder offers to start again. End run in the folder's menu forgets the run and leaves its chats, removing the folder ends the run too, and a run whose tickets are all finished gives way to a new run of the same parent.

| Finish mode | A sub-ticket is finished | The next chat's worktree starts from |
| --- | --- | --- |
| Merged | once its pull request is merged | the latest main |
| PR open | once its pull request is open and no draft, whatever its checks say | the branch of the last ticket it waits on, as stacked pull requests |

A ticket the board holds as done is finished in both modes, which is also how a prerequisite outside the parent finishes. The runner reads each started chat's pull request when its turn ends and on every tick, and the board once per tick.

| Board | Relations that order a queue |
| --- | --- |
| SAK | blocks, follows, parent |
| Jira | Blocks links, parent and sub-tasks; other link types are left out |
| No relations among the sub-tickets | they start in the order of the board |

The main chat is where the person asks about the run. The runner tells it when a sub-ticket finishes, waits on the person, ends a turn without a finished pull request, or fails to start. Each of these messages goes inside `<x-bench-queue-event kind="…">`, which the page draws as an event line in place of a message bubble (`ui/chat/messages/reminders.ts`), with the whole text on hover. `queue_read` answers the queue, and `queue_chat_result` a sub-ticket chat's last reply, which the runner keeps as each turn ends.

`queues.json` names the host that runs each queue by pid and port. The queue stops with that host. A host that starts on the same port takes it over at its first tick, and so does a host that runs the routine schedule once the first one is gone. It tells each chat whose turn ran at the quit to go on.

## Desktop app

```mermaid
flowchart TB
  Main["Main process<br/>desktop/main.js"] -->|"utilityProcess.fork"| Host["Host<br/>server/index.ts or dist/host"]
  Host -.->|"listening, process groups"| Main
  Host <-->|"adapter stdio"| Main
  Main -->|"utilityProcess.fork"| Adapters["Claude and Codex adapters<br/>desktop/adapters/adapterProcess.js"]
  Main --> Window["BaseWindow"]
  Window --> PageView["Page view (sandboxed)"]
  Window --> BrowserViews["Browser pane views"]
  Window --> Unity["Unity NSView"]
  Window --> RailTip["Rail tip child window"]
  PageView -->|"preload: window.xBenchDesktop"| Main
  Main -->|"WS /api/browser/link"| Host
```

`desktop/main.js` reads the login shell's environment once, forks the host in a utility process and opens the window once the host reports `{ type: "listening", port }` (`server/parentPort.ts`). The host's own environment takes only `PATH` and the certificate settings (`NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `SSL_CERT_DIR`) from it. The whole environment goes to the host in its first message, and `adapterEnvironment` (`bridge/adapter.ts`) starts the agents, their sign-in checks and the terminal from it, so they see the variables the shell profile exports, such as `CLAUDE_CODE_OAUTH_TOKEN`, API keys and proxies. It is never logged. Until then the window shows `desktop/launch.html`. Quitting sends `{ type: "stop" }`. If the host dies, the window shows `desktop/error.html` with a Restart link, and the app ends the agent and SAK process groups the host reported. The same page shows when the page's renderer is gone or the host's page fails to load, and there Restart loads the page again. With `X_BENCH_URL` the app opens an existing host instead. Everything the main process and the host print, and the reason any helper process ended, also goes to `output.log` in `~/Library/Logs/<app name>/`, each line with its time and each start with a line naming the version, where the app runs from and the macOS version, so each X Bench Dev and packaged copy keeps its own, created with mode 0600 and moved to `output.log.old` once it passes 5 MB (`logFile` in `desktop/host.js`).

The window is transparent, and the page view is rounded to a 26pt corner (square in full screen), so the panes can be concentric with it (`--window-corner` in `ui/styles.css`). Until the page paints, the view shows the background of the stored or system appearance.

The packaged app's fuses turn off `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS` and `--inspect`, encrypt the cookie store with a Keychain key, and load only an `app.asar` whose hash matches, so no other process runs code under the app's signature and Keychain access. They also deny `file://` pages the extra privileges Electron grants them, so the launch page, the error page and the browser pane's viewport badge load from `x-bench://app/`, a scheme of the default session whose handler answers only those three files, read from the app's files (`desktop/appPages.js`). The error page's Restart link is `x-bench://app/error.html?restart`, which the main process catches as it navigates. The host therefore cannot start the Claude and Codex adapters with node itself. Inside the app it sends `adapter-start` over the parent port (`bridge/relay.ts`), and the main process forks each adapter in its own utility process (`desktop/adapters/`), relays its stdin, stdout and stderr, and stops the adapters when their host exits. Under `npm run dev` the host spawns them with node.

The page runs sandboxed with context isolation. The preload (`desktop/preload.cjs`) exposes `window.xBenchDesktop`:

| Call | Purpose |
| --- | --- |
| `appName` | X Bench Dev's `--label`, shown next to the traffic lights. |
| `browserBounds`, `browserFreeze` | Where the browser pane goes and whose tabs it shows, and a still of it while a menu covers it. |
| `railTip` | The dock rail's hover label, drawn above the native views. |
| `screenshot` | On a Mac, the composer's Take a screenshot: `screencapture -i` in the main process, read back as PNG bytes (`desktop/screenshot/`). |
| `theme` | The chosen appearance, for the next launch screen and the window's background. |
| `unityBounds`, `unityFolder`, `unityPointer`, `unityKey`, `unityFullScreen`, `onUnityStats` | The Unity view's place, project, input, fullscreen and frame stats. |
| `updateCheck`, `updateInstall`, `updateRestart`, `onUpdate` | The updater. |

From a checkout the app is X Bench Dev: `desktop/dev-app.js` copies Electron.app into `node_modules/.cache/x-bench-dev`, named after the `--label`, with its own bundle id, profile and port. With `--watch` it restarts the host when a file the host imports changes.

The app updates itself with electron-updater from `latest-mac.yml` on the feed named under `publish` in `desktop/electron-builder.json` (`desktop/updater/`). The installed app's main process reads the feed 30 seconds after launch and every six hours, without showing a failed check, and on the gear's Check for updates. Its requests send the `x-user-staging-id` header blank, so the random install ID electron-updater keeps in `.updaterId` in the profile stays on the Mac. It takes only a newer version and downloads the zip, or only the blocks that changed since the last update it downloaded, using the blockmaps of both versions on the feed. electron-updater checks the zip's SHA-512, and Squirrel.Mac installs it only when the same team's Developer ID signed it, on restart through `quitAndInstall()` or when the app quits.

`npm run dist` fetches Electron's binary, builds the page into `dist/ui` with Open Source Licenses and Chromium's credits (`chromium-licenses.html`, from Electron), bundles the host into `dist/host` and the SAK binary into `dist/sak` (from a SAK checkout next to this repo, or from `vendor/sak`; the app ships no SAK website), builds the device helpers and the Unity addon, and runs electron-builder into `release/`: a DMG, and a zip with its blockmap and `latest-mac.yml` for the updater. Native modules (node-pty, sherpa-onnx-node, @ngrok/ngrok) stay outside the bundle and are unpacked from the asar archive. The archive carries only the packages that the adapters, electron-updater and these native modules load from `node_modules`; `desktop/package.test.js` checks the exclusions in `desktop/electron-builder.json` against their import graph. A dependency change goes through patch-package in `patches/`.

## Where state lives

The harnesses own the agents and their transcripts. X Bench owns the window, the sidebar, the board links and the chat-to-provider mapping.

| State | Store | Written by |
| --- | --- | --- |
| Live session | The provider's memory, then the snapshot | The reducer |
| Grok transcripts, summaries, `/btw` history | `~/.grok/sessions/` | `grok` |
| Grok auth, models, worktree map | `~/.grok/` | `grok` |
| Which Grok sessions this host has open | `~/.grok/active_sessions.json` | The Grok provider, under a file lock |
| Claude transcripts and login | Claude Code's config folder | `claude` |
| ChatGPT transcripts and login | `~/.codex` | `codex` |
| Claude and ChatGPT `/btw` history | `~/.x-bench/btw/` | This host |
| Each session's provider, current harness session, and settings a reload drops | `~/.x-bench/sessions.json` | This host |
| A switched chat's earlier stretches and pending handoff | `~/.x-bench/chats/<id>.json` | This host |
| Sidebar order, pins, folders, archive, names | `~/.x-bench/sidebar.json` | Every host on the same home |
| Board connections, bindings, ticket links | `~/.x-bench/{sak,trello,jira,tickets}.json` | Every host on the same home |
| Board settings: columns, automatic moves | `~/.x-bench/board-settings.json` | Every host on the same home |
| Each bound folder's Trello or Jira board as last loaded | `~/.x-bench/board-cache/` | Every host on the same home |
| Suggested tasks | `~/.x-bench/suggestions.json` | Every host on the same home |
| Archive offers | `~/.x-bench/archive-offers.json` | Every host on the same home |
| Routines, keeping the Mac awake and the plan tool | `~/.x-bench/routines.json`, `settings.json` | Every host on the same home |
| Routine runs, and which host runs the schedule | `~/.x-bench/routine-runs.json`, `routines.lock` | The host that runs the schedule or starts a run |
| Queue runs, each with the host that runs it | `~/.x-bench/queues.json` | The host that runs the queue, under a file lock |
| Providers on, defaults; Claude's folder and binary | `~/.x-bench/providers.json`, `claude.json` | The settings page; providers.json also the first-launch onboarding |
| Model lists, last usage meters, slash commands | `~/.x-bench/{claude,chatgpt}-models.json`, `usage.json`, `harness-commands.json` | This host |
| Worktrees | `~/.x-bench/worktrees/` | This host, with git |
| Chat-surface session folder | `~/.x-bench/chat` | This host |
| Page and app thumbnails, simulator builds and logs | `~/.x-bench/browser-pages/`, `simulator-builds/`, `simulator-logs/` | The browser and simulator tools |
| Speech models (Parakeet, Kokoro) | `~/.x-bench/models/` | Voice, `server/voice/speech.ts` |
| Voice settings | `~/.x-bench/speech.json` | `server/voice/speech.ts` |
| Remote settings, paired devices, local CA | `~/.x-bench/remote.json`, `remote-devices.json`, `remote-ca/` | Remote access |
| Launch token | `~/.x-bench/launch-token-<port>` | This host, on each start |
| Terminal shells and screens | The host's memory | `server/terminal/terminal.ts` |
| Browser pane cookies and logins | The app's `persist:x-bench-browser` partition | The desktop app |
| Layout, preferences, each chat's dock | Browser `localStorage`, `x-bench-*` keys | The page |

Every `~/.x-bench` path comes from `xBenchPaths()` (`server/paths.ts`). Most JSON files go through `server/jsonFile.ts`, which writes atomically and keeps a `.bak` of a file that does not read. `X_BENCH_*` variables move single files for tests.

## ACP methods this app uses

Standard: `initialize`, `session/new`, `session/load`, `session/prompt`, `session/cancel`, `session/close`, `session/set_mode`, `session/set_config_option`, and the agent requests `session/request_permission` and `elicitation/create` (form mode; a URL request is declined). Claude and Codex also use `session/list` and `session/delete`.

| Provider | Extensions |
| --- | --- |
| Grok | Turn: `_x.ai/interject`, `_x.ai/queue/{edit,remove,reorder}`, `_x.ai/btw`, `_x.ai/suggestPrompt`, `_x.ai/billing`, `_x.ai/task/kill`. Requests the host answers: `_x.ai/exit_plan_mode`, `_x.ai/ask_user_question`. Notifications: `_x.ai/session/*`, `_x.ai/session_notification`, `_x.ai/queue/changed`, `_x.ai/sessions/changed`, `_x.ai/models/update`, `_x.ai/settings/update`. |
| Claude adapter | Patched: `_session/steering` (with `priority` and `uuid`), `_session/steering/cancel`, `_session/btw`. The patch also keeps `worktreePath` and `originalCwd` in `_meta.claudeCode.toolResponse` of a tool result. Also `_session/async_task/stop`, and the notifications `_auth/status_update`, `async_task_*`, `notice`, `session_info_update` with `_meta.promptSuggestions`, `_claude/sdkMessage` (`command_lifecycle` only) and `_claude/rateLimit` in `usage_update`. |
| Codex adapter | `_session/steering`, `_session/async_task/stop`, and the notifications `_auth/status_update`, `async_task_*`, `subagent_spawned`, `subagent_state_update`, `notice` and `_meta.codex.threadStatus` in `session_info_update`. A subagent's own session reaches the client too; `bridge/adapter.ts` shows its tool calls and requests in the parent's chat. Patched to read `_meta["x-bench/codex"]` on MCP servers for tools that run without asking. ChatGPT side questions use `session/fork` with `_meta["x-bench/sideQuestion"]`, patched to create an ephemeral Codex thread. The patch also switches off the user's Codex MCP servers and plugins on that thread. The provider asks it to answer without tools in plan mode under the read-only preset, collects its answer outside session state, then deletes the fork. |

## Types, schemas and tests

The app is TypeScript. Node 22.18+ strips types at startup, Vite serves `ui/*.tsx`, and `tsc` only checks (`strict`, `noUncheckedIndexedAccess`, `erasableSyntaxOnly`, `verbatimModuleSyntax`), so the code has no enums, namespaces or parameter properties.

| Type | Where | Used by |
| --- | --- | --- |
| `SessionState`, `ReducerEvent` | `bridge/reducer.ts` | The bridge, the presenter |
| `PresentedSession` | `server/present.ts` | The host, the page |
| `Snapshot` | `server/snapshot.ts` | The host, the page |

Data from outside the process (ACP messages, harness files, `~/.x-bench` config, board APIs) goes through Zod 4 schemas with the lenient helpers in `bridge/lenient.ts`: unknown fields pass, a field with the wrong type reads as missing, a bad list item is skipped. Schemas for data forwarded to the page keep only listed fields. A request body goes through its route's schema instead, and one that fails it gets 400.

`npm test` runs `node --test` across all layers. `bridge/providers.contract.test.ts` runs one contract suite against a fake of each provider. `server/app.test.ts` drives `createApp` over HTTP with a fake Grok, real git in scratch repositories and a scratch `HOME`. UI tests render in happy-dom (`ui/testing/dom.ts`). `npm run test:browser` runs the `*.browser.ts` tests in Playwright's Chromium: `ui/testing/browserHost.ts` starts a host per test on a free port with a scratch `HOME` and the fake Claude adapter (`X_BENCH_CLAUDE_ADAPTER`), and compares screenshots with the reference images next to each test. After `test.use({ seeded: true })` the home starts with the data of `ui/testing/seededHome.ts`: a project with chats, whose transcripts the fake agent writes from its own scripts, a chat on the chat surface, and a local board that `server/testing/fakeSak.ts` answers from memory, where it keeps a test's moves, new tickets, comments and labels. `npm run perf` (`ui/perf/load.ts`) measures responsiveness under agent load: on the built page of this or another checkout (`--repo`), with a seeded long chat and a large sidebar, it types and scrolls in split panes and then switches chats while no, one or several fake Claude turns stream (the fake agent's `STREAM`), and reports input-to-paint, switch-to-content, frame gaps and long tasks from the page, the host's event loop delay from a probe it loads with `--import`, and CPU and memory by process from `ps`. `--live` runs a phase with real Claude turns instead, on the account of `CLAUDE_CONFIG_DIR`. `npm run smoke` talks to a live `grok agent serve`. `npm run typecheck` runs `tsc` on the app and the voice worklet, and `npm run lint` runs oxlint.
