export { AtomicCodeMirrorEditor, useAtomicEditorHandle } from "./AtomicCodeMirrorEditor";
// Framework-agnostic runtime. Lets consumers mount a bare CM6 editor
// with the same extension set, control it imperatively, and skip Vue.
export { createEditorRuntime } from "./editor-runtime";
// Individual extension factories. Exposed so consumers can compose a
// stripped-down editor, bisect regressions, or cherry-pick a single
// feature (tables, inline-preview, image blocks) into a different
// editor setup. The default `AtomicCodeMirrorEditor` is still the
// recommended entry point.
export { inlinePreview } from "./inline-preview";
export { formatToolbar, formatToolbarPlugin } from "./format-toolbar";
export { blockFormatActive, inlineFormatActive, removeLinkIfPresent, selectionInLink, toggleBlockFormat, toggleInlineFormat, wrapLink, } from "./format-actions";
export { safeExternalUrl } from "./url-safety";
export { highlightMarkdown } from "./highlight";
export { imageBlocks } from "./image-blocks";
export { mermaidBlocks } from "./mermaid-blocks";
export { tables } from "./table-widget";
export { wikiLinks } from "./wiki-links";
export { atomicEditorTheme, atomicMarkdownSyntax } from "./atomic-theme";
export { autoCloseCodeFence, extendEmphasisPair, startAsteriskList } from "./edit-helpers";
// Read-only ("reading") mode. `AtomicCodeMirrorEditor` exposes this via
// its `readOnly` prop / `setReadOnly` handle; these are for consumers
// composing a custom editor who want to drive the mode through their
// own `Compartment`.
export { readOnlyExtension, readOnlyFacet } from "./read-only";
//# sourceMappingURL=index.js.map