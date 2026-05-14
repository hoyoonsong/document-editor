import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import type { HeaderFooterModel, HfEditState, HfPageSlot } from '../headerFooter'
import {
  defaultHfEditorPageIndex,
  footerBaseForPage,
  footerRightDisplayForPage,
  headerDisplayForPage,
  hfSlotForPage,
} from '../headerFooter'

export const DOCS_PAGE_HEIGHT_PX = 1056
export const DOCS_PAGE_GAP_PX = 28

type Props = {
  model: HeaderFooterModel
  pageHeightPx: number
  editing: HfEditState
  onSetEditing: (v: HfEditState) => void
  onChange: (next: HeaderFooterModel) => void
}

function shouldShowHfEditor(
  model: HeaderFooterModel,
  pageIndex: number,
  region: 'header' | 'footer',
  slot: HfPageSlot,
  editing: HfEditState,
): boolean {
  if (!editing || editing.region !== region || editing.slot !== slot) return false
  const anchor = slot === 'first' ? 1 : defaultHfEditorPageIndex(model)
  return pageIndex === anchor
}

function PageNumbersModal({
  value,
  onChange,
  onClose,
}: {
  value: HeaderFooterModel
  onChange: (next: HeaderFooterModel) => void
  onClose: () => void
}) {
  const [showOnFirst, setShowOnFirst] = useState(value.numberOnFirstPage)
  const [enable, setEnable] = useState(value.showPageNumbers)
  return (
    <div className="docs-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="docs-modal docs-modal--page-numbers"
        role="dialog"
        aria-modal="true"
        aria-label="Page numbers"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="docs-modal__title">Page numbers</h3>
        <label className="docs-gdocs-hf-modal__row">
          <input type="checkbox" checked={enable} onChange={(e) => setEnable(e.target.checked)} />
          Enable page numbers in footer
        </label>
        <label className="docs-gdocs-hf-modal__row">
          <input type="checkbox" checked={showOnFirst} onChange={(e) => setShowOnFirst(e.target.checked)} />
          Show on first page
        </label>
        <p className="docs-gdocs-hf-modal__hint">
          In the footer, use <code>{'{page}'}</code> where the number should appear.
        </p>
        <div className="docs-modal__actions">
          <button type="button" className="docs-linklike-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="docs-btn docs-btn--primary"
            onClick={() => {
              onChange({
                ...value,
                showPageNumbers: enable,
                numberOnFirstPage: showOnFirst,
              })
              onClose()
            }}
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  )
}

