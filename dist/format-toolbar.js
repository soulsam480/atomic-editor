import { ViewPlugin } from "@codemirror/view";
import { blockFormatActive, inlineFormatActive, removeLinkIfPresent, selectionInLink, toggleBlockFormat, toggleInlineFormat, wrapLink, } from "./format-actions";
import { previewFrozenField } from "./inline-preview";
import { readOnlyFacet } from "./read-only";
const ICONS = {
    bold: '<path d="M4.5 2.5h4a2.5 2.5 0 0 1 0 5h-4zm0 0v11h4.5a3 3 0 0 1 0 6h-4.5m0-6h4.7a3 3 0 0 1 0 6"/>',
    italic: '<path d="M6.5 2.5H11M5 13.5h4.5M9.5 2.5l-3 11"/>',
    strike: '<path d="M11 4.2C10.6 3.4 9.6 3 8.3 3 6.7 3 5.6 3.8 5.6 5c0 1 .8 1.5 2.4 1.9 1.8.4 2.8 1 2.8 2.2 0 1.3-1.2 2.1-2.9 2.1-1.4 0-2.5-.5-3-1.4M2.5 8h11"/>',
    code: '<path d="M5.5 4.5 2.5 8l3 3.5M10.5 4.5 13.5 8l-3 3.5M9 3.5l-2 9"/>',
    link: '<path d="M6.5 9.5a3 3 0 0 0 4.2 0l1.8-1.8a3 3 0 0 0-4.2-4.2L7.2 4.6M9.5 6.5a3 3 0 0 0-4.2 0L3.5 8.3a3 3 0 0 0 4.2 4.2l1.1-1.1"/>',
    bullet: '<circle cx="3" cy="4" r="1" fill="currentColor" stroke="none"/><circle cx="3" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="3" cy="12" r="1" fill="currentColor" stroke="none"/><path d="M6 4h7M6 8h7M6 12h7"/>',
    ordered: '<path d="M2.6 3.2h1V6M2.2 10.2c.2-.5.7-.9 1.4-.9.8 0 1.2.5 1.2 1.1 0 1-1.6 1.5-2.6 2.4h2.8M6.5 4.5h7M6.5 8h7M6.5 11.5h7"/>',
    task: '<rect x="2.2" y="2.7" width="4.4" height="4.4" rx="1.1"/><path d="m3.2 4.9 1 1 1.4-1.9M8.6 4.5H14M2.6 11h2.8M8.6 11H14"/>',
    quote: '<path d="M3.5 3.5v9M6.5 4.5H14M6.5 8H13M6.5 11.5H14"/>',
    codeblock: '<rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2"/><path d="M6 6.2 4.2 8 6 9.8M10 6.2 11.8 8 10 9.8"/>',
};
const BUTTONS = [
    { action: "bold", label: "Bold", shortcut: "B" },
    { action: "italic", label: "Italic", shortcut: "I" },
    { action: "strike", label: "Strikethrough", shortcut: "⇧X" },
    { action: "code", label: "Inline code", shortcut: "E" },
    { action: "link", label: "Link" },
    { action: "bullet", label: "Bulleted list" },
    { action: "ordered", label: "Numbered list" },
    { action: "task", label: "Task list" },
    { action: "quote", label: "Blockquote" },
    { action: "codeblock", label: "Code block" },
];
const INLINE_ACTIONS = new Set(["bold", "italic", "strike", "code"]);
const BLOCK_ACTIONS = new Set([
    "bullet",
    "ordered",
    "task",
    "quote",
    "codeblock",
]);
function isMacPlatform() {
    return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || "");
}
function svgIcon(paths) {
    return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}
