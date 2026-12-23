import { expect, SEED, test } from "../testing/browserHost.ts";

test.use({ seeded: true, longChat: true });

test("scrolling loads older messages without moving the reader or flagging new replies", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("complementary").getByRole("button", { name: SEED.chats.text, exact: true }).click();
  const thread = page.getByTestId("transcript");
  const round = (index: number) => thread.getByText(`Round ${index} ping`, { exact: true });
  await expect(round(124)).toBeVisible();
  await expect(round(0)).toHaveCount(0);
  const first = round(75);
  await expect(first).toBeAttached();
  const top = await first.evaluate((el) => {
    el.closest(".scroll")!.scrollTop = 0;
    return el.getBoundingClientRect().top;
  });
  await expect(round(25)).toBeAttached();
  const after = await first.evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.abs(after - top)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("jump-latest")).not.toHaveClass(/fresh/);
  await thread.evaluate((el) => { el.scrollTop = 0; });
  await expect(round(0)).toHaveCount(1);
  await expect(round(124)).toHaveCount(1);
});
