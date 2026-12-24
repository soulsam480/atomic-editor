import { expect, test } from "@playwright/test";
import { loadMarkdown, openHarness } from "./support/harness";

test.beforeEach(async ({ page }) => openHarness(page));

const DOCUMENT = [
  "# H1",
  "",
  "## H2",
  "",
  "### H3",
  "",
  "> quoted",
  "",
  "```js",
  "const x = 1;",
  "```",
].join("\n");

for (const theme of ["dark", "light"] as const) {
  test(`block typography computes intended spacing and line-heights (${theme})`, async ({
    page,
  }) => {
    await loadMarkdown(page, DOCUMENT, { theme });

    const styles = await page.evaluate(() => {
      const lines = [...document.querySelectorAll<HTMLElement>(".cm-line")];
      const read = (element: HTMLElement) => {
        const style = getComputedStyle(element);
        return {
          fontSize: style.fontSize,
          lineHeight: style.lineHeight,
          fontWeight: style.fontWeight,
          paddingTop: style.paddingTop,
          paddingBottom: style.paddingBottom,
          paddingLeft: style.paddingLeft,
          paddingRight: style.paddingRight,
          textIndent: style.textIndent,
          borderLeftWidth: style.borderLeftWidth,
        };
      };
      const byClass = (name: string) => {
        const line = lines.find((candidate) => candidate.classList.contains(name));
        if (!line) throw new Error(`missing .${name}`);
        return read(line);
      };
      const body = lines.find((line) => line.textContent === "");
      if (!body) throw new Error("missing body line");
      return {
        rootColor: getComputedStyle(document.querySelector<HTMLElement>(".cm-content")!).color,
        body: read(body),
        h1: byClass("cm-atomic-h1"),
        h2: byClass("cm-atomic-h2"),
        h3: byClass("cm-atomic-h3"),
        quote: byClass("cm-atomic-blockquote"),
        codeFirst: byClass("cm-atomic-code-first"),
        codeLast: byClass("cm-atomic-code-last"),
        codeMid: read(
          lines.find(
            (line) =>
              line.classList.contains("cm-atomic-fenced-code") &&
              !line.classList.contains("cm-atomic-code-first") &&
              !line.classList.contains("cm-atomic-code-last") &&
              line.textContent?.includes("const"),
          ) ?? body,
        ),
      };
    });

    expect(styles.rootColor).toBe(theme === "light" ? "rgb(36, 41, 47)" : "rgb(220, 221, 222)");
    expect(styles.body.fontSize).toBe("15px");
    expect(styles.body.lineHeight).toBe("24px");
    expect(styles.body.fontWeight).toBe("450");

    expect(styles.h1.fontSize).toBe("26px");
    expect(styles.h1.lineHeight).toBe("32px");
    expect(styles.h1.fontWeight).toBe("650");
    expect(styles.h1.paddingTop).toBe("0px");
    expect(styles.h1.paddingBottom).toBe("4px");

    expect(styles.h2.fontSize).toBe("21px");
    expect(styles.h2.lineHeight).toBe("28px");
    expect(styles.h2.fontWeight).toBe("620");
    expect(styles.h2.paddingTop).toBe("14px");
    expect(styles.h2.paddingBottom).toBe("2px");

    expect(styles.h3.fontSize).toBe("17px");
    expect(styles.h3.lineHeight).toBe("24px");
    expect(styles.h3.fontWeight).toBe("600");
    expect(styles.h3.paddingTop).toBe("10px");
    expect(styles.h3.paddingBottom).toBe("1px");

    expect(styles.quote.paddingLeft).toBe("20px");
    expect(styles.quote.textIndent).toBe("-16px");
    expect(styles.quote.borderLeftWidth).toBe("2px");
    expect(styles.quote.lineHeight).toBe("24px");

    expect(styles.codeFirst.paddingLeft).toBe("14px");
    expect(styles.codeFirst.paddingRight).toBe("14px");
    expect(styles.codeFirst.paddingTop).toBe("10px");
    expect(styles.codeMid.paddingLeft).toBe("14px");
    expect(styles.codeMid.paddingRight).toBe("14px");
    expect(styles.codeLast.paddingBottom).toBe("10px");
    expect(styles.codeLast.paddingLeft).toBe("14px");
    const codeFontSize = parseFloat(styles.codeMid.fontSize);
    const codeLineHeight = parseFloat(styles.codeMid.lineHeight);
    expect(codeFontSize).toBeCloseTo(13.125, 2);
    expect(codeLineHeight / codeFontSize).toBeCloseTo(1.65, 2);
  });
}
