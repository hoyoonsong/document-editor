import { useId, useState, type ReactNode } from 'react'

type Props = {
  title: string
  hint: string
  badge?: string
  variant: 'agent' | 'autofill'
  nested?: boolean
  defaultExpanded?: boolean
  children: ReactNode
}

export function ReportInternalSection({
  title,
  hint,
  badge,
  variant,
  nested = false,
  defaultExpanded = true,
  children,
}: Props) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const bodyId = useId()

  return (
    <section
      className={`report-internal-section report-internal-section--${variant}${
        nested ? ' report-internal-section--nested' : ''
      }${expanded ? ' is-expanded' : ' is-collapsed'}`}
      aria-label={title}
    >
      <button
        type="button"
        className="report-internal-section__toggle"
        aria-expanded={expanded}
        aria-controls={bodyId}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="report-internal-section__toggle-main">
          <span className="report-internal-section__title">{title}</span>
          {badge ? (
            <span className="report-internal-section__badge">{badge}</span>
          ) : null}
        </span>
        <span className="report-internal-section__hint">{hint}</span>
        <span className="report-internal-section__chevron" aria-hidden>
          {expanded ? '▾' : '▸'}
        </span>
      </button>
      {expanded ? (
        <div id={bodyId} className="report-internal-section__body">
          {children}
        </div>
      ) : null}
    </section>
  )
}
