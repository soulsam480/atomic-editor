import { syntaxTree } from "@codemirror/language";
import { ChangeSet, type EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

export interface FormatEdit {
  changes: TextChange[];
  selection: { anchor: number; head: number };
}

export interface SelectionLike {
  anchor: number;
  head: number;
}

export type InlineFormat = "bold" | "italic" | "strike" | "code" | "highlight";
export type BlockFormat = "bullet" | "ordered" | "task" | "quote" | "codeblock";

interface InlineSpec {
  marker: string;
  variants: string[];
  nodes: string[];
}

const INLINE_SPECS: Record<InlineFormat, InlineSpec> = {
  bold: { marker: "**", variants: ["**", "__"], nodes: ["StrongEmphasis"] },
  italic: { marker: "*", variants: ["*", "_"], nodes: ["Emphasis"] },
  strike: { marker: "~~", variants: ["~~"], nodes: ["Strikethrough"] },
  code: { marker: "`", variants: ["`"], nodes: ["InlineCode"] },
  highlight: { marker: "==", variants: ["=="], nodes: ["Highlight"] },
};

interface InlineMatch {
  openFrom: number;
  openTo: number;
  closeFrom: number;
  closeTo: number;
}

function trimRange(doc: EditorState["doc"], from: number, to: number) {
  let start = from;
  let end = to;
  while (start < end && /\s/.test(doc.sliceString(start, start + 1))) start++;
  while (end > start && /\s/.test(doc.sliceString(end - 1, end))) end--;
  return { start, end };
}

function sortChanges(changes: TextChange[]): TextChange[] {
  return [...changes].sort((a, b) => a.from - b.from || a.to - b.to);
}

function mapSelection(
  doc: EditorState["doc"],
  changes: TextChange[],
  selection: { anchor: number; head: number },
): { anchor: number; head: number } {
  const sorted = sortChanges(changes);
  if (sorted.length === 0) return { anchor: selection.anchor, head: selection.head };
  const set = ChangeSet.of(sorted, doc.length);
  if (selection.anchor === selection.head) {
    const mapped = set.mapPos(selection.anchor, 1);
    return { anchor: mapped, head: mapped };
  }
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  const mappedFrom = set.mapPos(from, 1);
  const mappedTo = set.mapPos(to, -1);
  return selection.anchor < selection.head
    ? { anchor: mappedFrom, head: mappedTo }
    : { anchor: mappedTo, head: mappedFrom };
}

export function findEnclosingNode(
  state: EditorState,
  from: number,
  to: number,
  names: readonly string[],
): SyntaxNode | null {
  const tree = syntaxTree(state);
  let best: SyntaxNode | null = null;
  const probes = [from, Math.max(from, to - 1)];
  for (const pos of probes) {
    for (const side of [1, -1] as const) {
      let node: SyntaxNode | null = tree.resolveInner(pos, side);
      for (; node; node = node.parent) {
        if (!names.includes(node.name)) continue;
        if (node.from > from || node.to < to) continue;
        const strict = from === to;
        if (strict && (node.from === pos || node.to === pos)) continue;
        if (!best || node.to - node.from < best.to - best.from) best = node;
      }
    }
  }
  return best;
}

function delimiterForNode(kind: InlineFormat, text: string): string | null {
  let open: string;
  switch (kind) {
    case "bold":
    case "italic":
    case "strike":
    case "code":
    case "highlight": {
      const match =
        kind === "code"
          ? /^(`+)/.exec(text)
          : kind === "bold"
            ? /^(\*\*|__)/.exec(text)
            : kind === "italic"
              ? /^(\*|_)/.exec(text)
              : kind === "strike"
                ? /^(~~)/.exec(text)
                : /^(==)/.exec(text);
      if (!match) return null;
      open = match[1];
      break;
    }
  }
  if (text.length <= open.length * 2) return null;
  if (!text.endsWith(open)) return null;
  if (kind === "italic" && (text.startsWith("**") || text.endsWith("**"))) return null;
  return open;
}

function markersAround(doc: EditorState["doc"], from: number, to: number, marker: string): boolean {
  if (from < marker.length || to + marker.length > doc.length) return false;
  const before = doc.sliceString(from - marker.length, from);
  const after = doc.sliceString(to, to + marker.length);
  if (before !== marker || after !== marker) return false;
  if (marker.length === 1) {
    const prev = doc.sliceString(from - 2, from - 1);
    const next = doc.sliceString(to + 1, to + 2);
    if (prev === marker || next === marker) return false;
  }
  return true;
}

function enclosingMatch(
  state: EditorState,
  from: number,
  to: number,
  kind: InlineFormat,
): InlineMatch | null {
  const node = findEnclosingNode(state, from, to, INLINE_SPECS[kind].nodes);
  if (!node) return null;
  const text = state.doc.sliceString(node.from, node.to);
  const delimiter = delimiterForNode(kind, text);
  if (!delimiter) return null;
  return {
    openFrom: node.from,
    openTo: node.from + delimiter.length,
    closeFrom: node.to - delimiter.length,
    closeTo: node.to,
  };
}

function findInlineMatch(
  state: EditorState,
  from: number,
  to: number,
  kind: InlineFormat,
): InlineMatch | null {
  const { doc } = state;
  const spec = INLINE_SPECS[kind];

  if (from === to) {
    for (const marker of spec.variants) {
      if (markersAround(doc, from, to, marker)) {
        const openFrom = from - marker.length;
        const closeTo = to + marker.length;
        if (markerConflictsWithEnclosing(state, kind, openFrom, closeTo)) continue;
        return {
          openFrom,
          openTo: from,
          closeFrom: from,
          closeTo,
        };
      }
    }
    return enclosingMatch(state, from, to, kind);
  }

  const { start, end } = trimRange(doc, from, to);
  if (start >= end) return null;

  const selected = doc.sliceString(start, end);
  for (const marker of spec.variants) {
    if (
      selected.length > marker.length * 2 &&
      selected.startsWith(marker) &&
      selected.endsWith(marker) &&
      (marker.length > 1 || (selected[1] !== marker && selected[selected.length - 2] !== marker))
    ) {
      return {
        openFrom: start,
        openTo: start + marker.length,
        closeFrom: end - marker.length,
        closeTo: end,
      };
    }
  }

  for (const marker of spec.variants) {
    if (markersAround(doc, start, end, marker)) {
      return {
        openFrom: start - marker.length,
        openTo: start,
        closeFrom: end,
        closeTo: end + marker.length,
      };
    }
  }

  return enclosingMatch(state, start, end, kind);
}

// The two `*` of a `**bold**` opener look like an empty `*|*` italic pair
// to `markersAround`. Reject that reading when the adjacent markers line
// up with the boundary of an enclosing emphasis node of another kind.
function markerConflictsWithEnclosing(
  state: EditorState,
  kind: InlineFormat,
  openFrom: number,
  closeTo: number,
): boolean {
  const other =
    kind === "italic"
      ? INLINE_SPECS.bold.nodes
      : kind === "bold"
        ? INLINE_SPECS.italic.nodes
        : null;
  if (!other) return false;
  const node = findEnclosingNode(state, openFrom + 1, closeTo - 1, other);
  return node !== null && (node.from === openFrom || node.to === closeTo);
}

function emptyCaretBlocked(state: EditorState, pos: number, kind: InlineFormat): boolean {
  const spec = INLINE_SPECS[kind];
  for (const marker of spec.variants) {
    if (!markersAround(state.doc, pos, pos, marker)) continue;
    if (markerConflictsWithEnclosing(state, kind, pos - marker.length, pos + marker.length)) {
      return true;
    }
  }
  return false;
}

function editFromMatch(
  doc: EditorState["doc"],
  match: InlineMatch,
  selection: { anchor: number; head: number },
): FormatEdit {
  const changes = sortChanges([
    { from: match.openFrom, to: match.openTo, insert: "" },
    { from: match.closeFrom, to: match.closeTo, insert: "" },
  ]);
  return { changes, selection: mapSelection(doc, changes, selection) };
}

export function toggleInlineFormat(
  state: EditorState,
  range: SelectionLike,
  kind: InlineFormat,
): FormatEdit | null {
  const { doc } = state;
  const from = Math.min(range.anchor, range.head);
  const to = Math.max(range.anchor, range.head);
  const selection = { anchor: range.anchor, head: range.head };

  const match = findInlineMatch(state, from, to, kind);
  if (match) return editFromMatch(doc, match, selection);

  const spec = INLINE_SPECS[kind];
  if (from === to) {
    if (emptyCaretBlocked(state, from, kind)) return null;
    const insert = spec.marker + spec.marker;
    return {
      changes: [{ from, to: from, insert }],
      selection: { anchor: from + spec.marker.length, head: from + spec.marker.length },
    };
  }

  const { start, end } = trimRange(doc, from, to);
  if (start >= end) return null;
  const selected = doc.sliceString(start, end);
  const marker = kind === "code" && selected.includes("`") ? "``" : spec.marker;
  const forward = range.anchor <= range.head;
  return {
    changes: sortChanges([
      { from: start, to: start, insert: marker },
      { from: end, to: end, insert: marker },
    ]),
    selection: forward
      ? { anchor: start + marker.length, head: end + marker.length }
      : { anchor: end + marker.length, head: start + marker.length },
  };
}

export function inlineFormatActive(
  state: EditorState,
  range: SelectionLike,
  kind: InlineFormat,
): boolean {
  const from = Math.min(range.anchor, range.head);
  const to = Math.max(range.anchor, range.head);
  return findInlineMatch(state, from, to, kind) !== null;
}

interface LinkTarget {
  from: number;
  to: number;
  display: string;
  displayFrom: number;
}

const MD_LINK_RE = /^\[([^\]]*)\]\([^)\n]*\)$/;
const WIKI_LINK_RE = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/;

function parseLinkTarget(
  start: number,
  end: number,
  text: string,
  isWiki: boolean,
): LinkTarget | null {
  if (isWiki) {
    const match = WIKI_LINK_RE.exec(text);
    if (!match) return null;
    const display = match[2] ?? match[1];
    const displayFrom = start + (match[2] !== undefined ? match[0].indexOf("|") + 1 : 2);
    return { from: start, to: end, display, displayFrom };
  }
  const match = MD_LINK_RE.exec(text);
  if (!match) return null;
  return { from: start, to: end, display: match[1], displayFrom: start + 1 };
}

function findWikiLinkAround(
  doc: EditorState["doc"],
  start: number,
  end: number,
): LinkTarget | null {
  const line = doc.lineAt(start);
  const text = line.text;
  const pattern = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const matchFrom = line.from + match.index;
    const matchTo = matchFrom + match[0].length;
    if (matchFrom <= start && matchTo >= end) {
      const display = match[2] ?? match[1];
      const displayFrom = matchFrom + (match[2] !== undefined ? match[0].indexOf("|") + 1 : 2);
      return { from: matchFrom, to: matchTo, display, displayFrom };
    }
  }
  return null;
}

function findLinkTarget(state: EditorState, from: number, to: number): LinkTarget | null {
  if (from > to) [from, to] = [to, from];
  if (from === to) return null;
  const { doc } = state;
  const { start, end } = trimRange(doc, from, to);
  if (start >= end) return null;

  const selected = doc.sliceString(start, end);
  const direct = parseLinkTarget(start, end, selected, selected.startsWith("[["));
  if (direct) return direct;

  const node = findEnclosingNode(state, start, end, ["Link"]);
  if (node) {
    const text = doc.sliceString(node.from, node.to);
    const target = parseLinkTarget(node.from, node.to, text, false);
    if (target) return target;
  }

  return findWikiLinkAround(doc, start, end);
}

export function selectionInLink(state: EditorState, range: SelectionLike): boolean {
  const from = Math.min(range.anchor, range.head);
  const to = Math.max(range.anchor, range.head);
  return findLinkTarget(state, from, to) !== null;
}

export function removeLinkIfPresent(state: EditorState, range: SelectionLike): FormatEdit | null {
  const from = Math.min(range.anchor, range.head);
  const to = Math.max(range.anchor, range.head);
  if (from === to) return null;
  const target = findLinkTarget(state, from, to);
  if (!target) return null;

  const displayTo = target.displayFrom + target.display.length;
  let anchor: number;
  let head: number;
  if (from >= target.displayFrom && to <= displayTo) {
    anchor = target.from + (from - target.displayFrom);
    head = target.from + (to - target.displayFrom);
  } else {
    anchor = target.from;
    head = target.from + target.display.length;
  }

  return {
    changes: [{ from: target.from, to: target.to, insert: target.display }],
    selection: range.anchor <= range.head ? { anchor, head } : { anchor: head, head: anchor },
  };
}

export function wrapLink(
  state: EditorState,
  range: SelectionLike,
  rawUrl: string,
): FormatEdit | null {
  const url = rawUrl.trim();
  const from = Math.min(range.anchor, range.head);
  const to = Math.max(range.anchor, range.head);
  if (!url || from === to) return null;
  const { doc } = state;
  const { start, end } = trimRange(doc, from, to);
  if (start >= end) return null;
  const text = doc.sliceString(start, end);
  const insert = `[${text}](${url})`;
  const forward = range.anchor <= range.head;
  return {
    changes: [{ from: start, to: end, insert }],
    selection: forward
      ? { anchor: start + 1, head: start + 1 + text.length }
      : { anchor: start + 1 + text.length, head: start + 1 },
  };
}

function selectedLines(doc: EditorState["doc"], from: number, to: number) {
  const startLine = doc.lineAt(from);
  let endPos = to;
  if (to > from) {
    const candidate = doc.lineAt(to);
    if (candidate.from === to) endPos = to - 1;
  }
  const endLine = doc.lineAt(Math.max(from, endPos));
  const lines = [];
  for (let number = startLine.number; number <= endLine.number; number++) {
    lines.push(doc.line(number));
  }
  return lines;
}

const QUOTE_PREFIX_RE = /^((?:[ \t]*>[ \t]?)*)/;
const LIST_PREFIX_RE = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;
const TASK_RE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[[ xX]\](?:[ \t]+|$)/;
const UNORDERED_RE = /^[ \t]*[-*+][ \t]+(?!\[[ xX]\](?:[ \t]|$))/;
const ORDERED_RE = /^[ \t]*\d+[.)][ \t]+(?!\[[ xX]\](?:[ \t]|$))/;
const QUOTED_RE = /^[ \t]*>[ \t]?/;

