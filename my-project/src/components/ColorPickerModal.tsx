export type ColorModalMode = 'text' | 'highlight'

const PRESET_TEXT = [
  '#000000',
  '#434343',
  '#666666',
  '#980000',
  '#ff0000',
  '#ff9900',
  '#ffff00',
  '#00ff00',
  '#00ffff',
  '#4a86e8',
  '#0000ff',
  '#9900ff',
  '#ff00ff',
  '#e6b8af',
  '#f4cccc',
  '#fce5cd',
  '#fff2cc',
  '#d9ead3',
  '#d0e0e3',
  '#c9daf8',
  '#cfe2f3',
  '#d9d2e9',
  '#ead1dc',
]

const PRESET_HIGHLIGHT = [
  '#ffff00',
  '#00ff00',
  '#00ffff',
  '#ff00ff',
  '#fef08a',
  '#bbf7d0',
  '#a5f3fc',
  '#fecdd3',
  '#e9d5ff',
  '#fde68a',
  '#fce8f3',
  '#fff9c4',
]

type Props = {
  open: boolean
  mode: ColorModalMode
  onSwitchMode: (mode: ColorModalMode) => void
  textColor: string
  highlightColor: string
  /** When false, choosing a swatch always applies; avoids toggling from default preview color. */
  highlightActive: boolean
  onApplyText: (hex: string) => void
  onApplyHighlight: (hex: string) => void
  /** Remove custom text color (inherit default). */
  onClearTextColor: () => void
  onClearHighlight: () => void
  onClose: () => void
}

export function ColorPickerModal({
  open,
  mode,
  onSwitchMode,
  textColor,
  highlightColor,
  highlightActive,
  onApplyText,
  onApplyHighlight,
  onClearTextColor,
  onClearHighlight,
  onClose,
}: Props) {
  if (!open) return null

  const presets = mode === 'text' ? PRESET_TEXT : PRESET_HIGHLIGHT
  const hexValue = mode === 'text' ? textColor : highlightColor

  return (
    <div className="docs-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="docs-modal docs-modal--colors"
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'text' ? 'Text color' : 'Highlight color'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="docs-color-modal__tabs">
          <button
            type="button"
            className={`docs-color-modal__tab${mode === 'text' ? ' is-active' : ''}`}
            onClick={() => onSwitchMode('text')}
          >
            Text
          </button>
          <button
            type="button"
            className={`docs-color-modal__tab${mode === 'highlight' ? ' is-active' : ''}`}
            onClick={() => onSwitchMode('highlight')}
          >
            Highlight
          </button>
        </div>
        <label className="docs-color-modal__hex">
          <span className="docs-sr-only">Custom color</span>
          <input
            type="color"
            value={hexValue.startsWith('#') ? hexValue.slice(0, 7) : '#000000'}
            onChange={(e) => {
              const v = e.target.value
              if (mode === 'text') {
                onApplyText(v)
              } else {
                const norm = v.toLowerCase()
                const cur =
                  highlightActive && highlightColor.startsWith('#')
                    ? highlightColor.slice(0, 7).toLowerCase()
                    : ''
                if (highlightActive && norm === cur) onClearHighlight()
                else onApplyHighlight(v)
              }
            }}
          />
          <span>Custom</span>
        </label>
        <div className="docs-color-modal__grid">
          {presets.map((c) => (
            <button
              key={c}
              type="button"
              className="docs-color-modal__swatch"
              style={{ background: c }}
              title={c}
              aria-label={`Use ${c}`}
              onClick={() => {
                if (mode === 'text') {
                  const norm = c.toLowerCase()
                  const cur = textColor.startsWith('#') ? textColor.slice(0, 7).toLowerCase() : ''
                  if (norm === cur) onClearTextColor()
                  else onApplyText(c)
                } else {
                  const norm = c.toLowerCase()
                  const cur =
                    highlightActive && highlightColor.startsWith('#')
                      ? highlightColor.slice(0, 7).toLowerCase()
                      : ''
                  if (highlightActive && norm === cur) onClearHighlight()
                  else onApplyHighlight(c)
                }
              }}
            />
          ))}
        </div>
        {mode === 'text' ? (
          <div className="docs-color-modal__footer">
            <button type="button" className="docs-linklike-btn" onClick={onClearTextColor}>
              Default text color
            </button>
          </div>
        ) : null}
        {mode === 'highlight' ? (
          <div className="docs-color-modal__footer">
            <button type="button" className="docs-linklike-btn" onClick={onClearHighlight}>
              Remove highlight
            </button>
          </div>
        ) : null}
        <div className="docs-modal__actions">
          <button type="button" className="docs-btn docs-btn--primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}
