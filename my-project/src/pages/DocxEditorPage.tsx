import { DocxEditorApp } from '../DocxEditorApp'
import { useParams } from 'react-router-dom'

export function DocxEditorPage() {
  const { documentId } = useParams<{ documentId: string }>()
  if (!documentId) return null
  return <DocxEditorApp key={documentId} cloudDocumentId={documentId} />
}
