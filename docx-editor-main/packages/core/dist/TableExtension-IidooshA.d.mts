import { Schema, NodeSpec, MarkSpec, Node } from 'prosemirror-model';
import { Command, Plugin, EditorState } from 'prosemirror-state';
import { a as ColorValue } from './formatting-DUvml3AN.mjs';

/**
 * Extension System Type Definitions
 *
 * Tiptap-style extension architecture for ProseMirror.
 * Three extension types:
 * - Extension: plugins, commands, keymaps (no schema)
 * - NodeExtension: adds a node spec to the schema
 * - MarkExtension: adds a mark spec to the schema
 */

type ExtensionPriority = number;
declare const Priority: {
    readonly Highest: 0;
    readonly High: 50;
    readonly Default: 100;
    readonly Low: 150;
    readonly Lowest: 200;
};
interface ExtensionContext {
    schema: Schema;
    /**
     * The manager that owns this extension. Use this in runtime callbacks
     * (e.g. `handleKeyDown`) that need to dispatch commands, instead of
     * reaching back to the `singletonManager` export — the latter forms a
     * circular import that breaks when the package is consumed as a built
     * bundle.
     */
    manager: ExtensionManager;
}
type CommandMap = Record<string, (...args: any[]) => Command>;
type KeyboardShortcutMap = Record<string, Command>;
interface ExtensionRuntime {
    commands?: CommandMap;
    keyboardShortcuts?: KeyboardShortcutMap;
    plugins?: Plugin[];
}
interface ExtensionConfig {
    name: string;
    priority: ExtensionPriority;
    options: Record<string, unknown>;
}
interface NodeExtensionConfig extends ExtensionConfig {
    schemaNodeName: string;
    nodeSpec: NodeSpec;
}
interface MarkExtensionConfig extends ExtensionConfig {
    schemaMarkName: string;
    markSpec: MarkSpec;
}
interface Extension {
    type: 'extension';
    config: ExtensionConfig;
    onSchemaReady(ctx: ExtensionContext): ExtensionRuntime;
}
interface NodeExtension {
    type: 'node';
    config: NodeExtensionConfig;
    onSchemaReady(ctx: ExtensionContext): ExtensionRuntime;
}
interface MarkExtension {
    type: 'mark';
    config: MarkExtensionConfig;
    onSchemaReady(ctx: ExtensionContext): ExtensionRuntime;
}
type AnyExtension = Extension | NodeExtension | MarkExtension;
interface ExtensionDefinition<TOptions = Record<string, unknown>> {
    name: string;
    priority?: ExtensionPriority;
    defaultOptions?: TOptions;
    onSchemaReady(ctx: ExtensionContext, options: TOptions): ExtensionRuntime;
}
interface NodeExtensionDefinition<TOptions = Record<string, unknown>> {
    name: string;
    priority?: ExtensionPriority;
    defaultOptions?: TOptions;
    schemaNodeName: string;
    nodeSpec: NodeSpec | ((options: TOptions) => NodeSpec);
    onSchemaReady?(ctx: ExtensionContext, options: TOptions): ExtensionRuntime;
}
interface MarkExtensionDefinition<TOptions = Record<string, unknown>> {
    name: string;
    priority?: ExtensionPriority;
    defaultOptions?: TOptions;
    schemaMarkName: string;
    markSpec: MarkSpec | ((options: TOptions) => MarkSpec);
    onSchemaReady?(ctx: ExtensionContext, options: TOptions): ExtensionRuntime;
}

/**
 * Extension Manager
 *
 * Two-phase initialization:
 * 1. buildSchema() — collects NodeSpecs/MarkSpecs from extensions → new Schema
 * 2. initializeRuntime() — calls onSchemaReady() on each extension, collects plugins/commands/keymaps
 */

declare class ExtensionManager {
    private extensions;
    private schema;
    private plugins;
    private commands;
    constructor(extensions: AnyExtension[]);
    /**
     * Phase 1: Build schema from node/mark extensions
     */
    buildSchema(): void;
    /**
     * Phase 2: Initialize runtime (plugins, commands, keymaps)
     * Must be called after buildSchema()
     */
    initializeRuntime(): void;
    /**
     * Get the built schema
     */
    getSchema(): Schema;
    /**
     * Get all plugins (raw + keymap merged)
     */
    getPlugins(): Plugin[];
    /**
     * Get the flat command registry
     */
    getCommands(): CommandMap;
    /**
     * Get a specific command by name
     */
    getCommand(name: string): ((...args: any[]) => Command) | undefined;
    /**
     * Lifecycle: destroy
     */
    destroy(): void;
}

interface TableContextInfo {
    isInTable: boolean;
    table?: Node;
    tablePos?: number;
    rowIndex?: number;
    columnIndex?: number;
    rowCount?: number;
    columnCount?: number;
    hasMultiCellSelection?: boolean;
    canSplitCell?: boolean;
    /** Current cell's dominant border color, if any */
    cellBorderColor?: ColorValue;
    /** Current cell's background/fill color (RGB hex without #), if any */
    cellBackgroundColor?: string;
}
declare function getTableContext(state: EditorState): TableContextInfo;
declare function isInTableCell(state: EditorState): boolean;
declare const TableNodeExtension: (options?: Partial<Record<string, unknown>> | undefined) => NodeExtension;
declare const TableRowExtension: (options?: Partial<Record<string, unknown>> | undefined) => NodeExtension;
declare const TableCellExtension: (options?: Partial<Record<string, unknown>> | undefined) => NodeExtension;
declare const TableHeaderExtension: (options?: Partial<Record<string, unknown>> | undefined) => NodeExtension;
type BorderPreset = 'all' | 'outside' | 'inside' | 'none';

export { type AnyExtension as A, type BorderPreset as B, type CommandMap as C, type ExtensionDefinition as E, type KeyboardShortcutMap as K, type MarkExtensionDefinition as M, type NodeExtensionDefinition as N, Priority as P, type TableContextInfo as T, type Extension as a, type MarkExtension as b, type NodeExtension as c, type ExtensionConfig as d, type ExtensionContext as e, ExtensionManager as f, getTableContext as g, type ExtensionPriority as h, isInTableCell as i, type ExtensionRuntime as j, type MarkExtensionConfig as k, type NodeExtensionConfig as l, TableCellExtension as m, TableHeaderExtension as n, TableNodeExtension as o, TableRowExtension as p };
