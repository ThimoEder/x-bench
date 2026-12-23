import type { Page } from "@playwright/test";
import { expect, SEED, test } from "../testing/browserHost.ts";

test.use({ seeded: true });

async function draftInIdeas(page: Page) {
  await page.goto("/");
  const sidebar = page.getByRole("complementary");
  await sidebar.getByRole("button", { name: `Chat actions for ${SEED.chats.text}` }).click();
  await page.getByRole("menuitem", { name: "Move to folder…" }).click();
  await page.getByRole("textbox", { name: "New folder name" }).fill("Ideas");
  await page.keyboard.press("Enter");
  const count = sidebar.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Folder actions for Ideas" }) }).getByTestId("folder-count");
  await expect(count).toHaveText("1");

  await sidebar.getByRole("button", { name: "Folder actions for Ideas" }).click();
  await page.getByRole("menuitem", { name: "New chat in folder" }).click();
  const main = page.getByRole("main");
  return { main, count };
}

test("a chat started from a folder's menu shows the folder on its draft and lands in it", async ({ page }) => {
  const { main, count } = await draftInIdeas(page);
  await expect(main.getByTestId("landing-folder")).toHaveText("Ideas");

  await main.getByRole("textbox").fill("ping");
  await main.getByRole("button", { name: "Send" }).click();
  await expect(main.getByRole("article").filter({ hasText: "pong" })).toBeVisible();
  await expect(count).toHaveText("2");
});

test("clearing the folder on the draft starts the chat outside it", async ({ page }) => {
  const { main, count } = await draftInIdeas(page);
  await main.getByRole("button", { name: "Start outside Ideas" }).click();
  await expect(main.getByTestId("landing-folder")).toBeHidden();

  await main.getByRole("textbox").fill("ping");
  await main.getByRole("button", { name: "Send" }).click();
  await expect(main.getByRole("article").filter({ hasText: "pong" })).toBeVisible();
  await expect(count).toHaveText("1");
});
