import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { highlightMarkdown } from "../highlight";
import {
  blockFormatActive,
  inlineFormatActive,
  removeLinkIfPresent,
  selectionInLink,
  toggleBlockFormat,
  toggleInlineFormat,
  wrapLink,
  type FormatEdit,
  type SelectionLike,
} from "../format-actions";

function stateWith(doc: string, anchor: number, head = anchor) {
  return EditorState.create({
    doc,
    selection: { anchor, head },
    extensions: [markdown({ base: markdownLanguage, extensions: highlightMarkdown })],
  });
}

function select(doc: string, from: number, to: number) {
  return stateWith(doc, from, to);
}

function apply(
  state: EditorState,
  edit: FormatEdit | null,
): { state: EditorState; doc: string; anchor: number; head: number } {
  if (!edit) throw new Error("expected a format edit");
  const next = state.update({ changes: edit.changes, selection: edit.selection }).state;
  return {
    state: next,
    doc: next.doc.toString(),
    anchor: next.selection.main.anchor,
    head: next.selection.main.head,
  };
}

const hardSelection = (anchor: number, head: number): SelectionLike => ({ anchor, head });

describe("inline formatting", () => {
  it("wraps and unwraps bold around a selection", () => {
    const start = select("hello world", 0, 5);
    const wrapped = apply(start, toggleInlineFormat(start, hardSelection(0, 5), "bold"));
    expect(wrapped.doc).toBe("**hello** world");
    expect([wrapped.anchor, wrapped.head]).toEqual([2, 7]);

    const unwrapped = apply(
      wrapped.state,
      toggleInlineFormat(wrapped.state, hardSelection(wrapped.anchor, wrapped.head), "bold"),
    );
    expect(unwrapped.doc).toBe("hello world");
    expect([unwrapped.anchor, unwrapped.head]).toEqual([0, 5]);
  });

  it("unwraps bold when the selection is only part of the formatted span", () => {
    const start = select("**hello** world", 3, 6);
    const result = apply(start, toggleInlineFormat(start, hardSelection(3, 6), "bold"));
    expect(result.doc).toBe("hello world");
    expect([result.anchor, result.head]).toEqual([1, 4]);
  });

  it("unwraps bold when the selection includes the delimiters", () => {
    const start = select("**hello** world", 0, 9);
    const result = apply(start, toggleInlineFormat(start, hardSelection(0, 9), "bold"));
    expect(result.doc).toBe("hello world");
    expect([result.anchor, result.head]).toEqual([0, 5]);
  });

  it("supports double underscore bold and underscore italic variants", () => {
    const bold = select("__hello__", 2, 7);
    expect(toggleInlineFormat(bold, hardSelection(2, 7), "bold")?.changes.length).toBe(2);
    const italic = select("_hello_", 1, 6);
    const unwrapped = apply(italic, toggleInlineFormat(italic, hardSelection(1, 6), "italic"));
    expect(unwrapped.doc).toBe("hello");
    expect(inlineFormatActive(unwrapped.state, hardSelection(0, 5), "italic")).toBe(false);
  });
  it("wraps italic, strikethrough, inline code and highlight", () => {
    const italicStart = select("hello", 0, 5);
    const italic = apply(
      italicStart,
      toggleInlineFormat(italicStart, hardSelection(0, 5), "italic"),
    );
    expect(italic.doc).toBe("*hello*");

    const strikeStart = select("hello", 0, 5);
    const strike = apply(
      strikeStart,
      toggleInlineFormat(strikeStart, hardSelection(0, 5), "strike"),
    );
    expect(strike.doc).toBe("~~hello~~");

    const codeStart = select("const x", 0, 7);
    const code = apply(codeStart, toggleInlineFormat(codeStart, hardSelection(0, 7), "code"));
    expect(code.doc).toBe("`const x`");
    expect([code.anchor, code.head]).toEqual([1, 8]);
    expect(inlineFormatActive(code.state, hardSelection(1, 8), "code")).toBe(true);

    const highlightStart = stateWith("important", 0, 9);
    const highlight = apply(
      highlightStart,
      toggleInlineFormat(highlightStart, hardSelection(0, 9), "highlight"),
    );
    expect(highlight.doc).toBe("==important==");
    expect(inlineFormatActive(highlight.state, hardSelection(2, 11), "highlight")).toBe(true);
  });

  it("uses double backticks when the selection contains a backtick", () => {
    const start = select("a`b", 0, 3);
    const result = apply(start, toggleInlineFormat(start, hardSelection(0, 3), "code"));
    expect(result.doc).toBe("``a`b``");
    expect([result.anchor, result.head]).toEqual([2, 5]);
  });

  it("trims surrounding whitespace from the wrapped range", () => {
    const start = select("  hello  ", 0, 9);
    const result = apply(start, toggleInlineFormat(start, hardSelection(0, 9), "bold"));
    expect(result.doc).toBe("  **hello**  ");
    expect([result.anchor, result.head]).toEqual([4, 9]);
  });

  it("keeps a reversed selection reversed", () => {
    const start = select("hello", 5, 0);
    const result = apply(start, toggleInlineFormat(start, hardSelection(5, 0), "bold"));
    expect(result.doc).toBe("**hello**");
    expect([result.anchor, result.head]).toEqual([7, 2]);
  });

  it("inserts a pair on an empty selection and removes it on repeat", () => {
    const empty = stateWith("abc", 1);
    const inserted = apply(empty, toggleInlineFormat(empty, hardSelection(1, 1), "bold"));
    expect(inserted.doc).toBe("a****bc");
    expect([inserted.anchor, inserted.head]).toEqual([3, 3]);

    const removed = apply(
      inserted.state,
      toggleInlineFormat(inserted.state, hardSelection(3, 3), "bold"),
    );
    expect(removed.doc).toBe("abc");
    expect([removed.anchor, removed.head]).toEqual([1, 1]);
  });

  it("empty selection inside an existing span removes the formatting", () => {
    const inside = stateWith("**abc**", 4);
    const result = apply(inside, toggleInlineFormat(inside, hardSelection(4, 4), "bold"));
    expect(result.doc).toBe("abc");
    expect([result.anchor, result.head]).toEqual([2, 2]);
  });

  it("italic toggle does not consume one star of a bold pair", () => {
    const start = select("**abc**", 3, 4);
    const result = apply(start, toggleInlineFormat(start, hardSelection(3, 4), "italic"));
    expect(result.doc).toBe("**a*b*c**");
  });

  it("does not corrupt a bold opener when italic is toggled at its caret", () => {
    const state = stateWith("**bold**", 1);
    const edit = toggleInlineFormat(state, hardSelection(1, 1), "italic");
    expect(edit).toBeNull();
    expect(state.doc.toString()).toBe("**bold**");
    expect(inlineFormatActive(state, hardSelection(1, 1), "italic")).toBe(false);
  });

  it("inlineFormatActive reflects enclosing and delimiter matches", () => {
    const start = select("some **bold** text", 7, 11);
    expect(inlineFormatActive(start, hardSelection(7, 11), "bold")).toBe(true);
    expect(inlineFormatActive(start, hardSelection(7, 11), "italic")).toBe(false);
    const delimited = select("**bold**", 0, 8);
    expect(inlineFormatActive(delimited, hardSelection(0, 8), "bold")).toBe(true);
  });
});

