import { useCallback, useEffect, useState } from "react";
import type { DocxEditorRef } from "@eigenpal/docx-js-editor";
import type { AiQuota } from "../lib/aiUsageLimits";
import { fetchAutofillQuotaRpc } from "../lib/aiQuota";
import {
  addManualStyleSample,
  listStyleSampleOptions,
  loadDocumentAiContext,
  saveDocumentAutofillPrompt,
  saveDocumentStyleSampleId,
  upsertDocumentStyleSample,
  type StyleSampleOption,
} from "../lib/autofillSettings";

type Props = {
  documentId: string;
  userId: string;
  documentTitle: string;
  editorRef: React.RefObject<DocxEditorRef | null>;
  onAutofillQuotaChange: (quota: AiQuota) => void;
};

function sampleLabel(s: StyleSampleOption): string {
  const title = s.title?.trim() || "Writing sample";
  if (s.source === "document") return `${title} (doc)`;
  if (s.source === "google_drive") return `${title} (Drive)`;
  return title;
}

function pickDefaultSampleId(samples: StyleSampleOption[]): string | null {
  const manual = samples.find((s) => s.source === "manual");
  if (manual) return manual.id;
  return samples[0]?.id ?? null;
}

export function AutofillContextPanel({
  documentId,
  userId,
  documentTitle,
  editorRef,
  onAutofillQuotaChange,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [promptDraft, setPromptDraft] = useState("");
  const [sampleDraft, setSampleDraft] = useState("");
  const [savedPrompt, setSavedPrompt] = useState("");
  const [savedSampleId, setSavedSampleId] = useState("");
  const [samples, setSamples] = useState<StyleSampleOption[]>([]);
  const [showAddSample, setShowAddSample] = useState(false);
  const [newSampleText, setNewSampleText] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">(
    "idle",
  );

  const reload = useCallback(async () => {
    const [ctx, list] = await Promise.all([
      loadDocumentAiContext(documentId),
      listStyleSampleOptions(userId),
    ]);
    setSamples(list);
    const sampleId = ctx.styleSampleId ?? pickDefaultSampleId(list) ?? "";
    setPromptDraft(ctx.prompt);
    setSavedPrompt(ctx.prompt);
    setSampleDraft(sampleId);
    setSavedSampleId(sampleId);
  }, [documentId, userId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    void fetchAutofillQuotaRpc().then((q) => {
      if (q) onAutofillQuotaChange(q);
    });
  }, [onAutofillQuotaChange]);

  const dirty = promptDraft !== savedPrompt || sampleDraft !== savedSampleId;

  const handleSave = async () => {
    setBusy(true);
    setSaveState("saving");
    await Promise.all([
      saveDocumentAutofillPrompt(documentId, promptDraft),
      saveDocumentStyleSampleId(documentId, sampleDraft || null),
    ]);
    setSavedPrompt(promptDraft);
    setSavedSampleId(sampleDraft);
    setBusy(false);
    setSaveState("saved");
    window.setTimeout(() => setSaveState("idle"), 2500);
  };

  const handleAddSample = async () => {
    if (!newSampleText.trim()) return;
    setBusy(true);
    const result = await addManualStyleSample({
      userId,
      title: "Writing sample",
      excerptText: newSampleText,
    });
    setBusy(false);
    if (!result.ok || !result.id) return;
    setNewSampleText("");
    setShowAddSample(false);
    await reload();
    setSampleDraft(result.id);
  };

  const handleUseDocumentText = async () => {
    setBusy(true);
    let excerpt = "";
    try {
      const view = editorRef.current?.getEditorRef?.()?.getView?.();
      if (view) {
        excerpt = view.state.doc.textBetween(
          0,
          view.state.doc.content.size,
          "\n",
        );
      }
    } catch {
      excerpt = "";
    }
    const result = await upsertDocumentStyleSample({
      userId,
      documentId,
      title: documentTitle,
      excerptText: excerpt,
    });
    setBusy(false);
    if (!result.ok || !result.id) return;
    await reload();
    setSampleDraft(result.id);
  };

  const savedSampleLabel = samples.find((s) => s.id === savedSampleId);

  return (
    <div className="doc-ai-personalization">
      <button
        type="button"
        className="doc-ai-personalization__toggle"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <span className="doc-ai-personalization__toggle-label">
          Personalization
        </span>
        {dirty ? (
          <span className="doc-ai-personalization__badge doc-ai-personalization__badge--draft">
            Unsaved
          </span>
        ) : savedPrompt || savedSampleId ? (
          <span className="doc-ai-personalization__badge doc-ai-personalization__badge--saved">
            Active
          </span>
        ) : null}
        <span className="doc-ai-personalization__chevron" aria-hidden="true">
          {expanded ? "▾" : "▸"}
        </span>
      </button>

      {expanded ? (
        <div className="doc-ai-personalization__body">
          <p className="doc-ai-personalization__intro">
            Set how the AI should write for this document. Save when you are
            happy — only saved settings are used for suggestions and the agent.
          </p>

          <label className="doc-ai-personalization__field">
            <span className="doc-ai-personalization__field-label">
              Assignment / task
            </span>
            <textarea
              className="doc-ai-personalization__textarea"
              rows={3}
              value={promptDraft}
              onChange={(e) => setPromptDraft(e.target.value)}
              placeholder="What are you writing? e.g. Cover letter for a PM role at Acme."
            />
          </label>

          <div className="doc-ai-personalization__field">
            <span className="doc-ai-personalization__field-label">
              Writing style
            </span>
            <select
              className="doc-ai-personalization__select"
              value={sampleDraft}
              onChange={(e) => setSampleDraft(e.target.value)}
              disabled={samples.length === 0 && !showAddSample}
            >
              {samples.length === 0 ? (
                <option value="">Current document only</option>
              ) : (
                <>
                  <option value="">Current document only</option>
                  {samples.map((s) => (
                    <option key={s.id} value={s.id}>
                      {sampleLabel(s)}
                    </option>
                  ))}
                </>
              )}
            </select>
            <div className="doc-ai-personalization__style-actions">
              <button
                type="button"
                className="doc-ai-personalization__text-btn"
                onClick={() => setShowAddSample((v) => !v)}
              >
                {showAddSample ? "Cancel" : "Paste sample"}
              </button>
              <button
                type="button"
                className="doc-ai-personalization__text-btn"
                onClick={() => void handleUseDocumentText()}
                disabled={busy}
              >
                From this doc
              </button>
            </div>
          </div>

          {showAddSample ? (
            <div className="doc-ai-personalization__add-sample">
              <textarea
                className="doc-ai-personalization__textarea"
                rows={3}
                value={newSampleText}
                onChange={(e) => setNewSampleText(e.target.value)}
                placeholder="Paste a writing sample that matches the voice you want…"
              />
              <button
                type="button"
                className="doc-ai-personalization__text-btn"
                onClick={() => void handleAddSample()}
                disabled={busy || !newSampleText.trim()}
              >
                Add sample
              </button>
            </div>
          ) : null}

          <div className="doc-ai-personalization__footer">
            <button
              type="button"
              className="doc-ai-personalization__save"
              onClick={() => void handleSave()}
              disabled={busy || !dirty}
            >
              {saveState === "saving" ? "Saving…" : "Save personalization"}
            </button>
            {saveState === "saved" ? (
              <span className="doc-ai-personalization__confirm" role="status">
                Saved — this is what the AI will use.
              </span>
            ) : !dirty && (savedPrompt || savedSampleId) ? (
              <span className="doc-ai-personalization__confirm doc-ai-personalization__confirm--muted">
                {savedSampleLabel
                  ? sampleLabel(savedSampleLabel)
                  : "Style from this doc"}
                {savedPrompt ? " · task set" : ""}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
