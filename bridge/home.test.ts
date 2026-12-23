import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { canonicalCwd, withRealPaths } from "./home.ts";

test("a folder's real path is resolved once inside withRealPaths, and again after it", () => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "x-bench-real-")));
  const link = path.join(root, "link");
  mkdirSync(path.join(root, "a"));
  mkdirSync(path.join(root, "b"));
  symlinkSync(path.join(root, "a"), link);
  const retarget = () => {
    unlinkSync(link);
    symlinkSync(path.join(root, "b"), link);
  };
  const inside = withRealPaths(() => {
    const first = canonicalCwd(link);
    retarget();
    return [first, canonicalCwd(link), canonicalCwd(path.join(root, "gone"))];
  });
  assert.deepEqual(inside, [path.join(root, "a"), path.join(root, "a"), path.join(root, "gone")]);
  assert.equal(canonicalCwd(link), path.join(root, "b"));
  rmSync(root, { recursive: true, force: true });
});
