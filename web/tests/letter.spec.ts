import { expect, test, type Page } from "@playwright/test";

async function start(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByTestId("goblins-status")).toHaveAttribute("data-state", "ready");
}

test("Hoot Goblins vat boots and delivers a letter locally", async ({ page }) => {
  await start(page);
  await expect(page.getByTestId("address")).not.toHaveValue("");
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Letter").fill("hello from this vat");
  await page.getByRole("button", { name: "Deliver in this vat" }).click();
  await expect(page.getByTestId("inbox")).toContainText("hello from this vat");
  await expect(page.getByTestId("log")).toContainText("letterbox answered pong");
  const veilid = await page.getByTestId("veilid-status").getAttribute("data-state");
  expect(veilid === "ready" || veilid === "failed" || veilid === "starting").toBe(true);
});

async function veilidState(page: Page): Promise<string | null> {
  const status = page.getByTestId("veilid-status");
  const deadline = Date.now() + 70_000;
  let state = await status.getAttribute("data-state");
  while (state === "starting" && Date.now() < deadline) {
    await page.waitForTimeout(1000);
    state = await status.getAttribute("data-state");
  }
  return state;
}

test("two tabs exchange a letter when Veilid allocates routes", async ({ browser }) => {
  const left = await browser.newPage();
  const right = await browser.newPage();
  await start(left);
  await start(right);
  const leftState = await veilidState(left);
  const rightState = await veilidState(right);
  test.skip(
    leftState !== "ready" || rightState !== "ready",
    `Veilid did not allocate routes (left ${leftState}, right ${rightState})`,
  );
  const rightAddress = await right.getByTestId("address").inputValue();
  await left.getByLabel("Peer address").fill(rightAddress);
  await left.getByLabel("Your name").fill("Ada");
  await left.getByLabel("Letter").fill("a letter across veilid");
  await left.getByRole("button", { name: "Send letter" }).click();
  await expect(right.getByTestId("inbox")).toContainText("a letter across veilid", {
    timeout: 40_000,
  });
});
