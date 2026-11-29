import { AlertIcon, ChevronIcon, SubtasksIcon, ThreadMark } from "./boardIcons.tsx";
import {
  cardBadge,
  columnFor,
  columnTone,
  counted,
  cssValue,
  keyOf,
  nodeOf,
  taskStatus,
  textOf,
  type BoardTask,
  type BoardView,
} from "./boardData.ts";
import { exactTime, relativeTime } from "./ticketView.ts";

export type BoardMode = "columns" | "list";

const MODE_KEY = "x-bench-board-mode:";

export function readMode(cwd: string): BoardMode {
  try {
    return localStorage.getItem(MODE_KEY + cwd) === "list" ? "list" : "columns";
  } catch {
    return "columns";
  }
}

export function saveMode(cwd: string, mode: BoardMode) {
  try {
    localStorage.setItem(MODE_KEY + cwd, mode);
  } catch {
    // Without storage the choice lasts until the page reloads.
  }
}

export interface ListRow {
  task: BoardTask;
  id: string;
  depth: number;
  children: number;
  parentAway: boolean;
  running: boolean;
  threads: number;
}

interface BoardListProps {
  board: BoardView;
  rows: ListRow[];
  now: Date;
  selected: (task: BoardTask) => boolean;
  tabStop: string | null;
  openParents: ReadonlySet<string>;
  refusals: Record<string, string>;
  parentBadge: (task: BoardTask) => string | null;
  onToggle: (id: string) => void;
  onDismiss: (id: string) => void;
  onOpen: (task: BoardTask) => void;
  onFocus: (id: string) => void;
  onArrow: (id: string, key: string) => void;
  onMenu: (task: BoardTask, x: number, y: number) => void;
}

export function BoardList({ board, rows, now, selected, tabStop, openParents, refusals, parentBadge, onToggle, onDismiss, onOpen, onFocus, onArrow, onMenu }: BoardListProps) {
  if (!rows.length) return <div className="board-list"><p className="board-empty">No tickets</p></div>;
  return (
    <div className="board-list">
      <ul className="board-rows" data-testid="board-list">
        {rows.map(({ task, id, depth, children, parentAway, running, threads }) => {
          const column = columnFor(board.columns, taskStatus(task));
          const subtasks = counted(task.subtaskCount);
          const changed = textOf(task.updated_at) || textOf(task.updated) || null;
          const parent = parentAway ? parentBadge(task) : null;
          const on = selected(task);
          const refusal = refusals[id];
          return (
            <li
              key={id}
              className={["board-row", on ? "is-selected" : "", running ? "is-running" : "", refusal ? "is-refused" : ""].filter(Boolean).join(" ")}
              style={depth ? { "--depth": Math.min(depth, 4) } : undefined}
              data-testid="ticket-row"
              data-card-id={id}
              tabIndex={id === tabStop ? 0 : -1}
              aria-current={on ? "true" : undefined}
              onClick={() => onOpen(task)}
              onFocus={() => onFocus(id)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onOpen(task);
                } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                  event.preventDefault();
                  onArrow(id, event.key);
                }
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                onMenu(task, event.clientX, event.clientY);
              }}
            >
              {children ? (
                <button
                  type="button"
                  className={openParents.has(id) ? "board-twist is-open" : "board-twist"}
                  aria-expanded={openParents.has(id)}
                  aria-label={openParents.has(id) ? "Hide sub-tasks" : "Show sub-tasks"}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggle(id);
                  }}
                >
                  <ChevronIcon />
                </button>
              ) : null}
              <span className="board-row-head">
                <strong>{nodeOf(task.title)}</strong>
                <span className="board-row-id">{cardBadge(board, task)}</span>
                {running || threads > 0 ? (
                  <span className="board-key-end">
                    {running ? <i className="board-run" aria-label="Running" /> : null}
                    {threads > 0 ? <ThreadMark count={threads} /> : null}
                  </span>
                ) : null}
              </span>
              <span className="board-row-meta">
                {column ? (
                  <span className="board-row-column">
                    <i style={{ background: columnTone(column) }} />
                    {nodeOf(column.title)}
                  </span>
                ) : null}
                {parent ? <span title={`Sub-task of ${parent}`}>{`↳ ${parent}`}</span> : null}
                {(task.labels || []).map((label) => (
                  <span key={keyOf(label.id || label.title)} className="board-pill" style={label.color ? { "--pill": cssValue(label.color) } : undefined}>
                    {nodeOf(label.title)}
                  </span>
                ))}
                {subtasks ? (
                  <span title="Sub-tasks done">
                    <SubtasksIcon />
                    {`${subtasks.done}/${subtasks.total}`}
                  </span>
                ) : null}
                {changed ? <time dateTime={changed} title={exactTime(changed)}>{relativeTime(changed, now)}</time> : null}
              </span>
              {refusal ? (
                <span className="board-refusal" role="alert">
                  <AlertIcon />
                  <span>{refusal}</span>
                  <button
                    type="button"
                    aria-label="Dismiss"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDismiss(id);
                    }}
                  >
                    ×
                  </button>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
