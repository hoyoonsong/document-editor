import { useEffect, useRef, useState } from 'react'
import { parseInviteEmails } from '../../lib/schoolOrg'

function mergeEmails(prev: string[], raw: string) {
  const next = parseInviteEmails(raw)
  if (next.length === 0) return prev
  const seen = new Set(prev)
  const merged = [...prev]
  for (const email of next) {
    if (!seen.has(email)) {
      seen.add(email)
      merged.push(email)
    }
  }
  return merged
}

function rangeEmails(chips: string[], fromEmail: string, toEmail: string) {
  const a = chips.indexOf(fromEmail)
  const b = chips.indexOf(toEmail)
  if (a < 0 || b < 0) return [toEmail]
  const start = Math.min(a, b)
  const end = Math.max(a, b)
  return chips.slice(start, end + 1)
}

type Props = {
  chips: string[]
  draft: string
  disabled?: boolean
  onChips: (next: string[]) => void
  onDraft: (next: string) => void
}

export function EmailChipField({
  chips,
  draft,
  disabled,
  onChips,
  onDraft,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const chipsRef = useRef(chips)
  chipsRef.current = chips

  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [dragging, setDragging] = useState(false)
  const dragOrigin = useRef<string | null>(null)
  const anchor = useRef<string | null>(null)
  const focus = useRef<string | null>(null)

  useEffect(() => {
    setSelected((prev) => {
      const next = new Set<string>()
      for (const email of chips) {
        if (prev.has(email)) next.add(email)
      }
      return next.size === prev.size ? prev : next
    })
  }, [chips])

  useEffect(() => {
    function onMove(e: PointerEvent) {
      if (!dragOrigin.current) return
      const el = document.elementFromPoint(e.clientX, e.clientY)
      const chip = el?.closest?.('[data-chip-email]') as HTMLElement | null
      if (!chip) return
      const email = chip.dataset.chipEmail
      if (!email) return
      const keys = rangeEmails(chipsRef.current, dragOrigin.current, email)
      setSelected(new Set(keys))
      focus.current = email
    }

    function endDrag() {
      setDragging(false)
      dragOrigin.current = null
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', endDrag)
    window.addEventListener('pointercancel', endDrag)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', endDrag)
      window.removeEventListener('pointercancel', endDrag)
    }
  }, [])

  function clearSelection() {
    setSelected(new Set())
    anchor.current = null
    focus.current = null
  }

  function commit(value: string) {
    onChips(mergeEmails(chips, value))
    onDraft('')
  }

  function onChipPointerDown(email: string, shiftKey: boolean) {
    if (shiftKey && anchor.current) {
      setSelected(new Set(rangeEmails(chips, anchor.current, email)))
      focus.current = email
      return
    }
    anchor.current = email
    focus.current = email
    dragOrigin.current = email
    setDragging(true)
    setSelected(new Set([email]))
  }

  function onArrowSelect(
    direction: 'left' | 'right' | 'up' | 'down',
    shiftKey: boolean,
  ) {
    if (chips.length === 0) return
    const focusedIn = focus.current && chips.includes(focus.current)

    if (!focusedIn) {
      const startEmail =
        direction === 'left' || direction === 'up'
          ? chips[chips.length - 1]
          : chips[0]
      anchor.current = startEmail
      focus.current = startEmail
      setSelected(new Set([startEmail]))
      return
    }

    const current = focus.current!
    const idx = chips.indexOf(current)
    const delta = direction === 'left' || direction === 'up' ? -1 : 1
    const nextIdx = Math.min(chips.length - 1, Math.max(0, idx + delta))
    if (nextIdx === idx) return
    const nextEmail = chips[nextIdx]

    if (shiftKey) {
      if (!anchor.current) anchor.current = current
      setSelected(new Set(rangeEmails(chips, anchor.current, nextEmail)))
    } else {
      anchor.current = nextEmail
      setSelected(new Set([nextEmail]))
    }
    focus.current = nextEmail
  }

  function deleteSelected() {
    if (selected.size === 0) return
    onChips(chips.filter((email) => !selected.has(email)))
    clearSelection()
  }

  return (
    <div>
      <div
        className={
          dragging ? 'schools-invite__field is-dragging' : 'schools-invite__field'
        }
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest('.schools-invite__chip')) return
          clearSelection()
          requestAnimationFrame(() => inputRef.current?.focus())
        }}
      >
        {chips.map((email) => {
          const isSelected = selected.has(email)
          return (
            <span
              key={email}
              data-chip-email={email}
              className={
                isSelected
                  ? 'schools-invite__chip is-selected'
                  : 'schools-invite__chip'
              }
              onPointerDown={(e) => {
                if ((e.target as HTMLElement).closest('.schools-invite__chip-x')) {
                  return
                }
                e.preventDefault()
                onChipPointerDown(email, e.shiftKey)
              }}
            >
              <span className="schools-invite__chip-text">{email}</span>
              <button
                type="button"
                className="schools-invite__chip-x"
                aria-label={`Remove ${email}`}
                disabled={disabled}
                onPointerDown={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  onChips(chips.filter((x) => x !== email))
                  setSelected((prev) => {
                    const next = new Set(prev)
                    next.delete(email)
                    return next
                  })
                }}
              >
                ×
              </button>
            </span>
          )
        })}
        <input
          ref={inputRef}
          type="text"
          value={draft}
          disabled={disabled}
          placeholder={chips.length === 0 ? 'email@example.com' : ''}
          size={Math.max(4, draft.length + 1)}
          onChange={(e) => {
            clearSelection()
            onDraft(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
              e.preventDefault()
              commit(draft)
              return
            }
            if (
              !draft &&
              (e.key === 'ArrowLeft' ||
                e.key === 'ArrowRight' ||
                e.key === 'ArrowUp' ||
                e.key === 'ArrowDown')
            ) {
              e.preventDefault()
              const dir =
                e.key === 'ArrowLeft'
                  ? 'left'
                  : e.key === 'ArrowRight'
                    ? 'right'
                    : e.key === 'ArrowUp'
                      ? 'up'
                      : 'down'
              onArrowSelect(dir, e.shiftKey)
              return
            }
            if ((e.key === 'Backspace' || e.key === 'Delete') && !draft) {
              if (selected.size > 0) {
                e.preventDefault()
                deleteSelected()
              } else if (e.key === 'Backspace' && chips.length > 0) {
                onChips(chips.slice(0, -1))
              }
              return
            }
            if (e.key === 'a' && (e.metaKey || e.ctrlKey) && !draft) {
              e.preventDefault()
              if (chips.length === 0) return
              anchor.current = chips[0]
              focus.current = chips[chips.length - 1]
              setSelected(new Set(chips))
            }
          }}
          onBlur={() => commit(draft)}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text')
            if (parseInviteEmails(text).length > 0) {
              e.preventDefault()
              commit(text)
            }
          }}
        />
      </div>
      <p className="schools-invite__count">
        {chips.length} address{chips.length === 1 ? '' : 'es'}
      </p>
    </div>
  )
}

export function commitEmailChips(chips: string[], draft: string) {
  return mergeEmails(chips, draft)
}
