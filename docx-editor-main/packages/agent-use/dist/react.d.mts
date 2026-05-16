import { E as EditorRefLike, A as AgentToolDefinition, g as getToolSchemas, a as AgentToolResult, b as AgentContextSnapshot } from './server-DH5eszkm.mjs';
export { U as UseAgentChatOptions, c as UseAgentChatReturn, d as getToolDisplayName, u as useAgentChat } from './server-DH5eszkm.mjs';

/**
 * useDocxAgentTools — wires the toolkit to a live DocxEditor for BYO chat
 * frameworks.
 *
 * Returns three things consumers need to plug an agent into the editor:
 *
 *  - `tools` — schemas in OpenAI function-calling format. Pass to `streamText({ tools })`,
 *    OpenAI's `tools` field, Anthropic's `tools`, or any provider that accepts
 *    that shape.
 *  - `executeToolCall` — the executor. Hand to AI SDK's `onToolCall`, or call
 *    yourself when you wire up tool calls manually.
 *  - `getContext` — snapshot of `{selection, currentPage, paragraphCount}` for
 *    system-prompt injection. Pass through `prepareRequestBody` (AI SDK) or
 *    inline into your own request body so the agent always knows what the
 *    user is looking at without an extra tool round-trip.
 *
 * Custom tools merge with the built-ins via the `tools` option. Names collide
 * → consumer wins (your override replaces the built-in by name).
 *
 * @example
 * ```tsx
 * const { tools, executeToolCall, getContext } = useDocxAgentTools({
 *   editorRef,
 *   author: 'Assistant',
 *   tools: {
 *     fetch_clause: {
 *       name: 'fetch_clause',
 *       description: 'Fetch a clause template by name.',
 *       inputSchema: { type: 'object', properties: { name: { type: 'string' } } },
 *       handler: async (input) => ({ success: true, data: await fetchTemplate(input.name) }),
 *     },
 *   },
 * });
 * ```
 */

interface UseDocxAgentToolsOptions {
    /** Reference to the DocxEditor (must match EditorRefLike). */
    editorRef: React.RefObject<EditorRefLike | null>;
    /** Default author name for comments / tracked changes. Default: 'AI'. */
    author?: string;
    /**
     * Optional consumer-defined tools to merge with the built-ins. Keyed by
     * tool name. A tool with the same name as a built-in **replaces** it.
     * Pass a stable reference (memoized or module-level) to avoid rebuilding
     * the tool list on every render.
     */
    tools?: Record<string, AgentToolDefinition<any>>;
    /**
     * Allow-list of built-in tool names to expose. When provided, only the
     * named tools are returned (custom tools from `tools` always pass).
     * Useful for read-only or scope-restricted agents:
     *
     * @example include: ['read_document', 'find_text', 'add_comment']
     */
    include?: readonly string[];
    /**
     * Block-list of built-in tool names to hide. Applied after `include`.
     * Use for agents that should not write tracked changes:
     *
     * @example exclude: ['suggest_change', 'apply_formatting', 'set_paragraph_style']
     */
    exclude?: readonly string[];
}
interface UseDocxAgentToolsReturn {
    /** Tool schemas in OpenAI function calling format — pass to your AI provider. */
    tools: ReturnType<typeof getToolSchemas>;
    /** Execute a tool call by name. Pass to AI SDK's `onToolCall`. */
    executeToolCall: (name: string, args: Record<string, unknown>) => AgentToolResult;
    /** Snapshot of the user's current view for system-prompt injection. */
    getContext: () => AgentContextSnapshot;
}
declare function useDocxAgentTools(options: UseDocxAgentToolsOptions): UseDocxAgentToolsReturn;

export { AgentContextSnapshot, AgentToolDefinition, AgentToolResult, EditorRefLike, type UseDocxAgentToolsOptions, type UseDocxAgentToolsReturn, useDocxAgentTools };