describe("links", () => {
  it("wrapLink turns the selection into a markdown link and keeps the text selected", () => {
    const start = select("read docs now", 5, 9);
    const wrapped = apply(start, wrapLink(start, hardSelection(5, 9), "https://example.com"));
    expect(wrapped.doc).toBe("read [docs](https://example.com) now");
    expect([wrapped.anchor, wrapped.head]).toEqual([6, 10]);
    expect(selectionInLink(wrapped.state, hardSelection(6, 10))).toBe(true);
  });

  it("wrapLink requires a non-empty url", () => {
    const start = select("docs", 0, 4);
    expect(wrapLink(start, hardSelection(0, 4), "   ")).toBeNull();
  });

  it("removeLinkIfPresent unwraps a markdown link from inside its text", () => {
    const doc = "see [docs](https://example.com) now";
    const start = select(doc, 5, doc.indexOf(") now") + 1);
    const result = apply(
      start,
      removeLinkIfPresent(start, hardSelection(5, doc.indexOf(") now") + 1)),
    );
    expect(result.doc).toBe("see docs now");
    expect([result.anchor, result.head]).toEqual([4, 8]);
  });

  it("removeLinkIfPresent works with a partial text selection and a full selection", () => {
    const doc = "[read docs](https://example.com)";
    const partial = select(doc, 2, 6);
    const partialResult = apply(partial, removeLinkIfPresent(partial, hardSelection(2, 6)));
    expect(partialResult.doc).toBe("read docs");
    expect([partialResult.anchor, partialResult.head]).toEqual([1, 5]);

    const whole = select(doc, 0, doc.length);
    const wholeResult = apply(whole, removeLinkIfPresent(whole, hardSelection(0, doc.length)));
    expect(wholeResult.doc).toBe("read docs");
    expect([wholeResult.anchor, wholeResult.head]).toEqual([0, 9]);
  });

  it("treats a reversed selection inside a link as link-active", () => {
    const doc = "see [docs](https://example.com) now";
    const from = doc.indexOf("docs");
    const start = select(doc, from + 4, from);
    expect(selectionInLink(start, hardSelection(from + 4, from))).toBe(true);
  });

  it("removeLinkIfPresent unwraps wikilinks including aliased display text", () => {
    const plain = "prefix [[target]] suffix";
    const plainStart = select(plain, 8, 16);
    expect(selectionInLink(plainStart, hardSelection(8, 16))).toBe(true);
    const plainResult = apply(plainStart, removeLinkIfPresent(plainStart, hardSelection(8, 16)));
    expect(plainResult.doc).toBe("prefix target suffix");
    expect([plainResult.anchor, plainResult.head]).toEqual([7, 13]);

    const aliased = "[[target|display]]";
    const aliasStart = select(aliased, 9, 16);
    const aliasResult = apply(aliasStart, removeLinkIfPresent(aliasStart, hardSelection(9, 16)));
    expect(aliasResult.doc).toBe("display");
    expect([aliasResult.anchor, aliasResult.head]).toEqual([0, 7]);
  });
});

