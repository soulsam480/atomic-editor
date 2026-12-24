import { expect, test } from "@playwright/test";
import { focusEditor, loadMarkdown, openHarness } from "./support/harness";

test.beforeEach(async ({ page }) => openHarness(page));

test("task checkbox keeps its size and marker footprint across themes", async ({ page }) => {
  for (const theme of ["dark", "light"] as const) {
    await loadMarkdown(page, "- [ ] task", { theme });
    const checkbox = page.locator(".cm-atomic-task-checkbox");
    const layout = await checkbox.evaluate((element) => {
      const style = getComputedStyle(element);
      const line = element.closest(".cm-line");
      const lineFontSize = line ? parseFloat(getComputedStyle(line).fontSize) : 0;
      const width = element.getBoundingClientRect().width;
      return {
        footprint: lineFontSize
          ? (width + parseFloat(style.marginLeft) + parseFloat(style.marginRight)) / lineFontSize
          : 0,
        size: lineFontSize ? width / lineFontSize : 0,
      };
    });
    expect(layout.size).toBeCloseTo(1.05, 1);
    expect(layout.footprint).toBeCloseTo(1.2, 1);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  }
});

test("empty task item caret stays text-sized with no trailing text", async ({ page }) => {
  await loadMarkdown(page, "hello");
  await focusEditor(page);
  await page.keyboard.press("End");
  await page.waitForTimeout(50);
  const normalHeight = await page
    .locator(".cm-cursor-primary")
    .evaluate((element) => element.getBoundingClientRect().height);
  expect(normalHeight).toBeGreaterThan(10);

  await loadMarkdown(page, "- [ ] ");
  await focusEditor(page);
  await page.keyboard.press("End");
  await page.waitForTimeout(50);
  const metrics = await page.evaluate(() => {
    const cursor = document.querySelector<HTMLElement>(".cm-cursor-primary");
    const line = document.querySelector<HTMLElement>(".cm-line");
    if (!cursor || !line) throw new Error("missing cursor or line");
    const cr = cursor.getBoundingClientRect();
    const lr = line.getBoundingClientRect();
    const lineStyle = getComputedStyle(line);
    return {
      cursorHeight: cr.height,
      cursorX: cr.left,
      lineHeight: parseFloat(lineStyle.lineHeight),
      textColumnX: lr.left + (parseFloat(lineStyle.paddingLeft) || 0),
    };
  });
  expect(metrics.cursorHeight).toBeGreaterThan(10);
  expect(Math.abs(metrics.cursorHeight - normalHeight)).toBeLessThanOrEqual(1);
  expect(metrics.cursorHeight).toBeGreaterThanOrEqual(metrics.lineHeight * 0.65);
  expect(metrics.cursorHeight).toBeLessThanOrEqual(metrics.lineHeight * 0.9);
  expect(Math.abs(metrics.cursorX - metrics.textColumnX)).toBeLessThanOrEqual(1.5);
});

test("task checkbox retains keyboard focus in forced-colors mode", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await loadMarkdown(page, "- [ ] task");
  const checkbox = page.locator(".cm-atomic-task-checkbox");
  await checkbox.focus();

  const focus = await checkbox.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      boxShadow: style.boxShadow,
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
    };
  });
  expect(focus.outlineStyle).toBe("solid");
  expect(focus.outlineWidth).toBe("2px");
  expect(focus.boxShadow).toBe("none");
});
