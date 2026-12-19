import type { ClipboardEvent, FormEvent } from 'react'
import {
  pastedTextShouldAttach,
  unwrapQuotedSnippet,
} from '../lib/attachmentLabel'

type Props = {
  value: string
  onChange: (next: string) => void
  onSubmit: () => void
  onAttachPaste: (text: string) => void
  canSend: boolean
  disabled?: boolean
  placeholder?: string
  footnote?: string
}

export function AgentPasteComposer({
  value,
  onChange,
  onSubmit,
  onAttachPaste,
  canSend,
  disabled,
  placeholder = 'Ask the agent…',
  footnote,
}: Props) {
  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!canSend || disabled) return
    onSubmit()
  }

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text/plain')
    if (!pastedTextShouldAttach(text)) return
    e.preventDefault()
    const excerpt = unwrapQuotedSnippet(text)
    if (excerpt) onAttachPaste(excerpt)
  }

  return (
    <form onSubmit={handleSubmit} className="agent-paste-composer">
      <div className="agent-paste-composer__shell">
        <input
          className="agent-paste-composer__input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onPaste={handlePaste}
          placeholder={placeholder}
          disabled={disabled}
        />
        <button
          type="submit"
          aria-label="Send"
          disabled={!canSend || disabled}
          className="agent-paste-composer__send"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 19V5M5 12l7-7 7 7"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      {footnote ? <div className="agent-paste-composer__footnote">{footnote}</div> : null}
    </form>
  )
}
