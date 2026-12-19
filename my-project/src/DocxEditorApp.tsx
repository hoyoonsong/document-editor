import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  DocxEditor,
  type DocxEditorRef,
  createEmptyDocument,
  type Document,
  type Comment,
} from "@eigenpal/docx-js-editor";
import { DocumentEditorChrome } from "./components/DocumentEditorChrome";
import { DocumentShareDialog } from "./components/DocumentShareDialog";
import { DocumentTrashedBanner } from "./components/DocumentTrashedBanner";
import { DocumentVersionHistory } from "./components/DocumentVersionHistory";
import { GeneralPurposeAgentPanel, type AgentComposerAttachment } from "./components/GeneralPurposeAgentPanel";
import { SelectionAddToAgent } from "./components/SelectionAddToAgent";
import { formatAttachmentLabel } from "./lib/attachmentLabel";
import "@eigenpal/docx-js-editor/styles.css";
import {
  DocumentTabsSidebar,
  type DocTab,
} from "./components/DocumentTabsSidebar";
import { IcDocsTab } from "./components/DocsIcons";
import {
  buildOutline,
  headingParaIdForBlock,
  sectionTextRange,
  type OutlineBlock,
  type OutlineItem,
} from "./docxOutline";
import {
  docTabFromWorkspace,
  FORM_PULLED_FROM_PREFIX,
  formSourceDisplay,
  mergeTabSourceUrls,
  requestFormSourcePages,
} from "./formSourcePages";
import { createDocxSmartTypingPlugin } from "./docxSmartTypingPlugin";
import {
  createDocxAutofillPlugin,
  type CreateDocxAutofillPluginOptions,
} from "./docxAutofillPlugin";
import { logAutofillAcceptance } from "./lib/autofillClient";
import { AutofillContextPanel } from "./components/AutofillContextPanel";
import { AiQuotaExhaustedModal } from "./components/AiQuotaExhaustedModal";
import type { AiQuotaFeature } from "./components/AiQuotaExhaustedModal";
import type { AiQuota } from "./lib/aiUsageLimits";
import { fetchAgentQuotaRpc, fetchAutofillQuotaRpc } from "./lib/aiQuota";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { useAuth } from "./auth/AuthProvider";
import { editorAuthorDisplayName } from "./lib/editorAuthor";
import { useAiAgentAccess } from "./hooks/useAiAgentAccess";
import { useAiAutofillAccess } from "./hooks/useAiAutofillAccess";
import { useAiReportAccess } from "./hooks/useAiReportAccess";
import { restoreDocument } from "./lib/documents";
import {
  loadRevisionCheckpointBody,
  recordDocumentRevisionCheckpoint,
  revisionStoragePath,
  uploadRevisionCheckpointBody,
} from "./lib/documentRevisions";
import {
  historyCheckpointMinIntervalSec,
  isSignificantHistoryChange,
  measureHistoryBody,
  shouldRecordHistoryCheckpoint,
} from "./lib/historyCheckpointPolicy";
import { buildVersionChangeSummary } from "./lib/versionHistoryDiff";
import type { RevisionCheckpointRow } from "./lib/documentRevisions";
import { supabase } from "./lib/supabaseClient";
import { exportPaginatedDomToPdf } from "./lib/exportPaginatedDomToPdf";
import { createEditTelemetryPlugin } from "./editTelemetryPlugin";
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
  bodyJsonHasEditorContent,
  pickSubstantiveBodyJson,
  hashSyncedBodyJson,
  plainTextFromDocBodyJson,
} from "./documentBodySync";
import {
  isUntitledDocument,
  normalizeStoredTitle,
  titleFromFirstWords,
  UNTITLED_DOCUMENT,
} from "./lib/documentTitle";
import { fetchSuggestedDocumentTitle } from "./lib/suggestDocumentTitle";
import { revisionBodyByteSize } from "./documentRevisionLog";
import type { Json } from "./types/database";

const AGENT_PANEL_PREF_KEY = "doc-editor:agent-panel-open";
const AI_LIMITED_MODE_KEY = "doc-ai-limited-mode";
/** Version history tick (~1/min). Autosave uses its own 5s debounce — do not mix. */
const HISTORY_VERSION_TICK_MS = 55_000;
/** Debounced check for milestone versions (paste / large edit) without tying to autosave. */
const HISTORY_SIGNIFICANT_CHECK_MS = 4_000;
const AUTO_TITLE_DEBOUNCE_MS = 2_500;
const AUTO_TITLE_MIN_CHARS = 80;

function readAgentPanelPreference(): boolean {
  try {
    const raw = localStorage.getItem(AGENT_PANEL_PREF_KEY);
    if (raw === "0") return false;
    if (raw === "1") return true;
  } catch {
    /* ignore */
  }
  return true;
}

function localEditorBodyJson(ref: DocxEditorRef | null): Json | null {
  if (!ref) return null;
  return snapshotDocumentBodyJson(ref.getDocument() ?? null) as Json | null;
}

/** Do not push empty bodies or overwrite local substantive content with empty server rows. */
function shouldRejectRemoteBody(
  remote: Json | null,
  local: Json | null,
  bodyDirty: boolean,
): boolean {
  if (bodyDirty) return true;
  if (!bodyJsonHasEditorContent(remote) && bodyJsonHasEditorContent(local))
    return true;
  return false;
}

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
  /** Set only by form-copilot sync — which tab body was just rewritten. */
  lastFormSyncTabId?: string;
};

type AppModalState = {
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  wide?: boolean;
} | null;

function parseCloudWorkspace(json: Json | null): CloudWorkspace | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  if (o.v !== 1 || !Array.isArray(o.tabs)) return null;
  const tabs = o.tabs
    .map((t) => docTabFromWorkspace(t))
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
  const lastFormSyncTabId =
    typeof o.lastFormSyncTabId === "string" &&
    tabs.some((t) => t.id === o.lastFormSyncTabId)
      ? o.lastFormSyncTabId
      : undefined;
  return { v: 1, tabs, activeId, tabBodies: rawBodies, lastFormSyncTabId };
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

/** Prefer non-empty editor threads; fall back to the host ref (remount races). */
function commentAuthorForSave(raw: string | undefined, account: string): string {
  const name = raw?.trim() ?? "";
  if (name && name !== "You") return name;
  const fallback = account.trim();
  if (fallback && fallback !== "You" && fallback !== "User") return fallback;
  return name || "You";
}

function resolveCommentsForPersist(
  fromEditor: Comment[] | null | undefined,
  fromRef: Comment[],
  accountAuthor = "",
): Comment[] {
  const chosen =
    fromEditor && fromEditor.length > 0
      ? fromEditor
      : fromRef.length > 0
        ? fromRef
        : (fromEditor ?? fromRef);
  return chosen.map((c) => {
    const author = commentAuthorForSave(c.author, accountAuthor);
    if (author === c.author) return c;
    return { ...c, author };
  });
}

function buildCloudWorkspacePayload(
  tabs: DocTab[],
  activeId: string,
  tabBodies: Record<string, Json | null>,
  opts?: { lastFormSyncTabId?: string | null },
): CloudWorkspace {
  const payload: CloudWorkspace = {
    v: 1,
    tabs,
    activeId,
    // Single-tab documents already store their body in `doc_body_json`.
    // Multi-tab documents need per-tab snapshots because `doc_body_json`
    // can only represent one active body at a time.
    tabBodies: tabs.length > 1 ? tabBodies : {},
  };
  // Editor saves must not claim a form sync (that would Live-clobber tabs).
  if (
    typeof opts?.lastFormSyncTabId === "string" &&
    tabs.some((t) => t.id === opts.lastFormSyncTabId)
  ) {
    payload.lastFormSyncTabId = opts.lastFormSyncTabId;
  }
  return payload;
}

function isMultiTabWorkspace(
  workspace: CloudWorkspace | null,
  localTabCount: number,
): boolean {
  return (workspace?.tabs?.length ?? localTabCount) > 1;
}

function textBlocksFromEditor(editor: DocxEditorRef | null): OutlineBlock[] {
  const view = editor?.getEditorRef()?.getView();
  if (!view) return [];
  const blocks: OutlineBlock[] = [];
  view.state.doc.descendants((node: ProseMirrorNode, pos: number) => {
    if (!node.isTextblock) return true;
    blocks.push({
      pos,
      nodeSize: node.nodeSize,
      paraId: (node.attrs.paraId as string | null) ?? null,
      styleId: (node.attrs.styleId as string | null) ?? null,
    });
    return false;
  });
  return blocks;
}

