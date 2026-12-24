import { type EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
export interface TextChange {
    from: number;
    to: number;
    insert: string;
}
export interface FormatEdit {
    changes: TextChange[];
    selection: {
        anchor: number;
        head: number;
    };
}
export interface SelectionLike {
    anchor: number;
    head: number;
}
export type InlineFormat = "bold" | "italic" | "strike" | "code" | "highlight";
export type BlockFormat = "bullet" | "ordered" | "task" | "quote" | "codeblock";
export declare function findEnclosingNode(state: EditorState, from: number, to: number, names: readonly string[]): SyntaxNode | null;
export declare function toggleInlineFormat(state: EditorState, range: SelectionLike, kind: InlineFormat): FormatEdit | null;
export declare function inlineFormatActive(state: EditorState, range: SelectionLike, kind: InlineFormat): boolean;
export declare function selectionInLink(state: EditorState, range: SelectionLike): boolean;
export declare function removeLinkIfPresent(state: EditorState, range: SelectionLike): FormatEdit | null;
export declare function wrapLink(state: EditorState, range: SelectionLike, rawUrl: string): FormatEdit | null;
export declare function blockFormatActive(state: EditorState, range: SelectionLike, format: BlockFormat): boolean;
export declare function toggleBlockFormat(state: EditorState, range: SelectionLike, format: BlockFormat): FormatEdit | null;
//# sourceMappingURL=format-actions.d.ts.map