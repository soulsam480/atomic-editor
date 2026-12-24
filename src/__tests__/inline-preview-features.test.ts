import { afterEach, describe, expect, it, vi } from "vitest";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorView, type DecorationSet, type WidgetType } from "@codemirror/view";
import {
  buildAtomicRanges,
  escapeBlockSourceTarget,
  inlinePreview,
  taskMarkerToggle,
} from "../inline-preview";
import { buildMermaidBlocks, mermaidBlocks, mermaidFences } from "../mermaid-blocks";
import { readOnlyExtension } from "../read-only";
import { createEditorRuntime, type EditorRuntime } from "../editor-runtime";

const runtimes: EditorRuntime[] = [];
const hosts: HTMLElement[] = [];
const views: EditorView[] = [];

function mount(
  markdownSource: string,
  options: Partial<Parameters<typeof createEditorRuntime>[1]> = {},
) {
  const host = document.createElement("div");
  host.style.width = "600px";
  host.style.height = "400px";
  document.body.appendChild(host);
  hosts.push(host);
  const runtime = createEditorRuntime(host, { markdown: markdownSource, ...options });
  runtimes.push(runtime);
  return { host, runtime };
}

function makeView(
  doc: string,
  extensions: Extension[],
  selection?: { anchor: number; head?: number },
) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  hosts.push(host);
  const view = new EditorView({
    parent: host,
    state: EditorState.create({ doc, selection, extensions }),
  });
  views.push(view);
  return view;
}

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.destroy();
  for (const view of views.splice(0)) view.destroy();
  for (const host of hosts.splice(0)) host.remove();
  vi.restoreAllMocks();
});

function markdownState(doc: string, anchor?: number): EditorState {
  return EditorState.create({
    doc,
    selection: anchor === undefined ? undefined : { anchor },
    extensions: [markdown({ base: markdownLanguage })],
  });
}

function collect(
  deco: DecorationSet,
  length: number,
): {
  from: number;
  to: number;
  cls?: string;
  attrs?: Record<string, string>;
  widget?: WidgetType;
}[] {
  const found: {
    from: number;
    to: number;
    cls?: string;
    attrs?: Record<string, string>;
    widget?: WidgetType;
  }[] = [];
  deco.between(0, length, (from, to, value) => {
    const spec = value.spec as {
      class?: string;
      attributes?: Record<string, string>;
      widget?: WidgetType;
    };
    found.push({
      from,
      to,
      cls: spec.class,
      attrs: spec.attributes,
      widget: spec.widget,
    });
  });
  return found;
}

describe("buildAtomicRanges", () => {
  it("makes hidden syntax atomic but leaves the active line's marks navigable", () => {
    const doc = "**bold** plain *ital*\nsecond line";
    const outside = markdownState(doc, doc.length);
    expect(
      collect(buildAtomicRanges(outside, true), doc.length).map((d) => [d.from, d.to]),
    ).toEqual([
      [0, 2],
      [6, 8],
      [15, 16],
      [20, 21],
    ]);

    // The fork reveals all syntax on the cursor's line, so marks on the
    // active first line are not atomic while the second line's are not
    // affected here.
    const inside = markdownState(doc, 4);
    expect(collect(buildAtomicRanges(inside, true), doc.length).map((d) => [d.from, d.to])).toEqual(
      [],
    );
  });

  it("makes hidden link syntax atomic only when the cursor is outside the link", () => {
    const doc = "[label](https://example.com) after";
    const outside = markdownState(doc, doc.length);
    const ranges = collect(buildAtomicRanges(outside, true), doc.length);
    expect(ranges.some((d) => d.from === 0 && d.to === 1)).toBe(true);
    expect(ranges.some((d) => d.from === doc.indexOf("https") && d.to === doc.indexOf(")"))).toBe(
      true,
    );

    const inside = markdownState(doc, doc.indexOf("label") + 2);
    const revealed = collect(buildAtomicRanges(inside, true), doc.length);
    expect(revealed.some((d) => d.from === doc.indexOf("https"))).toBe(false);
  });

  it("is empty when unfocused or read-only", () => {
    const doc = "**bold**";
    expect(collect(buildAtomicRanges(markdownState(doc, 4), false), doc.length)).toEqual([]);
    const readOnly = EditorState.create({
      doc,
      selection: { anchor: 4 },
      extensions: [markdown({ base: markdownLanguage }), readOnlyExtension(true)],
    });
    expect(collect(buildAtomicRanges(readOnly, true), doc.length)).toEqual([]);
  });

  it("keeps active raw quote markers navigable", () => {
    const doc = "> quoted";
    const active = markdownState(doc, 3);
    expect(collect(buildAtomicRanges(active, true), doc.length).some((d) => d.from === 0)).toBe(
      false,
    );
    const multi = markdownState(`${doc}\n\nother`, doc.length + 2);
    expect(
      collect(buildAtomicRanges(multi, true), multi.doc.length).some(
        (d) => d.from === 0 && d.to === 2,
      ),
    ).toBe(true);
  });
});

