import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  DocxEditor,
  type DocxEditorRef,
  createEmptyDocument,
  type Document,
  type Comment,
  INTERNAL_CLIPBOARD_TYPE,
  isEditorHtml,
} from "@eigenpal/docx-js-editor";
import "@eigenpal/docx-js-editor/styles.css";
import {
  DocumentTabsSidebar,
  type DocTab,
} from "./components/DocumentTabsSidebar";
import { IcDocsTab } from "./components/DocsIcons";
import { buildOutline, type OutlineItem } from "./docxOutline";
import { createDocxSmartTypingPlugin } from "./docxSmartTypingPlugin";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { useAuth } from "./auth/AuthProvider";
import { editorAuthorDisplayName } from "./lib/editorAuthor";
import {
  dedupeCommentsById,
  mergeCommentsForSync,
  mergeTabCommentsRecord,
} from "./lib/commentUtils";
import { supabase } from "./lib/supabaseClient";
import { exportPaginatedDomToPdf } from "./lib/exportPaginatedDomToPdf";
import { createEditTelemetryPlugin } from "./editTelemetryPlugin";
import { recordClipboardPaste } from "./pasteCapture";
import { installPasteSourceDebugGlobals, pasteSourceLog } from "./pasteSourceDebug";
import type { EditOperationInsert } from "./editTelemetryPlugin";
import { flushEditOperations } from "./editOperationsQueue";
import {
  clearCloudDraft,
  readCloudDraft,
  writeCloudDraft,
} from "./cloudDocumentDraft";
import {
  snapshotDocumentBodyJson,
  documentFromSyncedBodyJson,
  hashSyncedBodyJson,
  canonicalJsonString,
  extractCommentsFromBodyJson,
  mergeCloudTabBodyJson,
} from "./documentBodySync";
import { DocumentShareDialog } from "./components/DocumentShareDialog";
import {
  canEditDocument,
  canSyncDocumentContent,
  resolveDocumentAccessRole,
  type DocumentAccessRole,
  type LinkAccess,
} from "./lib/documentShare";

type EditorMode = "editing" | "suggesting" | "viewing";

function editorModeForAccess(role: DocumentAccessRole): EditorMode {
  if (role === "viewer") return "viewing";
  if (role === "commenter") return "suggesting";
  return "editing";
}
import type { Json } from "./types/database";

