import { expect, test } from "@playwright/test";
import { focusEditor, getMarkdown, loadMarkdown, openHarness } from "./support/harness";

test.beforeEach(async ({ page }) => openHarness(page));

test("selection toolbar formats the selection and enters link mode", async ({ page }) => {
  await loadMarkdown(page, "hello world");
  const line = page.locator(".cm-line").first();
  const box = await line.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  await page.mouse.dblclick(box.x + 20, box.y + box.height / 2);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("hello");
  const toolbar = page.locator(".cm-atomic-toolbar");
  await expect(toolbar).toHaveAttribute("data-visible", "true");

  await toolbar.locator('[data-action="bold"]').click();
  await expect.poll(() => getMarkdown(page)).toBe("**hello** world");

  await toolbar.locator('[data-action="link"]').click();
  const input = toolbar.locator(".cm-atomic-toolbar-link-input");
  await expect(input).toBeVisible();
  await input.fill("https://example.com");
  await input.press("Enter");
  await expect.poll(() => getMarkdown(page)).toBe("**[hello](https://example.com)** world");

  await loadMarkdown(page, "hello world", { readOnly: true });
  const readOnlyBox = await page.locator(".cm-line").first().boundingBox();
  expect(readOnlyBox).not.toBeNull();
  if (!readOnlyBox) return;
  await page.mouse.dblclick(readOnlyBox.x + 20, readOnlyBox.y + readOnlyBox.height / 2);
  await expect(page.locator(".cm-atomic-toolbar")).toHaveAttribute("data-visible", "false");
});

test("dragging across a rendered link copies only its visible label", async ({ page }) => {
  const markdown = "Before [the docs](https://example.com/path) after";
  await loadMarkdown(page, markdown);
  const link = page.locator(".cm-atomic-link").first();
  const box = await link.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();

  await page.evaluate(() => {
    (window as Window & { __copied?: string }).__copied = "";
    document.addEventListener("copy", (event) => {
      const clipboardEvent = event as ClipboardEvent;
      (window as Window & { __copied?: string }).__copied =
        clipboardEvent.clipboardData?.getData("text/plain") ?? "";
    });
  });
  await page.keyboard.press("ControlOrMeta+C");
  await expect
    .poll(() => page.evaluate(() => (window as Window & { __copied?: string }).__copied ?? ""))
    .toBe("the docs");
  await expect.poll(() => getMarkdown(page)).toBe(markdown);
});

test("invalid mermaid keeps the source and error visible", async ({ page }) => {
  const markdown = "```mermaid\nnot a diagram at all [[[\n```";
  await loadMarkdown(page, markdown);
  const placeholder = page.locator(".cm-atomic-mermaid-placeholder.cm-atomic-mermaid-error");
  await expect(placeholder).toBeVisible();
  await expect(placeholder).toContainText("not a diagram at all [[[");
  await expect(placeholder).toContainText("No diagram type detected");
});

test("Escape leaves mermaid source at the end of the document", async ({ page }) => {
  await loadMarkdown(page, "```mermaid\nflowchart TD\n  A --> B\n```");
  await expect(page.locator(".cm-atomic-mermaid")).toBeVisible();
  await page.locator(".cm-atomic-mermaid").hover();
  await page.locator(".cm-atomic-mermaid-source").click();
  await expect(page.locator(".cm-content")).toContainText("flowchart TD");
  await focusEditor(page);
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-atomic-mermaid")).toBeVisible();
});
