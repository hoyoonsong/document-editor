import { useRef, useState } from 'react'
import { IcChevronDown, IcTable } from './DocsIcons'

type Props = {
  onInsert: (rows: number, cols: number) => void
}

const MAX = 8

export function TableGridPicker({ onInsert }: Props) {
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState({ r: 1, c: 1 })
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const pick = (rows: number, cols: number) => {
    onInsert(rows, cols)
    setOpen(false)
    setHover({ r: 1, c: 1 })
  }

  return (
    <div
      className="docs-table-picker"
      onMouseLeave={() => {
        closeTimer.current = setTimeout(() => setOpen(false), 250)
      }}
      onMouseEnter={() => {
        if (closeTimer.current) clearTimeout(closeTimer.current)
      }}
    >
      <span className="docs-tb-split docs-tb-split--table">
        <button
          type="button"
          className={`docs-tb-ic${open ? ' is-active' : ''}`}
          title="Insert table"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <IcTable />
        </button>
        <button
          type="button"
          className="docs-tb-split__caret"
          title="Table options"
          aria-hidden
          tabIndex={-1}
          onClick={() => setOpen((o) => !o)}
        >
          <IcChevronDown />
        </button>
      </span>
      {open && (
        <div className="docs-table-picker__popover" role="dialog" aria-label="Table size">
          <div className="docs-table-picker__grid">
            {Array.from({ length: MAX }, (_, ri) => (
              <div key={ri} className="docs-table-picker__row">
                {Array.from({ length: MAX }, (_, ci) => {
                  const dimR = ri + 1
                  const dimC = ci + 1
                  const active = ri < hover.r && ci < hover.c
                  return (
                    <button
                      key={ci}
                      type="button"
                      className={`docs-table-picker__cell${active ? ' is-active' : ''}`}
                      onMouseEnter={() => setHover({ r: dimR, c: dimC })}
                      onClick={() => pick(dimR, dimC)}
                    />
                  )
                })}
              </div>
            ))}
          </div>
          <div className="docs-table-picker__hint">
            {hover.c} × {hover.r}
          </div>
        </div>
      )}
    </div>
  )
}
