import { expect, test } from "@playwright/test";

test("research views render and navigation remains usable at desktop and mobile widths", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Market overview" }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Research" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Liquidity heatmap" }).click();
  await expect(
    page.getByRole("heading", { name: "Liquidity heatmap" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Order book" }).click();
  await expect(page.getByText("Observed order book")).toBeVisible();
  await page.getByRole("button", { name: "Slippage simulator" }).click();
  await expect(page.getByText("Execution assumptions")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(
    page.getByRole("button", { name: "Dataset explorer" }),
  ).toBeVisible();
  await page.screenshot({ path: "/tmp/depthlens-mobile.png", fullPage: true });
});
