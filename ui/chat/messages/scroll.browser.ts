import { expect, SEED, test } from "../../testing/browserHost.ts";

test.use({ seeded: true });

// The steps of a dock sliding open: the composer's buttons wrap onto a second line for a frame, which takes
// height from the list, and the chat keeps getting narrower. Done here in one go, so no frame timing decides.
test("the chat stays at its end when it gets narrower as the composer changes height", async ({ page }) => {
  await page.goto("/");
  const main = page.getByRole("main");
  const list = main.getByTestId("transcript");
  const gap = () => list.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));

  await page.getByRole("complementary").getByRole("button", { name: SEED.chats.text, exact: true }).click();
  await expect(main.getByText("And once more: ping")).toBeVisible();
  const paragraph = "The quick brown fox jumps over the lazy dog while seven wizards quietly boil soup. ".repeat(5);
  await main.getByRole("textbox").fill(Array.from({ length: 20 }, () => paragraph).join("\n\n"));
  await main.getByRole("button", { name: "Send" }).click();
  await expect(main.getByRole("article").filter({ hasText: "pong" })).toHaveCount(3);
  await expect.poll(gap).toBeLessThan(2);

  await list.evaluate(async (el) => {
    const frame = el.parentElement!;
    const painted = () => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
    const top = el.scrollTop;
    frame.style.marginBottom = "27px";
    await painted();
    if (el.scrollTop <= top) throw new Error("The list did not follow its end as it got shorter.");
    frame.style.marginBottom = "";
    if (el.scrollTop > top + 1) throw new Error("The list did not move up as it got its height back.");
    frame.style.width = "450px";
    await painted();
  });
  await expect.poll(gap).toBeLessThan(2);

  await list.hover();
  await page.mouse.wheel(0, -600);
  await expect.poll(gap).toBeGreaterThan(400);
});
