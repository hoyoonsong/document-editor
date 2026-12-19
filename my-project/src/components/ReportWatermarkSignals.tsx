import {
  providerDisplayName,
  providerStatusLabel,
  type WatermarkProviderResult,
} from '../lib/watermarkDetect'

type Props = {
  providers: WatermarkProviderResult[]
  unicodeSpanCount: number
  scanning?: boolean
}

function statusClass(status: WatermarkProviderResult['status']): string {
  switch (status) {
    case 'detected':
      return 'report-watermark-signals__status--detected'
    case 'not_detected':
      return 'report-watermark-signals__status--clean'
    case 'unavailable':
    case 'insufficient_text':
      return 'report-watermark-signals__status--pending'
    case 'error':
      return 'report-watermark-signals__status--error'
    default:
      return ''
  }
}

export function ReportWatermarkSignals({
  providers,
  unicodeSpanCount,
  scanning,
}: Props) {
  const rows: WatermarkProviderResult[] = [
    ...providers,
    {
      id: 'unicode',
      status: unicodeSpanCount > 0 ? 'detected' : 'not_detected',
      detail:
        unicodeSpanCount > 0
          ? `${unicodeSpanCount} format-mark span${
              unicodeSpanCount === 1 ? '' : 's'
            } in this tab (not a Claude/OpenAI statistical watermark).`
          : 'No invisible/format watermark characters found in this tab.',
    },
  ]

  return (
    <aside className="report-watermark-signals" aria-label="Watermark signals">
      <h2 className="report-watermark-signals__title">Watermark checks</h2>
      <p className="report-watermark-signals__hint">
        Provider watermarks need each company&apos;s detector key. Paste sources
        remain the strongest process signal when a URL is known. A missing mark
        does not prove human authorship.
        {scanning ? ' Scanning…' : null}
      </p>
      <ul className="report-watermark-signals__list">
        {rows.map((row) => (
          <li key={row.id} className="report-watermark-signals__item">
            <div className="report-watermark-signals__row">
              <span className="report-watermark-signals__name">
                {providerDisplayName(row.id)}
              </span>
              <span
                className={`report-watermark-signals__status ${statusClass(
                  row.status,
                )}`}
              >
                {providerStatusLabel(row.status)}
                {row.confidence != null
                  ? ` · ${Math.round(row.confidence * 100)}%`
                  : ''}
              </span>
            </div>
            {row.detail ? (
              <p className="report-watermark-signals__detail">{row.detail}</p>
            ) : null}
          </li>
        ))}
      </ul>
    </aside>
  )
}
