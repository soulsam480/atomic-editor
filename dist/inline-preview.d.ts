import { EditorState, StateField, type Extension } from "@codemirror/state";
import { type DecorationSet } from "@codemirror/view";
export interface InlinePreviewConfig {
    /**
     * Called when the user plain-clicks a rendered link. Defaults to
     * `window.open(url, '_blank', 'noopener,noreferrer')`. Consumers in
     * platform-specific shells (Tauri, Electron, Capacitor) should pass
     * their own opener so links route through the host's external-URL
     * mechanism.
     */
    onLinkClick?: (url: string) => void;
}
export declare const previewFrozenField: StateField<boolean>;
export declare function taskMarkerToggle(state: EditorState, pos: number): {
    from: number;
    to: number;
    insert: string;
} | null;
export declare function buildAtomicRanges(state: EditorState, hasFocus: boolean): DecorationSet;
export declare function escapeBlockSourceTarget(state: EditorState): number | null;
/**
 * Assemble the inline-preview extension set. Call once per editor and
 * include the result in your EditorState `extensions` list. Accepts an
 * `onLinkClick` callback so consumers can route link opens through
 * their platform's external-URL mechanism (Tauri IPC, Capacitor
 * browser, etc.) instead of the default `window.open`.
 */
export declare function inlinePreview(config?: InlinePreviewConfig): Extension;
//# sourceMappingURL=inline-preview.d.ts.map