function splitQuotePrefix(text: string): { prefixLen: number; rest: string } {
  const match = QUOTE_PREFIX_RE.exec(text);
  const prefixLen = match ? match[0].length : 0;
  return { prefixLen, rest: text.slice(prefixLen) };
}

function lineMatchesFormat(text: string, format: BlockFormat): boolean {
  if (format === "quote") return QUOTED_RE.test(text);
  const rest = splitQuotePrefix(text).rest;
  switch (format) {
    case "bullet":
      return UNORDERED_RE.test(rest);
    case "ordered":
      return ORDERED_RE.test(rest);
    case "task":
      return TASK_RE.test(rest);
    case "codeblock":
      return false;
  }
}

function listPrefixRange(
  line: { from: number; text: string },
  format: BlockFormat,
): { from: number; to: number } | null {
  if (format === "quote") {
    const match = QUOTED_RE.exec(line.text);
    return match ? { from: line.from, to: line.from + match[0].length } : null;
  }
  const { prefixLen, rest } = splitQuotePrefix(line.text);
  const match = LIST_PREFIX_RE.exec(rest);
  return match
    ? { from: line.from + prefixLen, to: line.from + prefixLen + match[0].length }
    : null;
}

export function blockFormatActive(
  state: EditorState,
  range: SelectionLike,
  format: BlockFormat,
): boolean {
  const from = Math.min(range.anchor, range.head);
  const to = Math.max(range.anchor, range.head);
  if (format === "codeblock") {
    return findEnclosingNode(state, from, to, ["FencedCode"]) !== null;
  }
  const lines = selectedLines(state.doc, from, to);
  return lines.every((line) => lineMatchesFormat(line.text, format));
}

