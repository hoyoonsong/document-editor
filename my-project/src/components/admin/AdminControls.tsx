type SegmentedProps<T extends string> = {
  options: readonly T[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
  /** Non-interactive but keeps full-strength colors (e.g. own row). */
  readOnly?: boolean
  saving?: boolean
  labels?: Partial<Record<T, string>>
}

export function AdminSegmented<T extends string>({
  options,
  value,
  onChange,
  disabled,
  readOnly,
  saving,
  labels,
}: SegmentedProps<T>) {
  const blocked = Boolean(disabled || readOnly)
  return (
    <div
      className={`admin-seg${disabled ? ' admin-seg--disabled' : ''}${readOnly ? ' admin-seg--readonly' : ''}${saving ? ' admin-seg--saving' : ''}`}
      role="group"
    >
      {options.map((opt) => {
        const active = value === opt
        const label = labels?.[opt] ?? opt
        return (
          <button
            key={opt}
            type="button"
            className={`admin-seg__btn${active ? ' admin-seg__btn--active' : ''}`}
            aria-pressed={active}
            disabled={blocked || saving || active}
            onClick={() => onChange(opt)}
          >
            {label}
          </button>
        )
      })}
    </div>
  )
}

type ToggleProps = {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  /** Non-interactive but keeps full-strength colors (e.g. own row). */
  readOnly?: boolean
  saving?: boolean
  labelOn?: string
  labelOff?: string
  comingSoon?: boolean
}

export function AdminToggle({
  checked,
  onChange,
  disabled,
  readOnly,
  saving,
  labelOn = 'On',
  labelOff = 'Off',
  comingSoon,
}: ToggleProps) {
  const blocked = Boolean(disabled || readOnly || comingSoon)
  return (
    <label
      className={`admin-toggle${disabled || comingSoon ? ' admin-toggle--disabled' : ''}${readOnly && !comingSoon ? ' admin-toggle--readonly' : ''}${comingSoon ? ' admin-toggle--soon' : ''}`}
    >
      <input
        type="checkbox"
        className="admin-toggle__input"
        checked={comingSoon ? false : checked}
        disabled={blocked || saving}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="admin-toggle__track" aria-hidden>
        <span className="admin-toggle__thumb" />
      </span>
      <span
        className={`admin-toggle__label${checked && !comingSoon ? ' admin-toggle__label--on' : ''}`}
      >
        {comingSoon ? 'Coming soon' : saving ? 'Saving…' : checked ? labelOn : labelOff}
      </span>
    </label>
  )
}
