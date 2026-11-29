import type { Page } from "@playwright/test";
import { expect, SEED, test } from "../testing/browserHost.ts";

test.use({ seeded: true });

const sidebar = (page: Page) => page.getByRole("complementary");
const chat = (page: Page, title: string) => sidebar(page).getByRole("button", { name: `Chat actions for ${title}` });

async function pickScope(page: Page, name: "All" | "Tickets") {
  const scope = page.getByTestId("chat-scope");
  const box = await scope.boundingBox();
  if (!box) throw new Error("The chat scope switch has no box.");
  // hover() waits out the launch screen; from the row, the mouse moves down to the list's bottom edge.
  await chat(page, SEED.chats.tools).hover();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await expect(scope).not.toHaveClass(/is-hidden/);
  await scope.getByRole("tab", { name }).click();
}

test("the switch hides until the mouse nears the list's bottom edge, and again once it leaves", async ({ page }) => {
  await page.goto("/");
  await expect(chat(page, SEED.chats.text)).toBeVisible();
  const scope = page.getByTestId("chat-scope");
  await expect(scope).toHaveClass(/is-hidden/);
  await chat(page, SEED.chats.text).hover();
  await expect(scope).toHaveClass(/is-hidden/);
  await pickScope(page, "All");
  // A clicked tab keeps focus, and the switch still fades once the mouse leaves.
  await chat(page, SEED.chats.text).hover();
  await expect(scope).toHaveCSS("opacity", "0");
});

test("ticket chats narrow the list, keep the open chat and stay picked after a reload", async ({ page }) => {
  await page.goto("/");
  await pickScope(page, "Tickets");
  await expect(chat(page, SEED.chats.tools)).toBeVisible();
  await expect(chat(page, SEED.chats.text)).toBeHidden();

  await page.reload();
  await expect(chat(page, SEED.chats.tools)).toBeVisible();
  await expect(chat(page, SEED.chats.text)).toBeHidden();

  await pickScope(page, "All");
  await sidebar(page).getByRole("button", { name: SEED.chats.text }).first().click();
  await pickScope(page, "Tickets");
  await expect(chat(page, SEED.chats.text)).toBeVisible();
});