describe("block formatting", () => {
  it("toggles bullet list on the selected lines and back off", () => {
    const start = select("alpha\nbeta", 0, 10);
    const wrapped = apply(start, toggleBlockFormat(start, hardSelection(0, 10), "bullet"));
    expect(wrapped.doc).toBe("- alpha\n- beta");
    expect(
      blockFormatActive(wrapped.state, hardSelection(wrapped.anchor, wrapped.head), "bullet"),
    ).toBe(true);

    const unwrapped = apply(
      wrapped.state,
      toggleBlockFormat(wrapped.state, hardSelection(wrapped.anchor, wrapped.head), "bullet"),
    );
    expect(unwrapped.doc).toBe("alpha\nbeta");
  });

  it("toggling a list on a cursor at line start leaves the cursor after the marker", () => {
    const start = stateWith("alpha", 0);
    const result = apply(start, toggleBlockFormat(start, hardSelection(0, 0), "bullet"));
    expect(result.doc).toBe("- alpha");
    expect([result.anchor, result.head]).toEqual([2, 2]);

    const off = apply(result.state, toggleBlockFormat(result.state, hardSelection(2, 2), "bullet"));
    expect(off.doc).toBe("alpha");
    expect([off.anchor, off.head]).toEqual([0, 0]);
  });

  it("numbers ordered list lines and converts from bullets", () => {
    const start = select("alpha\nbeta\ngamma\n", 0, 17);
    const ordered = apply(start, toggleBlockFormat(start, hardSelection(0, 17), "ordered"));
    expect(ordered.doc).toBe("1. alpha\n2. beta\n3. gamma\n");

    const bullets = select("- alpha\n- beta", 0, 14);
    const converted = apply(bullets, toggleBlockFormat(bullets, hardSelection(0, 14), "ordered"));
    expect(converted.doc).toBe("1. alpha\n2. beta");

    const off = apply(
      converted.state,
      toggleBlockFormat(
        converted.state,
        hardSelection(converted.anchor, converted.head),
        "ordered",
      ),
    );
    expect(off.doc).toBe("alpha\nbeta");
  });

  it("toggles task lists and converts bullets to tasks", () => {
    const start = select("alpha\nbeta", 0, 10);
    const tasks = apply(start, toggleBlockFormat(start, hardSelection(0, 10), "task"));
    expect(tasks.doc).toBe("- [ ] alpha\n- [ ] beta");
    expect(blockFormatActive(tasks.state, hardSelection(tasks.anchor, tasks.head), "task")).toBe(
      true,
    );

    const bullets = select("- alpha\n- beta", 0, 14);
    const converted = apply(bullets, toggleBlockFormat(bullets, hardSelection(0, 14), "task"));
    expect(converted.doc).toBe("- [ ] alpha\n- [ ] beta");

    const off = apply(tasks.state, toggleBlockFormat(tasks.state, hardSelection(0, 15), "task"));
    expect(off.doc).toBe("alpha\nbeta");
  });

  it("toggles blockquotes and only prefixes unquoted lines in mixed selections", () => {
    const start = select("alpha\nbeta", 0, 10);
    const quoted = apply(start, toggleBlockFormat(start, hardSelection(0, 10), "quote"));
    expect(quoted.doc).toBe("> alpha\n> beta");
    expect(
      blockFormatActive(quoted.state, hardSelection(quoted.anchor, quoted.head), "quote"),
    ).toBe(true);

    const off = apply(
      quoted.state,
      toggleBlockFormat(quoted.state, hardSelection(quoted.anchor, quoted.head), "quote"),
    );
    expect(off.doc).toBe("alpha\nbeta");

    const mixed = select("> alpha\nbeta", 0, 12);
    const completed = apply(mixed, toggleBlockFormat(mixed, hardSelection(0, 12), "quote"));
    expect(completed.doc).toBe("> alpha\n> beta");
  });

  it("wraps and unwraps a fenced code block around the selected lines", () => {
    const start = select("code", 0, 4);
    const wrapped = apply(start, toggleBlockFormat(start, hardSelection(0, 4), "codeblock"));
    expect(wrapped.doc).toBe("```\ncode\n```");
    expect([wrapped.anchor, wrapped.head]).toEqual([4, 8]);
    expect(blockFormatActive(wrapped.state, hardSelection(4, 8), "codeblock")).toBe(true);

    const unwrapped = apply(
      wrapped.state,
      toggleBlockFormat(wrapped.state, hardSelection(4, 8), "codeblock"),
    );
    expect(unwrapped.doc).toBe("code");
    expect([unwrapped.anchor, unwrapped.head]).toEqual([0, 4]);
  });

  it("removes enclosing fences for a selection inside an existing code block", () => {
    const doc = "x\n\n```js\ncode\n```\n\ny";
    const start = select(doc, 9, 13);
    const result = apply(start, toggleBlockFormat(start, hardSelection(9, 13), "codeblock"));
    expect(result.doc).toBe("x\n\ncode\n\ny");
    expect([result.anchor, result.head]).toEqual([3, 7]);
  });

  it("last-line trailing newline is not included when toggling lists", () => {
    const start = select("alpha\nbeta\n", 0, 10);
    const result = apply(start, toggleBlockFormat(start, hardSelection(0, 10), "bullet"));
    expect(result.doc).toBe("- alpha\n- beta\n");
  });

  it("task list lines with ordered markers convert to other list kinds", () => {
    const start = select("- [ ] one\n- [x] two", 0, 19);
    const ordered = apply(start, toggleBlockFormat(start, hardSelection(0, 19), "ordered"));
    expect(ordered.doc).toBe("1. one\n2. two");
  });
});
