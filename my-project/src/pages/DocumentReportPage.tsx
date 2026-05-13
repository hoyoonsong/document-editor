import { Link, useParams } from "react-router-dom";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { ReportDocumentBody } from "../components/ReportDocumentBody";
import type { Json } from "../types/database";

type FlaggedRow = {
  id: string;
  kind: string;
  created_at: string;
  payload: unknown;
};

type ReportWorkspace = {
  tabs: { id: string; label: string }[];
  tabBodies: Record<string, Json | null>;
};

function parseReportWorkspace(json: Json | null): ReportWorkspace | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  if (o.v !== 1 || !Array.isArray(o.tabs)) return null;
  const tabs = o.tabs
    .map((tab): { id: string; label: string } | null => {
      if (!tab || typeof tab !== "object") return null;
      const r = tab as Record<string, unknown>;
      return typeof r.id === "string" && typeof r.label === "string"
        ? { id: r.id, label: r.label }
        : null;
    })
    .filter((tab): tab is { id: string; label: string } => tab != null);
  if (tabs.length === 0) return null;
  const tabBodies =
    o.tabBodies && typeof o.tabBodies === "object" && !Array.isArray(o.tabBodies)
      ? (o.tabBodies as Record<string, Json | null>)
      : {};
  return { tabs, tabBodies };
}

export function DocumentReportPage() {
  const { documentId } = useParams<{ documentId: string }>();
  const [flaggedTotal, setFlaggedTotal] = useState(0);
  const [recentFlagged, setRecentFlagged] = useState<FlaggedRow[]>([]);
  const [docTitle, setDocTitle] = useState("");
  const [docBodyJson, setDocBodyJson] = useState<Json | null>(null);
  const [reportTabs, setReportTabs] = useState<{ id: string; label: string }[]>(
    [],
  );
  const [reportTabBodies, setReportTabBodies] = useState<
    Record<string, Json | null>
  >({});
  const [activeReportTabId, setActiveReportTabId] = useState<string | null>(
    null,
  );
  const [docPlaintextLegacy, setDocPlaintextLegacy] = useState<string | null>(
    null,
  );
  const [textSyncRevision, setTextSyncRevision] = useState<number | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    if (!documentId) return;
    const { data: doc } = await supabase
      .from("documents")
      .select(
        "title,updated_at,doc_body_json,doc_plaintext,text_sync_revision,workspace_json",
      )
      .eq("id", documentId)
      .maybeSingle();

    if (!doc) return;
    setDocTitle(doc.title);
    setUpdatedAt(doc.updated_at);
    setDocBodyJson((doc.doc_body_json ?? null) as Json | null);
    const workspace = parseReportWorkspace((doc.workspace_json ?? null) as Json | null);
    const tabs = workspace?.tabs ?? [];
    setReportTabs(tabs);
    setReportTabBodies(workspace?.tabBodies ?? {});
    setActiveReportTabId((prev) =>
      prev && tabs.some((tab) => tab.id === prev) ? prev : (tabs[0]?.id ?? null),
    );
    setDocPlaintextLegacy(
      typeof doc.doc_plaintext === "string" ? doc.doc_plaintext : null,
    );
    setTextSyncRevision(
      typeof doc.text_sync_revision === "number"
        ? doc.text_sync_revision
        : typeof doc.text_sync_revision === "string"
          ? Number(doc.text_sync_revision)
          : null,
    );

    const { data: events } = await supabase
      .from("document_flagged_events")
      .select("id,kind,created_at,payload")
      .eq("document_id", documentId)
      .order("created_at", { ascending: false })
      .limit(500);

    const list = events ?? [];
    setRecentFlagged(list);
    setFlaggedTotal(list.length);
  }, [documentId]);

  useEffect(() => {
    if (!documentId) return;
    let cancelled = false;
    void (async () => {
      await loadReport();
      if (cancelled) return;
    })();
    return () => {
      cancelled = true;
    };
  }, [documentId, loadReport]);

  useEffect(() => {
    if (!documentId) return;
    const ch = supabase
      .channel(`report-doc-rt:${documentId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "documents",
          filter: `id=eq.${documentId}`,
        },
        () => {
          void loadReport();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "document_flagged_events",
          filter: `document_id=eq.${documentId}`,
        },
        () => {
          void loadReport();
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR")
          console.warn("report documents realtime error");
      });
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [documentId, loadReport]);

  const updatedLabel = useMemo(() => {
    if (!updatedAt) return "";
    try {
      return new Date(updatedAt).toLocaleString();
    } catch {
      return updatedAt;
    }
  }, [updatedAt]);

  const bodyJsonForPreview = useMemo(() => {
    if (reportTabs.length > 0 && activeReportTabId) {
      const tabBody = reportTabBodies[activeReportTabId];
      if (tabBody != null) return tabBody;
    }
    if (docBodyJson != null) return docBodyJson;
    if (docPlaintextLegacy && docPlaintextLegacy.trim()) {
      return {
        v: 1,
        plainFallback: docPlaintextLegacy,
        content: [],
      } as Json;
    }
    return null;
  }, [
    activeReportTabId,
    docBodyJson,
    docPlaintextLegacy,
    reportTabBodies,
    reportTabs.length,
  ]);

  return (
    <div className="report-page">
      <header className="report-header">
        <Link to={`/document/${documentId}`} className="report-back">
          ← Back to editor
        </Link>
        <div className="report-title-row">
          <div>
            <h1>AI report - {docTitle || "Document"}</h1>
            <p className="report-meta">
              {updatedLabel
                ? `Updated ${updatedLabel}`
                : "Waiting for document sync"}
              {textSyncRevision != null
                ? ` · Body sync revision ${textSyncRevision}`
                : ""}
            </p>
          </div>
          <div className="report-status-card" aria-label="External paste count">
            <span className="report-status-card__value">{flaggedTotal}</span>
            <span className="report-status-card__label">
              external paste flags
            </span>
          </div>
        </div>
      </header>

      <section className="report-document-section">
        {reportTabs.length > 1 ? (
          <div className="report-tab-strip" role="tablist" aria-label="Report tabs">
            {reportTabs.map((tab, index) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={tab.id === activeReportTabId}
                className={`report-tab-strip__tab${
                  tab.id === activeReportTabId ? " is-active" : ""
                }`}
                onClick={() => setActiveReportTabId(tab.id)}
              >
                {tab.label.trim() || `Tab ${index + 1}`}
              </button>
            ))}
          </div>
        ) : null}
        <p className="report-legend">
          <span className="report-legend__paste">Highlighted red</span> marks
          external pasted text. Unhighlighted text was typed or copied within
          the document.
        </p>
        <ReportDocumentBody
          docBodyJson={bodyJsonForPreview}
          recentFlagged={recentFlagged}
        />
      </section>
    </div>
  );
}
