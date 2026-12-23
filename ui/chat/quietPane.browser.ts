import { expect, SEED, test } from "../testing/browserHost.ts";

test.use({ seeded: true });

const WATCHED = ["Transcript", "MessageList", "Composer", "ChatRow"];

declare global {
  interface Window {
    renders: Record<string, number>;
    chatIds: Record<string, string>;
  }
}

// Stands in for React DevTools: after each commit, counts the watched components that ran, by name and session id.
// A fiber ran when it did work and is not the object the last commit walked, as React keeps a skipped subtree as it is.
function countRenders(watched: string[]) {
  interface Fiber { type?: unknown; flags: number; memoizedProps?: { session?: { id?: string; title?: string } } | null; child: Fiber | null; sibling: Fiber | null }
  window.renders = {};
  window.chatIds = {};
  let walked = new WeakSet<Fiber>();
  Object.defineProperty(window, "__REACT_DEVTOOLS_GLOBAL_HOOK__", {
    value: {
      supportsFiber: true,
      renderers: new Map(),
      inject: () => 1,
      checkDCE: () => {},
      onCommitFiberUnmount: () => {},
      onPostCommitFiberRoot: () => {},
      onCommitFiberRoot: (_id: number, root: { current: Fiber }) => {
        const seen = new WeakSet<Fiber>();
        const stack = [root.current];
        for (let fiber = stack.pop(); fiber; fiber = stack.pop()) {
          seen.add(fiber);
          const name = typeof fiber.type === "function" ? fiber.type.name : "";
          const session = fiber.memoizedProps?.session;
          if (session?.id && session.title) window.chatIds[session.title] = session.id;
          if (watched.includes(name) && fiber.flags & 1 && !walked.has(fiber)) {
            const key = `${name} ${session?.id ?? ""}`;
            window.renders[key] = (window.renders[key] ?? 0) + 1;
          }
          if (fiber.sibling) stack.push(fiber.sibling);
          if (fiber.child) stack.push(fiber.child);
        }
        walked = seen;
      },
    },
  });
}

test("a chat streaming in one pane leaves the other pane, its typing and its selection alone", async ({ page }) => {
  await page.addInitScript(countRenders, WATCHED);
  // With a voice installed, the composer also carries the call button.
  await page.route("**/api/speech", (route) => route.fulfill({ json: { settings: { enabled: true, engine: "kokoro" }, engines: [{ id: "kokoro", installed: true }] } }));
  await page.goto("/");
  const sidebar = page.getByRole("complementary");
  await sidebar.getByRole("button", { name: SEED.chats.text, exact: true }).click();
  const panes = page.getByTestId("pane");
  await expect(panes.getByText("And once more: ping")).toBeVisible();
  const { width, height } = (await panes.boundingBox())!;
  await sidebar.getByRole("button", { name: SEED.chats.tools, exact: true }).dragTo(panes, { targetPosition: { x: width * 0.9, y: height / 2 } });
  await expect(panes).toHaveCount(2);
  const [loud, quiet] = [panes.first(), panes.last()];
  await expect(quiet.getByText("The tests did not run")).toBeVisible();

  const { mounted, chatIds } = await page.evaluate(() => ({ mounted: window.renders, chatIds: window.chatIds }));
  const [loudId, quietId] = [chatIds[SEED.chats.text], chatIds[SEED.chats.tools]];
  // A component the counter cannot see would pass as one that never renders.
  for (const id of [loudId, quietId]) {
    for (const name of WATCHED) expect(mounted).toHaveProperty([`${name} ${id}`]);
  }

  await expect(loud.getByTestId("voice-mode")).toBeVisible();
  await loud.getByRole("textbox").fill("STREAM");
  await loud.getByRole("button", { name: "Send" }).click();
  await expect(loud.getByText("The parser reads each").first()).toBeVisible();

  const input = quiet.getByRole("textbox");
  await input.click();
  const typed = "the quiet pane keeps up with every key";
  await page.keyboard.type(typed);
  for (let step = 0; step < 3; step++) await page.keyboard.press("Shift+ArrowLeft");

  await page.evaluate(() => (window.renders = {}));
  await expect.poll(() => page.evaluate((key) => window.renders[key] ?? 0, `MessageList ${loudId}`)).toBeGreaterThan(5);
  const renders = await page.evaluate(() => window.renders);
  // The streaming pane's composer and every part of the other pane sit still.
  expect(Object.keys(renders).filter((key) => key.endsWith(` ${quietId}`) || key === `Composer ${loudId}`)).toEqual([]);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(typed);
  expect(await input.evaluate((box: HTMLTextAreaElement) => [box.selectionStart, box.selectionEnd])).toEqual([typed.length - 3, typed.length]);
});
