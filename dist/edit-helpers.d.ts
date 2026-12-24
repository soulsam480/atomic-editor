import { EditorView } from "@codemirror/view";
export declare const startAsteriskList: import("@codemirror/state").Extension;
export declare function startAsteriskListInput(view: EditorView, from: number, to: number, text: string): boolean;
export declare function extendEmphasisPairInput(view: EditorView, from: number, to: number, text: string): boolean;
export declare const extendEmphasisPair: import("@codemirror/state").Extension;
export declare const autoCloseCodeFence: import("@codemirror/state").Extension;
export declare function autoCloseCodeFenceInput(view: EditorView, from: number, to: number, text: string): boolean;
//# sourceMappingURL=edit-helpers.d.ts.map