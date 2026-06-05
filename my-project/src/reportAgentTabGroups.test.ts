import { describe, expect, it } from 'vitest'
import type { StoredAgentMessage } from './lib/agentInteractions'
import { groupAgentSessionsByTab } from './lib/reportAgentTurns'

function row(
  partial: Partial<StoredAgentMessage> & Pick<StoredAgentMessage, 'session_id' | 'role'>,
): StoredAgentMessage {
  return {
    id: partial.id ?? crypto.randomUUID(),
    document_id: 'doc-1',
    user_id: 'user-1',
    content: partial.content ?? '',
    tool_calls: partial.tool_calls ?? null,
    model: null,
    workspace_tab_id: partial.workspace_tab_id ?? null,
    created_at: partial.created_at ?? '2026-06-04T10:00:00Z',
    ...partial,
  }
}

describe('groupAgentSessionsByTab', () => {
  it('groups sessions by stored workspace_tab_id', () => {
    const messages: StoredAgentMessage[] = [
      row({
        session_id: 's1',
        role: 'user',
        content: 'Tab one',
        workspace_tab_id: 'tab-a',
      }),
      row({
        session_id: 's2',
        role: 'user',
        content: 'Tab two',
        workspace_tab_id: 'tab-b',
      }),
    ]

    const groups = groupAgentSessionsByTab({
      messages,
      documentTabs: [
        { id: 'tab-a', label: 'Tab 1' },
        { id: 'tab-b', label: 'Tab 2' },
      ],
      tabBodies: {},
      docBodyJson: null,
      workspaceActiveTabId: 'tab-a',
    })

    expect(groups).toHaveLength(2)
    expect(groups[0]?.tabLabel).toBe('Tab 1')
    expect(groups[0]?.sessions).toHaveLength(1)
    expect(groups[1]?.tabLabel).toBe('Tab 2')
  })
})
