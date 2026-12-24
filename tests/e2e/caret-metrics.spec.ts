import { expect, test, type Page } from "@playwright/test";
import { focusEditor, getMarkdown, loadMarkdown, openHarness } from "./support/harness";

test.beforeEach(async ({ page }) => openHarness(page));

interface CaretSnapshot {
  height: number;
  top: number;
  bottom: number;
  x: number;
  lineHeight: number;
  lineTop: number;
  lineLeft: number;
  textIndent: number;
  textColumnX: number;
  fontSize: number;
  doc: string;
  offenders: {
    tag: string;
    className: string;
    fontSize: number;
    transitionProperty: string;
  }[];
}

async function caret(page: Page, lineIndex = 0): Promise<CaretSnapshot> {
  return page.evaluate((lineIndex) => {
    const cursor = document.querySelector<HTMLElement>(".cm-cursor-primary, .cm-cursor");
    const lines = [...document.querySelectorAll<HTMLElement>(".cm-line")];
    const line = lines[lineIndex] ?? lines[lines.length - 1];
    if (!cursor || !line) throw new Error("missing cursor or line");
    const cursorRect = cursor.getBoundingClientRect();
    const lineRect = line.getBoundingClientRect();
    const lineStyle = getComputedStyle(line);
    const paddingLeft = parseFloat(lineStyle.paddingLeft) || 0;
    const offenders = [...line.querySelectorAll<HTMLElement>("*")]
      .map((element) => {
        const style = getComputedStyle(element);
        return {
          tag: element.tagName,
          className: element.className,
          fontSize: parseFloat(style.fontSize),
          transitionProperty: style.transitionProperty,
        };
      })
      .filter((item) => item.fontSize < 1 || /font-size/.test(item.transitionProperty));
    return {
      height: cursorRect.height,
      top: cursorRect.top,
      bottom: cursorRect.bottom,
      x: cursorRect.left,
      lineHeight: parseFloat(lineStyle.lineHeight),
      lineTop: lineRect.top,
      lineLeft: lineRect.left,
      textIndent: parseFloat(lineStyle.textIndent) || 0,
      textColumnX: lineRect.left + paddingLeft,
      fontSize: parseFloat(lineStyle.fontSize),
      doc: window.atomicHarness?.getMarkdown() ?? "",
      offenders,
    };
  }, lineIndex);
}

async function normalTextCaretHeight(page: Page): Promise<number> {
  await loadMarkdown(page, "hello");
  await focusEditor(page);
  await page.keyboard.press("End");
  await page.waitForTimeout(50);
  const snapshot = await caret(page);
  expect(snapshot.height).toBeGreaterThan(10);
  return snapshot.height;
}

function expectNormalCaret(snapshot: CaretSnapshot, normalHeight: number): void {
  expect(snapshot.height).toBeGreaterThan(10);
  expect(snapshot.height).toBeGreaterThanOrEqual(snapshot.lineHeight * 0.6);
  expect(snapshot.height).toBeLessThanOrEqual(snapshot.lineHeight * 1.05);
  expect(Math.abs(snapshot.height - normalHeight)).toBeLessThanOrEqual(1);
  expect(snapshot.offenders).toEqual([]);
}

test("caret stays text-sized while typing a task marker one key at a time", async ({ page }) => {
  const normalHeight = await normalTextCaretHeight(page);

  await loadMarkdown(page, "");
  await focusEditor(page);

  const heights: number[] = [];
  for (const key of ["-", " ", "[", " ", "]", " "]) {
    await page.keyboard.type(key);
    await page.waitForTimeout(60);
    const snapshot = await caret(page);
    expectNormalCaret(snapshot, normalHeight);
    heights.push(snapshot.height);
  }
  for (const height of heights) {
    expect(Math.abs(height - heights[0])).toBeLessThanOrEqual(1);
  }

  const atWidget = await caret(page);
  expect(atWidget.doc).toBe("- [ ] ");
  expect(Math.abs(atWidget.x - atWidget.textColumnX)).toBeLessThanOrEqual(1.5);

  await page.keyboard.type(" ");
  await page.waitForTimeout(60);
  const afterExtraSpace = await caret(page);
  expectNormalCaret(afterExtraSpace, normalHeight);
  expect(afterExtraSpace.doc).toBe("- [ ]  ");

  await page.keyboard.press("Backspace");
  await page.waitForTimeout(60);
  const afterBackspace = await caret(page);
  expectNormalCaret(afterBackspace, normalHeight);
  expect(afterBackspace.doc).toBe("- [ ] ");
  expect(Math.abs(afterBackspace.x - afterBackspace.textColumnX)).toBeLessThanOrEqual(1.5);
});

