import { Link } from 'react-router-dom'
import { trashPurgeLabel } from '../lib/documents'

type Props = {
  deletedAt: string
  restoring?: boolean
  onRestore: () => void
}

export function DocumentTrashedBanner({
  deletedAt,
  restoring,
  onRestore,
}: Props) {
  const purgeIn = trashPurgeLabel(deletedAt)

  return (
    <div className="doc-trash-banner" role="status">
      <p className="doc-trash-banner__text">
        This document is in trash and is read-only. It will be permanently deleted
        in <strong>{purgeIn}</strong>.
      </p>
      <div className="doc-trash-banner__actions">
        <Link className="doc-trash-banner__link" to="/dashboard/trash">
          Back to trash
        </Link>
        <button
          type="button"
          className="doc-trash-banner__restore"
          disabled={restoring}
          onClick={onRestore}
        >
          {restoring ? 'Restoring…' : 'Restore'}
        </button>
      </div>
    </div>
  )
}
