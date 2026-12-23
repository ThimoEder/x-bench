// Match by id so prepending older messages preserves the identity of rows already on screen.
export function shareEqual<T>(previous: unknown, next: T): T {
  return share(previous, next) as T;
}

function share(previous: unknown, next: unknown): unknown {
  if (previous === next) return previous;
  if (Array.isArray(next)) {
    if (!Array.isArray(previous)) return next;
    let same = previous.length === next.length;
    let byId: Map<unknown, unknown> | undefined;
    const kept = next.map((value: unknown, index) => {
      let match = previous[index];
      if (isRecord(value) && typeof value.id === "string" && !(isRecord(match) && match.id === value.id)) {
        byId ??= new Map(previous.map((entry: unknown) => [isRecord(entry) ? entry.id : undefined, entry]));
        match = byId.get(value.id) ?? match;
      }
      const part = share(match, value);
      if (part !== previous[index]) same = false;
      return part;
    });
    return same ? previous : kept;
  }
  if (isRecord(next)) {
    if (!isRecord(previous)) return next;
    const keys = Object.keys(next);
    let same = keys.length === Object.keys(previous).length;
    const kept: Record<string, unknown> = {};
    for (const key of keys) {
      const part = share(previous[key], next[key]);
      if (part !== previous[key] || !Object.hasOwn(previous, key)) same = false;
      kept[key] = part;
    }
    return same ? previous : kept;
  }
  return next;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