function toggleCodeBlock(state: EditorState, range: SelectionLike): FormatEdit | null {
  const { doc } = state;
  const from = Math.min(range.anchor, range.head);
  const to = Math.max(range.anchor, range.head);
  const selection = { anchor: range.anchor, head: range.head };
  const fence = findEnclosingNode(state, from, to, ["FencedCode"]);

  if (fence) {
    const openLine = doc.lineAt(fence.from);
    const lastLine = doc.lineAt(fence.to);
    const openMatch = /^(\s{0,3})(`{3,}|~{3,})/.exec(openLine.text);
    if (!openMatch) return null;
    const markerChar = openMatch[2][0] === "`" ? "`" : "~";
    const markerLen = openMatch[2].length;
    const closingPattern = new RegExp(`^\\s{0,3}${markerChar}{${markerLen},}\\s*$`);
    const hasClosing = lastLine.number > openLine.number && closingPattern.test(lastLine.text);
    const changes: TextChange[] = [];
    const openEnd = openLine.to < doc.length ? openLine.to + 1 : openLine.to;
    if (hasClosing && lastLine.from <= openEnd) {
      changes.push({ from: openLine.from, to: lastLine.to, insert: "" });
    } else {
      changes.push({ from: openLine.from, to: openEnd, insert: "" });
      if (hasClosing) {
        changes.push({ from: Math.max(0, lastLine.from - 1), to: lastLine.to, insert: "" });
      }
    }
    return { changes: sortChanges(changes), selection: mapSelection(doc, changes, selection) };
  }

  const lines = selectedLines(doc, from, to);
  const first = lines[0];
  const last = lines[lines.length - 1];
  const changes = sortChanges([
    { from: first.from, to: first.from, insert: "```\n" },
    { from: last.to, to: last.to, insert: "\n```" },
  ]);
  return { changes, selection: mapSelection(doc, changes, selection) };
}