function adjustSelection(state, range) {
    const limit = state.doc.length;
    return {
        anchor: Math.max(0, Math.min(range.anchor, limit)),
        head: Math.max(0, Math.min(range.head, limit)),
    };
}
class SelectionToolbar {
    constructor(view) {
        Object.defineProperty(this, "view", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: void 0
        });
        Object.defineProperty(this, "el", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: void 0
        });
        Object.defineProperty(this, "row", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: void 0
        });
        Object.defineProperty(this, "input", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: void 0
        });
        Object.defineProperty(this, "form", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: void 0
        });
        Object.defineProperty(this, "buttons", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: new Map()
        });
        Object.defineProperty(this, "frame", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: 0
        });
        Object.defineProperty(this, "destroyed", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: false
        });
        Object.defineProperty(this, "linkMode", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: false
        });
        Object.defineProperty(this, "linkRange", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: null
        });
        Object.defineProperty(this, "onScroll", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: () => {
                this.scheduleRefresh();
            }
        });
        Object.defineProperty(this, "onResize", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: () => {
                this.scheduleRefresh();
            }
        });
        Object.defineProperty(this, "onFocusChange", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: () => {
                this.scheduleRefresh();
            }
        });
        Object.defineProperty(this, "onToolbarMouseDown", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: (event) => {
                if (event.button !== 0)
                    return;
                const target = event.target;
                if (target instanceof Element && target.closest(".cm-atomic-toolbar-link-input"))
                    return;
                event.preventDefault();
                if (!event.shiftKey)
                    return;
                // Shift-click is a selection gesture. Forward it to the text underneath
                // the floating pill instead of letting it hit a toolbar button.
                let pos = null;
                try {
                    pos = this.view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
                }
                catch {
                    pos = null;
                }
                if (pos == null)
                    return;
                event.stopPropagation();
                this.view.focus();
                this.view.dispatch({
                    selection: { anchor: this.view.state.selection.main.anchor, head: pos },
                });
            }
        });
        Object.defineProperty(this, "onRowClick", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: (event) => {
                const target = event.target;
                if (!(target instanceof Element))
                    return;
                const button = target.closest(".cm-atomic-toolbar-btn");
                if (!button)
                    return;
                event.preventDefault();
                // Shift/alt clicks are selection gestures, not toolbar actions.
                if (event.shiftKey || event.altKey)
                    return;
                const action = button.dataset.action;
                if (action)
                    this.runAction(action);
            }
        });
        Object.defineProperty(this, "onFormSubmit", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: (event) => {
                event.preventDefault();
                const url = this.input.value.trim();
                if (url && this.linkRange) {
                    const state = this.view.state;
                    const edit = wrapLink(state, adjustSelection(state, this.linkRange), url);
                    if (edit)
                        this.applyEdit(edit);
                }
                this.closeLinkInput(true);
            }
        });
        Object.defineProperty(this, "onInputKeyDown", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: (event) => {
                event.stopPropagation();
                if (event.key === "Escape") {
                    event.preventDefault();
                    this.closeLinkInput(true);
                }
            }
        });
        Object.defineProperty(this, "onInputBlur", {
            enumerable: true,
            configurable: true,
            writable: true,
            value: () => {
                window.setTimeout(() => {
                    if (this.destroyed || !this.linkMode)
                        return;
                    if (this.el.contains(document.activeElement))
                        return;
                    this.closeLinkInput(false);
                }, 0);
            }
        });
        this.view = view;
        this.el = document.createElement("div");
        this.el.className = "cm-atomic-toolbar";
        this.el.setAttribute("role", "toolbar");
        this.el.setAttribute("aria-label", "Formatting");
        this.el.dataset.visible = "false";
        this.el.dataset.mode = "row";
        this.row = document.createElement("div");
        this.row.className = "cm-atomic-toolbar-row";
        const isMac = isMacPlatform();
        BUTTONS.forEach((config, index) => {
            if (index === 5) {
                const separator = document.createElement("span");
                separator.className = "cm-atomic-toolbar-sep";
                separator.setAttribute("aria-hidden", "true");
                this.row.appendChild(separator);
            }
            const button = document.createElement("button");
            button.type = "button";
            button.className = "cm-atomic-toolbar-btn";
            button.dataset.action = config.action;
            button.dataset.active = "false";
            button.setAttribute("aria-label", config.label);
            const mod = isMac ? "⌘" : "Ctrl+";
            const shortcut = config.shortcut
                ? ` (${config.shortcut === "⇧X" ? `${isMac ? "⇧" : "Shift+"}X` : `${mod}${config.shortcut}`})`
                : "";
            button.title = `${config.label}${shortcut}`;
            button.innerHTML = svgIcon(ICONS[config.action]);
            this.buttons.set(config.action, button);
            this.row.appendChild(button);
        });
        this.el.appendChild(this.row);
        const form = document.createElement("form");
        form.className = "cm-atomic-toolbar-link";
        form.noValidate = true;
        this.input = document.createElement("input");
        this.input.type = "text";
        this.input.className = "cm-atomic-toolbar-link-input";
        this.input.placeholder = "Paste URL and press Enter";
        this.input.setAttribute("aria-label", "Link URL");
        this.input.autocomplete = "off";
        this.input.spellcheck = false;
        const apply = document.createElement("button");
        apply.type = "submit";
        apply.className = "cm-atomic-toolbar-link-apply";
        apply.textContent = "Apply";
        apply.setAttribute("aria-label", "Apply link");
        form.appendChild(this.input);
        form.appendChild(apply);
        this.el.appendChild(form);
        this.form = form;
        view.dom.appendChild(this.el);
        this.el.addEventListener("mousedown", this.onToolbarMouseDown);
        this.row.addEventListener("click", this.onRowClick);
        form.addEventListener("submit", this.onFormSubmit);
        this.input.addEventListener("keydown", this.onInputKeyDown);
        this.input.addEventListener("blur", this.onInputBlur);
        view.contentDOM.addEventListener("focus", this.onFocusChange);
        view.contentDOM.addEventListener("blur", this.onFocusChange);
        view.scrollDOM.addEventListener("scroll", this.onScroll, { passive: true });
        window.addEventListener("resize", this.onResize);
        this.scheduleRefresh();
    }
    destroy() {
        this.destroyed = true;
        if (this.frame)
            cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.el.removeEventListener("mousedown", this.onToolbarMouseDown);
        this.row.removeEventListener("click", this.onRowClick);
        this.form.removeEventListener("submit", this.onFormSubmit);
        this.input.removeEventListener("keydown", this.onInputKeyDown);
        this.input.removeEventListener("blur", this.onInputBlur);
        this.view.contentDOM.removeEventListener("focus", this.onFocusChange);
        this.view.contentDOM.removeEventListener("blur", this.onFocusChange);
        this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
        window.removeEventListener("resize", this.onResize);
        this.el.remove();
    }
    update(update) {
        if (update.view.composing)
            return;
        const wasDragging = update.startState.field(previewFrozenField, false);
        const isDragging = update.state.field(previewFrozenField, false);
        const readOnlyChanged = update.startState.facet(readOnlyFacet) !== update.state.facet(readOnlyFacet);
        const selectionChanged = !update.state.selection.eq(update.startState.selection);
        const relevant = update.docChanged ||
            update.selectionSet ||
            selectionChanged ||
            update.focusChanged ||
            update.geometryChanged ||
            update.viewportChanged ||
            wasDragging !== isDragging ||
            readOnlyChanged ||
            update.transactions.some((tr) => tr.reconfigured);
        if (this.linkMode && (update.docChanged || selectionChanged)) {
            this.closeLinkInput(false);
        }
        if (relevant)
            this.scheduleRefresh();
    }
    scheduleRefresh() {
        if (this.destroyed || this.frame)
            return;
        this.frame = requestAnimationFrame(() => {
            this.frame = 0;
            if (!this.destroyed)
                this.refresh();
        });
    }
    applyEdit(edit) {
        this.view.focus();
        this.view.dispatch({
            changes: edit.changes,
            selection: edit.selection,
            userEvent: "input.format",
        });
    }
    runAction(action) {
        const view = this.view;
        const state = view.state;
        if (state.readOnly || state.facet(readOnlyFacet))
            return;
        const selection = state.selection.main;
        if (selection.empty)
            return;
        if (action === "link") {
            const removal = removeLinkIfPresent(state, selection);
            if (removal) {
                this.applyEdit(removal);
            }
            else {
                this.openLinkInput();
            }
            return;
        }
        if (INLINE_ACTIONS.has(action)) {
            const edit = toggleInlineFormat(state, selection, action);
            if (edit)
                this.applyEdit(edit);
            return;
        }
        if (BLOCK_ACTIONS.has(action)) {
            const edit = toggleBlockFormat(state, selection, action);
            if (edit)
                this.applyEdit(edit);
        }
    }
    openLinkInput() {
        this.linkRange = {
            anchor: this.view.state.selection.main.anchor,
            head: this.view.state.selection.main.head,
        };
        this.linkMode = true;
        this.el.dataset.mode = "link";
        this.input.value = "";
        this.input.focus();
        this.scheduleRefresh();
    }
    closeLinkInput(focusEditor) {
        if (!this.linkMode) {
            if (focusEditor && !this.view.hasFocus)
                this.view.focus();
            return;
        }
        this.linkMode = false;
        this.linkRange = null;
        this.el.dataset.mode = "row";
        this.input.value = "";
        if (focusEditor)
            this.view.focus();
        this.scheduleRefresh();
    }
    hide() {
        this.el.dataset.visible = "false";
        if (this.linkMode) {
            this.linkMode = false;
            this.linkRange = null;
            this.el.dataset.mode = "row";
            this.input.value = "";
            if (this.el.contains(document.activeElement))
                this.input.blur();
        }
    }
    setActive(action, active) {
        const button = this.buttons.get(action);
        if (button)
            button.dataset.active = active ? "true" : "false";
    }
    refresh() {
        if (this.destroyed)
            return;
        const view = this.view;
        const state = view.state;
        const selection = state.selection.main;
        const readOnly = state.readOnly || state.facet(readOnlyFacet);
        const dragging = state.field(previewFrozenField, false);
        const activeElement = document.activeElement;
        const hasFocus = view.hasFocus || (activeElement != null && this.el.contains(activeElement));
        if (readOnly || dragging || selection.empty || !hasFocus) {
            this.hide();
            return;
        }
        const geometry = this.selectionGeometry(selection);
        if (!geometry) {
            this.hide();
            return;
        }
        this.el.dataset.visible = "true";
        this.position(geometry);
        this.updateActiveStates(selection);
    }
    selectionGeometry(selection) {
        const view = this.view;
        const start = Math.max(0, Math.min(selection.anchor, selection.head));
        const end = Math.min(view.state.doc.length, Math.max(selection.anchor, selection.head));
        const fromCoords = view.coordsAtPos(start, 1);
        if (!fromCoords)
            return null;
        const scrollRect = view.scrollDOM.getBoundingClientRect();
        if (fromCoords.bottom < scrollRect.top + 2 || fromCoords.top > scrollRect.bottom - 2) {
            return null;
        }
        const line = view.state.doc.lineAt(start);
        let right = fromCoords.right;
        let bottom = fromCoords.bottom;
        if (end <= line.to) {
            const toCoords = view.coordsAtPos(end, -1);
            if (toCoords && Math.abs(toCoords.top - fromCoords.top) < 2) {
                right = Math.max(fromCoords.right, toCoords.right);
                bottom = Math.max(fromCoords.bottom, toCoords.bottom);
            }
            else {
                right = fromCoords.left + 60;
            }
        }
        else {
            const lineEnd = view.coordsAtPos(line.to, -1);
            if (lineEnd && Math.abs(lineEnd.top - fromCoords.top) < 2) {
                right = Math.max(fromCoords.right, lineEnd.right);
            }
            else {
                right = fromCoords.left + 80;
            }
            const endLine = view.state.doc.lineAt(end);
            const endCoords = view.coordsAtPos(endLine.from, 1);
            if (endCoords)
                bottom = Math.max(fromCoords.bottom, endCoords.bottom);
        }
        const lineEndCoords = view.coordsAtPos(line.to, -1);
        const lineEndRight = lineEndCoords && Math.abs(lineEndCoords.top - fromCoords.top) < 2
            ? Math.max(lineEndCoords.right, fromCoords.right)
            : null;
        const minX = scrollRect.left + 24;
        const maxX = Math.max(minX, scrollRect.right - 24);
        const centerX = Math.min(Math.max((fromCoords.left + right) / 2, minX), maxX);
        return { centerX, top: fromCoords.top, bottom, lineEndRight };
    }
    overlappingTextRect(rect, scrollRect) {
        // `.cm-line` blocks span the whole column; check the actual text rects so
        // empty margin or short lines don't count as covered text.
        let rightmost = null;
        const lines = Array.from(this.view.contentDOM.querySelectorAll(".cm-line"));
        for (const line of lines) {
            const lineRect = line.getBoundingClientRect();
            if (lineRect.bottom <= scrollRect.top || lineRect.top >= scrollRect.bottom)
                continue;
            const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (!node.textContent || !node.textContent.trim())
                    continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                for (const textRect of Array.from(range.getClientRects())) {
                    if (textRect.width <= 0 || textRect.height <= 0)
                        continue;
                    const hit = rect.left < textRect.right - 1 &&
                        rect.right > textRect.left + 1 &&
                        rect.top < textRect.bottom - 1 &&
                        rect.bottom > textRect.top + 1;
                    if (hit && (!rightmost || textRect.right > rightmost.right)) {
                        rightmost = textRect;
                    }
                }
            }
        }
        return rightmost;
    }
    position(geometry) {
        const view = this.view;
        const scrollRect = view.scrollDOM.getBoundingClientRect();
        const editorRect = view.dom.getBoundingClientRect();
        const width = this.el.offsetWidth;
        const height = this.el.offsetHeight;
        const margin = 8;
        const pad = 4;
        const clampLeft = (left) => {
            const minLeft = scrollRect.left + margin;
            const maxLeft = Math.max(minLeft, scrollRect.right - width - margin);
            return Math.min(Math.max(left, minLeft), maxLeft);
        };
        const clampTop = (top) => {
            const minTop = scrollRect.top + pad;
            const maxTop = Math.max(minTop, scrollRect.bottom - height - pad);
            return Math.min(Math.max(top, minTop), maxTop);
        };
        const centeredLeft = clampLeft(geometry.centerX - width / 2);
        let left = centeredLeft;
        let top = geometry.top - height - margin;
        if (top < scrollRect.top + pad) {
            // No room above inside the viewport: prefer free space to the right of
            // nearby line text, then below, so the toolbar does not block clicks on
            // the line directly under the selection.
            let placed = false;
            if (geometry.lineEndRight != null) {
                let rightLeft = Math.ceil(geometry.lineEndRight + margin);
                const rightTop = clampTop(geometry.top);
                for (let step = 0; step < 6; step++) {
                    if (rightLeft + width > scrollRect.right - margin) {
                        rightLeft = -1;
                        break;
                    }
                    const candidate = {
                        left: rightLeft,
                        right: rightLeft + width,
                        top: rightTop,
                        bottom: rightTop + height,
                    };
                    const hit = this.overlappingTextRect(candidate, scrollRect);
                    if (!hit) {
                        left = rightLeft;
                        top = rightTop;
                        placed = true;
                        break;
                    }
                    const next = Math.ceil(hit.right + margin);
                    if (next <= rightLeft) {
                        rightLeft = -1;
                        break;
                    }
                    rightLeft = next;
                }
            }
            if (!placed) {
                const belowTop = geometry.bottom + margin;
                const belowClear = belowTop + height <= scrollRect.bottom - pad &&
                    !this.overlappingTextRect({
                        left: centeredLeft,
                        right: centeredLeft + width,
                        top: belowTop,
                        bottom: belowTop + height,
                    }, scrollRect);
                if (belowClear) {
                    top = belowTop;
                }
                else {
                    top = clampTop(belowTop);
                }
            }
        }
        else if (top + height > scrollRect.bottom - pad) {
            top = clampTop(top);
        }
        this.el.style.left = `${Math.round(left - editorRect.left)}px`;
        this.el.style.top = `${Math.round(top - editorRect.top)}px`;
    }
    updateActiveStates(selection) {
        const state = this.view.state;
        for (const kind of ["bold", "italic", "strike", "code"]) {
            this.setActive(kind, inlineFormatActive(state, selection, kind));
        }
        this.setActive("link", selectionInLink(state, selection));
        for (const format of ["bullet", "ordered", "task", "quote", "codeblock"]) {
            this.setActive(format, blockFormatActive(state, selection, format));
        }
    }
}
export const formatToolbarPlugin = ViewPlugin.fromClass(SelectionToolbar);
/** Bubble formatting toolbar shown for non-empty selections. */
export function formatToolbar() {
    return formatToolbarPlugin;
}
//# sourceMappingURL=format-toolbar.js.map