describe("empty document placeholder", () => {
  it("shows only for an empty editable document", () => {
    const { host } = mount("");
    expect(host.querySelector(".cm-atomic-placeholder")).not.toBeNull();

    const { host: filled } = mount("hello");
    expect(filled.querySelector(".cm-atomic-placeholder")).toBeNull();

    const { host: readOnly } = mount("", { readOnly: true });
    expect(readOnly.querySelector(".cm-atomic-placeholder")).toBeNull();
  });
});

describe("escapeBlockSourceTarget", () => {
  it("returns a target at document end for table, mermaid and image blocks", () => {
    const table = "| A | B |\n| --- | --- |\n| 1 | 2 |";
    const tableState = markdownState(table, table.indexOf("1"));
    expect(escapeBlockSourceTarget(tableState)).toBe(table.length);

    const mermaid = "```mermaid\ngraph TD\n  A --> B\n```";
    const mermaidState = markdownState(mermaid, mermaid.indexOf("graph"));
    const target = escapeBlockSourceTarget(mermaidState);
    expect(target).toBe(mermaid.length);
    const next = mermaidState.update({ selection: { anchor: target! } }).state;
    expect(collect(buildMermaidBlocks(next), next.doc.length)).toHaveLength(1);

    const image = "before\n![alt](img.png)";
    const imageState = markdownState(image, image.indexOf("alt"));
    expect(escapeBlockSourceTarget(imageState)).toBe(image.length);
  });

  it("moves out of a middle-of-document mermaid fence and image source", () => {
    const mermaid = "```mermaid\ngraph TD\n  A --> B\n```\n\nafter";
    const mermaidState = markdownState(mermaid, mermaid.indexOf("graph"));
    expect(escapeBlockSourceTarget(mermaidState)).toBe(mermaid.indexOf("\n\nafter") + 1);

    const image = "before\n![alt](img.png)\nafter";
    const imageState = markdownState(image, image.indexOf("alt"));
    expect(escapeBlockSourceTarget(imageState)).toBe(image.indexOf(")\nafter") + 2);
  });

  it("returns null outside block source edits and in read-only mode", () => {
    expect(escapeBlockSourceTarget(markdownState("just text", 2))).toBeNull();
    const doc = "| A |\n| --- |\n| 1 |";
    const readOnly = EditorState.create({
      doc,
      selection: { anchor: doc.indexOf("1") },
      extensions: [markdown({ base: markdownLanguage }), readOnlyExtension(true)],
    });
    expect(escapeBlockSourceTarget(readOnly)).toBeNull();
  });

  it("hides the image source after escaping to the end of the document", () => {
    const markdownSource = "before\n![alt](img.png)";
    const { runtime } = mount(markdownSource);
    runtime.view.focus();
    const altPos = markdownSource.indexOf("alt");
    runtime.view.dispatch({ selection: { anchor: altPos } });
    expect(runtime.view.dom.textContent).toContain("![alt]");

    const target = escapeBlockSourceTarget(runtime.view.state);
    expect(target).toBe(markdownSource.length);
    runtime.view.dispatch({ selection: { anchor: target! } });
    expect(runtime.view.dom.textContent).not.toContain("![alt]");
  });
});

describe("task checkbox guards", () => {
  it("toggles markers through taskMarkerToggle", () => {
    const state = markdownState("- [ ] task", 0);
    const pos = state.doc.toString().indexOf("[ ]");
    const check = taskMarkerToggle(state, pos);
    expect(check).toEqual({ from: pos, to: pos + 3, insert: "[x]" });
    const checked = state.update({ changes: check! }).state;
    expect(taskMarkerToggle(checked, pos)).toEqual({ from: pos, to: pos + 3, insert: "[ ]" });
    expect(taskMarkerToggle(state, 0)).toBeNull();
    expect(taskMarkerToggle(state, -1)).toBeNull();
  });

  it("disables and labels the checkbox, and blocks toggles in read-only", () => {
    const onMarkdownChange = vi.fn();
    const { host, runtime } = mount("- [ ] buy milk", { readOnly: true, onMarkdownChange });
    const checkbox = host.querySelector<HTMLInputElement>("input.cm-atomic-task-checkbox");
    expect(checkbox).not.toBeNull();
    expect(checkbox?.disabled).toBe(true);
    expect(checkbox?.tabIndex).toBe(-1);
    expect(checkbox?.getAttribute("aria-label")).toBe("Mark task as done");

    checkbox?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(onMarkdownChange).not.toHaveBeenCalled();
    expect(runtime.handle.getMarkdown()).toBe("- [ ] buy milk");

    runtime.setReadOnly(false);
    const editable = host.querySelector<HTMLInputElement>("input.cm-atomic-task-checkbox");
    expect(editable?.disabled).toBe(false);
    expect(editable?.tabIndex).toBe(0);
    expect(editable?.getAttribute("aria-label")).toBe("Mark task as done");
    editable?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(runtime.handle.getMarkdown()).toBe("- [x] buy milk");
  });
});