export function toggleBlockFormat(
  state: EditorState,
  range: SelectionLike,
  format: BlockFormat,
): FormatEdit | null {
  if (format === "codeblock") return toggleCodeBlock(state, range);

  const { doc } = state;
  const from = Math.min(range.anchor, range.head);
  const to = Math.max(range.anchor, range.head);
  const selection = { anchor: range.anchor, head: range.head };
  const lines = selectedLines(doc, from, to);
  const allActive = lines.every((line) => lineMatchesFormat(line.text, format));
  const changes: TextChange[] = [];

  if (allActive) {
    for (const line of lines) {
      const range = listPrefixRange(line, format);
      if (range) changes.push({ from: range.from, to: range.to, insert: "" });
    }
  } else if (format === "quote") {
    for (const line of lines) {
      if (QUOTED_RE.test(line.text)) continue;
      changes.push({ from: line.from, to: line.from, insert: "> " });
    }
  } else {
    lines.forEach((line, index) => {
      const { prefixLen, rest } = splitQuotePrefix(line.text);
      const match = LIST_PREFIX_RE.exec(rest);
      const removeLen = match ? match[0].length : 0;
      const insert =
        format === "bullet" ? "- " : format === "ordered" ? `${index + 1}. ` : "- [ ] ";
      changes.push({
        from: line.from + prefixLen,
        to: line.from + prefixLen + removeLen,
        insert,
      });
    });
  }

  if (changes.length === 0) return null;
  return { changes: sortChanges(changes), selection: mapSelection(doc, changes, selection) };
}
