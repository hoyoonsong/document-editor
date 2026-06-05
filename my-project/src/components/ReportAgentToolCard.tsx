import type { AgentToolCall } from '@eigenpal/docx-js-editor'
import { getToolDisplayName } from '@eigenpal/docx-editor-agents/react'
import {
  parseAddCommentInput,
  parseSuggestChangeInput,
  suggestChangeMode,
} from '../lib/reportAgentTurns'
import { ReportAgentRichText } from '../lib/reportAgentText'

type Props = {
  toolCall: AgentToolCall
  index: number
  paragraphTextById?: Map<string, string>
}

function ToolStatusIcon({ status, error }: { status?: string; error?: string }) {
  if (error || status === 'error') {
    return (
      <span className="report-agent-step__icon report-agent-step__icon--error" aria-hidden>
        ✕
      </span>
    )
  }
  return (
    <span className="report-agent-step__icon report-agent-step__icon--done" aria-hidden>
      ✓
    </span>
  )
}

function SuggestChangePreview({
  search,
  replaceWith,
  paragraphText,
}: {
  search: string
  replaceWith: string
  paragraphText?: string
}) {
  const mode = suggestChangeMode(search, replaceWith)
  const matchIndex =
    search && paragraphText ? paragraphText.indexOf(search) : -1
  const hasContext = matchIndex >= 0 && paragraphText != null

  return (
    <div className="report-agent-diff" role="group" aria-label="Suggested change preview">
      <div className="report-agent-diff__page">
        <p className="report-agent-diff__paragraph">
          {hasContext ? (
            <>
              {paragraphText.slice(0, matchIndex)}
              <span className="report-agent-diff__delete">{search}</span>
              {replaceWith ? (
                <span className="report-agent-diff__insert">{replaceWith}</span>
              ) : null}
              {paragraphText.slice(matchIndex + search.length)}
            </>
          ) : null}
          {!hasContext && mode === 'insertion' ? (
            <>
              <span className="report-agent-diff__context">
                {paragraphText ? `${paragraphText} ` : '… '}
              </span>
              <span className="report-agent-diff__insert">{replaceWith}</span>
            </>
          ) : null}
          {!hasContext && mode === 'deletion' ? (
            <span className="report-agent-diff__delete">{search}</span>
          ) : null}
          {!hasContext && mode === 'replacement' ? (
            <>
              <span className="report-agent-diff__delete">{search}</span>
              <span className="report-agent-diff__arrow" aria-hidden>
                {' '}
                →{' '}
              </span>
              <span className="report-agent-diff__insert">{replaceWith}</span>
            </>
          ) : null}
        </p>
      </div>
      <p className="report-agent-diff__legend">
        {mode === 'insertion'
          ? 'Insertion at paragraph end'
          : mode === 'deletion'
            ? 'Deletion'
            : 'Replacement'}
      </p>
    </div>
  )
}

function ToolBody({
  toolCall,
  paragraphTextById,
}: {
  toolCall: AgentToolCall
  paragraphTextById?: Map<string, string>
}) {
  if (toolCall.name === 'suggest_change') {
    const change = parseSuggestChangeInput(toolCall.input)
    if (change) {
      return (
        <SuggestChangePreview
          search={change.search}
          replaceWith={change.replaceWith}
          paragraphText={paragraphTextById?.get(change.paraId)}
        />
      )
    }
  }

  if (toolCall.name === 'add_comment') {
    const comment = parseAddCommentInput(toolCall.input)
    if (comment) {
      return (
        <div className="report-agent-comment-preview">
          {comment.search ? (
            <p className="report-agent-comment-preview__anchor">
              On: <q>{comment.search}</q>
            </p>
          ) : null}
          <blockquote className="report-agent-comment-preview__quote">
            <ReportAgentRichText text={comment.text} />
          </blockquote>
        </div>
      )
    }
  }

  if (toolCall.name === 'reply_comment') {
    const o = toolCall.input as { text?: string } | undefined
    if (typeof o?.text === 'string' && o.text.trim()) {
      return (
        <div className="report-agent-comment-preview">
          <blockquote className="report-agent-comment-preview__quote">
            {o.text}
          </blockquote>
        </div>
      )
    }
  }

  if (toolCall.name === 'resolve_comment') {
    return (
      <p className="report-agent-step__detail report-agent-step__detail--muted">
        Marked a comment as resolved.
      </p>
    )
  }

  return null
}

export function ReportAgentToolCard({
  toolCall,
  index,
  paragraphTextById,
}: Props) {
  const label = getToolDisplayName(toolCall.name)
  const isEdit = toolCall.name === 'suggest_change'

  return (
    <li
      className={`report-agent-step${isEdit ? ' report-agent-step--edit' : ''}`}
      style={{ animationDelay: `${index * 60}ms` }}
    >
      <div className="report-agent-step__rail" aria-hidden>
        <span className="report-agent-step__dot" />
      </div>
      <div className="report-agent-step__card">
        <header className="report-agent-step__head">
          <ToolStatusIcon status={toolCall.status} error={toolCall.error} />
          <span className="report-agent-step__label">{label}</span>
        </header>
        <ToolBody toolCall={toolCall} paragraphTextById={paragraphTextById} />
        {toolCall.error ? (
          <p className="report-agent-step__error" role="alert">
            {toolCall.error}
          </p>
        ) : null}
      </div>
    </li>
  )
}