export function DocsPageHfOverlays({ model, pageHeightPx, editing, onSetEditing, onChange }: Props) {
  const [optsOpen, setOptsOpen] = useState(false)
  const [pageNumOpen, setPageNumOpen] = useState(false)
  const editRootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!editing) return
    const close = (e: MouseEvent) => {
      const el = editRootRef.current
      if (el && !el.contains(e.target as Node)) onSetEditing(null)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [editing, onSetEditing])

  useEffect(() => {
    if (!model.differentFirstPage && editing?.slot === 'first') onSetEditing(null)
  }, [model.differentFirstPage, editing, onSetEditing])

  const period = DOCS_PAGE_HEIGHT_PX + DOCS_PAGE_GAP_PX
  const h = Math.max(DOCS_PAGE_HEIGHT_PX, pageHeightPx)
  const pageCount = Math.max(1, Math.ceil(h / period))
  /** Ensure page 2 exists in the overlay when “different first page” is on so the default slot can be edited. */
  const hfSliceCount = model.differentFirstPage ? Math.max(pageCount, 2) : pageCount

  const patch = (partial: Partial<HeaderFooterModel>) => onChange({ ...model, ...partial })

  const renderHeaderBand = (pageIndex: number): ReactElement => {
    const slot = hfSlotForPage(model, pageIndex)
    const headerLine = headerDisplayForPage(model, pageIndex)
    const showEditor = shouldShowHfEditor(model, pageIndex, 'header', slot, editing)

    return (
      <div key={`h-${pageIndex}`} className="docs-page-hf-slice__header">
        {showEditor ? (
          <div className="docs-page-hf-edit-root" ref={editRootRef}>
            <div className="docs-gdocs-hf-chrome">
              <span className="docs-gdocs-hf-chrome__label">
                Header{model.differentFirstPage ? (slot === 'first' ? ' — first page' : ' — other pages') : ''}
              </span>
              <label className="docs-gdocs-hf-chrome__cb">
                <input
                  type="checkbox"
                  checked={model.differentFirstPage}
                  onChange={(e) => patch({ differentFirstPage: e.target.checked })}
                />
                Different first page
              </label>
              <div className="docs-gdocs-hf-chrome__options">
                <button
                  type="button"
                  className="docs-gdocs-hf-options-trigger"
                  aria-expanded={optsOpen}
                  onClick={() => setOptsOpen((o) => !o)}
                >
                  Options <span aria-hidden>▾</span>
                </button>
                {optsOpen ? (
                  <ul className="docs-gdocs-hf-menu" role="menu">
                    <li>
                      <button type="button" role="menuitem" onClick={() => window.alert('Header format — coming soon.')}>
                        Header format
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOptsOpen(false)
                          setPageNumOpen(true)
                        }}
                      >
                        Page numbers
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          patch({ headerText: '', headerFirstPageText: '' })
                          onSetEditing(null)
                          setOptsOpen(false)
                        }}
                      >
                        Remove header
                      </button>
                    </li>
                  </ul>
                ) : null}
              </div>
            </div>
            <div className="docs-gdocs-hf-rule" role="separator" />
            <textarea
              className="docs-gdocs-hf-field"
              value={slot === 'first' ? model.headerFirstPageText : model.headerText}
              onChange={(e) =>
                slot === 'first'
                  ? patch({ headerFirstPageText: e.target.value })
                  : patch({ headerText: e.target.value })
              }
              placeholder={slot === 'first' ? 'First-page header' : 'Header'}
              aria-label={slot === 'first' ? 'First-page header content' : 'Header content'}
              rows={2}
              autoFocus
            />
          </div>
        ) : (
          <button
            type="button"
            className={`docs-page-hf-readonly${!headerLine ? ' docs-page-hf-readonly--empty' : ''}`}
            onDoubleClick={() => {
              setOptsOpen(false)
              onSetEditing({ region: 'header', slot })
            }}
          >
            {headerLine || 'Double-click to edit header'}
          </button>
        )}
      </div>
    )
  }

  const renderFooterBand = (pageIndex: number): ReactElement => {
    const slot = hfSlotForPage(model, pageIndex)
    const footerLine = model.showPageNumbers
      ? footerRightDisplayForPage(model, pageIndex)
      : footerBaseForPage(model, pageIndex)
    const showEditor = shouldShowHfEditor(model, pageIndex, 'footer', slot, editing)

    return (
      <div key={`f-${pageIndex}`} className="docs-page-hf-slice__footer">
        {showEditor ? (
          <div className="docs-page-hf-edit-root" ref={editRootRef}>
            <div className="docs-gdocs-hf-chrome">
              <span className="docs-gdocs-hf-chrome__label">
                Footer{model.differentFirstPage ? (slot === 'first' ? ' — first page' : ' — other pages') : ''}
              </span>
              <label className="docs-gdocs-hf-chrome__cb">
                <input
                  type="checkbox"
                  checked={model.differentFirstPage}
                  onChange={(e) => patch({ differentFirstPage: e.target.checked })}
                />
                Different first page
              </label>
              <div className="docs-gdocs-hf-chrome__options">
                <button
                  type="button"
                  className="docs-gdocs-hf-options-trigger"
                  aria-expanded={optsOpen}
                  onClick={() => setOptsOpen((o) => !o)}
                >
                  Options <span aria-hidden>▾</span>
                </button>
                {optsOpen ? (
                  <ul className="docs-gdocs-hf-menu" role="menu">
                    <li>
                      <button type="button" role="menuitem" onClick={() => window.alert('Footer format — coming soon.')}>
                        Footer format
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOptsOpen(false)
                          setPageNumOpen(true)
                        }}
                      >
                        Page numbers
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          patch({ footerText: '', footerFirstPageText: '' })
                          onSetEditing(null)
                          setOptsOpen(false)
                        }}
                      >
                        Remove footer
                      </button>
                    </li>
                  </ul>
                ) : null}
              </div>
            </div>
            <div className="docs-gdocs-hf-rule" role="separator" />
            <textarea
              className="docs-gdocs-hf-field"
              value={slot === 'first' ? model.footerFirstPageText : model.footerText}
              onChange={(e) =>
                slot === 'first'
                  ? patch({ footerFirstPageText: e.target.value })
                  : patch({ footerText: e.target.value })
              }
              placeholder={`${slot === 'first' ? 'First-page footer' : 'Footer'} (use {page} for page number)`}
              aria-label="Footer content"
              rows={2}
              autoFocus
            />
          </div>
        ) : (
          <button
            type="button"
            className={`docs-page-hf-readonly${!footerLine ? ' docs-page-hf-readonly--empty' : ''}`}
            onDoubleClick={() => {
              setOptsOpen(false)
              onSetEditing({ region: 'footer', slot })
            }}
          >
            {footerLine || 'Double-click to edit footer'}
          </button>
        )}
      </div>
    )
  }

  const items: ReactElement[] = []
  for (let pageIndex = 1; pageIndex <= hfSliceCount; pageIndex++) {
    const topBase = (pageIndex - 1) * period
    const head = renderHeaderBand(pageIndex)
    items.push(
      <div key={`slice-${pageIndex}`} className="docs-page-hf-slice" style={{ top: topBase, height: DOCS_PAGE_HEIGHT_PX }}>
        {head}
        <div className="docs-page-hf-slice__spacer" aria-hidden />
        {renderFooterBand(pageIndex)}
      </div>,
    )
  }

  return (
    <>
      <div className="docs-page-hf-overlays">{items}</div>
      {pageNumOpen ? (
        <PageNumbersModal value={model} onChange={onChange} onClose={() => setPageNumOpen(false)} />
      ) : null}
    </>
  )
}
