import { Link, Navigate, useParams } from "react-router-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { ReportDocumentBody } from "../components/ReportDocumentBody";
import { ReportPasteSources } from "../components/ReportPasteSources";
import { ReportAgentActivity } from "../components/ReportAgentActivity";
import { loadDocumentAgentMessages } from "../lib/agentInteractions";
import type { StoredAgentMessage } from "../lib/agentInteractions";
import { DocumentTabsSidebar, type DocTab } from "../components/DocumentTabsSidebar";
import { buildOutline } from "../docxOutline";
import {
  documentFromSyncedBodyJson,
  emptySyncedTabBodyJson,
} from "../documentBodySync";
import type { Json } from "../types/database";
import { useAiReportAccess } from "../hooks/useAiReportAccess";

type FlaggedRow = {
  id: string;
  kind: string;
  created_at: string;
  payload: unknown;
  source_page_url: string | null;
};

type ReportWorkspace = {
  tabs: DocTab[];
  activeId: string;
  tabBodies: Record<string, Json | null>;
};

function parseReportWorkspace(json: Json | null): ReportWorkspace | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  if (o.v !== 1 || !Array.isArray(o.tabs)) return null;
  const tabs = o.tabs
    .map((tab): DocTab | null => {
      if (!tab || typeof tab !== "object") return null;
      const r = tab as Record<string, unknown>;
      return typeof r.id === "string" && typeof r.label === "string"
        ? { id: r.id, label: r.label }
        : null;
    })
    .filter((tab): tab is DocTab => tab != null);
  if (tabs.length === 0) return null;
  const tabBodies =
    o.tabBodies && typeof o.tabBodies === "object" && !Array.isArray(o.tabBodies)
      ? (o.tabBodies as Record<string, Json | null>)
      : {};
  const activeId =
    typeof o.activeId === "string" && tabs.some((t) => t.id === o.activeId)
      ? o.activeId
      : tabs[0].id;
  return { tabs, activeId, tabBodies };
}