test("task continuation keeps a normal caret on the new line", async ({ page }) => {
  const normalHeight = await normalTextCaretHeight(page);

  await loadMarkdown(page, "- [ ] task");
  await focusEditor(page);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(60);

  expect(await getMarkdown(page)).toBe("- [ ] task\n- [ ] ");
  const snapshot = await caret(page, 1);
  expectNormalCaret(snapshot, normalHeight);
  expect(Math.abs(snapshot.x - snapshot.textColumnX)).toBeLessThanOrEqual(1.5);
});

test("arrow navigation around the task checkbox and bullet marker is consistent", async ({
  page,
}) => {
  const normalHeight = await normalTextCaretHeight(page);

  await loadMarkdown(page, "- [ ] task");
  await focusEditor(page);
  await page.keyboard.press("End");
  for (let index = 0; index < 4; index++) await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(50);
  const afterCheckboxFromRight = await caret(page);
  expectNormalCaret(afterCheckboxFromRight, normalHeight);
  expect(afterCheckboxFromRight.doc).toBe("- [ ] task");

  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(50);
  const beforeCheckboxFromRight = await caret(page);
  expectNormalCaret(beforeCheckboxFromRight, normalHeight);
  expect(Math.abs(beforeCheckboxFromRight.x - afterCheckboxFromRight.x)).toBeGreaterThan(8);

  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(50);
  const afterCheckboxFromLeft = await caret(page);
  expectNormalCaret(afterCheckboxFromLeft, normalHeight);
  expect(Math.abs(afterCheckboxFromLeft.x - afterCheckboxFromRight.x)).toBeLessThanOrEqual(0.5);
  expect(
    Math.abs(afterCheckboxFromLeft.height - afterCheckboxFromRight.height),
  ).toBeLessThanOrEqual(0.5);

  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(50);
  const beforeCheckboxFromLeft = await caret(page);
  expectNormalCaret(beforeCheckboxFromLeft, normalHeight);
  expect(Math.abs(beforeCheckboxFromLeft.x - beforeCheckboxFromRight.x)).toBeLessThanOrEqual(0.5);
  expect(
    Math.abs(beforeCheckboxFromLeft.height - beforeCheckboxFromRight.height),
  ).toBeLessThanOrEqual(0.5);

  await loadMarkdown(page, "- apple");
  await focusEditor(page);
  await page.keyboard.press("End");
  for (let index = 0; index < 5; index++) await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(50);
  const bulletEndFromRight = await caret(page);
  expectNormalCaret(bulletEndFromRight, normalHeight);
  expect(bulletEndFromRight.doc).toBe("- apple");

  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(50);
  const bulletStartFromRight = await caret(page);
  expectNormalCaret(bulletStartFromRight, normalHeight);
  expect(bulletEndFromRight.x - bulletStartFromRight.x).toBeGreaterThan(8);

  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(50);
  const bulletEndFromLeft = await caret(page);
  expectNormalCaret(bulletEndFromLeft, normalHeight);
  expect(Math.abs(bulletEndFromLeft.x - bulletEndFromRight.x)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(bulletEndFromLeft.height - bulletEndFromRight.height)).toBeLessThanOrEqual(0.5);
});

test("clicking beside and on the checkbox keeps a normal caret and toggles", async ({ page }) => {
  const normalHeight = await normalTextCaretHeight(page);

  await loadMarkdown(page, "- [ ] ");
  await focusEditor(page);
  const checkbox = page.locator(".cm-atomic-task-checkbox");
  const box = await checkbox.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  await page.mouse.click(box.x + box.width + 12, box.y + box.height / 2);
  await page.waitForTimeout(60);
  const beside = await caret(page);
  expectNormalCaret(beside, normalHeight);
  expect(Math.abs(beside.x - beside.textColumnX)).toBeLessThanOrEqual(1.5);

  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(60);
  expect(await getMarkdown(page)).toBe("- [x] ");
  const toggled = await caret(page);
  expectNormalCaret(toggled, normalHeight);
});

test("wiki link hidden syntax does not collapse the caret", async ({ page }) => {
  const normalHeight = await normalTextCaretHeight(page);

  await loadMarkdown(page, "See [[atom-42]] end", { wikiLinks: true });
  await expect(page.locator(".cm-atomic-wiki-link")).toBeVisible();
  const hidden = await page
    .locator(".cm-atomic-wiki-link-hidden-syntax")
    .first()
    .evaluate((element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        fontSize: parseFloat(style.fontSize),
        lineHeight: parseFloat(style.lineHeight),
        width: rect.width,
      };
    });
  expect(hidden.fontSize).toBeGreaterThanOrEqual(10);
  expect(hidden.width).toBeLessThanOrEqual(0.5);
  expect(hidden.lineHeight).toBeCloseTo(24, 0);

  await focusEditor(page);
  await page.keyboard.press("Home");
  await page.waitForTimeout(50);
  for (let step = 0; step < 8; step++) {
    const snapshot = await caret(page);
    expectNormalCaret(snapshot, normalHeight);
    expect(snapshot.doc).toBe("See [[atom-42]] end");
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(30);
  }
});