describe("mermaid empty fences and reconfigure", () => {
  it("renders an empty mermaid fence as an empty-diagram card", () => {
    const doc = "```mermaid\n```";
    const state = markdownState(doc, 0);
    expect(mermaidFences(state)).toEqual([{ from: 0, to: doc.length, code: "" }]);
    const deco = buildMermaidBlocks(state, { includeSelection: false });
    const widget = collect(deco, doc.length)[0]?.widget;
    expect(widget).toBeDefined();
    const dom = widget!.toDOM({} as EditorView);
    expect(dom.classList.contains("cm-atomic-mermaid-empty")).toBe(true);
    const placeholder = dom.querySelector(".cm-atomic-mermaid-placeholder");
    expect(placeholder?.textContent).toBe("Empty mermaid diagram");
  });

  it("rebuilds decorations on a reconfigure transaction", () => {
    const flow = "```mermaid\nflowchart TD\n  A --> B\n```";
    const inside = flow.indexOf("flowchart");
    const compartment = new Compartment();
    const view = makeView(
      flow,
      [markdown({ base: markdownLanguage }), compartment.of([]), mermaidBlocks()],
      { anchor: inside },
    );
    // create() ignores the initial selection, so the widget starts rendered.
    expect(view.dom.querySelector(".cm-atomic-mermaid")).not.toBeNull();

    view.dispatch({ effects: compartment.reconfigure([]) });
    expect(view.dom.querySelector(".cm-atomic-mermaid")).toBeNull();
  });

  it("treats the fence end boundary as outside the selection", () => {
    const flow = "```mermaid\nflowchart TD\n  A --> B\n```";
    const state = markdownState(flow, flow.length);
    expect(collect(buildMermaidBlocks(state), flow.length)).toHaveLength(1);
  });
});

describe("focus gating", () => {
  it("only reveals the active line while the editor has focus", () => {
    const { runtime } = mount("# Heading\n\nbody");
    const content = runtime.view.contentDOM;
    expect(content.textContent).not.toContain("# Heading");

    runtime.view.focus();
    runtime.view.dispatch({ selection: { anchor: 1 } });
    expect(content.textContent).toContain("# Heading");
  });
});

describe("tight list Enter", () => {
  function pressEnter(runtime: EditorRuntime): void {
    runtime.view.focus();
    runtime.view.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
  }

  it("exits instead of inserting a blank line on an empty second bullet", () => {
    const { runtime } = mount("- apple\n- ");
    runtime.view.dispatch({ selection: { anchor: runtime.view.state.doc.length } });
    pressEnter(runtime);
    expect(runtime.handle.getMarkdown()).toBe("- apple\n");
  });

  it("exits on an empty second ordered item", () => {
    const { runtime } = mount("1. apple\n2. ");
    runtime.view.dispatch({ selection: { anchor: runtime.view.state.doc.length } });
    pressEnter(runtime);
    expect(runtime.handle.getMarkdown()).toBe("1. apple\n");
  });

  it("exits an empty task item and continues a non-empty one", () => {
    const { runtime } = mount("- [ ] task\n- [ ] ");
    runtime.view.dispatch({ selection: { anchor: runtime.view.state.doc.length } });
    pressEnter(runtime);
    expect(runtime.handle.getMarkdown()).toBe("- [ ] task\n");

    runtime.view.dispatch({
      changes: { from: 0, to: runtime.view.state.doc.length, insert: "- [ ] task" },
      selection: { anchor: "- [ ] task".length },
    });
    pressEnter(runtime);
    expect(runtime.handle.getMarkdown()).toBe("- [ ] task\n- [ ] ");
  });
});

describe("link pointer selection", () => {
  it("snaps pointer selection endpoints out of hidden link syntax", () => {
    const doc = "Before [the docs](https://example.com/path) after";
    const view = makeView(doc, [markdown({ base: markdownLanguage }), inlinePreview()]);
    const labelFrom = doc.indexOf("the docs");
    const labelTo = labelFrom + "the docs".length;

    view.dispatch({
      selection: { anchor: labelFrom, head: labelTo + 2 },
      userEvent: "select.pointer",
    });
    expect(view.state.selection.main.from).toBe(labelFrom);
    expect(view.state.selection.main.to).toBe(labelTo);

    view.dispatch({
      selection: { anchor: labelTo + 2, head: labelFrom },
      userEvent: "select.pointer",
    });
    expect(view.state.selection.main.from).toBe(labelFrom);
    expect(view.state.selection.main.to).toBe(labelTo);
  });
});

describe("unsafe links", () => {
  it("never renders a live anchor href and blocks default javascript opens", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const { host } = mount("See [bad](javascript:alert(1)).", { readOnly: true });
    expect(host.querySelector("a[href]")).toBeNull();
    const link = host.querySelector<HTMLElement>(".cm-atomic-link");
    expect(link).not.toBeNull();
    link?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    expect(open).not.toHaveBeenCalled();
  });

  it("blocks default javascript opens from table cell links", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const { host } = mount("| A |\n| --- |\n| [bad](javascript:alert(1)) |");
    expect(host.querySelector("a[href]")).toBeNull();
    const icon = host.querySelector<HTMLElement>(".cm-atomic-link-icon");
    expect(icon).not.toBeNull();
    icon?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    expect(open).not.toHaveBeenCalled();
  });
});
