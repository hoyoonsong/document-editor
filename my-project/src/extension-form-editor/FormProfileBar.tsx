import { useMemo, useState } from 'react'
import {
  profileFactList,
  sourceLabel,
  suggestProfileReuse,
  type ApplicantProfile,
  type FieldHint,
} from './applicantProfile'

type PageField = { label: string; plaintext: string }

type Props = {
  field: FieldHint
  profile: ApplicantProfile | null
  pageFields: PageField[]
  currentText: string
  trackingEnabled: boolean
  onUse: (value: string) => void
  onForget: (kind: 'slot' | 'answer', key: string) => void
  onToggleTracking: (enabled: boolean) => void
}

export function FormProfileBar({
  field,
  profile,
  pageFields,
  currentText,
  trackingEnabled,
  onUse,
  onForget,
  onToggleTracking,
}: Props) {
  const [open, setOpen] = useState(false)
  const facts = useMemo(() => profileFactList(profile), [profile])
  const suggestions = useMemo(
    () =>
      trackingEnabled
        ? suggestProfileReuse({
            field,
            profile,
            pageFields,
            currentText,
          })
        : [],
    [field, profile, pageFields, currentText, trackingEnabled],
  )

  const primary = suggestions[0]
  const visibleFacts = trackingEnabled ? facts : []

  return (
    <div className="joc-profile">
      <div className="joc-profile__bar">
        <label className="joc-switch" title="Track answers across forms and reuse later">
          <input
            type="checkbox"
            checked={trackingEnabled}
            onChange={(e) => onToggleTracking(e.target.checked)}
          />
          <span className="joc-switch__track" aria-hidden="true" />
          <span className="joc-switch__text">Reuse</span>
        </label>
        {visibleFacts.length > 0 ? (
          <button
            type="button"
            className={`joc-profile__toggle${open ? ' is-open' : ''}`}
            title="Saved details from earlier answers"
            onClick={() => setOpen((v) => !v)}
          >
            Profile {visibleFacts.length}
          </button>
        ) : null}
        {primary ? (
          <button
            type="button"
            className="joc-profile__use"
            title={`Reuse ${primary.label}`}
            onClick={() => onUse(primary.value)}
          >
            Use {primary.value.length > 42 ? `${primary.value.slice(0, 42)}…` : primary.value}
            {primary.source === 'neopply' ? ' · Neopply' : ''}
          </button>
        ) : (
          <span className="joc-profile__hint">
            {trackingEnabled ? 'Track answers across forms and reuse later' : 'Tracking off'}
          </span>
        )}
        {suggestions.slice(1, 3).map((item) => (
          <button
            key={item.id}
            type="button"
            className="joc-profile__alt"
            title={item.label}
            onClick={() => onUse(item.value)}
          >
            {item.value.length > 22 ? `${item.value.slice(0, 22)}…` : item.value}
          </button>
        ))}
      </div>
      {open && trackingEnabled ? (
        <div className="joc-profile__list" role="list">
          {visibleFacts.map((row) => (
            <div key={row.id} className="joc-profile__row" role="listitem">
              <button
                type="button"
                className="joc-profile__fact"
                title={`Use ${row.label}`}
                onClick={() => {
                  onUse(row.value)
                  setOpen(false)
                }}
              >
                <span className="joc-profile__fact-label">
                  {row.label}
                  {sourceLabel(row.source) ? ` · ${sourceLabel(row.source)}` : ''}
                </span>
                <span className="joc-profile__fact-value">
                  {row.value.length > 80 ? `${row.value.slice(0, 80)}…` : row.value}
                </span>
              </button>
              <button
                type="button"
                className="joc-profile__forget"
                aria-label={`Forget ${row.label}`}
                onClick={() => onForget(row.kind, row.key)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