export function DocumentReportPage() {
  const { documentId } = useParams<{ documentId: string }>();
  const { canView: canViewAiReport, loading: aiReportAccessLoading } =
    useAiReportAccess();
  const [pasteFlagCount, setPasteFlagCount] = useState(0);
  const [agentTurnCount, setAgentTurnCount] = useState(0);
  const [recentFlagged, setRecentFlagged] = useState<FlaggedRow[]>([]);
  const [agentMessages, setAgentMessages] = useState<StoredAgentMessage[]>([]);
  const [docTitle, setDocTitle] = useState("");
  const [docBodyJson, setDocBodyJson] = useState<Json | null>(null);
  const [reportTabs, setReportTabs] = useState<DocTab[]>([]);
  const [reportTabBodies, setReportTabBodies] = useState<
    Record<string, Json | null>
  >({});
  /** Active tab in editor workspace (`doc_body_json` matches this tab when single-tab). */
  const [workspaceActiveTabId, setWorkspaceActiveTabId] = useState<string | null>(
    null,
  );
  const [activeReportTabId, setActiveReportTabId] = useState<string | null>(
    null,
  );
  const reportReloadDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [docPlaintextLegacy, setDocPlaintextLegacy] = useState<string | null>(
    null,
  );
  const [textSyncRevision, setTextSyncRevision] = useState<number | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const loadFlaggedEvents = useCallback(async () => {
    if (!documentId) return;
    const { data: events } = await supabase
      .from("document_flagged_events")
      .select("id,kind,created_at,payload,source_page_url")
      .eq("document_id", documentId)
      .order("created_at", { ascending: false })
      .limit(500);
    const list = events ?? [];
    setRecentFlagged(list);
    const pasteKinds = new Set(["external_paste", "clipboard_paste"]);
    setPasteFlagCount(list.filter((e) => pasteKinds.has(e.kind)).length);
  }, [documentId]);

  const loadAgentMessages = useCallback(async () => {
    if (!documentId) return;
    const rows = await loadDocumentAgentMessages(documentId);
    setAgentMessages(rows);
    setAgentTurnCount(rows.length);
  }, [documentId]);

  const loadDocumentSnapshot = useCallback(async () => {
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
    setWorkspaceActiveTabId(workspace?.activeId ?? tabs[0]?.id ?? null);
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
  }, [documentId]);

  const loadReport = useCallback(async () => {
    await Promise.all([
      loadDocumentSnapshot(),
      loadFlaggedEvents(),
      loadAgentMessages(),
    ]);
  }, [loadDocumentSnapshot, loadFlaggedEvents, loadAgentMessages]);

  const scheduleDocumentSnapshotReload = useCallback(() => {
    if (reportReloadDebounceRef.current) {
      clearTimeout(reportReloadDebounceRef.current);
    }
    reportReloadDebounceRef.current = setTimeout(() => {
      reportReloadDebounceRef.current = null;
      void loadDocumentSnapshot();
    }, 500);
  }, [loadDocumentSnapshot]);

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
          scheduleDocumentSnapshotReload();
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
          void loadFlaggedEvents();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "document_agent_messages",
          filter: `document_id=eq.${documentId}`,
        },
        () => {
          void loadAgentMessages();
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR")
          console.warn("report documents realtime error");
      });
    return () => {
      if (reportReloadDebounceRef.current) {
        clearTimeout(reportReloadDebounceRef.current);
      }
      void supabase.removeChannel(ch);
    };
  }, [documentId, loadFlaggedEvents, loadAgentMessages, scheduleDocumentSnapshotReload]);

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
      // Editor (origin/main) stores single-tab bodies only in doc_body_json.
      const primaryTabId = workspaceActiveTabId ?? reportTabs[0]?.id;
      const usesDocBodyJson =
        reportTabs.length === 1 || activeReportTabId === primaryTabId;
      if (usesDocBodyJson && docBodyJson != null) return docBodyJson;
      return emptySyncedTabBodyJson();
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
    reportTabs,
    workspaceActiveTabId,
  ]);

  const reportTabsForSidebar = useMemo<DocTab[]>(() => {
    if (reportTabs.length > 0) return reportTabs;
    return bodyJsonForPreview ? [{ id: "body", label: "Tab 1" }] : [];
  }, [bodyJsonForPreview, reportTabs]);

  const activeSidebarTabId =
    activeReportTabId ?? reportTabsForSidebar[0]?.id ?? "body";

  const activeOutlineItems = useMemo(() => {
    const doc = documentFromSyncedBodyJson(bodyJsonForPreview);
    return buildOutline(doc);
  }, [bodyJsonForPreview]);

  const handleOutlineSelect = useCallback((paraId: string) => {
    const el = document.querySelector(`[data-report-para-id="${paraId}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, []);

  if (aiReportAccessLoading) {
    return (
      <div className="app-loading">
        <p>Loading…</p>
      </div>
    );
  }

  if (!canViewAiReport) {
    return (
      <Navigate
        to={documentId ? `/document/${documentId}` : "/dashboard"}
        replace
      />
    );
  }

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
          <div className="report-status-row">
            <div className="report-status-card" aria-label="External paste count">
              <span className="report-status-card__value">{pasteFlagCount}</span>
              <span className="report-status-card__label">
                external paste flags
              </span>
            </div>
            <div
              className="report-status-card report-status-card--agent"
              aria-label="Agent message count"
            >
              <span className="report-status-card__value">{agentTurnCount}</span>
              <span className="report-status-card__label">agent messages</span>
            </div>
          </div>
        </div>
      </header>

      <section className="report-document-section">
        <div className="report-document-layout">
          {reportTabsForSidebar.length > 0 ? (
            <div className="report-document-sidebar">
              <DocumentTabsSidebar
                embedded
                railTitle="Sections"
                collapsed={false}
                showAddTab={false}
                canEditTabs={false}
                onToggleCollapsed={() => {}}
                tabs={reportTabsForSidebar}
                activeId={activeSidebarTabId}
                activeTabKey={activeSidebarTabId}
                onSelect={(id) => setActiveReportTabId(id)}
                onAdd={() => {}}
                onRename={() => {}}
                onCloseTab={() => {}}
                outlineItems={activeOutlineItems}
                onOutlineSelect={handleOutlineSelect}
              />
            </div>
          ) : null}
          <div className="report-document-preview">
            <p className="report-legend">
              <span className="report-legend__paste">Highlighted red</span> marks
              external pasted text — hover for the site name, click to open the
              source page. Unhighlighted text was typed or copied within the
              document.
            </p>
            <ReportPasteSources events={recentFlagged} />
            <ReportAgentActivity messages={agentMessages} />
            <ReportDocumentBody
              docBodyJson={bodyJsonForPreview}
              recentFlagged={recentFlagged}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
