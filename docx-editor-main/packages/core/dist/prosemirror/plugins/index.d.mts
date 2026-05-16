export { S as SelectionChangeCallback, a as SelectionContext, c as createSelectionTrackerPlugin, e as extractSelectionContext, g as getSelectionContext, s as selectionTrackerKey } from '../../selectionTracker-BntoFB5k.mjs';
import { Plugin, EditorState, Transaction, PluginKey } from 'prosemirror-state';
import '../../formatting-DUvml3AN.mjs';

/**
 * Suggestion Mode Plugin
 *
 * When active, intercepts all text insertions and deletions,
 * wrapping them in tracked change marks (insertion/deletion)
 * instead of modifying the document directly.
 *
 * - Typed text is marked as insertion (green underline)
 * - Deleted text is NOT removed — it's marked as deletion (red strikethrough)
 * - Text already marked as insertion by the current author is deleted normally
 *   (retracting your own suggestion)
 */

declare const suggestionModeKey: PluginKey<SuggestionModeState>;
interface SuggestionModeState {
    active: boolean;
    author: string;
}
/**
 * Create the suggestion mode plugin.
 * When active, text edits become tracked changes.
 */
declare function createSuggestionModePlugin(initialActive?: boolean, author?: string): Plugin;
/**
 * Toggle suggestion mode on/off.
 */
declare function toggleSuggestionMode(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
/**
 * Set suggestion mode active state and author.
 */
declare function setSuggestionMode(active: boolean, state: EditorState, dispatch?: (tr: Transaction) => void, author?: string): boolean;
/**
 * Check if suggestion mode is currently active.
 */
declare function isSuggestionModeActive(state: EditorState): boolean;

export { createSuggestionModePlugin, isSuggestionModeActive, setSuggestionMode, suggestionModeKey, toggleSuggestionMode };