/** Realtime / REST often return `bigint` columns as string; normalize for revision compares. */
function asRevision(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/* eslint-disable react-hooks/refs -- DocxEditor / ProseMirror uses imperative refs */

/**
 * DocxEditor.save() may return null until DocumentAgent is ready. We only require
 * `getAgent()` here: handleSave merges PM when `getDocument()` exists; with
 * `selective: false` a missing/destroyed PM view must not block cloud checkpoints
 * (mobile / narrow layouts often delay or remount the paginated view).
 */
/** PM-backed document (includes tracked insertions/deletions); falls back to history. */
function documentFromEditorRef(ref: DocxEditorRef): Document | null {
  return ref.getEditorRef()?.getDocument() ?? ref.getDocument();
}

async function saveFullDocumentWhenReady(
  ref: DocxEditorRef,
  maxWaitMs = 18_000,
): Promise<ArrayBuffer | null> {
  const stepMs = 20;
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const agent = ref.getAgent();
    if (agent) {
      try {
        const buf = await ref.save({ selective: false }).catch(() => null);
        if (buf) return buf;
      } catch {
        // PM teardown / race; retry shortly.
      }
    }
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return null;
}

function hslForPeerKey(uid: string): string {
  let h = 0;
  for (let i = 0; i < uid.length; i++) h = (h * 31 + uid.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 72% 44%)`;
}

function cloneDocumentForSeed(doc: Document): Document {
  try {
    return structuredClone(doc);
  } catch {
    return doc;
  }
}

function newTabId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `t.${Date.now()}`;
}

type CloudWorkspace = {
  v: 1;
  tabs: DocTab[];
  activeId: string;
  tabBodies: Record<string, Json | null>;
  /** Per-tab comment threads (source of truth for refresh / commenter sync). */
  tabComments: Record<string, Json>;
};

type AppModalState = {
  title: string;
  body: ReactNode;
  confirmLabel?: string;
} | null;

function parseCloudWorkspace(json: Json | null): CloudWorkspace | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  if (o.v !== 1 || !Array.isArray(o.tabs)) return null;
  const tabs = o.tabs
    .map((t): DocTab | null => {
      if (!t || typeof t !== "object") return null;
      const r = t as Record<string, unknown>;
      return typeof r.id === "string" && typeof r.label === "string"
        ? { id: r.id, label: r.label }
        : null;
    })
    .filter((t): t is DocTab => t != null);
  if (tabs.length === 0) return null;
  const rawBodies =
    o.tabBodies &&
    typeof o.tabBodies === "object" &&
    !Array.isArray(o.tabBodies)
      ? (o.tabBodies as Record<string, Json | null>)
      : {};
  const activeId =
    typeof o.activeId === "string" && tabs.some((t) => t.id === o.activeId)
      ? o.activeId
      : tabs[0].id;
  const rawComments =
    o.tabComments &&
    typeof o.tabComments === "object" &&
    !Array.isArray(o.tabComments)
      ? (o.tabComments as Record<string, Json>)
      : {};
  return {
    v: 1,
    tabs,
    activeId,
    tabBodies: rawBodies,
    tabComments: rawComments,
  };
}

function commentsToJson(comments: Comment[]): Json {
  return JSON.parse(JSON.stringify(comments)) as Json;
}

function parseTabCommentsRecord(
  raw: Record<string, Json>,
): Record<string, Comment[]> {
  const out: Record<string, Comment[]> = {};
  for (const [tabId, val] of Object.entries(raw)) {
    if (Array.isArray(val)) out[tabId] = val as unknown as Comment[];
  }
  return out;
}

function buildTabCommentsPayload(
  tabs: DocTab[],
  activeId: string,
  tabComments: Record<string, Comment[]>,
  activeFallback: Comment[],
): Record<string, Json> {
  const out: Record<string, Json> = {};
  for (const tab of tabs) {
    const comments =
      tabComments[tab.id] ?? (tab.id === activeId ? activeFallback : []);
    out[tab.id] = commentsToJson(comments);
  }
  return out;
}

function resolveTabComments(
  tabId: string,
  bodyJson: Json | null,
  doc: Document | null,
  tabComments: Record<string, Comment[]>,
): Comment[] {
  const ws = tabComments[tabId] ?? [];
  const fromBody = extractCommentsFromBodyJson(bodyJson) as Comment[];
  const fromDoc = (doc?.package.document.comments ?? []) as Comment[];
  return dedupeCommentsById([...ws, ...fromBody, ...fromDoc]);
}

function applyCommentsToSeedDocument(
  doc: Document,
  comments: Comment[],
): Document {
  if (comments.length === 0) return doc;
  const seed = cloneDocumentForSeed(doc);
  (seed.package.document as { comments?: Comment[] }).comments = comments;
  return seed;
}

function bodyJsonWithComments(
  body: Json | null,
  comments: Comment[],
): Json | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  try {
    const cloned = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
    cloned.comments = JSON.parse(JSON.stringify(comments));
    return cloned as Json;
  } catch {
    return body;
  }
}

function buildCloudWorkspacePayload(
  tabs: DocTab[],
  activeId: string,
  tabBodies: Record<string, Json | null>,
  tabComments: Record<string, Json>,
  opts?: {
    persistedTabBodies?: Record<string, Json | null>;
    persistedTabHashes?: Record<string, string>;
    tabBodyHashes?: Record<string, string>;
  },
): CloudWorkspace {
  let mergedTabBodies: Record<string, Json | null> = {};
  if (tabs.length > 1) {
    mergedTabBodies = { ...(opts?.persistedTabBodies ?? {}) };
    for (const tab of tabs) {
      if (tab.id === activeId) continue;
      const body = tabBodies[tab.id] ?? null;
      const newHash = opts?.tabBodyHashes?.[tab.id];
      const oldHash = opts?.persistedTabHashes?.[tab.id];
      if (body == null) {
        delete mergedTabBodies[tab.id];
        continue;
      }
      if (newHash && oldHash && newHash === oldHash) {
        if (opts?.persistedTabBodies?.[tab.id] != null) {
          mergedTabBodies[tab.id] = opts.persistedTabBodies[tab.id];
        }
        continue;
      }
      mergedTabBodies[tab.id] = body;
    }
    for (const id of Object.keys(mergedTabBodies)) {
      if (!tabs.some((t) => t.id === id)) delete mergedTabBodies[id];
    }
  }
  return {
    v: 1,
    tabs,
    activeId,
    // Single-tab documents already store their body in `doc_body_json`.
    // Multi-tab documents need per-tab snapshots because `doc_body_json`
    // can only represent one active body at a time.
    tabBodies: mergedTabBodies,
    tabComments,
  };
}

export type DocxEditorAppProps = {
  /** When set, enables Supabase load/autosave, telemetry, and single-tab workspace. */
  cloudDocumentId?: string;
};

export function DocxEditorApp({ cloudDocumentId }: DocxEditorAppProps) {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const editorAuthor = useMemo(
    () => editorAuthorDisplayName(profile, user),
    [profile, user],
  );

  const initialTabId = useMemo(() => newTabId(), []);
  /** Stable per mount for same-origin BroadcastChannel (cross-tab/window dedupe). */
  const editorSessionId = useMemo(() => newTabId(), []);

  const editorRef = useRef<DocxEditorRef>(null);
  const sameOriginDocChannelRef = useRef<BroadcastChannel | null>(null);
  const saveStatusResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const cloudWorkspaceSaveTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  /** Bumped only on successful Storage checkpoints (touch_document_storage RPC). */
  const storageRevisionRef = useRef(0);
  const activeIdRef = useRef(initialTabId);
  const tabsRef = useRef<DocTab[]>([{ id: initialTabId, label: "Tab 1" }]);

  const [tabs, setTabs] = useState<DocTab[]>([
    { id: initialTabId, label: "Tab 1" },
  ]);
  const [activeId, setActiveId] = useState(initialTabId);
  const [documentTitle, setDocumentTitle] = useState("Untitled document");
  const [tabBuffers, setTabBuffers] = useState<Record<string, ArrayBuffer>>({});
  const [tabBodyJsons, setTabBodyJsons] = useState<Record<string, Json | null>>(
    {},
  );
  const [tabsSidebarCollapsed, setTabsSidebarCollapsed] = useState(false);
  const [outlineItems, setOutlineItems] = useState<OutlineItem[]>([]);
  const [outlineActiveParaId, setOutlineActiveParaId] = useState<string | null>(
    null,
  );
  const [appModal, setAppModal] = useState<AppModalState>(null);

  const outlineItemsRef = useRef<OutlineItem[]>([]);

  const [saveStatus, setSaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [checkpointError, setCheckpointError] = useState<string | null>(null);
  const [accessRole, setAccessRole] = useState<DocumentAccessRole>("owner");
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const documentOwnerIdRef = useRef<string | null>(null);

  const canEdit = canEditDocument(accessRole);
  const canSyncContent = canSyncDocumentContent(accessRole);
  const editorMode = editorModeForAccess(accessRole);
  const canShare = accessRole === "owner" || accessRole === "editor";

  const [cloudHydrated, setCloudHydrated] = useState(() => !cloudDocumentId);
  /** Bump so DocxEditor remounts after cloud buffer is known (avoids PM/save desync). */
  const [cloudEditorMountKey, setCloudEditorMountKey] = useState(0);
  /** When there is no `.docx` in Storage, seed the editor from `documents.doc_body_json`. */
  const [cloudSeedDocument, setCloudSeedDocument] = useState<Document | null>(
    null,
  );
  /** Controlled comments for cloud docs (persisted at body JSON root as `comments`). */
  const [editorComments, setEditorComments] = useState<Comment[]>([]);

  /** Other sessions on this document (Realtime broadcast — coarse caret / presence). */
  const [livePresencePeers, setLivePresencePeers] = useState<
    {
      src: string;
      uid: string;
      paraId: string | null;
      color: string;
      at: number;
    }[]
  >([]);

  const outlineCacheRef = useRef<Record<string, OutlineItem[]>>({});

  const tabBuffersRef = useRef<Record<string, ArrayBuffer>>({});
  const tabBodyJsonsRef = useRef<Record<string, Json | null>>({});
  const tabCommentsRef = useRef<Record<string, Comment[]>>({});
  const currentCommentsRef = useRef<Comment[]>([]);
  /** Monotonic `documents.text_sync_revision` we have applied or authored. */
  const serverBodyRevRef = useRef(0);
  /** True after local edits until a successful `sync_document_body_json` completes. */
  const bodyDirtyRef = useRef(false);
  /** Skip treating the next `onChange` as a user edit (remote `loadDocument`). */
  const ignoreEditorChangeRef = useRef(false);
  const syncBodyInFlightRef = useRef(false);
  const lastSyncedBodyHashRef = useRef<string | null>(null);
  /** Revision we just wrote — skip reloading our own Realtime echo. */
  const pendingLocalTextRevRef = useRef<number | null>(null);
  const remoteApplyDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const lastEditAtRef = useRef(0);
  const lastBodySyncCompletedAtRef = useRef(0);
  const persistedWorkspaceTabBodiesRef = useRef<Record<string, Json | null>>(
    {},
  );
  const persistedTabBodyHashesRef = useRef<Record<string, string>>({});
  /** Title last persisted to Supabase (skip no-op title PATCH on hydrate). */
  const persistedTitleRef = useRef<string | null>(null);
  /** True when the editor was seeded from `doc_body_json` (skip open checkpoint when clean). */
  const loadedFromBodyJsonRef = useRef(false);
  /** Hash of last persisted `workspace_json` payload. */
  const lastPersistedWorkspaceHashRef = useRef<string | null>(null);
  /** Hash of active tab comments last applied to the editor (remote dedupe). */
  const lastAppliedTabCommentsHashRef = useRef<string | null>(null);
  /** While applying remote comment payloads, ignore editor `onCommentsChange` echoes. */
  const applyingRemoteCommentsRef = useRef(false);

  useEffect(() => {
    tabBuffersRef.current = tabBuffers;
  }, [tabBuffers]);

  useEffect(() => {
    tabBodyJsonsRef.current = tabBodyJsons;
  }, [tabBodyJsons]);

  useEffect(() => {
    serverBodyRevRef.current = 0;
    bodyDirtyRef.current = false;
    queueMicrotask(() => setLivePresencePeers([]));
  }, [cloudDocumentId]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  useEffect(() => {
    outlineItemsRef.current = outlineItems;
  }, [outlineItems]);

  const cloudMode = Boolean(cloudDocumentId && user?.id);

  const documentStoragePath = useCallback(() => {
    const ownerId = documentOwnerIdRef.current ?? user?.id;
    if (!ownerId || !cloudDocumentId) return null;
    return `${ownerId}/${cloudDocumentId}.docx`;
  }, [cloudDocumentId, user?.id]);

  const mergePresencePeer = useCallback(
    (row: { src: string; uid?: string; paraId?: string | null }) => {
      const colorKey = row.uid ?? row.src;
      const color = hslForPeerKey(colorKey);
      const now = Date.now();
      setLivePresencePeers((prev) => {
        const m = new Map(prev.map((p) => [p.src, p]));
        const cur = m.get(row.src);
        m.set(row.src, {
          src: row.src,
          uid: row.uid ?? cur?.uid ?? "",
          paraId: row.paraId !== undefined ? row.paraId : (cur?.paraId ?? null),
          color,
          at: now,
        });
        return [...m.values()].filter((p) => now - p.at < 10_000);
      });
    },
    [],
  );

  const broadcastCursorHint = useCallback(() => {
    const ch = broadcastChannelRef.current;
    if (!ch || !user?.id || document.visibilityState !== "visible") return;
    const now = Date.now();
    if (now - cursorBroadcastThrottleRef.current < 120) return;
    cursorBroadcastThrottleRef.current = now;
    const paraId = editorRef.current?.getSelectionInfo()?.paraId ?? null;
    void ch.send({
      type: "broadcast",
      event: "cursor_para",
      payload: { src: editorSessionId, uid: user.id, paraId },
    });
  }, [user, editorSessionId]);

  const seqRef = useRef(0);
  const nextSeq = useCallback(() => {
    seqRef.current += 1;
    return seqRef.current;
  }, []);

  useEffect(() => {
    seqRef.current = 0;
  }, [cloudDocumentId]);

  const telemetrySessionId = useMemo(() => {
    if (!cloudDocumentId || !user?.id) return "offline";
    return (
      globalThis.crypto?.randomUUID?.() ??
      `offline-${cloudDocumentId}-${user.id}`
    );
  }, [cloudDocumentId, user]);

  const pendingTelemetryRef = useRef<EditOperationInsert[]>([]);

  const flushTelemetryPending = useCallback(() => {
    const batch = pendingTelemetryRef.current.splice(0);
    if (batch.length === 0) return;
    void flushEditOperations(supabase, batch);
  }, []);

  const onTelemetryOps = useCallback(
    (rows: EditOperationInsert[]) => {
      if (rows.length === 0) return;
      // Flush paste events immediately so source_page_url is not lost while
      // queued for the 45s autosave interval.
      void flushEditOperations(supabase, rows);
    },
    [],
  );

  const smartTypingPlugin = useMemo(() => createDocxSmartTypingPlugin(), []);

  const telemetryPlugin = useMemo(() => {
    if (!cloudDocumentId || !user?.id) return null;
    return createEditTelemetryPlugin({
      getDocumentId: () => cloudDocumentId,
      getUserId: () => user.id,
      sessionId: telemetrySessionId,
      nextSeq,
      onOperations: onTelemetryOps,
    });
  }, [cloudDocumentId, user, telemetrySessionId, nextSeq, onTelemetryOps]);

  const docxExternalPlugins = useMemo(() => {
    const list = [smartTypingPlugin];
    if (telemetryPlugin) list.push(telemetryPlugin);
    return list;
  }, [smartTypingPlugin, telemetryPlugin]);

  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const plaintextTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const broadcastChannelRef = useRef<RealtimeChannel | null>(null);
  /** Debounce postgres `documents` UPDATE → resync (same pattern as AI report `loadReport`). */
  const cursorBroadcastThrottleRef = useRef(0);
  const didPostHydratePlaintextRef = useRef(false);

  const runCloudCheckpoint = useCallback(async () => {
    if (!cloudDocumentId || !user?.id || !canEdit) return;
    const ref = editorRef.current;
    if (!ref) return;
    flushTelemetryPending();
    setCheckpointError(null);
    setSaveStatus("saving");
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    let buf = await saveFullDocumentWhenReady(ref, 20_000);
    if (!buf) {
      await new Promise((r) => setTimeout(r, 220));
      buf = await saveFullDocumentWhenReady(ref, 14_000);
    }
    if (!buf) {
      const msg =
        "Editor could not serialize the document yet (try again in a moment).";
      console.error("cloud checkpoint:", msg);
      setCheckpointError(msg);
      setSaveStatus("error");
      return;
    }
    const path = documentStoragePath();
    if (!path) {
      const msg = "Could not resolve storage path for this document.";
      setCheckpointError(msg);
      setSaveStatus("error");
      return;
    }
    const { error } = await supabase.storage
      .from("documents")
      .upload(path, buf, {
        upsert: true,
        contentType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      });
    if (error) {
      console.warn("checkpoint upload:", error.message);
      setCheckpointError(error.message);
      setSaveStatus("error");
      return;
    }
    const comments = ref.getComments() ?? currentCommentsRef.current;
    currentCommentsRef.current = comments;
    tabCommentsRef.current = {
      ...tabCommentsRef.current,
      [activeIdRef.current]: comments,
    };
    const bodyJson = bodyJsonWithComments(
      (snapshotDocumentBodyJson(documentFromEditorRef(ref)) ??
        null) as Json | null,
      comments,
    );
    if (bodyJson) {
      tabBodyJsonsRef.current = {
        ...tabBodyJsonsRef.current,
        [activeIdRef.current]: bodyJson as Json,
      };
      setTabBodyJsons(tabBodyJsonsRef.current);
    }
    const bodyHash = bodyJson ? await hashSyncedBodyJson(bodyJson) : null;
    const skipBodyJson =
      bodyHash != null &&
      bodyHash === lastSyncedBodyHashRef.current &&
      Date.now() - lastBodySyncCompletedAtRef.current < 8_000;
    const { data: touchRes, error: revErr } = await supabase.rpc(
      "touch_document_storage",
      {
        p_document_id: cloudDocumentId,
        p_body: skipBodyJson ? null : ((bodyJson ?? null) as Json),
      },
    );
    if (revErr) {
      console.warn("touch_document_storage:", revErr.message);
      setCheckpointError(revErr.message);
      setSaveStatus("error");
      return;
    }
    const revPayload = touchRes as {
      storage_revision?: unknown;
      text_sync_revision?: unknown;
    } | null;
    const storRev = asRevision(revPayload?.storage_revision);
    const textRev = asRevision(revPayload?.text_sync_revision);
    if (storRev != null) {
      storageRevisionRef.current = storRev;
      const bc = broadcastChannelRef.current;
      void bc?.send({
        type: "broadcast",
        event: "storage_checkpoint",
        payload: { storage_revision: storRev, src: editorSessionId },
      });
    }
    if (textRev != null) {
      if (!skipBodyJson) pendingLocalTextRevRef.current = textRev;
      serverBodyRevRef.current = textRev;
    }
    if (!skipBodyJson && bodyHash) {
      lastSyncedBodyHashRef.current = bodyHash;
      lastBodySyncCompletedAtRef.current = Date.now();
    }
    bodyDirtyRef.current = false;
    const tabBodyHashes: Record<string, string> = {};
    for (const [id, tabBody] of Object.entries(tabBodyJsonsRef.current)) {
      if (tabBody) {
        const h = await hashSyncedBodyJson(tabBody);
        if (h) tabBodyHashes[id] = h;
      }
    }
    const tabCommentsPayload = buildTabCommentsPayload(
      tabsRef.current,
      activeIdRef.current,
      tabCommentsRef.current,
      currentCommentsRef.current,
    );
    const workspace = buildCloudWorkspacePayload(
      tabsRef.current,
      activeIdRef.current,
      tabBodyJsonsRef.current,
      tabCommentsPayload,
      {
        persistedTabBodies: persistedWorkspaceTabBodiesRef.current,
        persistedTabHashes: persistedTabBodyHashesRef.current,
        tabBodyHashes,
      },
    );
    const workspaceHash = canonicalJsonString(workspace);
    if (workspaceHash === lastPersistedWorkspaceHashRef.current) {
      await clearCloudDraft(user.id, cloudDocumentId).catch(() => {});
      setSaveStatus("saved");
      return;
    }
    const { error: workspaceErr } = await supabase.rpc(
      "sync_document_workspace_json",
      {
        p_document_id: cloudDocumentId,
        p_workspace: workspace as unknown as Json,
      },
    );
    if (workspaceErr) {
      console.warn("sync_document_workspace_json:", workspaceErr.message);
    } else {
      lastPersistedWorkspaceHashRef.current = workspaceHash;
      if (tabsRef.current.length > 1) {
        persistedWorkspaceTabBodiesRef.current = { ...workspace.tabBodies };
        persistedTabBodyHashesRef.current = { ...tabBodyHashes };
      }
      try {
        sameOriginDocChannelRef.current?.postMessage({
          t: "workspace_sync",
          tabComments: tabCommentsPayload,
          src: editorSessionId,
        });
        broadcastChannelRef.current?.send({
          type: "broadcast",
          event: "workspace_sync",
          payload: { tabComments: tabCommentsPayload, src: editorSessionId },
        });
      } catch {
        /* ignore */
      }
    }
    await clearCloudDraft(user.id, cloudDocumentId).catch(() => {});
    setSaveStatus("saved");
    try {
      sameOriginDocChannelRef.current?.postMessage({
        t: "checkpoint",
        sr: storRev,
        tr: textRev,
        src: editorSessionId,
      });
    } catch {
      /* ignore */
    }
  }, [
    cloudDocumentId,
    user,
    canEdit,
    editorSessionId,
    documentStoragePath,
    flushTelemetryPending,
  ]);

  const scheduleCloudCheckpoint = useCallback(() => {
    if (!cloudDocumentId || !user?.id) return;
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null;
      void runCloudCheckpoint();
    }, 5_000);
  }, [cloudDocumentId, user, runCloudCheckpoint]);

  const persistLocalDraft = useCallback(async () => {
    if (!cloudDocumentId || !user?.id) return;
    const ref = editorRef.current;
    if (!ref) return;
    try {
      const buf = await saveFullDocumentWhenReady(ref, 15_000);
      if (!buf) return;
      await writeCloudDraft(user.id, cloudDocumentId, buf, {
        storageRevision: storageRevisionRef.current,
      });
      flushTelemetryPending();
    } catch (e) {
      console.error("local draft:", e);
    }
  }, [cloudDocumentId, user, flushTelemetryPending]);

  const snapshotActiveTabBodyJson = useCallback((): Json | null => {
    const comments =
      editorRef.current?.getComments() ?? currentCommentsRef.current;
    currentCommentsRef.current = comments;
    const body = (snapshotDocumentBodyJson(
      editorRef.current ? documentFromEditorRef(editorRef.current) : null,
    ) ?? null) as Json | null;
    return bodyJsonWithComments(body, comments);
  }, []);

  const rememberActiveTabBodyJson = useCallback(() => {
    if (!cloudMode) return null;
    const body = snapshotActiveTabBodyJson();
    const tid = activeIdRef.current;
    tabBodyJsonsRef.current = { ...tabBodyJsonsRef.current, [tid]: body };
    setTabBodyJsons(tabBodyJsonsRef.current);
    return body;
  }, [cloudMode, snapshotActiveTabBodyJson]);

  const rememberActiveTabComments = useCallback(() => {
    const comments =
      editorRef.current?.getComments() ?? currentCommentsRef.current;
    currentCommentsRef.current = comments;
    tabCommentsRef.current = {
      ...tabCommentsRef.current,
      [activeIdRef.current]: comments,
    };
    return comments;
  }, []);

  const persistCloudWorkspace = useCallback(async () => {
    if (!cloudDocumentId || !user?.id || !canSyncContent) return;
    const activeId = activeIdRef.current;
    rememberActiveTabComments();
    const tabBodyHashes: Record<string, string> = {};
    for (const [id, tabBody] of Object.entries(tabBodyJsonsRef.current)) {
      if (tabBody) {
        const h = await hashSyncedBodyJson(tabBody);
        if (h) tabBodyHashes[id] = h;
      }
    }

    const tabCommentsPayload = buildTabCommentsPayload(
      tabsRef.current,
      activeId,
      tabCommentsRef.current,
      currentCommentsRef.current,
    );
    const workspace = buildCloudWorkspacePayload(
      tabsRef.current,
      activeId,
      tabBodyJsonsRef.current,
      tabCommentsPayload,
      {
        persistedTabBodies: persistedWorkspaceTabBodiesRef.current,
        persistedTabHashes: persistedTabBodyHashesRef.current,
        tabBodyHashes,
      },
    );
    const workspaceHash = canonicalJsonString(workspace);
    if (workspaceHash === lastPersistedWorkspaceHashRef.current) return;

    const { error } = await supabase.rpc("sync_document_workspace_json", {
      p_document_id: cloudDocumentId,
      p_workspace: workspace as unknown as Json,
    });
    if (error) {
      console.warn("sync_document_workspace_json:", error.message);
      return;
    }
    lastPersistedWorkspaceHashRef.current = workspaceHash;
    if (tabsRef.current.length > 1) {
      persistedWorkspaceTabBodiesRef.current = { ...workspace.tabBodies };
      persistedTabBodyHashesRef.current = { ...tabBodyHashes };
    }
    try {
      sameOriginDocChannelRef.current?.postMessage({
        t: "workspace_sync",
        tabComments: tabCommentsPayload,
        src: editorSessionId,
      });
      broadcastChannelRef.current?.send({
        type: "broadcast",
        event: "workspace_sync",
        payload: { tabComments: tabCommentsPayload, src: editorSessionId },
      });
    } catch {
      /* ignore */
    }
  }, [
    cloudDocumentId,
    user,
    canSyncContent,
    rememberActiveTabComments,
    editorSessionId,
  ]);

  const flushWorkspaceSyncNow = useCallback(() => {
    if (cloudWorkspaceSaveTimerRef.current) {
      clearTimeout(cloudWorkspaceSaveTimerRef.current);
      cloudWorkspaceSaveTimerRef.current = null;
    }
    void persistCloudWorkspace();
  }, [persistCloudWorkspace]);

  const scheduleCloudWorkspaceSave = useCallback(() => {
    if (!cloudDocumentId || !user?.id || !canSyncContent) return;
    if (cloudWorkspaceSaveTimerRef.current)
      clearTimeout(cloudWorkspaceSaveTimerRef.current);
    cloudWorkspaceSaveTimerRef.current = setTimeout(() => {
      cloudWorkspaceSaveTimerRef.current = null;
      void persistCloudWorkspace();
    }, 400);
  }, [cloudDocumentId, user?.id, canSyncContent, persistCloudWorkspace]);

  const runDocumentBodySync = useCallback(async () => {
    if (!cloudDocumentId || !user?.id || !canSyncContent) return;
    const ref = editorRef.current;
    if (!ref) return;
    const comments = ref.getComments() ?? currentCommentsRef.current;
    currentCommentsRef.current = comments;
    const body = bodyJsonWithComments(
      (snapshotDocumentBodyJson(documentFromEditorRef(ref)) ??
        null) as Json | null,
      comments,
    );
    if (!body) return;
    const bodyHash = await hashSyncedBodyJson(body);
    if (bodyHash && bodyHash === lastSyncedBodyHashRef.current) {
      bodyDirtyRef.current = false;
      return;
    }
    tabBodyJsonsRef.current = {
      ...tabBodyJsonsRef.current,
      [activeIdRef.current]: body as Json,
    };
    setTabBodyJsons(tabBodyJsonsRef.current);
    syncBodyInFlightRef.current = true;
    try {
      const { data: rev, error } = await supabase.rpc(
        "sync_document_body_json",
        {
          p_document_id: cloudDocumentId,
          p_body: body,
        },
      );
      if (error) {
        console.warn("sync_document_body_json:", error.message);
        setCheckpointError(error.message);
        setSaveStatus("error");
        return;
      }
      const r = asRevision(rev);
      if (r != null) {
        pendingLocalTextRevRef.current = r;
        serverBodyRevRef.current = r;
      }
      if (bodyHash) {
        lastSyncedBodyHashRef.current = bodyHash;
        lastBodySyncCompletedAtRef.current = Date.now();
      }
      bodyDirtyRef.current = false;
      setCheckpointError(null);
      setSaveStatus("saved");
      if (import.meta.env.DEV) {
        const bytes = new TextEncoder().encode(JSON.stringify(body)).length;
        console.debug("[sync] doc_body_json", {
          bytes,
          syncV: (body as Record<string, unknown>)._syncV,
        });
      }
      if (r != null) {
        try {
          sameOriginDocChannelRef.current?.postMessage({
            t: "body_sync",
            tr: r,
            body,
            src: editorSessionId,
          });
        } catch {
          /* ignore */
        }
      }
    } finally {
      syncBodyInFlightRef.current = false;
    }
  }, [cloudDocumentId, user?.id, canSyncContent, editorSessionId]);

  const flushBodySyncNow = useCallback(() => {
    if (plaintextTimerRef.current) {
      clearTimeout(plaintextTimerRef.current);
      plaintextTimerRef.current = null;
    }
    void runDocumentBodySync();
  }, [runDocumentBodySync]);

  const applyRemoteTabComments = useCallback(
    (tabComments: Record<string, Comment[]>, opts?: { force?: boolean }) => {
      const tid = activeIdRef.current;
      const mergedRecord = mergeTabCommentsRecord(
        tabCommentsRef.current,
        tabComments,
      );
      const comments = dedupeCommentsById(mergedRecord[tid] ?? []);
      const hash = canonicalJsonString(comments);
      const stateHash = canonicalJsonString(currentCommentsRef.current);
      if (
        !opts?.force &&
        hash === lastAppliedTabCommentsHashRef.current &&
        hash === stateHash
      ) {
        return;
      }
      applyingRemoteCommentsRef.current = true;
      lastAppliedTabCommentsHashRef.current = hash;
      tabCommentsRef.current = mergedRecord;
      currentCommentsRef.current = comments;
      setEditorComments(comments);
      queueMicrotask(() => {
        applyingRemoteCommentsRef.current = false;
      });
    },
    [],
  );

  const loadSyncedBodyDocument = useCallback(
    (
      doc: Document,
      textRevision: number,
      storageRevision?: number | null,
      opts?: { remount?: boolean; bodyJson?: Json | null },
    ) => {
      const tid = activeIdRef.current;
      if (tabBuffersRef.current[tid] !== undefined) {
        setTabBuffers((prev) => {
          const next = { ...prev };
          delete next[tid];
          return next;
        });
      }

      ignoreEditorChangeRef.current = true;
      bodyDirtyRef.current = false;
      const incoming = resolveTabComments(
        tid,
        opts?.bodyJson ?? null,
        doc,
        tabCommentsRef.current,
      );
      const prior = dedupeCommentsById(
        tabCommentsRef.current[tid] ?? currentCommentsRef.current,
      );
      const comments = mergeCommentsForSync(prior, incoming);
      applyingRemoteCommentsRef.current = true;
      currentCommentsRef.current = comments;
      tabCommentsRef.current = { ...tabCommentsRef.current, [tid]: comments };
      lastAppliedTabCommentsHashRef.current = canonicalJsonString(comments);
      setEditorComments(comments);

      const seedDoc = applyCommentsToSeedDocument(doc, comments);
      setCloudSeedDocument(seedDoc);
      const shouldRemount = opts?.remount === true;
      if (shouldRemount) {
        setCloudEditorMountKey((k) => k + 1);
      } else {
        editorRef.current?.loadDocument(cloneDocumentForSeed(seedDoc));
      }
      queueMicrotask(() => {
        applyingRemoteCommentsRef.current = false;
      });

      const body = bodyJsonWithComments(
        (snapshotDocumentBodyJson(doc) ?? null) as Json | null,
        comments,
      );
      if (body) {
        tabBodyJsonsRef.current = {
          ...tabBodyJsonsRef.current,
          [tid]: body as Json,
        };
        setTabBodyJsons(tabBodyJsonsRef.current);
        void hashSyncedBodyJson(body).then((h) => {
          if (h) lastSyncedBodyHashRef.current = h;
        });
      }

      serverBodyRevRef.current = textRevision;
      if (
        storageRevision != null &&
        storageRevision > storageRevisionRef.current
      ) {
        storageRevisionRef.current = storageRevision;
      }
    },
    [],
  );

  const isActivelyEditing = useCallback(() => {
    return bodyDirtyRef.current && Date.now() - lastEditAtRef.current < 2_000;
  }, []);

  const applyRemoteWorkspaceIfSteady = useCallback(async () => {
    if (!cloudDocumentId || !user?.id || isActivelyEditing()) return;
    const { data, error } = await supabase
      .from("documents")
      .select("workspace_json")
      .eq("id", cloudDocumentId)
      .maybeSingle();
    if (error || !data) return;
    const workspace = parseCloudWorkspace(
      (data.workspace_json ?? null) as Json | null,
    );
    if (!workspace) return;
    const parsed = parseTabCommentsRecord(workspace.tabComments);
    applyRemoteTabComments(parsed);
  }, [cloudDocumentId, user, isActivelyEditing, applyRemoteTabComments]);

  /**
   * Pull latest `doc_body_json` from Postgres (Realtime payloads often omit large JSON).
   */
  const applyRemoteBodyIfSteady = useCallback(
    async (
      hintRev: number | null,
      embeddedJson?: Json | null,
      opts?: { remount?: boolean },
    ) => {
      if (!cloudDocumentId || !user?.id) return;
      if (isActivelyEditing()) return;

      if (
        hintRev != null &&
        Number.isFinite(hintRev) &&
        hintRev <= serverBodyRevRef.current
      ) {
        return;
      }

      if (hintRev != null && hintRev === pendingLocalTextRevRef.current) {
        serverBodyRevRef.current = hintRev;
        pendingLocalTextRevRef.current = null;
        return;
      }

      let tr = hintRev;
      let json: Json | null | undefined = embeddedJson;
      let sr: number | null = null;

      const needsFetch =
        tr == null ||
        json == null ||
        json === undefined ||
        typeof json !== "object";

      if (needsFetch) {
        const { data, error } = await supabase
          .from("documents")
          .select(
            "doc_body_json, text_sync_revision, storage_revision, workspace_json",
          )
          .eq("id", cloudDocumentId)
          .maybeSingle();
        if (error || !data) {
          if (import.meta.env.DEV) {
            console.warn("[collab] fetch doc row:", error?.message);
          }
          return;
        }
        tr = asRevision(data.text_sync_revision);
        sr = asRevision(data.storage_revision);
        json = (data.doc_body_json ?? null) as Json | null;
        const workspace = parseCloudWorkspace(
          (data.workspace_json ?? null) as Json | null,
        );
        if (workspace) {
          tabCommentsRef.current = mergeTabCommentsRecord(
            tabCommentsRef.current,
            parseTabCommentsRecord(workspace.tabComments),
          );
        }
      }

      if (
        tr == null ||
        !Number.isFinite(tr) ||
        tr <= serverBodyRevRef.current
      ) {
        return;
      }

      if (tr === pendingLocalTextRevRef.current) {
        serverBodyRevRef.current = tr;
        pendingLocalTextRevRef.current = null;
        return;
      }

      const bodyHash = json ? await hashSyncedBodyJson(json as Json) : null;
      if (bodyHash != null && bodyHash === lastSyncedBodyHashRef.current) {
        serverBodyRevRef.current = tr;
        if (sr != null && sr > storageRevisionRef.current) {
          storageRevisionRef.current = sr;
        }
        return;
      }

      const doc = documentFromSyncedBodyJson(json as Json);
      if (!doc) {
        serverBodyRevRef.current = tr;
        return;
      }

      if (import.meta.env.DEV) {
        console.debug("[collab] apply remote body", {
          tr,
          remount: opts?.remount,
        });
      }

      const tid = activeIdRef.current;
      const bodyJson = mergeCloudTabBodyJson(
        tabBodyJsonsRef.current[tid] ?? null,
        json as Json | null,
      );
      loadSyncedBodyDocument(doc, tr, sr, {
        remount: opts?.remount ?? true,
        bodyJson,
      });
      applyRemoteTabComments(tabCommentsRef.current, { force: true });
    },
    [
      cloudDocumentId,
      user,
      loadSyncedBodyDocument,
      isActivelyEditing,
      applyRemoteTabComments,
    ],
  );

  const scheduleRemoteBodyApply = useCallback(
    (
      hintRev: number | null,
      embeddedJson?: Json | null,
      opts?: { remount?: boolean },
    ) => {
      if (remoteApplyDebounceRef.current) {
        clearTimeout(remoteApplyDebounceRef.current);
      }
      remoteApplyDebounceRef.current = setTimeout(() => {
        remoteApplyDebounceRef.current = null;
        void applyRemoteBodyIfSteady(hintRev, embeddedJson, opts);
      }, 16);
    },
    [applyRemoteBodyIfSteady],
  );

  const BODY_SYNC_TYPING_MS = 280;
  const BODY_SYNC_IDLE_GAP_MS = 1_200;

  const schedulePlaintextSync = useCallback(() => {
    if (!cloudDocumentId || !user?.id) return;
    lastEditAtRef.current = Date.now();
    if (plaintextTimerRef.current) clearTimeout(plaintextTimerRef.current);
    const tick = () => {
      const idleMs = Date.now() - lastEditAtRef.current;
      if (idleMs < BODY_SYNC_IDLE_GAP_MS) {
        plaintextTimerRef.current = setTimeout(
          tick,
          BODY_SYNC_IDLE_GAP_MS - idleMs,
        );
        return;
      }
      plaintextTimerRef.current = null;
      void runDocumentBodySync();
    };
    plaintextTimerRef.current = setTimeout(tick, BODY_SYNC_TYPING_MS);
  }, [cloudDocumentId, user?.id, runDocumentBodySync]);

  /** Coalesced typing save: body sync + checkpoint; workspace only on tab ops / checkpoint. */
  const scheduleCloudPersist = useCallback(() => {
    if (canSyncContent) schedulePlaintextSync();
    if (canEdit) scheduleCloudCheckpoint();
  }, [canEdit, canSyncContent, schedulePlaintextSync, scheduleCloudCheckpoint]);

  useEffect(() => {
    didPostHydratePlaintextRef.current = false;
  }, [cloudDocumentId]);

  useEffect(() => {
    if (!cloudHydrated) didPostHydratePlaintextRef.current = false;
  }, [cloudHydrated]);

  useEffect(() => {
    if (!cloudHydrated || !cloudMode || !cloudDocumentId || !user?.id) return;
    if (didPostHydratePlaintextRef.current) return;
    didPostHydratePlaintextRef.current = true;
    const id = window.setTimeout(() => {
      void (async () => {
        const ref = editorRef.current;
        if (!ref) return;
        const comments = ref.getComments() ?? currentCommentsRef.current;
        const body = bodyJsonWithComments(
          (snapshotDocumentBodyJson(documentFromEditorRef(ref)) ??
            null) as Json | null,
          comments,
        );
        if (!body) return;
        const h = await hashSyncedBodyJson(body);
        if (h && h === lastSyncedBodyHashRef.current) return;
        await runDocumentBodySync();
      })();
    }, 450);
    return () => clearTimeout(id);
  }, [
    cloudHydrated,
    cloudMode,
    cloudDocumentId,
    user?.id,
    runDocumentBodySync,
  ]);

  const resyncEditorIfServerAhead = useCallback(async () => {
    if (!cloudDocumentId || !user?.id || bodyDirtyRef.current) return;
    const { data, error } = await supabase
      .from("documents")
      .select("storage_revision, text_sync_revision, doc_body_json")
      .eq("id", cloudDocumentId)
      .maybeSingle();
    if (error || !data) return;
    const tr = asRevision(data.text_sync_revision);
    if (tr != null && tr > serverBodyRevRef.current) {
      await applyRemoteBodyIfSteady(tr, null, { remount: true });
    }
    const sr = asRevision(data.storage_revision);
    if (sr != null && sr > storageRevisionRef.current) {
      storageRevisionRef.current = sr;
    }
  }, [cloudDocumentId, user, applyRemoteBodyIfSteady]);

  useEffect(() => {
    if (saveStatus !== "saved") return;
    if (saveStatusResetTimerRef.current)
      clearTimeout(saveStatusResetTimerRef.current);
    saveStatusResetTimerRef.current = setTimeout(() => {
      saveStatusResetTimerRef.current = null;
      setSaveStatus("idle");
    }, 2200);
    return () => {
      if (saveStatusResetTimerRef.current) {
        clearTimeout(saveStatusResetTimerRef.current);
        saveStatusResetTimerRef.current = null;
      }
    };
  }, [saveStatus]);

  /** Same-origin: other tabs/windows get checkpoint immediately (no Realtime round-trip). */
  useEffect(() => {
    if (
      typeof BroadcastChannel === "undefined" ||
      !cloudDocumentId ||
      !cloudHydrated ||
      !cloudMode
    ) {
      sameOriginDocChannelRef.current?.close();
      sameOriginDocChannelRef.current = null;
      return;
    }
    const bc = new BroadcastChannel(`doc-editor:${cloudDocumentId}`);
    sameOriginDocChannelRef.current = bc;
    bc.onmessage = (ev: MessageEvent) => {
      const data = ev.data as {
        t?: string;
        src?: string;
        tr?: unknown;
        body?: Json;
        tabComments?: Record<string, Json>;
      } | null;
      if (!data || data.src === editorSessionId) return;
      if (data.t === "body_sync") {
        scheduleRemoteBodyApply(asRevision(data.tr), data.body ?? null, {
          remount: false,
        });
        return;
      }
      if (data.t === "workspace_sync" && data.tabComments) {
        const parsed = parseTabCommentsRecord(
          data.tabComments as Record<string, Json>,
        );
        applyRemoteTabComments(parsed);
        return;
      }
      if (data.t === "checkpoint") {
        scheduleRemoteBodyApply(null, null, { remount: true });
        void applyRemoteWorkspaceIfSteady();
      }
    };
    return () => {
      if (sameOriginDocChannelRef.current === bc) {
        bc.close();
        sameOriginDocChannelRef.current = null;
      }
    };
  }, [
    cloudDocumentId,
    cloudHydrated,
    cloudMode,
    editorSessionId,
    scheduleRemoteBodyApply,
    applyRemoteTabComments,
    applyRemoteWorkspaceIfSteady,
  ]);

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
      if (plaintextTimerRef.current) clearTimeout(plaintextTimerRef.current);
      if (cloudWorkspaceSaveTimerRef.current)
        clearTimeout(cloudWorkspaceSaveTimerRef.current);
      const pending = pendingTelemetryRef.current;
      pendingTelemetryRef.current = [];
      if (pending.length > 0) void flushEditOperations(supabase, pending);
    };
  }, []);

  useEffect(() => {
    if (!cloudDocumentId || !user?.id) return;
    const id = window.setInterval(() => flushTelemetryPending(), 45_000);
    return () => clearInterval(id);
  }, [cloudDocumentId, user?.id, flushTelemetryPending]);

  /** Capture paste source URL before the docx editor handles the clipboard event. */
  useEffect(() => {
    if (!cloudDocumentId || !user?.id) return;
    installPasteSourceDebugGlobals();

    const onPaste = (e: ClipboardEvent) => {
      const dt = e.clipboardData;
      if (!dt) {
        pasteSourceLog("capture:window skipped (no clipboardData)");
        return;
      }
      if (dt.types.includes(INTERNAL_CLIPBOARD_TYPE)) {
        pasteSourceLog("capture:window skipped (internal clipboard type)");
        return;
      }
      const html = dt.getData("text/html") ?? "";
      if (html && isEditorHtml(html)) {
        pasteSourceLog("capture:window skipped (editor html)");
        return;
      }
      recordClipboardPaste(e);
    };
    window.addEventListener("paste", onPaste, true);
    return () => window.removeEventListener("paste", onPaste, true);
  }, [cloudDocumentId, user?.id]);

  /* eslint-disable react-hooks/set-state-in-effect -- cloud gate must reset when document id / auth changes */
  useEffect(() => {
    if (!cloudDocumentId) {
      setCloudHydrated(true);
      return;
    }
    if (!user?.id) return;

    setCloudHydrated(false);
    setAccessRole("owner");
    documentOwnerIdRef.current = null;
    setTabBuffers({});
    setTabBodyJsons({});
    setCloudSeedDocument(null);
    lastSyncedBodyHashRef.current = null;
    pendingLocalTextRevRef.current = null;
    lastBodySyncCompletedAtRef.current = 0;
    persistedWorkspaceTabBodiesRef.current = {};
    persistedTabBodyHashesRef.current = {};
    persistedTitleRef.current = null;
    loadedFromBodyJsonRef.current = false;
    lastPersistedWorkspaceHashRef.current = null;

    let cancelled = false;
    void (async () => {
      try {
        const { data: row, error } = await supabase
          .from("documents")
          .select(
            "id,title,owner_id,link_access,updated_at,storage_revision,text_sync_revision,doc_body_json,workspace_json",
          )
          .eq("id", cloudDocumentId)
          .maybeSingle();

        if (cancelled) return;
        if (error || !row) {
          navigate("/", { replace: true });
          return;
        }
        documentOwnerIdRef.current = row.owner_id;
        const role = await resolveDocumentAccessRole(
          cloudDocumentId,
          user.id,
          row.owner_id,
          (row.link_access as LinkAccess) ?? "restricted",
        );
        if (cancelled) return;
        setAccessRole(role);
        storageRevisionRef.current = asRevision(row.storage_revision) ?? 0;
        serverBodyRevRef.current =
          asRevision(
            (row as { text_sync_revision?: unknown }).text_sync_revision,
          ) ?? 0;
        bodyDirtyRef.current = false;
        setDocumentTitle(row.title);
        persistedTitleRef.current = row.title;

        const serverRev = asRevision(row.storage_revision) ?? 0;

        let draft: Awaited<ReturnType<typeof readCloudDraft>> = null;
        try {
          draft = await readCloudDraft(user.id, cloudDocumentId);
        } catch (e) {
          console.warn("readCloudDraft:", e);
        }

        const workspace = parseCloudWorkspace(
          (row as { workspace_json?: Json | null }).workspace_json ?? null,
        );
        if (workspace) {
          tabsRef.current = workspace.tabs;
          activeIdRef.current = workspace.activeId;
          tabBodyJsonsRef.current = workspace.tabBodies;
          tabCommentsRef.current = parseTabCommentsRecord(
            workspace.tabComments,
          );
          persistedWorkspaceTabBodiesRef.current = { ...workspace.tabBodies };
          setTabs(workspace.tabs);
          setActiveId(workspace.activeId);
          setTabBodyJsons(workspace.tabBodies);
          lastPersistedWorkspaceHashRef.current = canonicalJsonString({
            v: 1,
            tabs: workspace.tabs,
            activeId: workspace.activeId,
            tabBodies: workspace.tabBodies,
            tabComments: workspace.tabComments,
          });
          void (async () => {
            const hashes: Record<string, string> = {};
            for (const [id, tabBody] of Object.entries(workspace.tabBodies)) {
              if (tabBody) {
                const h = await hashSyncedBodyJson(tabBody);
                if (h) hashes[id] = h;
              }
            }
            persistedTabBodyHashesRef.current = hashes;
          })();
        } else {
          lastPersistedWorkspaceHashRef.current = canonicalJsonString({
            v: 1,
            tabs: tabsRef.current,
            activeId: activeIdRef.current,
            tabBodies: {},
          });
        }

        const tid = workspace?.activeId ?? activeIdRef.current;
        const docBodyJson = (row as { doc_body_json: Json | null })
          .doc_body_json;
        const bodyJson = mergeCloudTabBodyJson(
          workspace?.tabBodies?.[tid] ?? null,
          docBodyJson,
        );
        const jsonDoc = documentFromSyncedBodyJson(bodyJson);
        const loadedComments = resolveTabComments(
          tid,
          bodyJson as Json | null,
          jsonDoc,
          tabCommentsRef.current,
        );
        lastAppliedTabCommentsHashRef.current =
          canonicalJsonString(loadedComments);

        let storageBuf: ArrayBuffer | null = null;
        if (!jsonDoc) {
          const path = `${row.owner_id}/${cloudDocumentId}.docx`;
          const { data: blob, error: dlErr } = await supabase.storage
            .from("documents")
            .download(path);
          if (cancelled) return;
          if (!dlErr && blob) storageBuf = await blob.arrayBuffer();
        }

        loadedFromBodyJsonRef.current = Boolean(jsonDoc);

        /** Prefer DB JSON (matches AI report); else Storage `.docx`; else IDB draft. */
        if (jsonDoc) {
          currentCommentsRef.current = loadedComments;
          setEditorComments(loadedComments);
          tabBodyJsonsRef.current = {
            ...tabBodyJsonsRef.current,
            [tid]: bodyJson,
          };
          setTabBodyJsons(tabBodyJsonsRef.current);
          void hashSyncedBodyJson(bodyJson as Json).then((h) => {
            if (h) lastSyncedBodyHashRef.current = h;
          });
          setTabBuffers((prev) => {
            if (prev[tid] === undefined) return prev;
            const next = { ...prev };
            delete next[tid];
            return next;
          });
          setCloudSeedDocument(
            applyCommentsToSeedDocument(jsonDoc, loadedComments),
          );
        } else {
          let chosen: ArrayBuffer | null = null;
          if (storageBuf) chosen = storageBuf;
          else if (draft) chosen = draft.buffer;

          if (chosen) {
            setTabBuffers((prev) => ({ ...prev, [tid]: chosen }));
            await writeCloudDraft(user.id, cloudDocumentId, chosen, {
              storageRevision: serverRev,
            }).catch(() => {});
            setCloudSeedDocument(null);
          } else {
            setCloudSeedDocument(null);
          }
          currentCommentsRef.current = loadedComments;
          setEditorComments(loadedComments);
        }
      } finally {
        if (!cancelled) {
          setCloudEditorMountKey((k) => k + 1);
          setCloudHydrated(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cloudDocumentId, user, navigate]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (!cloudDocumentId || !user?.id || !cloudHydrated || !canEdit) return;
    if (documentTitle === persistedTitleRef.current) return;
    const t = window.setTimeout(() => {
      void (async () => {
        const { error } = await supabase
          .from("documents")
          .update({ title: documentTitle })
          .eq("id", cloudDocumentId);
        if (error) {
          console.warn("save title:", error.message);
          setCheckpointError(error.message);
          setSaveStatus("error");
        } else {
          persistedTitleRef.current = documentTitle;
          setCheckpointError(null);
          setSaveStatus("saved");
        }
      })();
    }, 700);
    return () => clearTimeout(t);
  }, [documentTitle, cloudDocumentId, user, cloudHydrated, canEdit]);

  useEffect(() => {
    if (!cloudHydrated || !cloudMode || !canEdit) return;
    if (!bodyDirtyRef.current && loadedFromBodyJsonRef.current) return;
    const t = window.setTimeout(() => void runCloudCheckpoint(), 90);
    return () => clearTimeout(t);
  }, [cloudHydrated, cloudMode, canEdit, runCloudCheckpoint]);

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState !== "hidden") return;
      flushTelemetryPending();
      if (cloudMode) {
        rememberActiveTabBodyJson();
        rememberActiveTabComments();
        flushBodySyncNow();
        flushWorkspaceSyncNow();
        void persistLocalDraft();
        void runCloudCheckpoint();
      }
    };
    const onPageHide = () => {
      flushTelemetryPending();
      if (cloudMode) {
        rememberActiveTabBodyJson();
        rememberActiveTabComments();
        flushBodySyncNow();
        flushWorkspaceSyncNow();
        void persistLocalDraft();
        void runCloudCheckpoint();
      }
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [
    cloudMode,
    runCloudCheckpoint,
    persistLocalDraft,
    rememberActiveTabBodyJson,
    rememberActiveTabComments,
    flushBodySyncNow,
    flushWorkspaceSyncNow,
    flushTelemetryPending,
  ]);

  useEffect(() => {
    if (!cloudMode || !cloudHydrated || !cloudDocumentId || !user?.id) return;

    let presenceInterval: ReturnType<typeof globalThis.setInterval> | null =
      null;

    const ch = supabase
      .channel(`doc-collab:${cloudDocumentId}`, {
        config: { broadcast: { ack: false } },
      })
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "documents",
          filter: `id=eq.${cloudDocumentId}`,
        },
        ({ new: row }: { new?: Record<string, unknown> }) => {
          if (!row) return;
          const tr = asRevision(row.text_sync_revision);
          const sr = asRevision(row.storage_revision);
          if (tr != null && tr > serverBodyRevRef.current) {
            scheduleRemoteBodyApply(tr, null, { remount: false });
          } else if (sr != null && sr > storageRevisionRef.current) {
            storageRevisionRef.current = sr;
            scheduleRemoteBodyApply(null, null, { remount: false });
          } else {
            void applyRemoteWorkspaceIfSteady();
          }
        },
      )
      .on(
        "broadcast",
        { event: "workspace_sync" },
        ({
          payload,
        }: {
          payload?: {
            src?: string;
            tabComments?: Record<string, Json>;
          };
        }) => {
          if (payload?.src === editorSessionId) return;
          if (!payload?.tabComments) return;
          applyRemoteTabComments(parseTabCommentsRecord(payload.tabComments));
        },
      )
      .on(
        "broadcast",
        { event: "storage_checkpoint" },
        ({
          payload,
        }: {
          payload?: { storage_revision?: unknown; src?: string };
        }) => {
          if (payload?.src === editorSessionId) return;
          const sr = asRevision(payload?.storage_revision);
          if (sr != null && sr > storageRevisionRef.current) {
            storageRevisionRef.current = sr;
          }
          scheduleRemoteBodyApply(null, null, { remount: false });
        },
      )
      .on(
        "broadcast",
        { event: "presence_ping" },
        ({ payload }: { payload?: { src?: string; uid?: string } }) => {
          const p = payload;
          if (!p?.src || p.src === editorSessionId) return;
          mergePresencePeer({ src: p.src, uid: p.uid, paraId: undefined });
        },
      )
      .on(
        "broadcast",
        { event: "cursor_para" },
        ({
          payload,
        }: {
          payload?: { src?: string; uid?: string; paraId?: string | null };
        }) => {
          const p = payload;
          if (!p?.src || p.src === editorSessionId) return;
          mergePresencePeer({
            src: p.src,
            uid: p.uid,
            paraId: p.paraId ?? null,
          });
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          broadcastChannelRef.current = ch;
          void ch.send({
            type: "broadcast",
            event: "presence_ping",
            payload: { src: editorSessionId, uid: user.id },
          });
          presenceInterval = setInterval(() => {
            void ch.send({
              type: "broadcast",
              event: "presence_ping",
              payload: { src: editorSessionId, uid: user.id },
            });
            const now = Date.now();
            setLivePresencePeers((prev) =>
              prev.filter((row) => now - row.at < 10_000),
            );
          }, 2_000);
        }
        if (status === "CHANNEL_ERROR")
          console.warn("doc collab realtime channel error");
      });

    return () => {
      if (presenceInterval) clearInterval(presenceInterval);
      if (remoteApplyDebounceRef.current) {
        clearTimeout(remoteApplyDebounceRef.current);
        remoteApplyDebounceRef.current = null;
      }
      broadcastChannelRef.current = null;
      void supabase.removeChannel(ch);
    };
  }, [
    cloudMode,
    cloudHydrated,
    cloudDocumentId,
    user?.id,
    scheduleRemoteBodyApply,
    applyRemoteTabComments,
    applyRemoteWorkspaceIfSteady,
    mergePresencePeer,
    editorSessionId,
  ]);

  /** Cross-window / missed Realtime: refetch on focus/visibility plus a slow safety net. */
  useEffect(() => {
    if (!cloudMode || !cloudHydrated || !cloudDocumentId || !user?.id) return;
    const tick = () => {
      if (document.visibilityState === "visible")
        void resyncEditorIfServerAhead();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void resyncEditorIfServerAhead();
    };
    const onFocus = () => void resyncEditorIfServerAhead();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    const id = window.setInterval(tick, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      clearInterval(id);
    };
  }, [
    cloudMode,
    cloudHydrated,
    cloudDocumentId,
    user?.id,
    resyncEditorIfServerAhead,
  ]);

  useEffect(() => {
    document.title = documentTitle;
  }, [documentTitle]);

  useEffect(() => {
    if (!appModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAppModal(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [appModal]);

  const snapshotOutlineForLeavingTab = useCallback((tabId: string) => {
    const doc = editorRef.current?.getDocument();
    if (doc) outlineCacheRef.current[tabId] = buildOutline(doc);
    else outlineCacheRef.current[tabId] = [...outlineItemsRef.current];
  }, []);

  const syncOutlineSelection = useCallback(() => {
    const ref = editorRef.current;
    if (!ref) return;
    const paraId = ref.getSelectionInfo()?.paraId ?? null;
    const items = outlineItemsRef.current;
    setOutlineActiveParaId(
      paraId && items.some((o) => o.paraId === paraId) ? paraId : null,
    );
  }, []);

  const outlineRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const cancelOutlineRefresh = useCallback(() => {
    if (outlineRefreshTimerRef.current) {
      clearTimeout(outlineRefreshTimerRef.current);
      outlineRefreshTimerRef.current = null;
    }
  }, []);

  const scheduleOutlineRefresh = useCallback(
    (doc: Document) => {
      const tabId = activeIdRef.current;
      cancelOutlineRefresh();
      outlineRefreshTimerRef.current = setTimeout(() => {
        outlineRefreshTimerRef.current = null;
        const items = buildOutline(doc);
        outlineCacheRef.current[tabId] = items;
        if (tabId === activeIdRef.current) {
          setOutlineItems(items);
          queueMicrotask(() => syncOutlineSelection());
        }
      }, 120);
    },
    [cancelOutlineRefresh, syncOutlineSelection],
  );

  useEffect(() => () => cancelOutlineRefresh(), [cancelOutlineRefresh]);

  useEffect(() => {
    let cancelled = false;
    let attempts = 0;
    const trySync = () => {
      if (cancelled) return;
      attempts += 1;
      const doc = editorRef.current?.getDocument();
      if (doc) {
        const items = buildOutline(doc);
        outlineCacheRef.current[activeId] = items;
        setOutlineItems(items);
        queueMicrotask(() => syncOutlineSelection());
        return;
      }
      if (attempts < 40) requestAnimationFrame(trySync);
    };
    const frame = requestAnimationFrame(trySync);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [activeId, syncOutlineSelection]);

  const handleOutlineSelect = useCallback((paraId: string) => {
    editorRef.current?.scrollToParaId(paraId);
    editorRef.current?.focus();
  }, []);

  const flushActiveTab = useCallback(async () => {
    const ref = editorRef.current;
    const id = activeIdRef.current;
    if (!ref) return;
    const buf = await saveFullDocumentWhenReady(ref);
    if (buf) {
      setTabBuffers((prev) => ({ ...prev, [id]: buf }));
    }
  }, []);

  const handleEditorChange = useCallback(
    (doc: Document) => {
      if (ignoreEditorChangeRef.current) {
        ignoreEditorChangeRef.current = false;
        return;
      }
      if (cloudMode) bodyDirtyRef.current = true;
      scheduleOutlineRefresh(doc);
      if (cloudMode) {
        const body = snapshotActiveTabBodyJson();
        if (body) {
          tabBodyJsonsRef.current = {
            ...tabBodyJsonsRef.current,
            [activeIdRef.current]: body,
          };
          setTabBodyJsons(tabBodyJsonsRef.current);
        }
        scheduleCloudPersist();
      } else {
        scheduleCloudCheckpoint();
      }
    },
    [
      scheduleOutlineRefresh,
      scheduleCloudCheckpoint,
      scheduleCloudPersist,
      snapshotActiveTabBodyJson,
      cloudMode,
    ],
  );

  const handleCommentsChange = useCallback(
    (comments: Comment[]) => {
      if (applyingRemoteCommentsRef.current) return;

      const incoming = dedupeCommentsById(comments);
      const current = currentCommentsRef.current;
      // Stale editor echoes during remote body reload must not wipe collab threads.
      if (incoming.length === 0 && current.length > 0) return;

      const currentTopIds = new Set(
        current.filter((c) => c.parentId == null).map((c) => c.id),
      );
      const incomingTopIds = new Set(
        incoming.filter((c) => c.parentId == null).map((c) => c.id),
      );
      const removedTopLevel = [...currentTopIds].filter(
        (id) => !incomingTopIds.has(id),
      );
      let deduped: Comment[];
      if (removedTopLevel.length > 0 && incoming.length <= current.length) {
        deduped = incoming;
      } else if (incoming.length < current.length) {
        deduped = mergeCommentsForSync(current, incoming);
      } else {
        deduped = incoming;
      }
      currentCommentsRef.current = deduped;
      setEditorComments(deduped);
      tabCommentsRef.current = {
        ...tabCommentsRef.current,
        [activeIdRef.current]: deduped,
      };
      const bodyBase = (snapshotDocumentBodyJson(
        editorRef.current ? documentFromEditorRef(editorRef.current) : null,
      ) ?? null) as Json | null;
      const body = bodyJsonWithComments(bodyBase, deduped);
      if (body) {
        tabBodyJsonsRef.current = {
          ...tabBodyJsonsRef.current,
          [activeIdRef.current]: body,
        };
        setTabBodyJsons(tabBodyJsonsRef.current);
      }
      if (!cloudMode) return;
      bodyDirtyRef.current = true;
      scheduleCloudPersist();
      scheduleCloudWorkspaceSave();
    },
    [cloudMode, scheduleCloudPersist, scheduleCloudWorkspaceSave],
  );

  const saveDocx = useCallback(async () => {
    const ref = editorRef.current;
    const id = activeIdRef.current;
    if (!ref) return;
    const buf = await saveFullDocumentWhenReady(ref);
    if (!buf) return;
    setTabBuffers((prev) => ({ ...prev, [id]: buf }));
    const blob = new Blob([buf], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    const safe =
      documentTitle.replace(/[/\\?%*:|"<>]/g, "-").trim() ||
      "Untitled document";
    const filename = safe.toLowerCase().endsWith(".docx")
      ? safe
      : `${safe}.docx`;
    const a = document.createElement("a");
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, [documentTitle]);

  const handleExportPdf = useCallback(async () => {
    const pagesRoot = editorRef.current?.getPagesRootElement();
    if (!pagesRoot) {
      setCheckpointError("Document is not ready to export as PDF yet.");
      setSaveStatus("error");
      return;
    }
    const base =
      documentTitle.replace(/\.(docx|pdf)$/i, "").trim() || "document";
    try {
      await exportPaginatedDomToPdf(pagesRoot, base);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to export PDF";
      setCheckpointError(message);
      setSaveStatus("error");
    }
  }, [documentTitle]);

  const handleDocumentBufferLoaded = useCallback(() => {
    void (async () => {
      const ref = editorRef.current;
      const aid = activeIdRef.current;
      if (!ref) return;
      const buf = await saveFullDocumentWhenReady(ref);
      if (buf) setTabBuffers((prev) => ({ ...prev, [aid]: buf }));
    })();
  }, []);

  const resetWorkspace = useCallback(() => {
    if (cloudMode) return;
    cancelOutlineRefresh();
    outlineCacheRef.current = {};
    const id = newTabId();
    setTabs([{ id, label: "Tab 1" }]);
    setDocumentTitle("Untitled document");
    setTabBuffers({});
    setOutlineItems([]);
    setOutlineActiveParaId(null);
    setActiveId(id);
  }, [cancelOutlineRefresh, cloudMode]);

  const addTab = useCallback(async () => {
    if (cloudMode) {
      rememberActiveTabBodyJson();
      flushBodySyncNow();
    } else await flushActiveTab();
    cancelOutlineRefresh();
    snapshotOutlineForLeavingTab(activeIdRef.current);
    const id = newTabId();
    const blankDoc = createEmptyDocument();
    const blankBody = snapshotDocumentBodyJson(blankDoc) as Json | null;
    outlineCacheRef.current[id] = [];
    setOutlineActiveParaId(null);
    const nextTabs = [
      ...tabsRef.current,
      { id, label: `Tab ${tabsRef.current.length + 1}` },
    ];
    tabsRef.current = nextTabs;
    activeIdRef.current = id;
    setTabs(nextTabs);
    setActiveId(id);
    setOutlineItems([]);
    if (cloudMode) {
      tabBodyJsonsRef.current = { ...tabBodyJsonsRef.current, [id]: blankBody };
      tabCommentsRef.current = { ...tabCommentsRef.current, [id]: [] };
      currentCommentsRef.current = [];
      setEditorComments([]);
      setTabBodyJsons(tabBodyJsonsRef.current);
      setCloudSeedDocument(blankDoc);
      setCloudEditorMountKey((k) => k + 1);
      scheduleCloudWorkspaceSave();
    }
  }, [
    flushActiveTab,
    cancelOutlineRefresh,
    snapshotOutlineForLeavingTab,
    cloudMode,
    rememberActiveTabBodyJson,
    flushBodySyncNow,
    scheduleCloudWorkspaceSave,
  ]);

  const selectTab = useCallback(
    async (id: string) => {
      if (id === activeIdRef.current) return;
      if (cloudMode) {
        rememberActiveTabBodyJson();
        rememberActiveTabComments();
        flushBodySyncNow();
        flushWorkspaceSyncNow();
      } else await flushActiveTab();
      cancelOutlineRefresh();
      snapshotOutlineForLeavingTab(activeIdRef.current);
      setOutlineActiveParaId(null);
      activeIdRef.current = id;
      setActiveId(id);
      setOutlineItems([...(outlineCacheRef.current[id] ?? [])]);
      if (cloudMode) {
        const bodyJson = tabBodyJsonsRef.current[id] ?? null;
        const doc = documentFromSyncedBodyJson(bodyJson);
        const comments = resolveTabComments(
          id,
          bodyJson,
          doc,
          tabCommentsRef.current,
        );
        currentCommentsRef.current = comments;
        lastAppliedTabCommentsHashRef.current = canonicalJsonString(comments);
        setEditorComments(comments);
        setTabBuffers((prev) => {
          if (prev[id] === undefined) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setCloudSeedDocument(
          doc
            ? applyCommentsToSeedDocument(doc, comments)
            : createEmptyDocument(),
        );
        setCloudEditorMountKey((k) => k + 1);
        scheduleCloudWorkspaceSave();
      }
    },
    [
      flushActiveTab,
      cancelOutlineRefresh,
      snapshotOutlineForLeavingTab,
      cloudMode,
      rememberActiveTabBodyJson,
      rememberActiveTabComments,
      flushBodySyncNow,
      flushWorkspaceSyncNow,
      scheduleCloudWorkspaceSave,
    ],
  );

  const closeTab = useCallback(
    async (id: string) => {
      if (tabsRef.current.length <= 1) return;
      cancelOutlineRefresh();
      const wasActive = id === activeIdRef.current;
      if (wasActive) {
        if (cloudMode) {
          rememberActiveTabBodyJson();
          rememberActiveTabComments();
          flushBodySyncNow();
          flushWorkspaceSyncNow();
        } else await flushActiveTab();
        snapshotOutlineForLeavingTab(id);
      }
      delete outlineCacheRef.current[id];
      delete tabCommentsRef.current[id];

      const nextTabs = tabsRef.current.filter((t) => t.id !== id);
      const fallbackId = nextTabs[0]?.id;
      tabsRef.current = nextTabs;
      setTabs(nextTabs);
      setTabBuffers((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      if (cloudMode) {
        const nextBodies = { ...tabBodyJsonsRef.current };
        delete nextBodies[id];
        tabBodyJsonsRef.current = nextBodies;
        setTabBodyJsons(nextBodies);
      }

      if (wasActive && fallbackId) {
        activeIdRef.current = fallbackId;
        setActiveId(fallbackId);
        setOutlineItems([...(outlineCacheRef.current[fallbackId] ?? [])]);
        setOutlineActiveParaId(null);
        if (cloudMode) {
          const bodyJson = tabBodyJsonsRef.current[fallbackId] ?? null;
          const doc = documentFromSyncedBodyJson(bodyJson);
          const comments = resolveTabComments(
            fallbackId,
            bodyJson,
            doc,
            tabCommentsRef.current,
          );
          currentCommentsRef.current = comments;
          lastAppliedTabCommentsHashRef.current = canonicalJsonString(comments);
          setEditorComments(comments);
          setTabBuffers((prev) => {
            if (prev[fallbackId] === undefined) return prev;
            const next = { ...prev };
            delete next[fallbackId];
            return next;
          });
          setCloudSeedDocument(
            doc
              ? applyCommentsToSeedDocument(doc, comments)
              : createEmptyDocument(),
          );
          setCloudEditorMountKey((k) => k + 1);
        }
      }
      if (cloudMode) scheduleCloudWorkspaceSave();
    },
    [
      flushActiveTab,
      cancelOutlineRefresh,
      snapshotOutlineForLeavingTab,
      cloudMode,
      rememberActiveTabBodyJson,
      rememberActiveTabComments,
      flushBodySyncNow,
      flushWorkspaceSyncNow,
      scheduleCloudWorkspaceSave,
    ],
  );

  const renameTab = useCallback(
    (id: string, label: string) => {
      const next = tabsRef.current.map((t) =>
        t.id === id ? { ...t, label } : t,
      );
      tabsRef.current = next;
      setTabs(next);
      if (cloudMode) scheduleCloudWorkspaceSave();
    },
    [cloudMode, scheduleCloudWorkspaceSave],
  );

  const showWordCount = useCallback(() => {
    const state = editorRef.current?.getEditorRef()?.getState();
    if (!state) {
      setAppModal({
        title: "Word Count",
        body: (
          <div className="docs-app-modal__stats">
            <div>
              <span className="docs-app-modal__stat-value">0</span>
              <span className="docs-app-modal__stat-label">
                Approximate words
              </span>
            </div>
            <div>
              <span className="docs-app-modal__stat-value">0</span>
              <span className="docs-app-modal__stat-label">Characters</span>
            </div>
          </div>
        ),
      });
      return;
    }
    const { from, to, empty } = state.selection;
    const text = empty
      ? state.doc.textContent
      : state.doc.textBetween(from, to, "\n");
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const wordLabel = empty
      ? "Approximate words"
      : "Approximate words in selection";
    const charLabel = empty ? "Characters" : "Characters in selection";
    setAppModal({
      title: "Word Count",
      body: (
        <div className="docs-app-modal__stats">
          <div>
            <span className="docs-app-modal__stat-value">{words}</span>
            <span className="docs-app-modal__stat-label">{wordLabel}</span>
          </div>
          <div>
            <span className="docs-app-modal__stat-value">{text.length}</span>
            <span className="docs-app-modal__stat-label">{charLabel}</span>
          </div>
        </div>
      ),
    });
  }, []);

  const showShortcutHelp = useCallback(() => {
    setAppModal({
      title: "Keyboard Shortcuts",
      body: (
        <div className="docs-app-modal__shortcut-grid">
          <h3>Keyboard</h3>
          <p>
            <kbd>⌘/Ctrl</kbd> + <kbd>S</kbd> Download as .docx (same as File →
            Download → Microsoft Word)
          </p>
          <p>
            <kbd>⌘/Ctrl</kbd> + <kbd>N</kbd> New workspace
          </p>
          <p>
            <kbd>⇧</kbd> + <kbd>F11</kbd> New tab
          </p>
          <p>
            <kbd>⌘/Ctrl</kbd> + <kbd>⇧</kbd> + <kbd>C</kbd> Word count
            (selection only when text is highlighted)
          </p>
          <p>
            <kbd>⌘/Ctrl</kbd> + <kbd>⇧</kbd> + <kbd>/</kbd> This help
          </p>

          <h3>Typing Shortcuts</h3>
          <p>
            <code>*</code>, <code>+</code>, or <code>-</code> then Space creates
            a bullet list.
          </p>
          <p>
            Digits + <code>.</code> then Space creates a numbered list.
          </p>
          <p>
            <code>--</code> then Space creates an en dash.
          </p>
          <p>
            <code>---</code> then Space creates an em dash.
          </p>
          <p>
            <code>--&gt;</code> creates an arrow.
          </p>

          <h3>Outline</h3>
          <p>
            The outline lists Heading 1-9 styles in the active tab. Click a
            heading to jump.
          </p>
        </div>
      ),
      confirmLabel: "Done",
    });
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("tab");
    if (q && tabsRef.current.some((t) => t.id === q)) setActiveId(q);
  }, []);

  useEffect(() => {
    const u = new URL(window.location.href);
    u.searchParams.set("tab", activeId);
    window.history.replaceState(null, "", u.toString());
  }, [activeId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;

      if (e.key === "F11" && e.shiftKey) {
        e.preventDefault();
        void addTab();
        return;
      }

      if (!(e.metaKey || e.ctrlKey)) return;

      const k = e.key.toLowerCase();

      if (k === "s") {
        e.preventDefault();
        void saveDocx();
        return;
      }

      if (k === "n") {
        e.preventDefault();
        resetWorkspace();
        return;
      }

      if (e.shiftKey && k === "c") {
        e.preventDefault();
        showWordCount();
        return;
      }

      if (e.shiftKey && (e.key === "?" || e.key === "/")) {
        e.preventDefault();
        showShortcutHelp();
        return;
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addTab, resetWorkspace, saveDocx, showShortcutHelp, showWordCount]);

  const hasBuffer = tabBuffers[activeId] !== undefined;
  // New schema object when switching to a tab that has no buffer yet (see key={activeId} on DocxEditor).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- deps deliberately only activeId
  const emptySeed = useMemo(() => createEmptyDocument(), [activeId]);

  const saveStatusLabel =
    saveStatus === "saving"
      ? "Saving…"
      : saveStatus === "error"
        ? checkpointError
          ? `Could not save: ${checkpointError}`
          : "Could not save"
        : saveStatus === "saved"
          ? "Saved"
          : cloudMode
            ? "Saved"
            : "";

  return (
    <div className="docs-shell">
      <div className="docs-body docs-body--docx">
        <div className="docx-workspace docx-workspace--integrated">
          <div className="docx-app-toolbar docx-app-toolbar--full">
            {cloudDocumentId ? (
              <Link
                to={`/document/${cloudDocumentId}/report`}
                className="docx-toolbar-link"
              >
                AI report
              </Link>
            ) : null}
            {cloudMode && canShare ? (
              <button
                type="button"
                className="docx-toolbar-link docx-toolbar-link--btn"
                onClick={() => setShareDialogOpen(true)}
              >
                Share
              </button>
            ) : null}
            {cloudMode && accessRole === "viewer" ? (
              <span className="docx-access-badge">View only</span>
            ) : null}
            {cloudMode && accessRole === "commenter" ? (
              <span className="docx-access-badge">Suggesting</span>
            ) : null}
            {cloudMode && livePresencePeers.length > 0 ? (
              <span
                className="docx-live-presence"
                title={livePresencePeers
                  .map(
                    (p) =>
                      `Other editor${p.paraId ? ` · ¶${p.paraId.slice(0, 8)}…` : ""}`,
                  )
                  .join("\n")}
              >
                {livePresencePeers.map((p) => (
                  <span
                    key={p.src}
                    className="docx-live-presence__dot"
                    style={{ background: p.color }}
                    aria-hidden
                  />
                ))}
                <span className="docx-live-presence__label">Live</span>
              </span>
            ) : null}
            {cloudMode && saveStatusLabel ? (
              <span className="docx-save-status" aria-live="polite">
                {saveStatusLabel}
              </span>
            ) : null}
          </div>

          <div className="docx-editor-body">
            <div className="docx-editor-column">
              {cloudMode && !cloudHydrated ? (
                <div
                  className="docx-cloud-loading"
                  role="status"
                  aria-live="polite"
                >
                  Loading document…
                </div>
              ) : (
                <DocxEditor
                  key={
                    cloudMode && cloudDocumentId
                      ? `${activeId}-cloud-${cloudEditorMountKey}`
                      : activeId
                  }
                  ref={editorRef}
                  {...(hasBuffer
                    ? { documentBuffer: tabBuffers[activeId] }
                    : { document: cloudSeedDocument ?? emptySeed })}
                  author={editorAuthor}
                  canReviewTrackedChanges={canEdit}
                  renderLogo={() => (
                    <Link
                      to="/dashboard"
                      className="docx-title-logo-link"
                      aria-label="Documents"
                      title="Documents"
                    >
                      <img src="/logo.png" alt="" aria-hidden />
                    </Link>
                  )}
                  documentName={documentTitle}
                  onDocumentNameChange={canEdit ? setDocumentTitle : undefined}
                  mode={cloudMode ? editorMode : "editing"}
                  onModeChange={
                    accessRole === "commenter"
                      ? () => {
                          /* locked in suggesting mode */
                        }
                      : undefined
                  }
                  onShortcutHelp={showShortcutHelp}
                  showOutline={false}
                  showOutlineButton={false}
                  onChange={handleEditorChange}
                  onError={(err: Error) => {
                    console.error(err);
                    setCheckpointError(err.message);
                    setSaveStatus("error");
                  }}
                  onSelectionChange={() => {
                    queueMicrotask(() => {
                      syncOutlineSelection();
                      broadcastCursorHint();
                    });
                  }}
                  comments={cloudMode ? editorComments : undefined}
                  onCommentsChange={handleCommentsChange}
                  onSaveAsPdf={handleExportPdf}
                  onDocumentBufferLoaded={handleDocumentBufferLoaded}
                  externalPlugins={docxExternalPlugins}
                  style={{ flex: 1, minHeight: 0, width: "100%" }}
                  editorLeftPanel={
                    tabsSidebarCollapsed ? (
                      <button
                        type="button"
                        className="docx-tabs-pill"
                        title="Show sections"
                        aria-label={`Show sections (${tabs.length})`}
                        aria-expanded={false}
                        onClick={() => setTabsSidebarCollapsed(false)}
                      >
                        <span className="docx-tabs-pill__icon" aria-hidden>
                          <IcDocsTab />
                        </span>
                        <span className="docx-tabs-pill__count">
                          {tabs.length}
                        </span>
                      </button>
                    ) : (
                      <DocumentTabsSidebar
                        embedded
                        railTitle="Sections"
                        collapsed={false}
                        showAddTab={canEdit}
                        onToggleCollapsed={() => setTabsSidebarCollapsed(true)}
                        tabs={tabs}
                        activeId={activeId}
                        activeTabKey={activeId}
                        onSelect={(id) => void selectTab(id)}
                        onAdd={() => void addTab()}
                        onRename={renameTab}
                        onCloseTab={(id) => void closeTab(id)}
                        outlineItems={outlineItems}
                        outlineActiveParaId={outlineActiveParaId}
                        onOutlineSelect={handleOutlineSelect}
                      />
                    )
                  }
                  editorLeftPanelReservePx={tabsSidebarCollapsed ? 52 : 292}
                />
              )}
            </div>
          </div>
        </div>
      </div>
      {appModal ? (
        <div
          className="docs-app-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setAppModal(null);
          }}
        >
          <div
            className="docs-app-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="docs-app-modal-title"
          >
            <div className="docs-app-modal__head">
              <h2 id="docs-app-modal-title">{appModal.title}</h2>
              <button
                type="button"
                className="docs-app-modal__close"
                aria-label="Close modal"
                onClick={() => setAppModal(null)}
              >
                ×
              </button>
            </div>
            <div className="docs-app-modal__body">{appModal.body}</div>
            <div className="docs-app-modal__actions">
              <button
                type="button"
                className="docs-app-modal__primary"
                onClick={() => setAppModal(null)}
              >
                {appModal.confirmLabel ?? "OK"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {cloudDocumentId && user?.id && canShare ? (
        <DocumentShareDialog
          documentId={cloudDocumentId}
          currentUserId={user.id}
          open={shareDialogOpen}
          onClose={() => setShareDialogOpen(false)}
        />
      ) : null}
    </div>
  );
}
