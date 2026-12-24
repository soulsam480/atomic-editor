import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, Prec, StateEffect, StateField, } from "@codemirror/state";
import { insertNewlineContinueMarkupCommand } from "@codemirror/lang-markdown";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, } from "@codemirror/view";
import { treeGrowthEffect, treeProgressPlugin } from "./tree-progress";
import { readOnlyFacet } from "./read-only";
import { safeExternalUrl } from "./url-safety";
function defaultOnLinkClick(url) {
    const safe = safeExternalUrl(url);
    if (!safe)
        return;
    try {
        window.open(safe, "_blank", "noopener,noreferrer");
    }
    catch {
        // window.open can throw in sandboxed iframes etc. — silent failure
        // is fine; the caller can supply an opener that handles this.
    }
}
const FREEZE_TAIL_MS = 100;
// ---- freeze plumbing -----------------------------------------------------
const setFrozen = StateEffect.define();
export const previewFrozenField = StateField.define({
    create: () => false,
    update(prev, tr) {
        for (const effect of tr.effects) {
            if (effect.is(setFrozen))
                return effect.value;
        }
        return prev;
    },
});
function linkIconHitTarget(event, root) {
    const target = event.target;
    if (!(target instanceof Element))
        return null;
    const linkEl = target.closest(".cm-atomic-link");
    if (!linkEl || (root && !root.contains(linkEl)))
        return null;
    // The icon is a `::after` pseudo-element, so it doesn't have its own
    // event target. Compute the same trailing hit-zone used by the click
    // opener and treat pointerdown in that zone as "on the icon", not
    // "inside editable link text".
    const rects = Array.from(linkEl.getClientRects());
    if (rects.length === 0)
        return null;
    const lastRect = rects[rects.length - 1];
    const emSize = parseFloat(window.getComputedStyle(linkEl).fontSize);
    const iconZone = emSize * 1.25;
    const onIcon = event.clientX >= lastRect.right - iconZone &&
        event.clientX <= lastRect.right &&
        event.clientY >= lastRect.top &&
        event.clientY <= lastRect.bottom;
    return onIcon ? linkEl : null;
}
// Whole-link hit test, used in read-only mode where the entire link
// (text + icon) is the open affordance. Mirrors `linkIconHitTarget`'s
// containment check but without the trailing-icon zone restriction.
function linkElementFromEvent(event, root) {
    const target = event.target;
    if (!(target instanceof Element))
        return null;
    const linkEl = target.closest(".cm-atomic-link");
    if (!linkEl || (root && !root.contains(linkEl)))
        return null;
    return linkEl;
}
// Tracks mouse state on the editor and drives the freeze flag. We listen
// on the content DOM for pointerdown and on the window for pointerup —
// users can release outside the editor after a drag, and we'd miss the
// up event if we listened on the content DOM only.
const freezeMousePlugin = ViewPlugin.fromClass(class {
    constructor(view) {
        Object.defineProperty(this, "view", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: view
        });
        Object.defineProperty(this, "down", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: false
        });
        Object.defineProperty(this, "releaseTimer", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: null
        });
        Object.defineProperty(this, "onDown", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: (event) => {
                if (event.button !== 0)
                    return;
                // Read-only never reveals, so there's nothing to freeze. Bail
                // before any of the selection/icon plumbing runs.
                if (this.view.state.facet(readOnlyFacet))
                    return;
                // Only freeze when the pointerdown lands inside the content. The
                // scrollbar (on the outer .cm-scroller) would otherwise engage the
                // freeze too — which keeps decorations stale for the whole drag
                // and the syntax only "pops in" on release. Gesture/wheel scroll
                // doesn't have this issue because it never fires a pointerdown on
                // the scrollbar chrome.
                const target = event.target;
                if (!(target instanceof Node) || !this.view.contentDOM.contains(target)) {
                    return;
                }
                if (linkIconHitTarget(event, this.view.contentDOM)) {
                    // Let the follow-up click open the link, but stop CM6 from
                    // interpreting the icon press as a text-editing click. Without
                    // this, pointerdown moves the selection into the Link node and
                    // reveals `[label](url)` before the click handler opens it.
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    return;
                }
                this.down = true;
                if (this.releaseTimer != null) {
                    window.clearTimeout(this.releaseTimer);
                    this.releaseTimer = null;
                }
                if (!this.view.state.field(previewFrozenField)) {
                    this.view.dispatch({ effects: setFrozen.of(true) });
                }
            }
        });
        Object.defineProperty(this, "onUp", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: () => {
                if (!this.down)
                    return;
                this.down = false;
                if (this.releaseTimer != null)
                    window.clearTimeout(this.releaseTimer);
                this.releaseTimer = window.setTimeout(() => {
                    this.releaseTimer = null;
                    if (!this.view.state.field(previewFrozenField))
                        return;
                    try {
                        this.view.dispatch({ effects: setFrozen.of(false) });
                    }
                    catch {
                        // view destroyed while timer was pending.
                    }
                }, FREEZE_TAIL_MS);
            }
        });
        // Capture-phase listener on view.dom so we dispatch setFrozen(true)
        // BEFORE CM6's own pointerdown handler runs its selection logic.
        // Without capture, CM6's listener can win the order race and
        // rebuild decorations (revealing `# `/`**`) before we freeze.
        view.dom.addEventListener("pointerdown", this.onDown, true);
        window.addEventListener("pointerup", this.onUp);
        window.addEventListener("pointercancel", this.onUp);
    }
    update(_) {
        // No-op — we don't drive freeze off doc changes.
    }
    destroy() {
        this.view.dom.removeEventListener("pointerdown", this.onDown, true);
        window.removeEventListener("pointerup", this.onUp);
        window.removeEventListener("pointercancel", this.onUp);
        if (this.releaseTimer != null)
            window.clearTimeout(this.releaseTimer);
    }
});
// ---- decoration building --------------------------------------------------
const LINE_CLASS_BY_BLOCK = {
    ATXHeading1: "cm-atomic-h1",
    ATXHeading2: "cm-atomic-h2",
    ATXHeading3: "cm-atomic-h3",
    ATXHeading4: "cm-atomic-h4",
    ATXHeading5: "cm-atomic-h5",
    ATXHeading6: "cm-atomic-h6",
    SetextHeading1: "cm-atomic-h1",
    SetextHeading2: "cm-atomic-h2",
    Blockquote: "cm-atomic-blockquote",
    FencedCode: "cm-atomic-fenced-code",
};
const HIDEABLE_SYNTAX = new Set([
    "HeaderMark",
    "EmphasisMark",
    "CodeMark",
    "CodeInfo",
    "LinkMark",
    "LinkTitle",
    "StrikethroughMark",
    "HighlightMark",
    "QuoteMark",
]);
// Children of a Link node whose visibility follows the link-scoped
// rule (cursor-inside-link) instead of the default line-based rule.
// The same token names can appear under an Image node — those stay
// on the line-based rule because images are a different UX surface.
const LINK_CHILD_SYNTAX = new Set(["LinkMark", "URL", "LinkTitle"]);
const INLINE_MARK_CLASS = {
    StrongEmphasis: "cm-atomic-strong",
    Emphasis: "cm-atomic-em",
    InlineCode: "cm-atomic-inline-code",
    Strikethrough: "cm-atomic-strike",
    Highlight: "cm-atomic-highlight",
    Link: "cm-atomic-link",
};
// A Link can contain two URL nodes when its visible label is itself a
// URL: `[https://label](https://destination)`. Only the node after the
// closing `]` is the destination syntax that should collapse. Treating
// every URL under Link as a destination makes the visible label vanish.
function linkDestinationUrl(link, doc) {
    const labelClose = link
        .getChildren("LinkMark")
        .find((mark) => doc.sliceString(mark.from, mark.to) === "]");
    if (!labelClose)
        return null;
    return link.getChildren("URL").find((url) => url.from >= labelClose.to) ?? null;
}
class BulletWidget extends WidgetType {
    eq() {
        return true;
    }
    toDOM() {
        // The `.cm-atomic-list-marker` class is what forces the
        // uniform 1.2em inline-block alcove shared by bullets, task
        // checkboxes, and ordered-list numbers. `.cm-atomic-bullet`
        // layers on bullet-specific color / weight.
        const span = document.createElement("span");
        span.className = "cm-atomic-list-marker cm-atomic-bullet";
        span.textContent = "•";
        return span;
    }
    coordsAt(dom, pos, _side) {
        return inlineListWidgetCoords(dom, pos);
    }
    ignoreEvent() {
        return false;
    }
}
const fontBoxCache = new Map();
function textBoxHeight(style, doc) {
    const font = `${style.fontStyle || "normal"} ${style.fontVariant || "normal"} ${style.fontWeight || "400"} ${style.fontSize || "16px"} ${style.fontFamily || "sans-serif"}`;
    const cached = fontBoxCache.get(font);
    if (cached !== undefined)
        return cached;
    let height = Number.NaN;
    try {
        const ctx = doc.createElement("canvas").getContext("2d");
        if (ctx) {
            ctx.font = font;
            const metrics = ctx.measureText("Mg");
            const ascent = metrics.fontBoundingBoxAscent;
            const descent = metrics.fontBoundingBoxDescent;
            if (Number.isFinite(ascent) && Number.isFinite(descent))
                height = ascent + descent;
        }
    }
    catch {
        // Fall through to the font-size estimate.
    }
    if (!Number.isFinite(height))
        height = (parseFloat(style.fontSize) || 16) * 1.13;
    fontBoxCache.set(font, height);
    return height;
}
// CM6 measures inline widgets from their root DOM rect, so an inline-grid
// checkbox would make the caret adopt its 1.05em square (and the caret at
// the trailing edge would sit inside the margin-right gutter).
// Report ordinary line-text metrics at the widget's layout edges instead:
// same font-box height/top as adjacent text, and the full alcove width
// including margins, so both caret directions agree.
function inlineListWidgetCoords(dom, pos) {
    const line = dom.closest(".cm-line");
    if (!(line instanceof HTMLElement))
        return null;
    const lineRect = line.getBoundingClientRect();
    const lineStyle = getComputedStyle(line);
    const domStyle = getComputedStyle(dom);
    const boxHeight = textBoxHeight(lineStyle, dom.ownerDocument);
    const lineHeight = parseFloat(lineStyle.lineHeight) || lineRect.height;
    const paddingTop = parseFloat(lineStyle.paddingTop) || 0;
    const top = lineRect.top + paddingTop + Math.floor((lineHeight - boxHeight) / 2);
    const rect = dom.getBoundingClientRect();
    const marginLeft = parseFloat(domStyle.marginLeft) || 0;
    const marginRight = parseFloat(domStyle.marginRight) || 0;
    const x = pos <= 0 ? rect.left - marginLeft : rect.right + marginRight;
    return { left: x, right: x, top, bottom: top + boxHeight };
}
const BULLET_WIDGET = new BulletWidget();
export function taskMarkerToggle(state, pos) {
    if (pos < 0)
        return null;
    const current = state.doc.sliceString(pos, pos + 3);
    if (!/^\[[ xX]\]$/.test(current))
        return null;
    return {
        from: pos,
        to: pos + 3,
        insert: /\[x\]/i.test(current) ? "[ ]" : "[x]",
    };
}
class TaskCheckboxWidget extends WidgetType {
    constructor(checked, readOnly) {
        super();
        Object.defineProperty(this, "checked", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: checked
        });
        Object.defineProperty(this, "readOnly", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: readOnly
        });
    }
    eq(other) {
        return other.checked === this.checked && other.readOnly === this.readOnly;
    }
    toDOM(view) {
        const readOnly = this.readOnly || view.state.readOnly || view.state.facet(readOnlyFacet);
        // The `.cm-atomic-list-marker` class provides the uniform
        // inline-block alcove shared by bullets, checkboxes, and
        // ordered numbers. We apply it directly to the `<input>` so
        // selectors like `input.cm-atomic-task-checkbox` still work
        // (a wrapper span broke a Playwright probe that targets the
        // input by its class).
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = this.checked;
        input.className = "cm-atomic-list-marker cm-atomic-task-checkbox";
        input.disabled = readOnly;
        input.tabIndex = readOnly ? -1 : 0;
        input.setAttribute("contenteditable", "false");
        input.setAttribute("aria-label", this.checked ? "Mark task as not done" : "Mark task as done");
        input.addEventListener("mousedown", (e) => {
            e.preventDefault();
            e.stopPropagation();
        });
        input.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (view.state.readOnly || view.state.facet(readOnlyFacet))
                return;
            const pos = view.posAtDOM(input);
            if (pos < 0)
                return;
            const change = taskMarkerToggle(view.state, pos);
            if (!change)
                return;
            view.dispatch({ changes: change });
            view.focus();
        });
        return input;
    }
    coordsAt(dom, pos, _side) {
        return inlineListWidgetCoords(dom, pos);
    }
    ignoreEvent(event) {
        return event.type === "mousedown" || event.type === "click";
    }
}
// ViewPlugin-sourced Decoration.replace ranges are forbidden from
// crossing a line break — CM6 throws "Decorations that replace line
// breaks may not be specified via plugins" at build time. Lezer
// happily emits tokens that do cross line breaks (a LinkTitle /
// Image title "wrapping across\ntwo lines", for instance), so every
// Decoration.replace we push has to be split into per-line segments
// first. The newline between segments stays visible — acceptable
// compromise, and it matches how other markdown editors render these
// uncommon multi-line forms.
function pushReplace(ranges, doc, from, to, spec = {}) {
    if (from >= to)
        return;
    const startLine = doc.lineAt(from);
    if (to <= startLine.to) {
        ranges.push(Decoration.replace(spec).range(from, to));
        return;
    }
    // Multi-line: first segment carries the widget (if any) so it
    // renders in place of the opening token; subsequent segments are
    // plain hides. Emitting the widget on every segment would stack
    // duplicates (e.g. a BulletWidget on line 2+ of a wrapped item).
    let cursor = from;
    let firstSegment = true;
    while (cursor < to) {
        const line = doc.lineAt(cursor);
        const segEnd = Math.min(to, line.to);
        if (segEnd > cursor) {
            ranges.push(Decoration.replace(firstSegment ? spec : {}).range(cursor, segEnd));
            firstSegment = false;
        }
        cursor = line.to + 1;
    }
}
const LIST_BASE_EM = 0.8;
const LIST_ALCOVE_EM = 1.2;
const LIST_LEVEL_EM = 0.6;
function nearestListItem(node) {
    for (let current = node; current; current = current.parent) {
        if (current.name === "ListItem")
            return current;
    }
    return null;
}
function listItemDepth(item) {
    let depth = 0;
    for (let parent = item.parent; parent; parent = parent.parent) {
        if (parent.name === "ListItem")
            depth++;
    }
    return depth;
}
function sameListItem(a, b) {
    return a?.name === "ListItem" && a.from === b.from && a.to === b.to;
}
function buildInlineDecorations(view) {
    const { state } = view;
    const { doc } = state;
    const ranges = [];
    // In read-only mode no line is ever "active" — the whole doc stays
    // rendered (no reveal). We skip the selection walk entirely rather
    // than relying on `hasFocus` staying false, so a programmatic
    // `.focus()` can't accidentally reveal source under reading mode.
    const readOnly = state.facet(readOnlyFacet);
    const activeLines = new Set();
    if (view.hasFocus && !readOnly) {
        for (const r of state.selection.ranges) {
            const firstLine = doc.lineAt(r.from).number;
            const lastLine = doc.lineAt(r.to).number;
            for (let n = firstLine; n <= lastLine; n++)
                activeLines.add(n);
        }
    }
    // Decorate the whole parsed tree — not the current viewport — so
    // that scrolling never needs to rebuild the decoration set. Prior
    // design walked viewport-only and rebuilt on every scroll, which
    // on iOS caused scroll-up momentum halts whenever new decorations
    // were applied to lines at the top of the viewport (anchor
    // conflict with the scroll animation). Cost: a one-shot whole-doc
    // walk on every doc / selection / focus change instead of a
    // smaller walk on every scroll.
    //
    // `ensureSyntaxTree(..., doc.length, ...)` guarantees the tree
    // actually covers the whole doc before we walk it. Without this,
    // for moderately long atoms the incremental parser's initial
    // pass falls short of the end, we'd walk only a prefix, and
    // content past that point renders as raw `##`/`**` forever —
    // decorations don't rebuild on scroll anymore. Subsequent calls
    // are near-free because ensureSyntaxTree short-circuits once the
    // tree reaches the target.
    const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
    // `from` positions of Link nodes whose range overlaps a selection.
    // Link children (LinkMark/URL/LinkTitle) hide unless their parent
    // Link's `from` is in this set — i.e. the cursor has entered the
    // link specifically, not merely landed on the same line. Images
    // aren't included; they already have their own widget UX and the
    // line-based reveal is the right fit for `![alt](url)`.
    const activeLinkStarts = new Set();
    // Single pre-order walk. A tree walk visits a parent before its
    // children, which lets us compute two pieces of look-ahead state on
    // the way in — right before the children that depend on them:
    //   - Fenced-code active expansion: clicking any line of a fence
    //     activates the whole block. FencedCode is entered before its
    //     CodeMark/CodeInfo children, so expanding activeLines here means
    //     those children hide/reveal consistently with the block.
    //   - activeLinkStarts: a Link is entered before its LinkMark/URL/
    //     LinkTitle children, so recording it here makes the link-scoped
    //     reveal rule ready when those children are processed.
    // (A previous version ran a separate pre-pass plus a taskMarkerByLine
    // map. Folding both into this one walk halves the per-rebuild tree
    // traversal — meaningful because this runs on every cursor move and
    // its cost scales with document size.)
    tree.iterate({
        enter: (node) => {
            if (node.name === "FencedCode") {
                const firstLine = doc.lineAt(node.from);
                const lastLine = doc.lineAt(node.to);
                if (firstLine.number === lastLine.number) {
                    ranges.push(Decoration.line({ class: "cm-atomic-code-first cm-atomic-code-last" }).range(firstLine.from));
                }
                else {
                    ranges.push(Decoration.line({ class: "cm-atomic-code-first" }).range(firstLine.from));
                    ranges.push(Decoration.line({ class: "cm-atomic-code-last" }).range(lastLine.from));
                }
                let anyActive = false;
                for (let n = firstLine.number; n <= lastLine.number; n++) {
                    if (activeLines.has(n)) {
                        anyActive = true;
                        break;
                    }
                }
                if (anyActive) {
                    for (let n = firstLine.number; n <= lastLine.number; n++)
                        activeLines.add(n);
                }
            }
            if (node.name === "Link" && view.hasFocus && !readOnly) {
                for (const range of state.selection.ranges) {
                    // Inclusive overlap: cursor sitting exactly on either
                    // boundary counts as inside, matching the UX where the
                    // next keystroke affects the link.
                    if (range.from <= node.to && range.to >= node.from) {
                        activeLinkStarts.add(node.from);
                        break;
                    }
                }
            }
            const lineClass = LINE_CLASS_BY_BLOCK[node.name];
            if (lineClass) {
                const firstLine = doc.lineAt(node.from);
                const lastLine = doc.lineAt(node.to);
                for (let n = firstLine.number; n <= lastLine.number; n++) {
                    const line = doc.line(n);
                    ranges.push(Decoration.line({ class: lineClass }).range(line.from));
                }
            }
            const markClass = INLINE_MARK_CLASS[node.name];
            if (markClass && node.from < node.to) {
                ranges.push(Decoration.mark({ class: markClass }).range(node.from, node.to));
            }
            if (HIDEABLE_SYNTAX.has(node.name) && node.from < node.to) {
                const lineNum = doc.lineAt(node.from).number;
                // Link children use a link-scoped rule (cursor-inside-link)
                // rather than the line-based rule. A LinkMark under an
                // Image node falls through to line-based — images have
                // their own widget UX that the line-based reveal fits.
                let shouldHide;
                if (LINK_CHILD_SYNTAX.has(node.name)) {
                    let parent = node.node.parent;
                    while (parent && parent.name !== "Link" && parent.name !== "Image") {
                        parent = parent.parent;
                    }
                    if (parent && parent.name === "Link") {
                        shouldHide = !activeLinkStarts.has(parent.from);
                    }
                    else {
                        shouldHide = !activeLines.has(lineNum);
                    }
                }
                else {
                    shouldHide = !activeLines.has(lineNum);
                }
                let hideTo = node.to;
                if (node.name === "HeaderMark" || node.name === "QuoteMark") {
                    while (hideTo < doc.length && doc.sliceString(hideTo, hideTo + 1) === " ") {
                        hideTo++;
                    }
                }
                if (shouldHide) {
                    pushReplace(ranges, doc, node.from, hideTo);
                }
                else if (node.name === "QuoteMark") {
                    ranges.push(Decoration.mark({ class: "cm-atomic-quote-raw-marker" }).range(node.from, hideTo));
                }
            }
            if (node.name === "URL" && node.from < node.to) {
                const parent = node.node.parent;
                if (parent?.name === "Link") {
                    // A URL in the label is visible content. A URL after the
                    // closing `]` is destination syntax and follows the existing
                    // cursor-inside-this-link reveal rule—not whole-line activity.
                    const destination = linkDestinationUrl(parent, doc);
                    if (destination?.from === node.from && !activeLinkStarts.has(parent.from)) {
                        pushReplace(ranges, doc, node.from, node.to);
                    }
                }
                else {
                    // Bare GFM URLs and `<https://...>` autolinks are visible
                    // content, not syntax. Give them the same styling and icon
                    // hit target as explicit links while leaving their text in
                    // the document flow on inactive lines.
                    ranges.push(Decoration.mark({ class: "cm-atomic-link" }).range(node.from, node.to));
                }
            }
            // Backslash escapes: `\.`, `\*`, `\(`, etc. RSS-to-markdown
            // converters escape a lot of punctuation defensively, and the
            // backslashes show through as literal chars without preview.
            // Hide just the leading backslash on inactive lines so the
            // escaped character remains visible — mirrors how Obsidian
            // renders escapes. The Escape node spans both characters
            // (`\` + escaped char), so we only replace the first position.
            if (node.name === "Escape" && node.to - node.from >= 2) {
                const lineNum = doc.lineAt(node.from).number;
                if (!activeLines.has(lineNum)) {
                    pushReplace(ranges, doc, node.from, node.from + 1);
                }
            }
            if (node.name === "ListMark" && node.from < node.to) {
                const line = doc.lineAt(node.from);
                // Detect a task item from the line text. ListMark is visited
                // before the TaskMarker on its line, so a forward single-pass
                // walk can't look the marker position up from a map; the
                // capture group is the `- ` lead-in and its length lands
                // taskFrom exactly on the `[` (matching TaskMarker.from).
                const taskLead = line.text.match(/^(\s*[-*+]\s+)\[[ xX]\]/);
                const taskFrom = taskLead != null ? line.from + taskLead[1].length : undefined;
                // Hanging-indent every physical line owned by this list item.
                // Ownership and depth come from the parsed tree, not raw source
                // indentation: CommonMark allows up to three leading spaces on a
                // top-level item, and ordered-list children commonly use a
                // marker-width indent rather than two spaces.
                //
                // Layout:
                //
                //   <--BASE--><--ALCOVE--> first-line text
                //             •            wrapped lines land at the
                //                          same column as the first-line
                //                          text, not back under the marker
                //
                // LIST_ALCOVE_EM is fixed regardless of list kind.
                // Every marker (bullet widget, checkbox widget, ordered
                // number via mark decoration) is forced into an
                // inline-block of exactly that width via CSS — so the
                // alignment math doesn't depend on per-font marker
                // widths. `padding-left` sets the content column;
                // negative `text-indent` of the same magnitude pulls the
                // first line back so the marker lands in the alcove. Structural
                // leading spaces are replaced visually on every owned line;
                // otherwise they would be added on top of the tree-derived
                // padding and ordered/odd indentation would still drift.
                const listItem = nearestListItem(node.node);
                if (listItem) {
                    const depth = listItemDepth(listItem);
                    const padding = LIST_BASE_EM + LIST_ALCOVE_EM + depth * LIST_LEVEL_EM;
                    const firstLine = doc.lineAt(listItem.from);
                    const lastLine = doc.lineAt(listItem.to);
                    for (let number = firstLine.number; number <= lastLine.number; number++) {
                        const ownedLine = doc.line(number);
                        const contentOffset = ownedLine.text.search(/\S/);
                        if (contentOffset < 0)
                            continue;
                        const contentFrom = ownedLine.from + contentOffset;
                        const owner = nearestListItem(tree.resolve(contentFrom, 1));
                        if (!sameListItem(owner, listItem))
                            continue;
                        const markerLine = ownedLine.number === line.number;
                        ranges.push(Decoration.line({
                            attributes: {
                                style: `padding-left: ${padding}em; text-indent: ${markerLine ? `-${LIST_ALCOVE_EM}` : "0"}em`,
                            },
                        }).range(ownedLine.from));
                        if (contentFrom > ownedLine.from) {
                            pushReplace(ranges, doc, ownedLine.from, contentFrom);
                        }
                    }
                }
                // Figure out how far past node.to the mark's trailing
                // space lives. For tasks, CM6 pre-computed taskFrom as
                // the start of the `[ ]`; the `- ` span runs from
                // node.from to taskFrom, which already covers the space.
                // For bullets / ordered, include a single trailing space
                // if present so text flows from padding-left without a
                // spurious leading space.
                const hasTrailingSpace = doc.sliceString(node.to, node.to + 1) === " ";
                const markEnd = hasTrailingSpace ? node.to + 1 : node.to;
                if (taskFrom !== undefined) {
                    // Hide `- ` (ListMark through the space before `[`).
                    pushReplace(ranges, doc, node.from, taskFrom);
                }
                else {
                    const markText = doc.sliceString(node.from, node.to);
                    if (markText === "-" || markText === "*" || markText === "+") {
                        // Bullet: substitute with the fixed-width marker
                        // widget, swallowing the trailing space so content
                        // starts precisely at padding-left.
                        pushReplace(ranges, doc, node.from, markEnd, { widget: BULLET_WIDGET });
                    }
                    else {
                        // Ordered list (or anything else with a non-standard
                        // mark text like `1.`, `42.`): keep the text visible
                        // but mark it so CSS gives it the same fixed-width
                        // alcove. Hide the trailing space separately so the
                        // total marker-plus-space footprint matches ALCOVE.
                        ranges.push(Decoration.mark({ class: "cm-atomic-list-marker" }).range(node.from, node.to));
                        if (hasTrailingSpace) {
                            pushReplace(ranges, doc, node.to, markEnd);
                        }
                    }
                }
            }
            // Tables are rendered by the separate `tables()` block-widget
            // extension (./table-widget.ts) — the whole Table range is
            // replaced with an interactive HTML `<table>`. Any inline
            // decorations on TableHeader/TableRow/TableDelimiter would
            // target ranges that are already hidden behind the replace
            // widget, so they're intentionally absent from this builder.
            if (node.name === "HorizontalRule") {
                // CommonMark HR: a line of `***`, `---`, or `___` (3+, any
                // spacing between). On inactive lines we hide the characters
                // and render a horizontal rule via CSS `::after`. On active
                // lines we leave the raw characters visible so the user can
                // edit the marker without it vanishing.
                const line = doc.lineAt(node.from);
                if (!activeLines.has(line.number)) {
                    ranges.push(Decoration.line({ class: "cm-atomic-hr" }).range(line.from));
                    pushReplace(ranges, doc, line.from, line.to);
                }
            }
            if (node.name === "Image" && node.from < node.to) {
                const imageLine = doc.lineAt(node.from);
                const lineNum = imageLine.number;
                const imageActive = activeLines.has(lineNum) && selectionStrictlyOverlaps(state, node.from, node.to);
                if (!imageActive) {
                    // Hide the raw `![alt](url)` on inactive lines so only the
                    // rendered image block (emitted by the image-blocks state
                    // field below the line) shows. We deliberately keep the
                    // now-empty source `.cm-line` at its default line-height
                    // rather than collapsing it via `display: none`: on iOS
                    // Safari, toggling a line from its text-measured height
                    // to zero mid-scroll shifts every subsequent line up by
                    // that amount, which the scroll engine reads as an
                    // anchor conflict and halts kinetic momentum — visible
                    // as "scroll stops right before an image when you scroll
                    // back up." The tradeoff is one line of empty space
                    // above each rendered image, which actually reads a bit
                    // cleaner as visual separation anyway.
                    pushReplace(ranges, doc, node.from, node.to);
                }
            }
            if (node.name === "TaskMarker" && node.from < node.to) {
                const markText = doc.sliceString(node.from, node.to);
                const checked = /\[x\]/i.test(markText);
                // Swallow the single trailing space after `[ ]` / `[x]` so the
                // checkbox widget owns the alcove exactly (mirrors how bullet
                // markers also swallow their trailing space). Without this the
                // space stays visible, pushing first-line content to the right
                // of where wrapped lines start — visible as a 0.3em hang.
                const hasTrailingSpace = node.to < doc.length && doc.sliceString(node.to, node.to + 1) === " ";
                const replaceTo = hasTrailingSpace ? node.to + 1 : node.to;
                pushReplace(ranges, doc, node.from, replaceTo, {
                    widget: new TaskCheckboxWidget(checked, readOnly),
                });
                if (checked) {
                    const lineNum = doc.lineAt(node.from).number;
                    const line = doc.line(lineNum);
                    ranges.push(Decoration.line({ class: "cm-atomic-task-done" }).range(line.from));
                }
            }
        },
    });
    for (const number of activeLines) {
        ranges.push(Decoration.line({ class: "cm-atomic-source-line" }).range(doc.line(number).from));
    }
    if (doc.length === 0 && !readOnly) {
        ranges.push(Decoration.line({ class: "cm-atomic-placeholder" }).range(0));
    }
    // Supplemental inline marks for the line containing the cursor.
    // CommonMark's flanking rules say that `**foo **` is not emphasis
    // because the closing `**` is preceded by whitespace — lezer
    // agrees and doesn't emit `StrongEmphasis`, so the walk above
    // misses it. Result: while the user types a sentence inside
    // `**...**`, the bold styling flicks on and off every time they
    // hit the spacebar. We patch the UX by scanning the active line
    // for matched delimiter pairs the cursor sits between and
    // emitting the mark ourselves regardless of flanking. Once the
    // cursor leaves, lezer's opinion wins and the visual reverts to
    // what will actually persist when the line is serialized.
    if (view.hasFocus && !readOnly) {
        const head = state.selection.main.head;
        const line = doc.lineAt(head);
        if (activeLines.has(line.number)) {
            supplementMidTypingEmphasis(line.text, line.from, head - line.from, ranges);
        }
    }
    return Decoration.set(ranges, true);
}
// Delimiters we emit supplemental marks for, longest first so `**`
// is matched before `*` and `__` before `_`. Backticks don't need
// this treatment — CommonMark inline code isn't subject to
// flanking rules. Each entry carries both the content class (what
// lezer would style via `t.strong` / `t.emphasis` / `t.strikethrough`)
// and the delimiter class (matches how the EmphasisMark token
// renders when lezer *does* parse: parent tag's weight / style /
// decoration plus `processingInstruction`'s faint color).
const MID_TYPING_DELIMITERS = [
    { delim: "**", contentCls: "cm-atomic-strong", delimCls: "cm-atomic-strong-mark" },
    { delim: "__", contentCls: "cm-atomic-strong", delimCls: "cm-atomic-strong-mark" },
    { delim: "~~", contentCls: "cm-atomic-strike", delimCls: "cm-atomic-strike-mark" },
    { delim: "==", contentCls: "cm-atomic-highlight", delimCls: "cm-atomic-highlight-mark" },
    { delim: "*", contentCls: "cm-atomic-em", delimCls: "cm-atomic-em-mark" },
    { delim: "_", contentCls: "cm-atomic-em", delimCls: "cm-atomic-em-mark" },
];
function supplementMidTypingEmphasis(text, lineFrom, localCursor, out) {
    // Track which characters of the line are already "owned" by a
    // matched delimiter pair so a single-char delimiter doesn't
    // accidentally pair halves of two different double-delimiter
    // spans.
    const consumed = new Uint8Array(text.length);
    for (const { delim, contentCls, delimCls } of MID_TYPING_DELIMITERS) {
        const dLen = delim.length;
        // Underscore emphasis (`_`, `__`) doesn't open intra-word under
        // CommonMark's flanking rules — `snake_case_var` is not italic.
        // Without this guard the supplement would flash false italic while
        // the cursor sits between two intra-word underscores (exactly the
        // flicker this feature exists to prevent, inverted). Asterisk
        // delimiters have no such restriction, so only gate underscores.
        const isUnderscore = delim === "_" || delim === "__";
        let searchFrom = 0;
        while (searchFrom < text.length) {
            const open = indexOfUnconsumed(text, delim, searchFrom, consumed);
            if (open < 0)
                break;
            if (isUnderscore && open > 0 && /\w/.test(text[open - 1])) {
                searchFrom = open + dLen;
                continue;
            }
            const close = indexOfUnconsumed(text, delim, open + dLen, consumed);
            if (close < 0)
                break;
            for (let i = open; i < close + dLen; i++)
                consumed[i] = 1;
            const contentFrom = open + dLen;
            const contentTo = close;
            if (contentFrom < contentTo && localCursor > open && localCursor < close + dLen) {
                out.push(Decoration.mark({ class: contentCls }).range(lineFrom + contentFrom, lineFrom + contentTo));
                // Style the delimiter characters to match how lezer's
                // `EmphasisMark` tokens render when the pattern parses
                // cleanly. Lezer tags `EmphasisMark` with both its parent
                // (`strong` / `emphasis` / `strikethrough`) and
                // `processingInstruction`, so the `**` characters get
                // faint color AND the parent's weight / style / decoration
                // — we mirror all of that here so the delimiters don't
                // flip style / size / color when the cursor moves or a
                // trailing space triggers / untriggers lezer's parse.
                out.push(Decoration.mark({ class: delimCls }).range(lineFrom + open, lineFrom + contentFrom));
                out.push(Decoration.mark({ class: delimCls }).range(lineFrom + contentTo, lineFrom + close + dLen));
            }
            searchFrom = close + dLen;
        }
    }
}
function indexOfUnconsumed(text, needle, from, consumed) {
    let i = from;
    while (i <= text.length - needle.length) {
        const found = text.indexOf(needle, i);
        if (found < 0)
            return -1;
        let isConsumed = false;
        for (let k = found; k < found + needle.length; k++) {
            if (consumed[k]) {
                isConsumed = true;
                break;
            }
        }
        if (!isConsumed)
            return found;
        i = found + 1;
    }
    return -1;
}
function selectionOverlaps(state, from, to) {
    for (const range of state.selection.ranges) {
        if (range.from <= to && range.to >= from)
            return true;
    }
    return false;
}
function selectionStrictlyOverlaps(state, from, to) {
    for (const range of state.selection.ranges) {
        if (range.from < to && range.to > from)
            return true;
    }
    return false;
}
function nearestAncestor(node, name) {
    for (let current = node; current; current = current.parent) {
        if (current.name === name)
            return current;
    }
    return null;
}
function spaceEnd(doc, from) {
    let end = from;
    while (end < doc.length && doc.sliceString(end, end + 1) === " ")
        end++;
    return end;
}
// Hidden markers become atomic while focused and editable so arrow keys
// skip them as a unit; revealed active-line marks stay navigable.
export function buildAtomicRanges(state, hasFocus) {
    if (!hasFocus || state.readOnly || state.facet(readOnlyFacet))
        return Decoration.none;
    const { doc } = state;
    const ranges = [];
    const add = (from, to) => {
        if (to > from)
            ranges.push(Decoration.mark({}).range(from, to));
    };
    const activeLines = new Set();
    for (const range of state.selection.ranges) {
        const firstLine = doc.lineAt(range.from).number;
        const lastLine = doc.lineAt(range.to).number;
        for (let number = firstLine; number <= lastLine; number++)
            activeLines.add(number);
    }
    const tree = ensureSyntaxTree(state, doc.length, 200) ?? syntaxTree(state);
    tree.iterate({
        enter: (node) => {
            if (node.name === "Table")
                return false;
            if (node.name === "FencedCode") {
                const first = doc.lineAt(node.from).number;
                const last = doc.lineAt(node.to).number;
                let anyActive = false;
                for (let number = first; number <= last; number++) {
                    if (activeLines.has(number)) {
                        anyActive = true;
                        break;
                    }
                }
                if (anyActive) {
                    for (let number = first; number <= last; number++)
                        activeLines.add(number);
                }
                else {
                    const info = node.node.getChild("CodeInfo");
                    if (info)
                        add(info.from, info.to);
                    for (let child = node.node.firstChild; child; child = child.nextSibling) {
                        if (child.name === "CodeMark")
                            add(child.from, child.to);
                    }
                }
                return false;
            }
            if (node.name === "HeaderMark" || node.name === "QuoteMark") {
                if (activeLines.has(doc.lineAt(node.from).number))
                    return;
                add(node.from, spaceEnd(doc, node.to));
                return;
            }
            if (node.name === "Escape" && node.to - node.from >= 2) {
                if (!activeLines.has(doc.lineAt(node.from).number))
                    add(node.from, node.from + 1);
                return;
            }
            if (node.name === "HorizontalRule") {
                const line = doc.lineAt(node.from);
                if (!activeLines.has(line.number))
                    add(line.from, line.to);
                return;
            }
            if (node.name === "HighlightMark" && node.from < node.to) {
                if (!activeLines.has(doc.lineAt(node.from).number))
                    add(node.from, node.to);
                return;
            }
            if (node.name === "TaskMarker" && node.from < node.to) {
                const hasTrailingSpace = doc.sliceString(node.to, node.to + 1) === " ";
                add(node.from, hasTrailingSpace ? node.to + 1 : node.to);
                return;
            }
            if (node.name === "ListMark" && node.from < node.to) {
                const line = doc.lineAt(node.from);
                const taskLead = line.text.match(/^(\s*[-*+]\s+)\[[ xX]\]/);
                const taskFrom = taskLead != null ? line.from + taskLead[1].length : undefined;
                const markText = doc.sliceString(node.from, node.to);
                const hasTrailingSpace = doc.sliceString(node.to, node.to + 1) === " ";
                const markEnd = hasTrailingSpace ? node.to + 1 : node.to;
                if (taskFrom !== undefined) {
                    add(node.from, taskFrom);
                }
                else if (markText === "-" || markText === "*" || markText === "+") {
                    add(node.from, markEnd);
                }
                else if (hasTrailingSpace) {
                    add(node.to, markEnd);
                }
                const listItem = nearestListItem(node.node);
                if (listItem) {
                    const firstLine = doc.lineAt(listItem.from);
                    const lastLine = doc.lineAt(listItem.to);
                    for (let number = firstLine.number; number <= lastLine.number; number++) {
                        const ownedLine = doc.line(number);
                        const contentOffset = ownedLine.text.search(/\S/);
                        if (contentOffset < 0)
                            continue;
                        const contentFrom = ownedLine.from + contentOffset;
                        const owner = nearestListItem(tree.resolve(contentFrom, 1));
                        if (!sameListItem(owner, listItem))
                            continue;
                        if (contentFrom > ownedLine.from)
                            add(ownedLine.from, contentFrom);
                    }
                }
                return;
            }
            if (node.name === "Image" && node.from < node.to) {
                const imageActive = activeLines.has(doc.lineAt(node.from).number) &&
                    selectionStrictlyOverlaps(state, node.from, node.to);
                if (!imageActive) {
                    add(node.from, node.to);
                    return false;
                }
                return;
            }
            if (node.name === "LinkMark" || node.name === "LinkTitle") {
                if (node.from >= node.to)
                    return;
                const link = nearestAncestor(node.node.parent, "Link");
                if (link) {
                    if (!selectionOverlaps(state, link.from, link.to))
                        add(node.from, node.to);
                    return;
                }
                if (!activeLines.has(doc.lineAt(node.from).number))
                    add(node.from, node.to);
                return;
            }
            if (node.name === "URL" && node.from < node.to) {
                const parent = node.node.parent;
                if (parent?.name === "Link") {
                    const destination = linkDestinationUrl(parent, doc);
                    if (destination?.from === node.from &&
                        !selectionOverlaps(state, parent.from, parent.to)) {
                        add(node.from, node.to);
                    }
                }
                return;
            }
            if (node.name === "EmphasisMark" ||
                node.name === "StrikethroughMark" ||
                node.name === "CodeMark") {
                if (node.from < node.to && !activeLines.has(doc.lineAt(node.from).number)) {
                    add(node.from, node.to);
                }
            }
        },
    });
    return Decoration.set(ranges, true);
}
export function escapeBlockSourceTarget(state) {
    if (state.readOnly || state.facet(readOnlyFacet))
        return null;
    const { doc } = state;
    const selection = state.selection.main;
    const from = Math.min(selection.from, selection.to);
    const to = Math.max(selection.from, selection.to);
    const tree = ensureSyntaxTree(state, doc.length, 200) ?? syntaxTree(state);
    const find = (name) => {
        for (const probe of [from, Math.max(0, to - 1), to]) {
            for (const side of [1, -1]) {
                let node = tree.resolveInner(Math.min(probe, doc.length), side);
                for (; node; node = node.parent) {
                    if (node.name === name && node.from <= from && node.to >= to)
                        return node;
                }
            }
        }
        return null;
    };
    const targetAfter = (end) => {
        if (end >= doc.length)
            return doc.length;
        return doc.sliceString(end, end + 1) === "\n" ? end + 1 : Math.min(end + 1, doc.length);
    };
    const table = find("Table");
    if (table)
        return targetAfter(table.to);
    const fence = find("FencedCode");
    if (fence) {
        const info = fence.getChild("CodeInfo");
        const infoText = info ? doc.sliceString(info.from, info.to).trim() : "";
        if (/^mermaid(?:\s|$)/i.test(infoText))
            return targetAfter(fence.to);
    }
    const image = find("Image");
    if (image)
        return targetAfter(image.to);
    return null;
}
function linkLabelRangeAt(tree, doc, pos) {
    const clamped = Math.max(0, Math.min(pos, doc.length));
    const probes = [clamped, Math.max(0, clamped - 1), Math.min(doc.length, clamped + 1)];
    for (const probe of probes) {
        for (const side of [1, -1]) {
            let node = tree.resolveInner(probe, side);
            while (node && node.name !== "Link")
                node = node.parent;
            if (!node || clamped < node.from || clamped > node.to)
                continue;
            const marks = node.getChildren("LinkMark");
            const open = marks.find((mark) => doc.sliceString(mark.from, mark.to) === "[" && mark.from === node.from);
            if (!open)
                continue;
            const close = marks.find((mark) => mark.from >= open.to && doc.sliceString(mark.from, mark.to) === "]");
            if (!close)
                continue;
            return {
                linkFrom: node.from,
                linkTo: node.to,
                labelFrom: open.to,
                labelTo: close.from,
            };
        }
    }
    return null;
}
function clampLinkSelectionPosition(tree, doc, pos) {
    const range = linkLabelRangeAt(tree, doc, pos);
    if (!range)
        return pos;
    if (pos > range.linkFrom && pos < range.labelFrom)
        return range.labelFrom;
    if (pos > range.labelTo && pos <= range.linkTo)
        return range.labelTo;
    return pos;
}
// Dragging over rendered link text maps the DOM end of the label past the
// hidden `](url)` syntax, so a copied selection would include the raw URL.
// Snap pointer-selection endpoints back onto the visible label range.
const linkSelectionFilter = EditorState.transactionFilter.of((tr) => {
    if (!tr.isUserEvent("select.pointer") || !tr.selection)
        return tr;
    const state = tr.startState;
    const doc = state.doc;
    const tree = syntaxTree(state);
    let changed = false;
    const ranges = tr.selection.ranges.map((range) => {
        const anchor = clampLinkSelectionPosition(tree, doc, range.anchor);
        const head = clampLinkSelectionPosition(tree, doc, range.head);
        if (anchor === range.anchor && head === range.head)
            return range;
        changed = true;
        return EditorSelection.range(anchor, head);
    });
    if (!changed)
        return tr;
    return state.update({
        selection: EditorSelection.create(ranges, tr.selection.mainIndex),
        userEvent: "select.pointer",
    });
});
const inlinePreviewPlugin = ViewPlugin.fromClass(class {
    constructor(view) {
        Object.defineProperty(this, "decorations", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: void 0
        });
        Object.defineProperty(this, "atomics", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: void 0
        });
        this.decorations = buildInlineDecorations(view);
        this.atomics = buildAtomicRanges(view.state, view.hasFocus);
    }
    update(update) {
        const prevFrozen = update.startState.field(previewFrozenField);
        const nextFrozen = update.state.field(previewFrozenField);
        const justUnfroze = prevFrozen && !nextFrozen;
        // A doc change is unambiguous edit intent, so rebuild even while
        // frozen. Returning the stale (pre-edit) decoration set here would
        // hand CM6 ranges whose positions no longer match the document: a
        // hidden `## ` replace can end up spanning the newly-typed text's
        // line break ("Decorations that replace line breaks may not be
        // specified via plugins"), and the stale positions corrupt the
        // heightmap ("No tile at position …" → broken scrollIntoView). The
        // freeze only needs to suppress the *selection*-driven reveal that
        // makes a click jitter; typing should reveal syntax as normal.
        if (nextFrozen && !justUnfroze && !update.docChanged)
            return;
        // Tree-growth effect: background parser advanced past where
        // we last walked. For docs large enough that the initial
        // parse didn't reach the end, later blocks (headings, lists,
        // etc.) render as raw `##`/`**` until this fires.
        let treeGrew = false;
        for (const tr of update.transactions) {
            for (const effect of tr.effects) {
                if (effect.is(treeGrowthEffect)) {
                    treeGrew = true;
                    break;
                }
            }
            if (treeGrew)
                break;
        }
        // Note: `update.viewportChanged` is intentionally NOT in this
        // list. Scrolling alone must not rebuild decorations — doing
        // so on iOS halts momentum whenever the rebuild produces new
        // decorations for lines at the top of a scroll-up viewport
        // (CM6 anchor conflict with the scroll animation). Walking
        // the whole parsed tree on the remaining triggers means
        // scroll-time cost is zero; the tree walk itself is
        // single-digit ms for typical atoms.
        // A read-only toggle (compartment reconfigure) changes neither
        // doc nor selection nor focus, so detect the facet flip directly
        // — otherwise reading mode wouldn't repaint into / out of the
        // fully-rendered state.
        const readOnlyChanged = update.startState.facet(readOnlyFacet) !== update.state.facet(readOnlyFacet);
        if (justUnfroze ||
            update.docChanged ||
            update.selectionSet ||
            update.focusChanged ||
            treeGrew ||
            readOnlyChanged) {
            this.decorations = buildInlineDecorations(update.view);
            this.atomics = buildAtomicRanges(update.state, update.view.hasFocus);
        }
    }
}, {
    decorations: (v) => v.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomics ?? Decoration.none),
});
// CM6's drawSelection layer intentionally sits behind `.cm-content`. That is
// normally ideal—the rectangle is behind the glyphs—but an opaque fenced-code
// line background also sits between the layer and the glyphs, hiding the
// selection completely. Mirror only the selected portions of FencedCode as
// inline marks so their background paints above the block and below its text.
// This plugin stays separate from inlinePreviewPlugin because mouse selection
// must repaint live even while preview decorations are frozen for click-jitter
// prevention.
function fencedCodeSelectionDecorations(view) {
    const selections = view.state.selection.ranges.filter((range) => !range.empty);
    if (selections.length === 0)
        return Decoration.none;
    const ranges = [];
    const tree = syntaxTree(view.state);
    for (const selection of selections) {
        // Selection updates can arrive for every pointermove. Restrict the walk to
        // the selected range so dragging within a short code sample stays O(range)
        // instead of walking an entire long document on every event.
        tree.iterate({
            from: selection.from,
            to: selection.to,
            enter(node) {
                if (node.name !== "FencedCode")
                    return;
                const from = Math.max(node.from, selection.from);
                const to = Math.min(node.to, selection.to);
                if (from < to) {
                    ranges.push(Decoration.mark({ class: "cm-atomic-fenced-selection" }).range(from, to));
                }
                return false;
            },
        });
    }
    return Decoration.set(ranges, true);
}
const fencedCodeSelectionPlugin = ViewPlugin.fromClass(class {
    constructor(view) {
        Object.defineProperty(this, "decorations", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: void 0
        });
        this.decorations = fencedCodeSelectionDecorations(view);
    }
    update(update) {
        if (update.docChanged || update.selectionSet) {
            this.decorations = fencedCodeSelectionDecorations(update.view);
        }
    }
}, {
    decorations: (plugin) => plugin.decorations,
});
// Tight-continuation Enter for bullet lists.
//
// Why we override the default: @codemirror/lang-markdown's
// `insertNewlineContinueMarkup` uses the syntax tree to decide whether a
// list is "loose" (blank lines between items) and, if so, inserts a
// blank line as part of the continuation. That inference bleeds in when
// you start a new list adjacent to an existing one — lezer sees both as
// siblings in a loose list, and the new item sprouts a blank line the
// user didn't intend. In our inline-preview mode loose vs tight lists
// look identical anyway, so we always continue tight.
function insertTightListItem(view) {
    const { state } = view;
    const sel = state.selection.main;
    if (!sel.empty)
        return false;
    const from = sel.from;
    const line = state.doc.lineAt(from);
    const tree = syntaxTree(state);
    let cursor = tree.resolveInner(from, -1).cursor();
    let inBulletList = false;
    for (;;) {
        if (cursor.name === "BulletList") {
            inBulletList = true;
            break;
        }
        if (!cursor.parent())
            break;
    }
    if (!inBulletList)
        return false;
    const lineText = state.doc.sliceString(line.from, line.to);
    const prefix = lineText.match(/^(\s*)([-*+])(\s+)/);
    if (!prefix)
        return false;
    const [whole, indent, marker] = prefix;
    const rest = lineText.slice(whole.length);
    const taskMatch = rest.match(/^(\[[ xX]\])(\s*)/);
    const taskPrefixLen = taskMatch ? taskMatch[0].length : 0;
    const contentAfterPrefix = rest.slice(taskPrefixLen);
    if (!contentAfterPrefix.trim()) {
        const depth = Math.floor(indent.length / 2);
        if (depth >= 1) {
            const outerIndent = indent.slice(0, indent.length - 2);
            const continuation = taskMatch ? `${marker} [ ] ` : `${marker} `;
            const replacement = `${outerIndent}${continuation}`;
            view.dispatch({
                changes: { from: line.from, to: line.to, insert: replacement },
                selection: EditorSelection.cursor(line.from + replacement.length),
            });
        }
        else {
            view.dispatch({
                changes: { from: line.from, to: line.to, insert: "" },
                selection: EditorSelection.cursor(line.from),
            });
        }
        return true;
    }
    const continuation = taskMatch ? `${marker} [ ] ` : `${marker} `;
    const insert = `\n${indent}${continuation}`;
    view.dispatch({
        changes: { from, to: from, insert },
        selection: EditorSelection.cursor(from + insert.length),
    });
    return true;
}
function makeLinkClickHandler(onLinkClick) {
    return EditorView.domEventHandlers({
        click: (event, view) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
                return false;
            if (event.button !== 0)
                return false;
            // In read-only mode there's no editable link text to protect, so
            // a click anywhere on the link opens it. In edit mode the open
            // affordance stays scoped to the trailing icon hit-zone so the
            // text itself remains clickable-to-edit.
            const linkEl = view.state.facet(readOnlyFacet)
                ? linkElementFromEvent(event, view.contentDOM)
                : linkIconHitTarget(event, view.contentDOM);
            if (!linkEl)
                return false;
            const pos = view.posAtDOM(linkEl);
            if (pos < 0)
                return false;
            const tree = syntaxTree(view.state);
            let node = tree.resolveInner(pos, 1);
            let visibleUrl = null;
            while (node && node.name !== "Link") {
                if (node.name === "URL")
                    visibleUrl = node;
                node = node.parent;
            }
            const urlNode = node ? linkDestinationUrl(node, view.state.doc) : visibleUrl;
            if (!urlNode)
                return false;
            const url = view.state.doc.sliceString(urlNode.from, urlNode.to);
            if (!url)
                return false;
            event.preventDefault();
            event.stopPropagation();
            onLinkClick(url);
            return true;
        },
    });
}
/**
 * Assemble the inline-preview extension set. Call once per editor and
 * include the result in your EditorState `extensions` list. Accepts an
 * `onLinkClick` callback so consumers can route link opens through
 * their platform's external-URL mechanism (Tauri IPC, Capacitor
 * browser, etc.) instead of the default `window.open`.
 */
export function inlinePreview(config = {}) {
    const { onLinkClick = defaultOnLinkClick } = config;
    return [
        previewFrozenField,
        linkSelectionFilter,
        inlinePreviewPlugin,
        fencedCodeSelectionPlugin,
        freezeMousePlugin,
        treeProgressPlugin,
        makeLinkClickHandler(onLinkClick),
        // Prec.highest to beat @codemirror/lang-markdown's own Enter
        // handler, which is registered at Prec.high internally by the
        // `markdown()` extension. `insertTightListItem` owns bullet/task
        // continuations; the configured built-in covers ordered lists,
        // quotes, etc. with tight-list mode so empty second items exit.
        Prec.highest(keymap.of([
            { key: "Enter", run: insertTightListItem },
            {
                key: "Enter",
                run: insertNewlineContinueMarkupCommand({ nonTightLists: false }),
            },
        ])),
    ];
}
//# sourceMappingURL=inline-preview.js.map