export type DocxEditorAppProps = {
  /** When set, enables Supabase load/autosave, telemetry, and single-tab workspace. */
  cloudDocumentId?: string;
};

export function DocxEditorApp({ cloudDocumentId }: DocxEditorAppProps) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const focusTitleOnMount = searchParams.get("focusTitle") === "1";
  const { user, profile, signOut } = useAuth();
  const [shareOpen, setShareOpen] = useState(false);
  const commentAuthorName = editorAuthorDisplayName(profile, user);
  const commentAuthorRef = useRef(commentAuthorName);
  commentAuthorRef.current = commentAuthorName;
  const { canView: canViewAiReport, loading: aiReportAccessLoading } =
    useAiReportAccess();
  const { canUse: canUseAiAgent, loading: aiAgentAccessLoading } =
    useAiAgentAccess();
  const { canUse: canUseAiAutofill, loading: aiAutofillAccessLoading } =
    useAiAutofillAccess();
  const [autofillQuota, setAutofillQuota] = useState<AiQuota | null>(null);
  const [agentQuota, setAgentQuota] = useState<AiQuota | null>(null);
  const [aiLimitedMode, setAiLimitedMode] = useState(() => {
    try {
      return sessionStorage.getItem(AI_LIMITED_MODE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [quotaModalFeature, setQuotaModalFeature] =
    useState<AiQuotaFeature | null>(null);
  const [agentPanelOpen, setAgentPanelOpenState] = useState(
    readAgentPanelPreference,
  );
  const [agentAttachments, setAgentAttachments] = useState<AgentComposerAttachment[]>([]);
  const setAgentPanelOpen = useCallback((open: boolean) => {
    setAgentPanelOpenState(open);
    try {
      localStorage.setItem(AGENT_PANEL_PREF_KEY, open ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, []);
  const handleAddSelectionToAgent = useCallback((text: string) => {
    setAgentAttachments((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        text,
        label: formatAttachmentLabel(text),
      },
    ]);
    setAgentPanelOpen(true);
  }, [setAgentPanelOpen]);
  const [trashedAt, setTrashedAt] = useState<string | null>(null);
  const [restoringTrash, setRestoringTrash] = useState(false);
  const trashedAtRef = useRef<string | null>(null);
  trashedAtRef.current = trashedAt;

  useEffect(() => {
    if (!aiAgentAccessLoading && !canUseAiAgent && !canUseAiAutofill) {
      setAgentPanelOpenState(false);
    }
  }, [aiAgentAccessLoading, canUseAiAgent, aiAutofillAccessLoading, canUseAiAutofill]);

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
  const remoteApplyInFlightRef = useRef(false);
  const activeIdRef = useRef(initialTabId);
  const tabsRef = useRef<DocTab[]>([{ id: initialTabId, label: "Tab 1" }]);

  const [tabs, setTabs] = useState<DocTab[]>([
    { id: initialTabId, label: "Tab 1" },
  ]);
  const [activeId, setActiveId] = useState(initialTabId);
  const [documentTitle, setDocumentTitle] = useState(UNTITLED_DOCUMENT);
  const documentTitleRef = useRef(documentTitle);
  const titleUserEditedRef = useRef(false);
  const autoTitleDoneRef = useRef(false);
  const titleSuggestTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleSuggestAbortRef = useRef<AbortController | null>(null);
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

  const [cloudHydrated, setCloudHydrated] = useState(() => !cloudDocumentId);
  /** Bump so DocxEditor remounts after cloud buffer is known (avoids PM/save desync). */
  const [cloudEditorMountKey, setCloudEditorMountKey] = useState(0);
  /** When there is no `.docx` in Storage, seed the editor from `documents.doc_body_json`. */
  const [cloudSeedDocument, setCloudSeedDocument] = useState<Document | null>(
    null,
  );

  /** Other sessions on this document (Realtime broadcast — coarse caret / presence). */
  const [, setLivePresencePeers] = useState<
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
  const currentCommentsRef = useRef<Comment[]>([]);
  /** Controlled comment threads — survives DocxEditor remounts. */
  const [cloudComments, setCloudComments] = useState<Comment[]>([]);
  /** Monotonic `documents.text_sync_revision` we have applied or authored. */
  const serverBodyRevRef = useRef(0);
  /** True after local edits until a successful `sync_document_body_json` completes. */
  const bodyDirtyRef = useRef(false);
  /** Skip treating the next `onChange` as a user edit (remote `loadDocument`). */
  const ignoreEditorChangeRef = useRef(false);
  const syncBodyInFlightRef = useRef(false);

  useEffect(() => {
    tabBuffersRef.current = tabBuffers;
  }, [tabBuffers]);

  useEffect(() => {
    tabBodyJsonsRef.current = tabBodyJsons;
  }, [tabBodyJsons]);

  useEffect(() => {
    serverBodyRevRef.current = 0;
    bodyDirtyRef.current = false;
    revisionHeadRef.current = 0;
    revisionCheckpointRef.current = 0;
    lastHistoryCheckpointMsRef.current = null;
    lastHistoryBodyHashRef.current = null;
    lastHistoryCheckpointBodyRef.current = null;
    titleUserEditedRef.current = false;
    autoTitleDoneRef.current = false;
    if (titleSuggestTimerRef.current) {
      clearTimeout(titleSuggestTimerRef.current);
      titleSuggestTimerRef.current = null;
    }
    titleSuggestAbortRef.current?.abort();
    titleSuggestAbortRef.current = null;
    queueMicrotask(() => setLivePresencePeers([]));
  }, [cloudDocumentId]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    documentTitleRef.current = documentTitle;
  }, [documentTitle]);

  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  useEffect(() => {
    outlineItemsRef.current = outlineItems;
  }, [outlineItems]);

  const cloudMode = Boolean(cloudDocumentId && user?.id);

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

  const onTelemetryOps = useCallback((rows: EditOperationInsert[]) => {
    pendingTelemetryRef.current.push(...rows);
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    void fetchAgentQuotaRpc().then(setAgentQuota);
  }, [user?.id, canUseAiAgent]);

  useEffect(() => {
    if (!user?.id || !canUseAiAutofill) return;
    void fetchAutofillQuotaRpc().then(setAutofillQuota);
  }, [user?.id, canUseAiAutofill]);

  const enableAiLimitedMode = useCallback(() => {
    setAiLimitedMode(true);
    try {
      sessionStorage.setItem(AI_LIMITED_MODE_KEY, "1");
    } catch {
      /* ignore */
    }
    setQuotaModalFeature(null);
  }, []);

  useEffect(() => {
    if (!user?.id || !canUseAiAutofill || aiAutofillAccessLoading || !cloudHydrated) return;
    const view = editorRef.current?.getEditorRef?.()?.getView?.();
    if (!view) return;
    // Nudge autofill plugin after permissions resolve (meta-only tr → view.update).
    view.dispatch(view.state.tr);
  }, [user?.id, canUseAiAutofill, aiAutofillAccessLoading, cloudHydrated]);

  const getAutofillAuthHeaders = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    return {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
    };
  }, []);

  const plainTextFromEditor = useCallback((): string => {
    const body = snapshotDocumentBodyJson(
      editorRef.current?.getDocument() ?? null,
    ) as Json | null;
    return plainTextFromDocBodyJson(body).trim();
  }, []);

  const handleDocumentNameChange = useCallback((name: string) => {
    titleUserEditedRef.current = true;
    autoTitleDoneRef.current = true;
    setDocumentTitle(normalizeStoredTitle(name));
  }, []);

  const handleDocumentNameFocus = useCallback(() => {
    if (!isUntitledDocument(documentTitle)) return;
    const derived = titleFromFirstWords(plainTextFromEditor());
    if (!derived) return;
    setDocumentTitle(normalizeStoredTitle(derived));
  }, [documentTitle, plainTextFromEditor]);

  const scheduleAutoTitle = useCallback(
    (doc: Document) => {
      if (
        !cloudMode ||
        !cloudDocumentId ||
        trashedAtRef.current ||
        titleUserEditedRef.current ||
        autoTitleDoneRef.current
      ) {
        return;
      }
      if (!isUntitledDocument(documentTitleRef.current)) return;

      const excerpt = plainTextFromDocBodyJson(
        snapshotDocumentBodyJson(doc) as Json | null,
      ).trim();
      if (excerpt.length < AUTO_TITLE_MIN_CHARS) return;

      if (titleSuggestTimerRef.current) {
        clearTimeout(titleSuggestTimerRef.current);
      }
      titleSuggestTimerRef.current = setTimeout(() => {
        titleSuggestTimerRef.current = null;
        if (
          titleUserEditedRef.current ||
          autoTitleDoneRef.current ||
          !isUntitledDocument(documentTitleRef.current)
        ) {
          return;
        }
        titleSuggestAbortRef.current?.abort();
        const ac = new AbortController();
        titleSuggestAbortRef.current = ac;
        void (async () => {
          const headers = await getAutofillAuthHeaders();
          const suggested = await fetchSuggestedDocumentTitle({
            documentId: cloudDocumentId,
            excerpt,
            headers,
            signal: ac.signal,
          });
          if (ac.signal.aborted || !suggested) return;
          if (
            titleUserEditedRef.current ||
            !isUntitledDocument(documentTitleRef.current)
          ) {
            return;
          }
          autoTitleDoneRef.current = true;
          setDocumentTitle(normalizeStoredTitle(suggested));
        })();
      }, AUTO_TITLE_DEBOUNCE_MS);
    },
    [cloudMode, cloudDocumentId, getAutofillAuthHeaders],
  );

  const smartTypingPlugin = useMemo(() => createDocxSmartTypingPlugin(), []);

  const autofillConfigRef = useRef<CreateDocxAutofillPluginOptions>({
    enabled: false,
    documentId: null,
    workspaceTabId: null,
    getAuthHeaders: getAutofillAuthHeaders,
    onQuotaUpdate: setAutofillQuota,
    onQuotaExceeded: () => {},
  });
  autofillConfigRef.current = {
    enabled: Boolean(canUseAiAutofill && cloudDocumentId && !trashedAt && !aiLimitedMode),
    documentId: cloudDocumentId ?? null,
    workspaceTabId: activeId,
    getAuthHeaders: getAutofillAuthHeaders,
    onQuotaUpdate: setAutofillQuota,
    onQuotaExceeded: (quota) => {
      setAutofillQuota(quota);
      setQuotaModalFeature("autofill");
    },
    onAccepted: (acceptedText) => {
      if (!cloudDocumentId) return;
      void logAutofillAcceptance({
        documentId: cloudDocumentId,
        workspaceTabId: activeId,
        acceptedText,
      }).then((ok) => {
        if (ok) void fetchAutofillQuotaRpc().then(setAutofillQuota);
      });
    },
  };

  const autofillPlugin = useMemo(() => {
    if (!cloudDocumentId) return null;
    return createDocxAutofillPlugin(() => autofillConfigRef.current);
  }, [cloudDocumentId]);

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
    if (autofillPlugin) list.push(autofillPlugin);
    return list;
  }, [smartTypingPlugin, telemetryPlugin, autofillPlugin]);

  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const plaintextTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const broadcastChannelRef = useRef<RealtimeChannel | null>(null);
  /** Debounce postgres `documents` UPDATE → resync (same pattern as AI report `loadReport`). */
  const dbResyncDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const cursorBroadcastThrottleRef = useRef(0);
  const didPostHydratePlaintextRef = useRef(false);
  const revisionHeadRef = useRef(0);
  const revisionCheckpointRef = useRef(0);
  const historySignificantTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const lastHistoryCheckpointMsRef = useRef<number | null>(null);
  const lastHistoryBodyHashRef = useRef<string | null>(null);
  const lastHistoryCheckpointBodyRef = useRef<Json | null>(null);

  const recordHistoryCheckpointIfDue = useCallback(
    async (bodyJson: Json, opts?: { force?: boolean }) => {
      if (!cloudDocumentId || !user?.id || !bodyJsonHasEditorContent(bodyJson))
        return;
      const hash = (await hashSyncedBodyJson(bodyJson)) ?? "";
      const nextMetrics = measureHistoryBody(bodyJson);
      const prevMetrics = measureHistoryBody(
        lastHistoryCheckpointBodyRef.current,
      );
      const significant =
        nextMetrics != null &&
        isSignificantHistoryChange(prevMetrics, nextMetrics);

      if (
        !shouldRecordHistoryCheckpoint({
          bodyHash: hash,
          lastHash: lastHistoryBodyHashRef.current,
          lastRecordedAtMs: lastHistoryCheckpointMsRef.current,
          significant,
          force: opts?.force,
        })
      ) {
        return;
      }

      const prevBody = lastHistoryCheckpointBodyRef.current;
      const summary = buildVersionChangeSummary(prevBody, bodyJson);
      const nextRev = revisionCheckpointRef.current + 1;
      const revPath = revisionStoragePath(
        user.id,
        cloudDocumentId,
        nextRev,
      );
      const minSec = historyCheckpointMinIntervalSec({
        significant,
        force: opts?.force,
      });

      const checkpointBefore = revisionCheckpointRef.current;
      const { revision, error: revLogErr } =
        await recordDocumentRevisionCheckpoint({
          documentId: cloudDocumentId,
          bodyHash: hash,
          previewText: summary.listHint,
          storagePath: revPath,
          byteSize: revisionBodyByteSize(
            bodyJson as Record<string, unknown>,
          ),
          checkpointBody: bodyJson,
          minIntervalSeconds: minSec,
        });
      if (revLogErr) {
        console.warn("revision checkpoint:", revLogErr);
        return;
      }
      if (revision == null || revision <= checkpointBefore) return;

      const path = revisionStoragePath(user.id, cloudDocumentId, revision);
      const up = await uploadRevisionCheckpointBody(path, bodyJson);
      if (!up.ok) {
        console.warn("revision checkpoint upload:", up.error);
        return;
      }
      revisionHeadRef.current = revision;
      revisionCheckpointRef.current = revision;
      lastHistoryCheckpointMsRef.current = Date.now();
      lastHistoryBodyHashRef.current = hash;
      lastHistoryCheckpointBodyRef.current = bodyJson;
    },
    [cloudDocumentId, user?.id],
  );

  const runCloudCheckpoint = useCallback(
    async (opts?: { recordHistory?: boolean | "force" }) => {
    if (!cloudDocumentId || !user?.id || trashedAtRef.current) return;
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
    const path = `${user.id}/${cloudDocumentId}.docx`;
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
    const comments = resolveCommentsForPersist(
      ref.getComments(),
      currentCommentsRef.current,
      commentAuthorRef.current,
    );
    currentCommentsRef.current = comments;
    setCloudComments(comments);
    const bodyJson = bodyJsonWithComments(
      (snapshotDocumentBodyJson(ref.getDocument() ?? null) ??
        null) as Json | null,
      comments,
    );
    if (!bodyJsonHasEditorContent(bodyJson)) {
      const msg =
        "Document is still loading or empty — checkpoint skipped to avoid wiping your work.";
      console.warn("cloud checkpoint:", msg);
      setCheckpointError(msg);
      setSaveStatus("error");
      return;
    }
    if (bodyJson) {
      tabBodyJsonsRef.current = {
        ...tabBodyJsonsRef.current,
        [activeIdRef.current]: bodyJson as Json,
      };
      setTabBodyJsons(tabBodyJsonsRef.current);
    }
    const { data: touchRes, error: revErr } = await supabase.rpc(
      "touch_document_storage",
      {
        p_document_id: cloudDocumentId,
        p_body: (bodyJson ?? null) as Json,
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
        payload: { storage_revision: storRev },
      });
    }
    if (textRev != null) serverBodyRevRef.current = textRev;
    bodyDirtyRef.current = false;
    // Merge like persistCloudWorkspace — never write stale sibling tab
    // bodies (that re-contaminated Yard Signs with Volunteer bio).
    let remoteBodies: Record<string, Json | null> = {};
    let remoteTabs: DocTab[] | null = null;
    try {
      const { data } = await supabase
        .from("documents")
        .select("workspace_json")
        .eq("id", cloudDocumentId)
        .eq("owner_id", user.id)
        .maybeSingle();
      const remote = parseCloudWorkspace(
        (data?.workspace_json ?? null) as Json | null,
      );
      if (remote?.tabBodies) remoteBodies = remote.tabBodies;
      if (remote?.tabs?.length) remoteTabs = remote.tabs;
    } catch {
      /* local only */
    }
    const tabs = mergeTabSourceUrls(
      remoteTabs?.length ? remoteTabs : tabsRef.current,
      tabsRef.current,
    );
    tabsRef.current = tabs;
    setTabs(tabs);
    const activeId = activeIdRef.current;
    const merged: Record<string, Json | null> = { ...remoteBodies };
    for (const t of tabs) {
      const local = tabBodyJsonsRef.current[t.id];
      const remote = remoteBodies[t.id];
      if (t.id === activeId) {
        if (bodyJsonHasEditorContent(local ?? null)) merged[t.id] = local ?? null;
        else if (bodyJsonHasEditorContent(remote ?? null))
          merged[t.id] = remote ?? null;
        else merged[t.id] = local ?? remote ?? null;
        continue;
      }
      if (bodyJsonHasEditorContent(remote ?? null)) merged[t.id] = remote ?? null;
      else if (bodyJsonHasEditorContent(local ?? null)) merged[t.id] = local ?? null;
      else merged[t.id] = remote ?? local ?? null;
    }
    tabBodyJsonsRef.current = merged;
    setTabBodyJsons(merged);
    await supabase
      .from("documents")
      .update({
        workspace_json: buildCloudWorkspacePayload(
          tabs,
          activeId,
          merged,
        ) as unknown as Json,
      })
      .eq("id", cloudDocumentId)
      .eq("owner_id", user.id);
    await clearCloudDraft(user.id, cloudDocumentId).catch(() => {});
    setSaveStatus("saved");
    if (bodyJson && opts?.recordHistory) {
      await recordHistoryCheckpointIfDue(bodyJson, {
        force: opts.recordHistory === "force",
      });
    }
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
  },
    [cloudDocumentId, user, flushTelemetryPending, editorSessionId, recordHistoryCheckpointIfDue],
  );

  const scheduleCloudCheckpoint = useCallback(() => {
    if (!cloudDocumentId || !user?.id) return;
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null;
      void runCloudCheckpoint();
    }, 5_000);
  }, [cloudDocumentId, user, runCloudCheckpoint]);

  const scheduleHistoryCheckpointCheck = useCallback(() => {
    if (!cloudDocumentId || !user?.id) return;
    if (historySignificantTimerRef.current)
      clearTimeout(historySignificantTimerRef.current);
    historySignificantTimerRef.current = setTimeout(() => {
      historySignificantTimerRef.current = null;
      const ref = editorRef.current;
      if (!ref || trashedAtRef.current) return;
      const comments = resolveCommentsForPersist(
        ref.getComments(),
        currentCommentsRef.current,
        commentAuthorRef.current,
      );
      const body = bodyJsonWithComments(
        (snapshotDocumentBodyJson(ref.getDocument() ?? null) ??
          null) as Json | null,
        comments,
      );
      if (body) void recordHistoryCheckpointIfDue(body);
    }, HISTORY_SIGNIFICANT_CHECK_MS);
  }, [cloudDocumentId, user?.id, recordHistoryCheckpointIfDue]);

  /** User-facing version history only (~1/min). Not tied to 5s autosave. */
  useEffect(() => {
    if (!cloudMode || !cloudHydrated || !cloudDocumentId || !user?.id) return;
    const tick = () => {
      if (document.visibilityState !== "visible" || trashedAtRef.current) return;
      const ref = editorRef.current;
      if (!ref) return;
      const comments = resolveCommentsForPersist(
        ref.getComments(),
        currentCommentsRef.current,
        commentAuthorRef.current,
      );
      const body = bodyJsonWithComments(
        (snapshotDocumentBodyJson(ref.getDocument() ?? null) ??
          null) as Json | null,
        comments,
      );
      if (body) void recordHistoryCheckpointIfDue(body);
    };
    const id = window.setInterval(tick, HISTORY_VERSION_TICK_MS);
    return () => clearInterval(id);
  }, [
    cloudMode,
    cloudHydrated,
    cloudDocumentId,
    user?.id,
    recordHistoryCheckpointIfDue,
  ]);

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
    const comments = resolveCommentsForPersist(
      editorRef.current?.getComments(),
      currentCommentsRef.current,
      commentAuthorRef.current,
    );
    currentCommentsRef.current = comments;
    const body = (snapshotDocumentBodyJson(
      editorRef.current?.getDocument() ?? null,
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

  const persistCloudWorkspace = useCallback(async () => {
    if (!cloudDocumentId || !user?.id) return;
    const activeId = activeIdRef.current;

    // Merge with server. Form-copilot sync writes per-tab bodies remotely —
    // stale in-memory tab content must NOT win (that re-contaminated
    // Application with Profile after every Live save).
    let remoteBodies: Record<string, Json | null> = {};
    let remoteTabs: DocTab[] | null = null;
    try {
      const { data } = await supabase
        .from("documents")
        .select("workspace_json")
        .eq("id", cloudDocumentId)
        .eq("owner_id", user.id)
        .maybeSingle();
      const remote = parseCloudWorkspace(
        (data?.workspace_json ?? null) as Json | null,
      );
      if (remote?.tabBodies) remoteBodies = remote.tabBodies;
      if (remote?.tabs?.length) remoteTabs = remote.tabs;
    } catch {
      /* fall through with local only */
    }

    const tabs = mergeTabSourceUrls(
      remoteTabs?.length ? remoteTabs : tabsRef.current,
      tabsRef.current,
    );
    tabsRef.current = tabs;
    setTabs(tabs);

    /** @type {Record<string, Json | null>} */
    const merged: Record<string, Json | null> = { ...remoteBodies };
    for (const t of tabs) {
      const local = tabBodyJsonsRef.current[t.id];
      const remote = remoteBodies[t.id];
      if (t.id === activeId) {
        // Active tab: always prefer local when we have content. Clearing
        // bodyDirty after doc_body sync used to let a stale remote workspace
        // tab win here — extension popup then never saw doc-editor edits.
        if (bodyJsonHasEditorContent(local ?? null)) {
          merged[t.id] = local ?? null;
        } else if (bodyJsonHasEditorContent(remote ?? null)) {
          merged[t.id] = remote ?? null;
        } else {
          merged[t.id] = local ?? remote ?? null;
        }
        continue;
      }
      // Inactive tabs: remote (extension sync) wins over stale local.
      if (bodyJsonHasEditorContent(remote ?? null)) merged[t.id] = remote ?? null;
      else if (bodyJsonHasEditorContent(local ?? null)) merged[t.id] = local ?? null;
      else merged[t.id] = remote ?? local ?? null;
    }

    const workspace = buildCloudWorkspacePayload(tabs, activeId, merged);
    tabBodyJsonsRef.current = merged;
    setTabBodyJsons(merged);
    const { error } = await supabase
      .from("documents")
      .update({ workspace_json: workspace as unknown as Json })
      .eq("id", cloudDocumentId)
      .eq("owner_id", user.id);
    if (error) console.warn("workspace_json:", error.message);
  }, [cloudDocumentId, user]);

  const scheduleCloudWorkspaceSave = useCallback(() => {
    if (!cloudDocumentId || !user?.id) return;
    if (cloudWorkspaceSaveTimerRef.current)
      clearTimeout(cloudWorkspaceSaveTimerRef.current);
    cloudWorkspaceSaveTimerRef.current = setTimeout(() => {
      cloudWorkspaceSaveTimerRef.current = null;
      void persistCloudWorkspace();
    }, 500);
  }, [cloudDocumentId, user?.id, persistCloudWorkspace]);

  // Extension already knows which form each section came from. Ask once so
  // the link is there before the next form sync writes it into the document.
  useEffect(() => {
    if (!cloudDocumentId || !cloudHydrated) return;
    let cancelled = false;
    void requestFormSourcePages(cloudDocumentId).then((pages) => {
      if (cancelled || pages.length === 0) return;
      const merged = mergeTabSourceUrls(
        tabsRef.current,
        pages.map((page) => ({
          id: page.tabId,
          label: page.label,
          sourceUrl: page.url,
        })),
      );
      const changed = merged.some(
        (tab, i) => tab.sourceUrl !== tabsRef.current[i]?.sourceUrl,
      );
      if (!changed) return;
      tabsRef.current = merged;
      setTabs(merged);
      scheduleCloudWorkspaceSave();
    });
    return () => {
      cancelled = true;
    };
  }, [cloudDocumentId, cloudHydrated, scheduleCloudWorkspaceSave]);

  // Write "Form pulled from: {form}" as the first line of the open section,
  // once we know which page that section came from.
  useEffect(() => {
    if (!cloudHydrated || trashedAt) return;
    const tab = tabs.find((item) => item.id === activeId);
    const url = tab?.sourceUrl;
    if (!url) return;
    const display = formSourceDisplay(tab.label, url);
    let cancelled = false;
    let attempt = 0;
    const tryInsert = () => {
      if (cancelled) return;
      const view = editorRef.current?.getEditorRef()?.getView();
      if (!view) {
        if (attempt < 10) {
          attempt += 1;
          window.setTimeout(tryInsert, 200);
        }
        return;
      }
      const docText = view.state.doc.textContent ?? "";
      if (!docText.trim() && attempt < 10) {
        attempt += 1;
        window.setTimeout(tryInsert, 200);
        return;
      }
      const existing = (view.state.doc.firstChild?.textContent ?? "")
        .trim()
        .toLowerCase();
      if (existing.startsWith(FORM_PULLED_FROM_PREFIX.toLowerCase())) return;
      const schema = view.state.schema;
      const paragraph = schema.nodes.paragraph;
      const hyperlink = schema.marks.hyperlink;
      if (!paragraph || !hyperlink) return;
      const bold = schema.marks.bold;
      const prefix = schema.text(
        `${FORM_PULLED_FROM_PREFIX} `,
        bold ? [bold.create()] : undefined,
      );
      const link = schema.text(display, [
        hyperlink.create({ href: url, tooltip: url }),
      ]);
      try {
        view.dispatch(
          view.state.tr.insert(0, paragraph.create(null, [prefix, link])),
        );
      } catch {
        /* editor not ready to take a paragraph yet */
      }
    };
    tryInsert();
    return () => {
      cancelled = true;
    };
  }, [activeId, cloudEditorMountKey, cloudHydrated, tabs, trashedAt]);

  const runDocumentBodySync = useCallback(async () => {
    if (!cloudDocumentId || !user?.id) return;
    const ref = editorRef.current;
    if (!ref) return;
    /** Do not require a ProseMirror view — `getDocument()` is enough (matches checkpoint / AI report DB writes). */
    const comments = resolveCommentsForPersist(
      ref.getComments(),
      currentCommentsRef.current,
      commentAuthorRef.current,
    );
    currentCommentsRef.current = comments;
    const body = bodyJsonWithComments(
      (snapshotDocumentBodyJson(ref.getDocument() ?? null) ??
        null) as Json | null,
      comments,
    );
    if (!body || !bodyJsonHasEditorContent(body)) return;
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
        return;
      }
      const r = asRevision(rev);
      if (r != null) serverBodyRevRef.current = r;
      bodyDirtyRef.current = false;
      // Extension reads workspace.tabBodies — flush it with this body now, not
      // on a later debounce that could lose the race to a stale remote snapshot.
      if (cloudWorkspaceSaveTimerRef.current) {
        clearTimeout(cloudWorkspaceSaveTimerRef.current);
        cloudWorkspaceSaveTimerRef.current = null;
      }
      await persistCloudWorkspace();
      if (r != null) {
        try {
          sameOriginDocChannelRef.current?.postMessage({
            t: "body_sync",
            tr: r,
            body,
            tabId: activeIdRef.current,
            src: editorSessionId,
          });
        } catch {
          /* ignore */
        }
      }
    } finally {
      syncBodyInFlightRef.current = false;
    }
  }, [cloudDocumentId, user?.id, editorSessionId, persistCloudWorkspace]);

  const loadSyncedBodyDocument = useCallback(
    (doc: Document, textRevision: number, storageRevision?: number | null) => {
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
      const immediateDoc = cloneDocumentForSeed(doc);
      const seedDoc = cloneDocumentForSeed(doc);
      const seededComments = (doc.package.document.comments ??
        []) as Comment[];
      currentCommentsRef.current = seededComments;
      setCloudComments(seededComments);

      // Drive the editor like the report: row JSON -> React state -> rendered editor.
      // The imperative load gives an immediate update; the key bump guarantees the
      // visible editor is remounted with the latest `document` prop if PM misses it.
      editorRef.current?.loadDocument(immediateDoc);
      setCloudSeedDocument(seedDoc);
      setCloudEditorMountKey((k) => k + 1);

      const body = bodyJsonWithComments(
        (snapshotDocumentBodyJson(doc) ?? null) as Json | null,
        (doc.package.document.comments ?? []) as Comment[],
      );
      if (body) {
        tabBodyJsonsRef.current = {
          ...tabBodyJsonsRef.current,
          [tid]: body as Json,
        };
        setTabBodyJsons(tabBodyJsonsRef.current);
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

  const applyRemoteBodyIfSteady = useCallback(
    async (
      hintRev: number | null,
      embeddedJson: Json | null | undefined,
      opts?: { tabId?: string | null },
    ) => {
      if (!cloudDocumentId || !user?.id) return;

      // Multi-tab form docs: bare doc_body is whichever page last synced —
      // never dump it into the open section (Yard Signs ← Volunteer bio).
      if (isMultiTabWorkspace(null, tabsRef.current.length)) {
        if (hintRev != null && hintRev > serverBodyRevRef.current) {
          serverBodyRevRef.current = hintRev;
        }
        return;
      }
      if (
        typeof opts?.tabId === "string" &&
        opts.tabId &&
        opts.tabId !== activeIdRef.current
      ) {
        return;
      }

      let tr = hintRev;
      let json = embeddedJson;

      if (tr == null || json === undefined) {
        const { data, error } = await supabase
          .from("documents")
          .select("doc_body_json, text_sync_revision")
          .eq("id", cloudDocumentId)
          .eq("owner_id", user.id)
          .maybeSingle();
        if (error || !data) return;
        tr = asRevision(data.text_sync_revision);
        if (tr == null) return;
        json = (data.doc_body_json ?? null) as Json | null;
      }

      if (tr == null || !Number.isFinite(tr) || tr <= serverBodyRevRef.current)
        return;

      const localBody = localEditorBodyJson(editorRef.current);
      if (shouldRejectRemoteBody(json as Json, localBody, bodyDirtyRef.current))
        return;

      const doc = documentFromSyncedBodyJson(json as Json);
      if (!doc) return;
      loadSyncedBodyDocument(doc, tr);
    },
    [cloudDocumentId, user, loadSyncedBodyDocument],
  );

  const applyDocumentRowSnapshot = useCallback(
    (row: {
      storage_revision?: unknown;
      text_sync_revision?: unknown;
      doc_body_json?: unknown;
      workspace_json?: unknown;
    }) => {
      const sr = asRevision(row.storage_revision);
      const tr = asRevision(row.text_sync_revision);
      if (tr == null || tr <= serverBodyRevRef.current) return false;

      const workspace = parseCloudWorkspace(
        (row.workspace_json ?? null) as Json | null,
      );
      const tid = activeIdRef.current;
      const multiTab = isMultiTabWorkspace(workspace, tabsRef.current.length);

      // Multi-tab: only apply per-tab bodies from workspace_json. Never dump
      // doc_body_json into the open tab (that copied Profile → Application).
      if (multiTab) {
        if (!workspace) {
          return false;
        }
        const formSyncedThisTab = workspace.lastFormSyncTabId === tid;
        const nextBodies = { ...tabBodyJsonsRef.current };
        for (const t of workspace.tabs) {
          const remoteBody = workspace.tabBodies[t.id];
          if (remoteBody == null) continue;
          // Keep local mid-edit on the open tab unless form-copilot just
          // rewrote this exact tab.
          if (t.id === tid && bodyDirtyRef.current && !formSyncedThisTab) {
            continue;
          }
          if (t.id === tid && !formSyncedThisTab) {
            // Revision bumps from doc_body / checkpoints must not reload the
            // open section from a stale sibling workspace snapshot.
            continue;
          }
          nextBodies[t.id] = remoteBody;
        }
        tabBodyJsonsRef.current = nextBodies;
        setTabBodyJsons(nextBodies);
        const mergedTabs = mergeTabSourceUrls(workspace.tabs, tabsRef.current);
        tabsRef.current = mergedTabs;
        setTabs(mergedTabs);

        const activeRemote = workspace.tabBodies[tid] ?? null;
        // Only Live-replace the open editor when form-copilot synced THIS tab.
        // (!bodyDirty + any revision bump) was replacing Yard Signs with the
        // last essay parked in another tab's body / stale workspace.
        if (formSyncedThisTab && activeRemote) {
          const localBody = localEditorBodyJson(editorRef.current);
          if (!shouldRejectRemoteBody(activeRemote, localBody, false)) {
            const doc = documentFromSyncedBodyJson(activeRemote);
            if (doc) {
              loadSyncedBodyDocument(doc, tr, sr);
              return true;
            }
          }
        }
        serverBodyRevRef.current = tr;
        if (sr != null && sr > storageRevisionRef.current) {
          storageRevisionRef.current = sr;
        }
        return true;
      }

      const remote = (row.doc_body_json ?? null) as Json;
      const localBody = localEditorBodyJson(editorRef.current);
      if (shouldRejectRemoteBody(remote, localBody, bodyDirtyRef.current))
        return false;

      const doc = documentFromSyncedBodyJson(remote);
      if (!doc) return false;
      loadSyncedBodyDocument(doc, tr, sr);
      return true;
    },
    [loadSyncedBodyDocument],
  );

  const schedulePlaintextSync = useCallback(() => {
    if (!cloudDocumentId || !user?.id) return;
    if (plaintextTimerRef.current) clearTimeout(plaintextTimerRef.current);
    plaintextTimerRef.current = setTimeout(() => {
      plaintextTimerRef.current = null;
      void runDocumentBodySync();
    }, 280);
  }, [cloudDocumentId, user?.id, runDocumentBodySync]);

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
      const body = localEditorBodyJson(editorRef.current);
      if (!bodyJsonHasEditorContent(body)) return;
      void runDocumentBodySync();
    }, 800);
    return () => clearTimeout(id);
  }, [
    cloudHydrated,
    cloudMode,
    cloudDocumentId,
    user?.id,
    runDocumentBodySync,
  ]);

  const applyRemoteStorageBuffer = useCallback(async () => {
    if (!cloudDocumentId || !user?.id) return;
    if (remoteApplyInFlightRef.current) return;
    remoteApplyInFlightRef.current = true;
    try {
      const path = `${user.id}/${cloudDocumentId}.docx`;
      const { data: blob, error } = await supabase.storage
        .from("documents")
        .download(path);
      if (error || !blob) return;
      const ab = await blob.arrayBuffer();
      await writeCloudDraft(user.id, cloudDocumentId, ab, {
        storageRevision: storageRevisionRef.current,
      }).catch(() => {});
      const ref = editorRef.current;
      if (ref) {
        setCloudSeedDocument(null);
        ignoreEditorChangeRef.current = true;
        await ref.loadDocumentBuffer(ab);
        setCloudEditorMountKey((k) => k + 1);
        bodyDirtyRef.current = false;
      }
    } finally {
      remoteApplyInFlightRef.current = false;
    }
  }, [cloudDocumentId, user?.id]);

  const resyncEditorIfServerAhead = useCallback(async () => {
    if (!cloudDocumentId || !user?.id) return;
    const { data, error } = await supabase
      .from("documents")
      .select(
        "storage_revision, text_sync_revision, doc_body_json, workspace_json",
      )
      .eq("id", cloudDocumentId)
      .eq("owner_id", user.id)
      .maybeSingle();
    if (error || !data) return;
    if (applyDocumentRowSnapshot(data)) return;

    const sr = asRevision(data.storage_revision);
    const tr = asRevision(data.text_sync_revision);
    const bodyJson = (data.doc_body_json ?? null) as Json | null;
    const workspace = parseCloudWorkspace(
      (data.workspace_json ?? null) as Json | null,
    );
    const multiTab =
      (workspace?.tabs?.length ?? tabsRef.current.length) > 1;

    // Multi-tab form docs: never apply bare doc_body_json (last synced page)
    // onto whatever section is open.
    if (multiTab) {
      if (tr != null && tr > serverBodyRevRef.current) {
        serverBodyRevRef.current = tr;
      }
      if (sr != null && sr > storageRevisionRef.current) {
        storageRevisionRef.current = sr;
      }
      return;
    }

    if (sr != null && sr > storageRevisionRef.current) {
      if (bodyDirtyRef.current) return;
      const localBody = localEditorBodyJson(editorRef.current);
      if (bodyJsonHasEditorContent(localBody)) {
        storageRevisionRef.current = sr;
        if (tr != null) serverBodyRevRef.current = tr;
        return;
      }
      storageRevisionRef.current = sr;
      await applyRemoteStorageBuffer();
      if (tr != null) serverBodyRevRef.current = tr;
      return;
    }

    if (tr != null && tr > serverBodyRevRef.current) {
      await applyRemoteBodyIfSteady(tr, bodyJson ?? undefined);
    }
  }, [
    cloudDocumentId,
    user,
    applyRemoteStorageBuffer,
    applyRemoteBodyIfSteady,
    applyDocumentRowSnapshot,
  ]);

  const scheduleResyncFromDb = useCallback(() => {
    if (dbResyncDebounceRef.current) clearTimeout(dbResyncDebounceRef.current);
    dbResyncDebounceRef.current = setTimeout(() => {
      dbResyncDebounceRef.current = null;
      void resyncEditorIfServerAhead();
    }, 16);
  }, [resyncEditorIfServerAhead]);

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
        tabId?: string;
      } | null;
      if (!data || data.src === editorSessionId) return;
      if (data.t === "body_sync") {
        // Multi-tab: ignore bare body broadcasts (wrong section would replace).
        if (tabsRef.current.length > 1) return;
        void applyRemoteBodyIfSteady(asRevision(data.tr), data.body ?? null, {
          tabId: data.tabId ?? null,
        });
        return;
      }
      if (data.t !== "checkpoint") return;
      void scheduleResyncFromDb();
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
    applyRemoteBodyIfSteady,
    scheduleResyncFromDb,
  ]);

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
      if (plaintextTimerRef.current) clearTimeout(plaintextTimerRef.current);
      if (historySignificantTimerRef.current)
        clearTimeout(historySignificantTimerRef.current);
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

  /* eslint-disable react-hooks/set-state-in-effect -- cloud gate must reset when document id / auth changes */
  useEffect(() => {
    if (!cloudDocumentId) {
      setCloudHydrated(true);
      return;
    }
    if (!user?.id) return;

    setCloudHydrated(false);
    setTrashedAt(null);
    setTabBuffers({});
    setTabBodyJsons({});
    setCloudSeedDocument(null);

    let cancelled = false;
    void (async () => {
      try {
        const { data: row, error } = await supabase
          .from("documents")
          .select(
            "id,title,owner_id,updated_at,deleted_at,storage_revision,text_sync_revision,doc_body_json,workspace_json,revision_head,revision_checkpoint",
          )
          .eq("id", cloudDocumentId)
          .maybeSingle();

        if (cancelled) return;
        const deletedAt = (row as { deleted_at?: string | null }).deleted_at;
        if (error || !row || row.owner_id !== user.id) {
          navigate("/dashboard", { replace: true });
          return;
        }
        if (deletedAt) {
          setTrashedAt(deletedAt);
        } else {
          setTrashedAt(null);
        }
        storageRevisionRef.current = asRevision(row.storage_revision) ?? 0;
        serverBodyRevRef.current =
          asRevision(
            (row as { text_sync_revision?: unknown }).text_sync_revision,
          ) ?? 0;
        bodyDirtyRef.current = false;
        const loadedTitle = (row.title ?? "").trim();
        setDocumentTitle(
          loadedTitle ? normalizeStoredTitle(loadedTitle) : UNTITLED_DOCUMENT,
        );
        titleUserEditedRef.current =
          Boolean(loadedTitle) && !isUntitledDocument(loadedTitle);
        autoTitleDoneRef.current = titleUserEditedRef.current;
        revisionHeadRef.current =
          asRevision((row as { revision_head?: unknown }).revision_head) ?? 0;
        revisionCheckpointRef.current =
          asRevision(
            (row as { revision_checkpoint?: unknown }).revision_checkpoint,
          ) ?? 0;

        const serverRev = asRevision(row.storage_revision) ?? 0;

        let draft: Awaited<ReturnType<typeof readCloudDraft>> = null;
        try {
          draft = await readCloudDraft(user.id, cloudDocumentId);
        } catch (e) {
          console.warn("readCloudDraft:", e);
        }

        const path = `${user.id}/${cloudDocumentId}.docx`;
        const { data: blob, error: dlErr } = await supabase.storage
          .from("documents")
          .download(path);

        if (cancelled) return;

        let storageBuf: ArrayBuffer | null = null;
        if (!dlErr && blob) storageBuf = await blob.arrayBuffer();

        const workspace = parseCloudWorkspace(
          (row as { workspace_json?: Json | null }).workspace_json ?? null,
        );
        // Honor ?tab= from form-copilot "Open doc" after cloud hydrate
        // (the mount-only effect runs before tabs exist).
        const wantTab = new URLSearchParams(window.location.search).get("tab");
        if (workspace) {
          const resolvedActive =
            wantTab && workspace.tabs.some((t) => t.id === wantTab)
              ? wantTab
              : workspace.activeId;
          tabsRef.current = workspace.tabs;
          activeIdRef.current = resolvedActive;
          tabBodyJsonsRef.current = workspace.tabBodies;
          setTabs(workspace.tabs);
          setActiveId(resolvedActive);
          setTabBodyJsons(workspace.tabBodies);
        }

        const tid = activeIdRef.current;
        const tabCount = workspace?.tabs?.length ?? 0;
        // Multi-tab: never fall back to doc_body_json — that is only the
        // last-synced tab and would replace every other form section.
        const bodyJson =
          tabCount > 1
            ? ((workspace?.tabBodies?.[tid] ?? null) as Json | null)
            : pickSubstantiveBodyJson(
                workspace?.tabBodies?.[tid],
                (row as { doc_body_json: Json | null }).doc_body_json,
              );
        const jsonDoc = documentFromSyncedBodyJson(bodyJson);

        /** Prefer DB JSON (matches AI report); else Storage `.docx`; else IDB draft. */
        if (jsonDoc) {
          const seededComments = (jsonDoc.package.document.comments ??
            []) as Comment[];
          currentCommentsRef.current = seededComments;
          setCloudComments(seededComments);
          tabBodyJsonsRef.current = {
            ...tabBodyJsonsRef.current,
            [tid]: bodyJson,
          };
          setTabBodyJsons(tabBodyJsonsRef.current);
          setTabBuffers((prev) => {
            if (prev[tid] === undefined) return prev;
            const next = { ...prev };
            delete next[tid];
            return next;
          });
          setCloudSeedDocument(jsonDoc);
          lastHistoryCheckpointBodyRef.current = bodyJson as Json;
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
    if (!focusTitleOnMount || !cloudHydrated) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("focusTitle");
        return next;
      },
      { replace: true },
    );
  }, [focusTitleOnMount, cloudHydrated, setSearchParams]);

  useEffect(() => {
    if (!cloudDocumentId || !user?.id || !cloudHydrated || trashedAt) return;
    const t = window.setTimeout(() => {
      void (async () => {
        const { error } = await supabase
          .from("documents")
          .update({ title: documentTitle })
          .eq("id", cloudDocumentId)
          .eq("owner_id", user.id);
        if (error) {
          console.warn("save title:", error.message);
          setCheckpointError(error.message);
          setSaveStatus("error");
        } else {
          setCheckpointError(null);
          setSaveStatus("saved");
        }
      })();
    }, 700);
    return () => clearTimeout(t);
  }, [documentTitle, cloudDocumentId, user, cloudHydrated, trashedAt]);

  useEffect(() => {
    const flushForExtension = () => {
      if (!cloudMode || trashedAtRef.current) return;
      rememberActiveTabBodyJson();
      if (plaintextTimerRef.current) {
        clearTimeout(plaintextTimerRef.current);
        plaintextTimerRef.current = null;
      }
      void runDocumentBodySync();
      void persistLocalDraft();
      void runCloudCheckpoint({ recordHistory: "force" });
    };
    const onHidden = () => {
      if (document.visibilityState !== "hidden") return;
      flushTelemetryPending();
      flushForExtension();
    };
    const onPageHide = () => {
      flushTelemetryPending();
      flushForExtension();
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
    runDocumentBodySync,
    rememberActiveTabBodyJson,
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
          if (row && applyDocumentRowSnapshot(row)) return;
          void scheduleResyncFromDb();
        },
      )
      .on("broadcast", { event: "storage_checkpoint" }, () => {
        void scheduleResyncFromDb();
      })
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
          presenceInterval = globalThis.setInterval(() => {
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
      if (dbResyncDebounceRef.current) {
        clearTimeout(dbResyncDebounceRef.current);
        dbResyncDebounceRef.current = null;
      }
      broadcastChannelRef.current = null;
      void supabase.removeChannel(ch);
    };
  }, [
    cloudMode,
    cloudHydrated,
    cloudDocumentId,
    user?.id,
    scheduleResyncFromDb,
    applyDocumentRowSnapshot,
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
    if (!paraId) {
      setOutlineActiveParaId(null);
      return;
    }
    const heading = items.some((item) => item.paraId === paraId)
      ? paraId
      : headingParaIdForBlock(textBlocksFromEditor(ref), paraId);
    setOutlineActiveParaId(
      heading && items.some((item) => item.paraId === heading) ? heading : null,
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
    setOutlineActiveParaId(paraId);
    const editor = editorRef.current;
    const paged = editor?.getEditorRef();
    const blocks = textBlocksFromEditor(editor);
    const range = sectionTextRange(blocks, paraId);
    if (!paged || !range) {
      editor?.scrollToParaId(paraId);
      editor?.focus();
      return;
    }
    const apply = () => {
      editorRef.current?.getEditorRef()?.setSelection(range.from, range.to);
      editorRef.current?.getEditorRef()?.focus();
    };
    apply();
    editor?.scrollToPosition(range.from);
    requestAnimationFrame(apply);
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
      if (cloudMode && trashedAtRef.current) {
        scheduleOutlineRefresh(doc);
        return;
      }
      if (cloudMode) bodyDirtyRef.current = true;
      scheduleOutlineRefresh(doc);
      if (cloudMode) {
        // fromProseDoc keeps stale baseDocument.comments; always re-merge the
        // live React threads so edits don't wipe cards while leaving highlights.
        const comments = resolveCommentsForPersist(
          editorRef.current?.getComments(),
          currentCommentsRef.current,
          commentAuthorRef.current,
        );
        currentCommentsRef.current = comments;
        const body = bodyJsonWithComments(
          snapshotDocumentBodyJson(doc) as Json | null,
          comments,
        );
        if (body) {
          tabBodyJsonsRef.current = {
            ...tabBodyJsonsRef.current,
            [activeIdRef.current]: body,
          };
          setTabBodyJsons(tabBodyJsonsRef.current);
        }
        scheduleCloudWorkspaceSave();
        schedulePlaintextSync();
        scheduleHistoryCheckpointCheck();
      }
      scheduleCloudCheckpoint();
      scheduleAutoTitle(doc);
    },
    [
      scheduleOutlineRefresh,
      scheduleCloudCheckpoint,
      schedulePlaintextSync,
      scheduleCloudWorkspaceSave,
      scheduleHistoryCheckpointCheck,
      scheduleAutoTitle,
      cloudMode,
    ],
  );

  const handleCommentsChange = useCallback(
    (comments: Comment[]) => {
      currentCommentsRef.current = comments;
      setCloudComments(comments);
      const body = bodyJsonWithComments(
        (snapshotDocumentBodyJson(
          editorRef.current?.getDocument() ?? null,
        ) ?? null) as Json | null,
        comments,
      );
      if (body) {
        tabBodyJsonsRef.current = {
          ...tabBodyJsonsRef.current,
          [activeIdRef.current]: body,
        };
        setTabBodyJsons(tabBodyJsonsRef.current);
      }
      if (!cloudMode) return;
      scheduleCloudCheckpoint();
      scheduleCloudWorkspaceSave();
      schedulePlaintextSync();
    },
    [
      cloudMode,
      scheduleCloudCheckpoint,
      scheduleCloudWorkspaceSave,
      schedulePlaintextSync,
    ],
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
    setDocumentTitle(UNTITLED_DOCUMENT);
    setTabBuffers({});
    setOutlineItems([]);
    setOutlineActiveParaId(null);
    setActiveId(id);
  }, [cancelOutlineRefresh, cloudMode]);

  const addTab = useCallback(async () => {
    if (cloudMode) rememberActiveTabBodyJson();
    else await flushActiveTab();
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
      currentCommentsRef.current = [];
      setCloudComments([]);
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
    scheduleCloudWorkspaceSave,
  ]);

  const selectTab = useCallback(
    async (id: string) => {
      if (id === activeIdRef.current) return;
      if (cloudMode) rememberActiveTabBodyJson();
      else await flushActiveTab();
      cancelOutlineRefresh();
      snapshotOutlineForLeavingTab(activeIdRef.current);
      setOutlineActiveParaId(null);
      activeIdRef.current = id;
      setActiveId(id);
      setOutlineItems([...(outlineCacheRef.current[id] ?? [])]);
      if (cloudMode) {
        const doc = documentFromSyncedBodyJson(
          tabBodyJsonsRef.current[id] ?? null,
        );
        const seededComments = (doc?.package.document.comments ??
          []) as Comment[];
        currentCommentsRef.current = seededComments;
        setCloudComments(seededComments);
        setTabBuffers((prev) => {
          if (prev[id] === undefined) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setCloudSeedDocument(doc ?? createEmptyDocument());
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
      scheduleCloudWorkspaceSave,
    ],
  );

  const closeTab = useCallback(
    async (id: string) => {
      if (tabsRef.current.length <= 1) return;
      cancelOutlineRefresh();
      const wasActive = id === activeIdRef.current;
      if (wasActive) {
        if (cloudMode) rememberActiveTabBodyJson();
        else await flushActiveTab();
        snapshotOutlineForLeavingTab(id);
      }
      delete outlineCacheRef.current[id];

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
          const doc = documentFromSyncedBodyJson(
            tabBodyJsonsRef.current[fallbackId] ?? null,
          );
          const seededComments = (doc?.package.document.comments ??
            []) as Comment[];
          currentCommentsRef.current = seededComments;
          setCloudComments(seededComments);
          setTabBuffers((prev) => {
            if (prev[fallbackId] === undefined) return prev;
            const next = { ...prev };
            delete next[fallbackId];
            return next;
          });
          setCloudSeedDocument(doc ?? createEmptyDocument());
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

  const restoreRevisionCheckpoint = useCallback(
    async (row: RevisionCheckpointRow) => {
      if (!cloudDocumentId) return;
      const { body, error } = await loadRevisionCheckpointBody(
        cloudDocumentId,
        row.revision,
        row.storage_path,
      );
      if (error || !body || !bodyJsonHasEditorContent(body)) return;
      const doc = documentFromSyncedBodyJson(body);
      if (!doc) return;
      loadSyncedBodyDocument(
        doc,
        serverBodyRevRef.current,
        storageRevisionRef.current,
      );
      revisionHeadRef.current = row.revision;
      revisionCheckpointRef.current = row.revision;
      lastHistoryCheckpointBodyRef.current = body;
      bodyDirtyRef.current = true;
      setAppModal(null);
      scheduleCloudCheckpoint();
    },
    [
      cloudDocumentId,
      loadSyncedBodyDocument,
      scheduleCloudCheckpoint,
    ],
  );

  const showVersionHistory = useCallback(() => {
    if (!cloudDocumentId) return;
    setAppModal({
      title: "Version history",
      wide: true,
      body: (
        <DocumentVersionHistory
          documentId={cloudDocumentId}
          getLiveBody={() => {
            const ref = editorRef.current;
            if (!ref) return null;
            const comments = resolveCommentsForPersist(
              ref.getComments(),
              currentCommentsRef.current,
              commentAuthorRef.current,
            );
            return bodyJsonWithComments(
              (snapshotDocumentBodyJson(ref.getDocument() ?? null) ??
                null) as Json | null,
              comments,
            );
          }}
          onRestore={(row) => {
            void restoreRevisionCheckpoint(row);
          }}
        />
      ),
      confirmLabel: "Close",
    });
  }, [cloudDocumentId, restoreRevisionCheckpoint]);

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
            <kbd>⌘/Ctrl</kbd> + <kbd>⇧</kbd> + <kbd>C</kbd> Word count (selection
            only when text is highlighted)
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
          <div className="docx-editor-body">
            <div className="docx-editor-column">
              {trashedAt && cloudDocumentId ? (
                <DocumentTrashedBanner
                  deletedAt={trashedAt}
                  restoring={restoringTrash}
                  onRestore={() => {
                    void (async () => {
                      setRestoringTrash(true);
                      const { ok } = await restoreDocument(cloudDocumentId);
                      setRestoringTrash(false);
                      if (ok) {
                        setTrashedAt(null);
                        navigate(`/document/${cloudDocumentId}`, {
                          replace: true,
                        });
                      }
                    })();
                  }}
                />
              ) : null}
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
                  author={commentAuthorName}
                  renderTitleBarRight={() => (
                    <DocumentEditorChrome
                      saveLabel={cloudMode ? saveStatusLabel : ""}
                      showHistory={Boolean(
                        cloudMode && cloudDocumentId && !trashedAt,
                      )}
                      onHistory={showVersionHistory}
                      showAgent={Boolean(
                        user &&
                          cloudDocumentId &&
                          !trashedAt &&
                          (canUseAiAgent || canUseAiAutofill) &&
                          !aiAgentAccessLoading &&
                          !aiAutofillAccessLoading,
                      )}
                      agentOpen={agentPanelOpen}
                      onAgent={() => setAgentPanelOpen(!agentPanelOpen)}
                      reportTo={
                        cloudDocumentId &&
                        !aiReportAccessLoading &&
                        canViewAiReport
                          ? `/document/${cloudDocumentId}/report`
                          : null
                      }
                      showShare={Boolean(
                        user && cloudDocumentId && !trashedAt,
                      )}
                      onShare={() => setShareOpen(true)}
                      profileName={commentAuthorName}
                      profileEmail={profile?.email ?? user?.email ?? null}
                      onSignOut={() => void signOut()}
                    />
                  )}
                  renderLogo={() => (
                    <Link
                      to="/dashboard"
                      className="docx-title-logo-link"
                      aria-label="Padder documents"
                      title="Padder"
                    >
                      <img src="/logo.png" alt="" aria-hidden />
                    </Link>
                  )}
                  documentName={documentTitle}
                  onDocumentNameChange={handleDocumentNameChange}
                  onDocumentNameFocus={handleDocumentNameFocus}
                  documentNameEditable={!trashedAt}
                  readOnly={Boolean(trashedAt)}
                  onDocumentNameEnter={() => editorRef.current?.focus()}
                  autoFocusDocumentName={
                    focusTitleOnMount && cloudHydrated && !trashedAt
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
                  comments={cloudComments}
                  onCommentsChange={handleCommentsChange}
                  onSaveAsPdf={handleExportPdf}
                  onDocumentBufferLoaded={handleDocumentBufferLoaded}
                  externalPlugins={docxExternalPlugins}
                  agentPanel={
                    user &&
                    cloudDocumentId &&
                    !trashedAt &&
                    (canUseAiAgent || canUseAiAutofill) &&
                    !aiAgentAccessLoading &&
                    !aiAutofillAccessLoading
                      ? {
                          open: agentPanelOpen,
                          onOpenChange: setAgentPanelOpen,
                          showToolbarButton: false,
                          title: "Assistant",
                          defaultWidth: 380,
                          minWidth: 300,
                          maxWidth: 520,
                          render: () => (
                            <div className="docx-side-panel-stack">
                              {canUseAiAutofill ? (
                                <AutofillContextPanel
                                  documentId={cloudDocumentId}
                                  userId={user.id}
                                  documentTitle={documentTitle}
                                  editorRef={editorRef}
                                  onAutofillQuotaChange={setAutofillQuota}
                                />
                              ) : null}
                              {canUseAiAgent ? (
                                <GeneralPurposeAgentPanel
                                  editorRef={editorRef}
                                  documentId={cloudDocumentId}
                                  userId={user.id}
                                  workspaceTabId={activeId}
                                  agentQuota={agentQuota}
                                  autofillQuota={autofillQuota}
                                  showAutofillUsage={canUseAiAutofill}
                                  withoutTools={aiLimitedMode}
                                  attachments={agentAttachments}
                                  onAttachmentsChange={setAgentAttachments}
                                  onAgentQuotaChange={setAgentQuota}
                                  onQuotaExceeded={() => setQuotaModalFeature("agent")}
                                />
                              ) : null}
                            </div>
                          ),
                        }
                      : undefined
                  }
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
                        showAddTab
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
            className={`docs-app-modal${appModal.wide ? " docs-app-modal--wide" : ""}`}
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
      <SelectionAddToAgent
        editorRef={editorRef}
        enabled={Boolean(!trashedAt)}
        agentEnabled={Boolean(canUseAiAgent && !trashedAt)}
        onAdd={handleAddSelectionToAgent}
      />
      {user && cloudDocumentId ? (
        <DocumentShareDialog
          documentId={cloudDocumentId}
          currentUserId={user.id}
          open={shareOpen}
          onClose={() => setShareOpen(false)}
        />
      ) : null}
      <AiQuotaExhaustedModal
        open={quotaModalFeature !== null}
        feature={quotaModalFeature ?? "agent"}
        onContinueWithoutTools={enableAiLimitedMode}
        onClose={() => setQuotaModalFeature(null)}
      />
    </div>
  );
}
