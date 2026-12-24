import type { Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
declare class SelectionToolbar {
    readonly view: EditorView;
    readonly el: HTMLElement;
    readonly row: HTMLElement;
    readonly input: HTMLInputElement;
    readonly form: HTMLFormElement;
    readonly buttons: Map<string, HTMLButtonElement>;
    private frame;
    private destroyed;
    private linkMode;
    private linkRange;
    constructor(view: EditorView);
    destroy(): void;
    update(update: ViewUpdate): void;
    private scheduleRefresh;
    private readonly onScroll;
    private readonly onResize;
    private readonly onFocusChange;
    private readonly onToolbarMouseDown;
    private readonly onRowClick;
    private readonly onFormSubmit;
    private readonly onInputKeyDown;
    private readonly onInputBlur;
    private applyEdit;
    private runAction;
    private openLinkInput;
    private closeLinkInput;
    private hide;
    private setActive;
    private refresh;
    private selectionGeometry;
    private overlappingTextRect;
    private position;
    private updateActiveStates;
}
export declare const formatToolbarPlugin: ViewPlugin<SelectionToolbar, undefined>;
/** Bubble formatting toolbar shown for non-empty selections. */
export declare function formatToolbar(): Extension;
export {};
//# sourceMappingURL=format-toolbar.d.ts.map