import { runProcess, type RunCommand } from "../runProcess.ts";

const PLAYERS = ["Music", "Spotify"];

// Only a player that runs and plays is touched, so none is launched; macOS asks once per player before X Bench
// may control it.
function pauseScript(app: string) {
  return `if application "${app}" is running then
  tell application "${app}"
    if player state is playing then
      pause
      return "paused"
    end if
  end tell
end if
return ""`;
}

// A player the person started again during the call, or quit, is left as it is.
function resumeScript(app: string) {
  return `if application "${app}" is running then
  tell application "${app}"
    if player state is paused then play
  end tell
end if`;
}

export interface CallPlayers {
  pause(call: string): Promise<void>;
  resume(call: string): Promise<void>;
}

export interface CallPlayersOptions {
  run?: RunCommand;
  platform?: NodeJS.Platform;
}

export function createCallPlayers({ run = runProcess, platform = process.platform }: CallPlayersOptions = {}): CallPlayers {
  const paused = new Map<string, Promise<string[]>>();

  async function pauseAll() {
    const results = await Promise.all(
      PLAYERS.map(async (app) => {
        try {
          const { stdout } = await run("osascript", ["-e", pauseScript(app)], { timeoutMs: 8000 });
          return String(stdout).trim() === "paused" ? app : null;
        } catch {
          return null;
        }
      }),
    );
    return results.filter((app): app is string => app !== null);
  }

  return {
    async pause(call) {
      if (platform !== "darwin" || paused.has(call)) return;
      const done = pauseAll();
      paused.set(call, done);
      await done;
    },
    async resume(call) {
      const done = paused.get(call);
      if (!done) return;
      paused.delete(call);
      const apps = await done;
      await Promise.all(apps.map((app) => run("osascript", ["-e", resumeScript(app)], { timeoutMs: 8000 }).catch(() => {})));
    },
  };
}
