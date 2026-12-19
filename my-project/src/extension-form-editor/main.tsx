import {
  Component,
  StrictMode,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { EditorContent, useEditor } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Underline from "@tiptap/extension-underline";
import {
  addsOnlyLineBreaks,
  applyFormCommentsToHtml,
  htmlToPlainText,
  normalizeFormEditorHtml,
  plainTextToHtml,
  sanitizeFormReplies,
  type FormCommentReply,
  type FormCommentThread,
} from "../lib/formDocBody";
import { DocComment } from "../extensions/docComment";
import { FormAutofillExtension } from "./tiptapAutofillExtension";
import {
  FormDeletion,
  FormInsertion,
  FormParagraph,
  FormParaIdExtension,
} from "./formTrackedChanges";
import {
  acceptAllFormChanges,
  acceptChangeByRevision,
  countPendingChanges,
  focusPendingChange,
  listPendingChanges,
  plainTextAcceptingChanges,
  rejectChangeByRevision,
} from "./formAgentTools";
import {
  canUseAiAgent,
  canUseAiAutofill,
  type FeaturePermissions,
} from "../lib/featurePermissions";
import {
  FormSelectionToolbar,
  type CommentThread,
} from "./FormSelectionToolbar";
import { FormCommentComposer } from "./FormCommentComposer";
import { FormCommentsSidebar } from "./FormCommentsSidebar";
import {
  profileFactsForAgent,
  type ApplicantProfile,
} from "./applicantProfile";
import "./form-editor.css";

const FormAgentSidebarLazy = lazy(async () => {
  const m = await import("./FormAgentSidebar");
  return { default: m.FormAgentSidebar };
});

function postToParent(msg: Record<string, unknown>) {
  window.parent.postMessage(msg, "*");
}

class FormShellErrorBoundary extends Component<
  { children: ReactNode },
  { error: string | null }
> {
  state: { error: string | null } = { error: null };

  static getDerivedStateFromError(err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }

  componentDidCatch(err: unknown, info: ErrorInfo) {
    console.error("[form-editor]", err, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="joc-shell joc-shell-minimal joc-shell-error">
          <p>Editor failed to load.</p>
          <p className="joc-hint">{this.state.error.slice(0, 120)}</p>
          <button
            type="button"
            className="joc-btn primary joc-btn-sm"
            onClick={() => {
              postToParent({ type: "JOCUMENT_FORM_RELOAD" });
              this.setState({ error: null });
            }}
          >
            Reload editor
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Signed-in account name. "You" is not a person — show this instead. */
let accountCommentName = "";

function authorOrAccount(author?: string | null): string | undefined {
  const account = accountCommentName.trim();
  const raw = typeof author === "string" ? author.trim() : "";
  if (account && account !== "You" && (!raw || raw === "You")) return account;
  return raw || undefined;
}

function collectCommentThreads(editor: Editor | null): CommentThread[] {
  if (!editor) return [];
  const byId = new Map<string, CommentThread>();
  editor.state.doc.descendants((node) => {
    if (!node.isText) return;
    for (const mark of node.marks) {
      if (mark.type.name !== "docComment") continue;
      const id = String(mark.attrs.id || "");
      if (!id) continue;
      const quote = node.text || "";
      const author = authorOrAccount(
        typeof mark.attrs.author === "string" ? mark.attrs.author : undefined,
      );
      const replies = sanitizeFormReplies(mark.attrs.replies).map((reply) => {
        const replyAuthor = authorOrAccount(reply.author);
        return replyAuthor && replyAuthor !== reply.author
          ? { ...reply, author: replyAuthor }
          : reply;
      });
      const updatedAt =
        typeof mark.attrs.updatedAt === "string" ? mark.attrs.updatedAt : null;
      const prev = byId.get(id);
      if (prev) {
        prev.quote = `${prev.quote}${quote}`;
        if (!prev.author && author) prev.author = author;
        const prevAt = prev.updatedAt ?? "";
        const nextAt = updatedAt ?? "";
        if (
          nextAt > prevAt ||
          (nextAt === prevAt && replies.length >= (prev.replies?.length ?? 0))
        ) {
          prev.replies = replies;
          if (updatedAt) prev.updatedAt = updatedAt;
        }
      } else {
        byId.set(id, {
          id,
          text: String(mark.attrs.text || ""),
          quote,
          resolved: mark.attrs.resolved === true,
          updatedAt,
          ...(author ? { author } : {}),
          ...(replies.length ? { replies } : {}),
        });
      }
    }
  });
  return [...byId.values()];
}

type PageFieldSnapshot = {
  fieldKey: string;
  label: string;
  plaintext: string;
  fieldIndex: number;
  cleared?: boolean;
};

type InitPayload = {
  type: "JOCUMENT_FORM_INIT";
  fieldKey: string;
  isEmail: boolean;
  label: string;
  hostname: string;
  pagePath?: string;
  pageUrl: string;
  pageTitle: string;
  fieldIndex?: number;
  initialText: string;
  autocomplete?: string;
  fieldName?: string;
  inputType?: string;
  /** User typed in the form box. Show that text; Done pushes it to the doc. */
  preferFormText?: boolean;
  pageFields?: PageFieldSnapshot[];
  /** Populate-from-similar opened the editor — offer AI refine inside it. */
  refinePreviousQuestion?: string;
  /** Autofill found a partial match — show Populate inside the editor. */
  similarOffer?: {
    value?: string;
    previousQuestion?: string;
    label?: string;
  };
};

type SessionInfo = {
  signedIn: boolean;
  email?: string | null;
  displayName?: string | null;
  appOrigin?: string | null;
  featurePermissions?: FeaturePermissions | null;
  canUseAiAutofill?: boolean;
  canUseAiAgent?: boolean;
};

async function sendBg<T = unknown>(msg: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(msg, (resp) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(resp as T);
      });
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function resolveAppOriginFallback(): Promise<string> {
  try {
    const resp = await sendBg<{ appOrigin?: string }>({
      type: "RESOLVE_APP_ORIGIN",
    });
    if (resp?.appOrigin) return resp.appOrigin.replace(/\/$/, "");
  } catch {
    /* ignore */
  }
  return "http://localhost:5176";
}

function FormEditorApp() {
  const [meta, setMeta] = useState<{
    fieldKey: string;
    isEmail: boolean;
    label: string;
    hostname: string;
    pagePath: string;
    pageUrl: string;
    pageTitle: string;
    fieldIndex: number;
    pageFields: PageFieldSnapshot[];
    autocomplete: string;
    fieldName: string;
    inputType: string;
  } | null>(null);
  const [session, setSession] = useState<SessionInfo>({ signedIn: false });
  const [docId, setDocId] = useState<string | null>(null);
  const [tabId, setTabId] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [agentOpen, setAgentOpen] = useState(false);
  const [agentQuote, setAgentQuote] = useState<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [activeChangeIdx, setActiveChangeIdx] = useState(0);
  const [commentOpen, setCommentOpen] = useState(false);
  const [commentQuote, setCommentQuote] = useState("");
  const [comments, setComments] = useState<CommentThread[]>([]);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [profile, setProfile] = useState<ApplicantProfile | null>(null);
  const [similarOffer, setSimilarOffer] = useState<{
    value: string;
    previousQuestion: string;
    label: string;
  } | null>(null);
  const [refineOffer, setRefineOffer] = useState<{
    previousQuestion: string;
    value: string;
    label: string;
  } | null>(null);
  const [refining, setRefining] = useState(false);
  const similarLookup = useRef(0);

  const syncTimer = useRef<number | null>(null);
  const draftTimer = useRef<number | null>(null);
  const docIdRef = useRef<string | null>(null);
  const tabIdRef = useRef<string | null>(null);
  const metaRef = useRef(meta);
  const editorRef = useRef<Editor | null>(null);
  const canAutofillRef = useRef(true);

  /** Populate/Refine sit at the top of the editor — don't open scrolled to the end. */
  const revealTopOffer = useCallback(() => {
    requestAnimationFrame(() => {
      const main = document.querySelector(".joc-main") as HTMLElement | null;
      if (main) main.scrollTop = 0;
      editorRef.current?.commands.focus("start");
    });
  }, []);

  useEffect(() => {
    docIdRef.current = docId;
  }, [docId]);
  useEffect(() => {
    tabIdRef.current = tabId;
  }, [tabId]);
  useEffect(() => {
    metaRef.current = meta;
  }, [meta]);

  useEffect(() => {
    postToParent({
      type: "JOCUMENT_FORM_AGENT_LAYOUT",
      open: agentOpen,
      agentWidth: 280,
    });
  }, [agentOpen]);

  useEffect(() => {
    postToParent({
      type: "JOCUMENT_FORM_COMMENTS_LAYOUT",
      open: commentsOpen,
      commentsWidth: 300,
    });
  }, [commentsOpen]);

  const refreshSession = useCallback(async () => {
    try {
      const resp = await sendBg<{
        ok?: boolean;
        signedIn?: boolean;
        email?: string | null;
        displayName?: string | null;
        appOrigin?: string | null;
        featurePermissions?: FeaturePermissions | null;
        canUseAiAutofill?: boolean;
        canUseAiAgent?: boolean;
      }>({ type: "GET_JOCUMENT_SESSION" });
      const perms = resp?.featurePermissions ?? null;
      const displayName =
        typeof resp?.displayName === "string" ? resp.displayName : null;
      const emailName = resp?.email?.trim().split("@")[0]?.trim() || "";
      const named = displayName?.trim();
      accountCommentName =
        named && named !== "You" && named !== "User" ? named : emailName;
      const next: SessionInfo = {
        signedIn: Boolean(resp?.signedIn),
        email: resp?.email ?? null,
        displayName: accountCommentName || displayName,
        appOrigin: resp?.appOrigin ?? (await resolveAppOriginFallback()),
        featurePermissions: perms,
        canUseAiAutofill:
          typeof resp?.canUseAiAutofill === "boolean"
            ? resp.canUseAiAutofill
            : canUseAiAutofill(perms),
        canUseAiAgent:
          typeof resp?.canUseAiAgent === "boolean"
            ? resp.canUseAiAgent
            : canUseAiAgent(perms),
      };
      canAutofillRef.current = Boolean(next.signedIn && next.canUseAiAutofill);
      setSession(next);
      return Boolean(resp?.signedIn);
    } catch {
      canAutofillRef.current = false;
      setSession({
        signedIn: false,
        appOrigin: await resolveAppOriginFallback(),
      });
      return false;
    }
  }, []);

  const ensureDocument = useCallback(
    async (
      fieldKey: string,
      hostname: string,
      label: string,
      pagePath: string,
      pageTitle: string,
      fieldIndex: number,
    ) => {
      const resp = await sendBg<{
        ok?: boolean;
        documentId?: string | null;
        tabId?: string | null;
        needsAuth?: boolean;
      }>({
        type: "ENSURE_FORM_DOC",
        fieldKey,
        hostname,
        label,
        pagePath,
        pageTitle,
        fieldIndex,
        pageUrl: metaRef.current?.pageUrl,
      });
      if (!resp?.ok || !resp.documentId) return null;
      setDocId(resp.documentId);
      docIdRef.current = resp.documentId;
      if (resp.tabId) {
        setTabId(resp.tabId);
        tabIdRef.current = resp.tabId;
      }
      return resp.documentId;
    },
    [],
  );

  const loadProfile = useCallback(async () => {
    try {
      const resp = await sendBg<{
        ok?: boolean;
        profile?: ApplicantProfile;
      }>({
        type: "GET_APPLICANT_PROFILE",
      });
      if (resp?.ok && resp.profile) setProfile(resp.profile);
    } catch {
      /* ignore */
    }
  }, []);

  const rememberFields = useCallback(
    async (
      fields: Array<{
        label: string;
        value: string;
        hostname?: string;
        source?: string;
        autocomplete?: string;
        name?: string;
        inputType?: string;
      }>,
    ) => {
      const usable = fields.filter((f) => f.label && f.value.trim());
      if (usable.length === 0) return;
      try {
        const resp = await sendBg<{ ok?: boolean; profile?: ApplicantProfile }>(
          {
            type: "REMEMBER_APPLICANT_FIELDS",
            fields: usable,
          },
        );
        if (resp?.ok && resp.profile) setProfile(resp.profile);
      } catch {
        /* ignore */
      }
    },
    [],
  );

  const saveLocalDraft = useCallback(async (plain: string, html?: string) => {
    const m = metaRef.current;
    if (!m) return;
    try {
      await sendBg({
        type: "SAVE_FORM_DRAFT",
        fieldKey: m.fieldKey,
        plaintext: plain,
        html: html ?? editorRef.current?.getHTML() ?? undefined,
        comments: collectCommentThreads(editorRef.current),
        label: m.label,
        hostname: m.hostname,
        pagePath: m.pagePath,
        pageUrl: m.pageUrl,
        pageTitle: m.pageTitle,
        fieldIndex: m.fieldIndex,
        documentId: docIdRef.current,
        tabId: tabIdRef.current,
        title: `Form · ${m.hostname}`.slice(0, 120),
      });
    } catch {
      /* ignore */
    }
  }, []);

  const flushCloudSync = useCallback(
    async (plain: string): Promise<boolean> => {
      const m = metaRef.current;
      if (!m) return false;
      const signedIn = await refreshSession();
      if (!signedIn) {
        setHint("Sign in to save to Padder");
        return false;
      }
      let id = docIdRef.current;
      if (!id) {
        id = await ensureDocument(
          m.fieldKey,
          m.hostname,
          m.label,
          m.pagePath,
          m.pageTitle,
          m.fieldIndex,
        );
        if (!id) {
          setHint("Could not create document");
          return false;
        }
      }
      try {
        const resp = await sendBg<{
          ok?: boolean;
          tabId?: string | null;
          documentId?: string | null;
          error?: string;
        }>({
          type: "SYNC_FORM_DOC",
          documentId: id,
          fieldKey: m.fieldKey,
          tabId: tabIdRef.current,
          hostname: m.hostname,
          label: m.label,
          pagePath: m.pagePath,
          pageUrl: m.pageUrl,
          pageTitle: m.pageTitle,
          fieldIndex: m.fieldIndex,
          plaintext: plain,
          html: editorRef.current?.getHTML() ?? undefined,
          comments: collectCommentThreads(editorRef.current),
          pageFields: m.pageFields,
        });
        if (!resp?.ok) {
          setHint(resp?.error?.slice(0, 48) || "Cloud save failed");
          window.setTimeout(() => setHint(null), 3500);
          return false;
        }
        if (resp.documentId && resp.documentId !== docIdRef.current) {
          setDocId(resp.documentId);
          docIdRef.current = resp.documentId;
        }
        if (resp.tabId && resp.tabId !== tabIdRef.current) {
          setTabId(resp.tabId);
          tabIdRef.current = resp.tabId;
        }
        return true;
      } catch (err) {
        setHint(
          err instanceof Error ? err.message.slice(0, 48) : "Cloud save failed",
        );
        window.setTimeout(() => setHint(null), 3500);
        return false;
      }
    },
    [ensureDocument, refreshSession],
  );

  const syncPlain = useCallback(
    (plain: string) => {
      if (draftTimer.current) window.clearTimeout(draftTimer.current);
      draftTimer.current = window.setTimeout(() => {
        void saveLocalDraft(plain, editorRef.current?.getHTML());
      }, 150);

      if (syncTimer.current) window.clearTimeout(syncTimer.current);
      syncTimer.current = window.setTimeout(() => {
        void flushCloudSync(plain);
      }, 500);
    },
    [flushCloudSync, saveLocalDraft],
  );

  const trackPaste = useCallback(
    async (pastedText: string) => {
      const m = metaRef.current;
      let id = docIdRef.current;
      if (!id && m) {
        id = await ensureDocument(
          m.fieldKey,
          m.hostname,
          m.label,
          m.pagePath,
          m.pageTitle,
          m.fieldIndex,
        );
      }
      if (!id) {
        setHint("Sign in to track pastes");
        window.setTimeout(() => setHint(null), 2500);
        return;
      }
      try {
        const resp = await sendBg<{
          ok?: boolean;
          url?: string | null;
          hostname?: string | null;
          error?: string;
        }>({
          type: "FORM_TRACK_PASTE",
          documentId: id,
          pastedText: pastedText.slice(0, 2000),
        });
        if (resp?.ok) {
          const host = resp.hostname || (resp.url ? "source" : null);
          setHint(
            host ? `Paste logged · ${host}` : "Paste logged to AI report",
          );
        } else {
          setHint(resp?.error || "Paste not logged");
        }
        window.setTimeout(() => setHint(null), 3500);
      } catch {
        setHint("Paste not logged");
        window.setTimeout(() => setHint(null), 2500);
      }
    },
    [ensureDocument],
  );

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        paragraph: false,
      }),
      Underline,
      DocComment,
      FormParagraph,
      FormInsertion,
      FormDeletion,
      FormParaIdExtension,
      Placeholder.configure({
        placeholder: "Write… select text for Bold / Italic / Comment",
      }),
      FormAutofillExtension.configure({
        getDocumentId: () => docIdRef.current,
        isEnabled: () => canAutofillRef.current,
        requestCompletion: async ({ documentId, prefix, suffix }) => {
          const resp = await sendBg<{
            ok?: boolean;
            completion?: string | null;
            quotaBlocked?: boolean;
            permissionDenied?: boolean;
            error?: string;
          }>({
            type: "FORM_AUTOFILL_REQUEST",
            documentId,
            prefix,
            suffix,
          });
          if (resp?.permissionDenied) {
            canAutofillRef.current = false;
            return { completion: null, error: resp.error };
          }
          if (resp?.quotaBlocked) {
            return { completion: null, quotaBlocked: true };
          }
          if (!resp?.ok) {
            return { completion: null, error: resp?.error };
          }
          return { completion: resp.completion ?? null };
        },
        logAcceptance: async ({ documentId, acceptedText }) => {
          await sendBg({
            type: "FORM_AUTOFILL_ACCEPT",
            documentId,
            acceptedText,
          });
        },
        onHint: (msg) => setHint(msg),
      }),
    ],
    content: "<p></p>",
    editorProps: {
      attributes: { class: "joc-form-prose" },
      handlePaste: (_view, event) => {
        const text = event.clipboardData?.getData("text/plain") || "";
        if (text) void trackPaste(text);
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      const list = listPendingChanges(ed);
      setPendingCount(list.length);
      setActiveChangeIdx((i) =>
        list.length === 0 ? 0 : Math.min(i, list.length - 1),
      );
      setComments(collectCommentThreads(ed));
      // Sync host field as if suggestions were accepted (improved draft)
      const plain = plainTextAcceptingChanges(ed);
      postToParent({ type: "JOCUMENT_FORM_DIRTY", text: plain });
      syncPlain(plain);
    },
  });
  editorRef.current = editor;

  const applyInit = useCallback(
    async (payload: InitPayload) => {
      const pagePath = payload.pagePath || "/";
      const pageTitle = payload.pageTitle || "";
      const fieldIndex =
        typeof payload.fieldIndex === "number" && payload.fieldIndex >= 0
          ? payload.fieldIndex
          : 0;
      const pageFields = Array.isArray(payload.pageFields)
        ? payload.pageFields.filter(
            (f) => f && typeof f.fieldKey === "string" && f.fieldKey,
          )
        : [];
      const nextMeta = {
        fieldKey: payload.fieldKey,
        isEmail: payload.isEmail,
        label: payload.label,
        hostname: payload.hostname,
        pagePath,
        pageUrl: payload.pageUrl || "",
        pageTitle,
        fieldIndex,
        pageFields,
        autocomplete: payload.autocomplete || "",
        fieldName: payload.fieldName || "",
        inputType: payload.inputType || "",
      };
      setMeta(nextMeta);
      metaRef.current = nextMeta;
      setHint(null);
      setSimilarOffer(null);
      setRefineOffer(null);
      setRefining(false);
      setAgentOpen(false);
      setCommentOpen(false);
      setComments([]);
      setCommentsOpen(false);

      setDocId(null);
      docIdRef.current = null;
      setTabId(null);
      tabIdRef.current = null;

      type DocLink = {
        documentId?: string | null;
        tabId?: string | null;
        plaintext?: string | null;
        html?: string | null;
        comments?: FormCommentThread[] | null;
        explicitBlank?: boolean;
      };

      const pullLink = async (
        waitMs = 0,
        fieldText?: string,
      ): Promise<DocLink | null> => {
        try {
          return await sendBg<DocLink>({
            type: "GET_FORM_DOC_LINK",
            fieldKey: payload.fieldKey,
            label: payload.label,
            fieldText: fieldText ?? payload.initialText ?? "",
            waitMs,
          });
        } catch {
          return null;
        }
      };

      const applyLinkContent = (
        link: DocLink | null,
        seedFallback: string,
        keepFormText: boolean,
      ) => {
        let seed = seedFallback;
        let usedCloudText = false;
        let richHtml: string | null = null;
        let cloudComments: FormCommentThread[] = [];
        if (link?.documentId) {
          setDocId(link.documentId);
          docIdRef.current = link.documentId;
        }
        if (link?.tabId) {
          setTabId(link.tabId);
          tabIdRef.current = link.tabId;
        }
        if (link?.explicitBlank) linkExplicitBlank = true;
        if (typeof link?.html === "string" && link.html.trim()) {
          richHtml = link.html;
        }
        if (keepFormText) {
          seed = seedFallback;
        } else if (link?.explicitBlank && !seedFallback.trim()) {
          seed = "";
          usedCloudText = true;
          richHtml = null;
        } else if (typeof link?.plaintext === "string") {
          const cloud = link.plaintext;
          // Never replace non-empty form text with an empty pull, and never
          // replace it with the same words plus extra line breaks.
          if (
            (cloud.trim() || !seedFallback.trim()) &&
            !addsOnlyLineBreaks(seedFallback, cloud)
          ) {
            seed = cloud;
            usedCloudText = true;
          }
        }
        if (Array.isArray(link?.comments)) {
          cloudComments = link.comments
            .filter((c) => c && typeof c.text === "string" && c.text.trim())
            .map((c) => ({
              ...c,
              author: authorOrAccount(c.author) ?? c.author,
              replies: c.replies?.map((r) => ({
                ...r,
                author: authorOrAccount(r.author) ?? r.author,
              })),
            }));
        }
        if (editor) {
          let html = payload.isEmail
            ? `<p>${seed
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")}</p>`
            : plainTextToHtml(seed);
          if (
            !payload.isEmail &&
            usedCloudText &&
            richHtml &&
            htmlToPlainText(richHtml) === seed
          ) {
            html = richHtml;
          }
          if (cloudComments.length > 0) {
            html = applyFormCommentsToHtml(html, cloudComments);
          }
          html = normalizeFormEditorHtml(html);
          const prevPlain = plainTextAcceptingChanges(editor);
          const nextPlain = seed;
          const commentStamp = (
            list: {
              id: string;
              text: string;
              resolved?: boolean;
              replies?: FormCommentReply[];
            }[],
          ) =>
            list
              .map(
                (c) =>
                  `${c.id}\t${c.text}\t${c.resolved ? 1 : 0}\t${(
                    c.replies ?? []
                  )
                    .map((r) => `${r.id}:${r.text}`)
                    .join(",")}`,
              )
              .join("|");
          // Skip no-op reloads so a late retry doesn't clobber in-popup typing.
          // Reply-only edits keep the same thread count, so compare the thread
          // contents and not just how many highlights there are.
          const loaded =
            prevPlain !== nextPlain ||
            (cloudComments.length > 0 &&
              commentStamp(collectCommentThreads(editor)) !==
                commentStamp(cloudComments));
          if (loaded) {
            editor.commands.setContent(html, { emitUpdate: false });
          }
          const threads = collectCommentThreads(editor);
          const visible =
            threads.length > 0
              ? threads
              : cloudComments.map((c) => ({
                  id: c.id,
                  text: c.text,
                  quote: c.quote,
                  resolved: Boolean(c.resolved),
                  updatedAt: c.updatedAt ?? null,
                  ...(c.author ? { author: c.author } : {}),
                  ...(c.replies?.length ? { replies: c.replies } : {}),
                }));
          setComments(visible);
          if (loaded && visible.some((t) => !t.resolved)) setCommentsOpen(true);
        }
        return seed;
      };

      const formSeed = payload.initialText || "";
      // What they typed in the form box wins over the document until Done.
      const preferForm =
        Boolean(payload.preferFormText) || Boolean(formSeed.trim() && payload.refinePreviousQuestion);
      let linkExplicitBlank = false;
      // Name has to be known before comments are painted, or they stay "You".
      const signedIn = await refreshSession();
      await loadProfile();
      void rememberFields(
        pageFields
          .filter((f) => f.plaintext?.trim())
          .map((f) => ({
            label: f.label,
            value: f.plaintext,
            hostname: payload.hostname,
            source: /neopply/i.test(payload.hostname) ? "neopply" : "page",
          })),
      );
      let seed = applyLinkContent(
        await pullLink(0, formSeed),
        formSeed,
        preferForm,
      );
      const openWithTopOffer =
        Boolean(payload.refinePreviousQuestion) ||
        Boolean(payload.similarOffer?.value?.trim());
      requestAnimationFrame(() =>
        editor?.commands.focus(openWithTopOffer ? "start" : "end"),
      );
      if (openWithTopOffer) revealTopOffer();
      if (signedIn) {
        const id = await ensureDocument(
          payload.fieldKey,
          payload.hostname,
          payload.label,
          pagePath,
          pageTitle,
          fieldIndex,
        );
        // Form-box edits wait for Done. Document text still syncs on open.
        if (!preferForm && id) syncPlain(seed);
        if (id && editor && (editor.getText() || seed).trim().length >= 10) {
          if (!openWithTopOffer) editor.commands.focus("end");
          editor.view.dispatch(
            editor.state.tr.setMeta("formCopilotAutofillNudge", true),
          );
        }
        // Second pull after a short wait — catches doc-editor flushes that were
        // still in flight when the popup opened. Form-box text stays put when
        // they typed in the field; comments from the document still load.
        if (id) {
          const liveText = editor ? plainTextAcceptingChanges(editor) : seed;
          const retry = await pullLink(400, liveText || formSeed);
          if (retry) {
            const next = applyLinkContent(retry, liveText, preferForm);
            // Don't let a late empty pull wipe text they already started typing.
            if (
              !preferForm &&
              next !== liveText &&
              (next.trim() || !liveText.trim())
            ) {
              seed = next;
              syncPlain(seed);
            }
          }
        }
      } else if (seed.length > 0) {
        void saveLocalDraft(seed);
        setHint("Sign in for auto complete + paste report");
      }
      const lookup = ++similarLookup.current;
      const openedEmpty = !(editor ? plainTextAcceptingChanges(editor) : seed).trim();
      const skipSimilar =
        linkExplicitBlank || Boolean(preferForm && !formSeed.trim());
      if (openedEmpty && payload.label && !skipSimilar) {
        try {
          const matched = await sendBg<{
            ok?: boolean;
            match?: {
              relation?: string;
              value?: string;
              previousQuestion?: string;
              label?: string;
            } | null;
          }>({
            type: "MATCH_FORM_QUESTION",
            label: payload.label,
          });
          if (lookup !== similarLookup.current) return;
          const stillEmpty = !(editor ? plainTextAcceptingChanges(editor) : "").trim();
          const value = matched?.match?.value?.trim() || "";
          if (!stillEmpty || !value) return;
          if (matched?.match?.relation === "same" && editor) {
            const html = payload.isEmail
              ? `<p>${value
                  .replace(/&/g, "&amp;")
                  .replace(/</g, "&lt;")
                  .replace(/>/g, "&gt;")}</p>`
              : normalizeFormEditorHtml(plainTextToHtml(value));
            editor.commands.setContent(html);
            return;
          }
          if (matched?.match?.relation === "partial") {
            setSimilarOffer({
              value,
              previousQuestion: matched.match.previousQuestion || "",
              label: payload.label,
            });
            revealTopOffer();
          }
        } catch {
          /* matching is optional when signed out or offline */
        }
      }
      if (
        payload.similarOffer &&
        typeof payload.similarOffer.value === "string" &&
        payload.similarOffer.value.trim()
      ) {
        setRefineOffer(null);
        setSimilarOffer({
          value: payload.similarOffer.value.trim(),
          previousQuestion: payload.similarOffer.previousQuestion || "",
          label: payload.similarOffer.label || payload.label || "",
        });
        revealTopOffer();
      } else if (typeof payload.refinePreviousQuestion === "string") {
        setSimilarOffer(null);
        setRefineOffer({
          previousQuestion: payload.refinePreviousQuestion,
          value:
            (editor ? plainTextAcceptingChanges(editor) : "") ||
            payload.initialText ||
            "",
          label: payload.label || "",
        });
        revealTopOffer();
      }
    },
    [
      editor,
      ensureDocument,
      loadProfile,
      refreshSession,
      rememberFields,
      revealTopOffer,
      saveLocalDraft,
      syncPlain,
    ],
  );

  useEffect(() => {
    function onMessage(ev: MessageEvent) {
      const data = ev.data;
      if (data?.type === "JOCUMENT_FORM_POPULATE" && typeof data.text === "string") {
        const current = editorRef.current;
        if (!current) return;
        const html = metaRef.current?.isEmail
          ? `<p>${data.text
              .replace(/&/g, "&amp;")
              .replace(/</g, "&lt;")
              .replace(/>/g, "&gt;")}</p>`
          : normalizeFormEditorHtml(plainTextToHtml(data.text));
        current.commands.setContent(html);
        setSimilarOffer(null);
        return;
      }
      if (data?.type === "JOCUMENT_FORM_REFINE_OFFER") {
        setSimilarOffer(null);
        setRefineOffer({
          previousQuestion:
            typeof data.previousQuestion === "string"
              ? data.previousQuestion
              : "",
          value:
            typeof data.value === "string" && data.value.trim()
              ? data.value
              : editorRef.current
                ? plainTextAcceptingChanges(editorRef.current)
                : "",
          label:
            typeof data.label === "string"
              ? data.label
              : metaRef.current?.label || "",
        });
        revealTopOffer();
        return;
      }
      if (data?.type === "JOCUMENT_FORM_SIMILAR_OFFER") {
        const value =
          typeof data.value === "string" ? data.value.trim() : "";
        if (!value) return;
        setRefineOffer(null);
        setSimilarOffer({
          value,
          previousQuestion:
            typeof data.previousQuestion === "string"
              ? data.previousQuestion
              : "",
          label:
            typeof data.label === "string"
              ? data.label
              : metaRef.current?.label || "",
        });
        revealTopOffer();
        return;
      }
      if (!data || data.type !== "JOCUMENT_FORM_INIT") return;
      void applyInit(data as InitPayload);
    }
    window.addEventListener("message", onMessage);
    postToParent({ type: "JOCUMENT_FORM_READY" });
    void refreshSession();
    void loadProfile();
    return () => window.removeEventListener("message", onMessage);
  }, [applyInit, loadProfile, refreshSession, revealTopOffer]);

  // Close agent if admin disables it while open.
  useEffect(() => {
    if (session.signedIn && session.canUseAiAgent === false && agentOpen) {
      setAgentOpen(false);
      setHint("AI agent is disabled for your account");
      window.setTimeout(() => setHint(null), 3500);
    }
  }, [session.signedIn, session.canUseAiAgent, agentOpen]);

  const plainNow = () => {
    if (!editor) return "";
    const plain = plainTextAcceptingChanges(editor);
    return meta?.isEmail ? plain.replace(/\s+/g, " ").trim() : plain;
  };

  const refreshPending = useCallback(() => {
    const list = listPendingChanges(editor);
    setPendingCount(list.length);
    setActiveChangeIdx((i) =>
      list.length === 0 ? 0 : Math.min(i, list.length - 1),
    );
    if (!editor) return;
    const plain = plainTextAcceptingChanges(editor);
    postToParent({ type: "JOCUMENT_FORM_DIRTY", text: plain });
    syncPlain(plain);
  }, [editor, syncPlain]);

  const goToChange = useCallback(
    (idx: number) => {
      const list = listPendingChanges(editor);
      if (list.length === 0) return;
      const next = ((idx % list.length) + list.length) % list.length;
      setActiveChangeIdx(next);
      focusPendingChange(editor, list[next]!);
    },
    [editor],
  );

  const acceptActive = () => {
    const list = listPendingChanges(editor);
    const cur = list[activeChangeIdx];
    if (!cur) return;
    acceptChangeByRevision(editor, cur.revisionId);
    refreshPending();
    // Stay on same index (now points at next remaining), or clamp
    requestAnimationFrame(() => {
      const next = listPendingChanges(editor);
      if (next.length > 0) {
        const idx = Math.min(activeChangeIdx, next.length - 1);
        setActiveChangeIdx(idx);
        focusPendingChange(editor, next[idx]!);
      }
    });
  };

  const rejectActive = () => {
    const list = listPendingChanges(editor);
    const cur = list[activeChangeIdx];
    if (!cur) return;
    rejectChangeByRevision(editor, cur.revisionId);
    refreshPending();
    requestAnimationFrame(() => {
      const next = listPendingChanges(editor);
      if (next.length > 0) {
        const idx = Math.min(activeChangeIdx, next.length - 1);
        setActiveChangeIdx(idx);
        focusPendingChange(editor, next[idx]!);
      }
    });
  };

  const openAppUrl = async (path: string) => {
    const origin = session.appOrigin || (await resolveAppOriginFallback());
    const url = `${origin.replace(/\/$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
    try {
      await sendBg({ type: "OPEN_TAB", url });
    } catch {
      // Fallback if background message fails
      try {
        chrome.tabs?.create?.({ url });
      } catch {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    }
  };

  const rejectSimilarAnswer = (label: string, value: string) => {
    setSimilarOffer(null);
    setRefineOffer(null);
    if (editor) {
      editor.commands.setContent("<p></p>");
    }
    void sendBg({
      type: "REJECT_SIMILAR_ANSWER",
      label,
      value,
    });
    const m = metaRef.current;
    if (!m) return;
    void sendBg({
      type: "SAVE_FORM_DRAFT",
      fieldKey: m.fieldKey,
      plaintext: "",
      explicitBlank: true,
      label: m.label,
      hostname: m.hostname,
      pagePath: m.pagePath,
      pageUrl: m.pageUrl,
      pageTitle: m.pageTitle,
      fieldIndex: m.fieldIndex,
      documentId: docIdRef.current,
      tabId: tabIdRef.current,
    });
    void sendBg({
      type: "SYNC_FORM_DOC",
      documentId: docIdRef.current,
      fieldKey: m.fieldKey,
      tabId: tabIdRef.current,
      hostname: m.hostname,
      label: m.label,
      pagePath: m.pagePath,
      pageUrl: m.pageUrl,
      pageTitle: m.pageTitle,
      fieldIndex: m.fieldIndex,
      plaintext: "",
      explicitBlank: true,
      pageFields: m.pageFields,
    });
    postToParent({ type: "JOCUMENT_FORM_DIRTY", text: "" });
  };

  const onDone = () => {
    if (editor && countPendingChanges(editor) > 0) {
      acceptAllFormChanges(editor);
    }
    const text = plainNow();
    if (syncTimer.current) window.clearTimeout(syncTimer.current);
    if (draftTimer.current) window.clearTimeout(draftTimer.current);
    void (async () => {
      await saveLocalDraft(text);
      if (metaRef.current && text.trim()) {
        await rememberFields([
          {
            label: metaRef.current.label,
            value: text,
            hostname: metaRef.current.hostname,
            source: /neopply/i.test(metaRef.current.hostname)
              ? "neopply"
              : "fill",
            autocomplete: metaRef.current.autocomplete,
            name: metaRef.current.fieldName,
            inputType: metaRef.current.inputType,
          },
        ]);
      }
      // Must await cloud flush — debounced sync often hasn't fired yet on Done.
      await flushCloudSync(text);
      postToParent({ type: "JOCUMENT_FORM_APPLY", text, close: true });
    })();
  };

  const openDocument = async () => {
    if (!meta) return;
    const plain = plainNow();
    if (syncTimer.current) window.clearTimeout(syncTimer.current);
    const ok = await flushCloudSync(plain);
    if (!ok && !docIdRef.current) {
      const signedIn = await refreshSession();
      if (!signedIn) {
        await openAppUrl("/login");
        return;
      }
    }
    const id = docIdRef.current;
    if (!id) {
      setHint("Could not save — try again or sign in");
      window.setTimeout(() => setHint(null), 3000);
      return;
    }
    const openTabId = tabIdRef.current;
    const path = openTabId
      ? `/document/${id}?tab=${encodeURIComponent(openTabId)}`
      : `/document/${id}`;
    await openAppUrl(path);
  };

  const agentAllowed = !session.signedIn || session.canUseAiAgent !== false;
  const autofillAllowed =
    !session.signedIn || session.canUseAiAutofill !== false;

  const toggleAgent = (e?: {
    stopPropagation?: () => void;
    preventDefault?: () => void;
  }) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    // Open immediately — never navigate away. Auth/doc ensure happen in the sidebar.
    setAgentOpen((o) => {
      const next = !o;
      if (next) {
        void (async () => {
          const signedIn = await refreshSession();
          if (!signedIn) return;
          if (meta && !docIdRef.current) {
            await ensureDocument(
              meta.fieldKey,
              meta.hostname,
              meta.label,
              meta.pagePath,
              meta.pageTitle,
              meta.fieldIndex,
            );
          }
        })();
      }
      return next;
    });
  };

  const requestSignIn = () => {
    void openAppUrl("/login");
  };

  const openCommentComposer = () => {
    if (!editor) return;
    const { from, to, empty } = editor.state.selection;
    if (empty) {
      setHint("Select text to comment");
      window.setTimeout(() => setHint(null), 2000);
      return;
    }
    setCommentQuote(editor.state.doc.textBetween(from, to, " "));
    setCommentOpen(true);
  };

  const openAgentFromSelection = () => {
    if (!editor) return;
    const { from, to, empty } = editor.state.selection;
    if (empty) {
      setHint("Select text to ask the agent");
      window.setTimeout(() => setHint(null), 2000);
      return;
    }
    setAgentQuote(editor.state.doc.textBetween(from, to, " "));
    setAgentOpen(true);
    void (async () => {
      const signedIn = await refreshSession();
      if (!signedIn) return;
      if (meta && !docIdRef.current) {
        await ensureDocument(
          meta.fieldKey,
          meta.hostname,
          meta.label,
          meta.pagePath,
          meta.pageTitle,
          meta.fieldIndex,
        );
      }
    })();
  };

  const commentAuthor = () =>
    accountCommentName || session.displayName?.trim() || "You";

  // Text keeps its short debounce. A posted comment, reply, or resolve should
  // reach the document immediately instead of waiting for Done.
  const persistCommentChange = () => {
    const plain = plainNow();
    if (syncTimer.current) window.clearTimeout(syncTimer.current);
    if (draftTimer.current) window.clearTimeout(draftTimer.current);
    void saveLocalDraft(plain);
    void flushCloudSync(plain);
  };

  const applyComment = (text: string) => {
    if (!editor) return;
    const { from, to, empty } = editor.state.selection;
    if (empty) return;
    const id =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `c-${Date.now()}`;
    const markType = editor.schema.marks.docComment;
    if (!markType) return;
    // addMark keeps any comment already on this range. setMark would copy the
    // old thread's attributes and replace it.
    const mark = markType.create({
      id,
      text,
      author: commentAuthor(),
      resolved: false,
      updatedAt: new Date().toISOString(),
      replies: null,
    });
    editor.view.dispatch(editor.state.tr.addMark(from, to, mark));
    setComments(collectCommentThreads(editor));
    setCommentsOpen(true);
    persistCommentChange();
    setHint("Comment added");
    window.setTimeout(() => setHint(null), 2000);
  };

  const focusComment = (id: string) => {
    if (!editor) return;
    let found: { from: number; to: number } | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (found || !node.isText) return;
      const mark = node.marks.find(
        (m) => m.type.name === "docComment" && String(m.attrs.id) === id,
      );
      if (!mark) return;
      found = { from: pos, to: pos + node.nodeSize };
    });
    if (!found) return;
    editor.chain().focus().setTextSelection(found).run();
  };

  const commentCmds = () =>
    editor?.commands as
      | (typeof editor.commands & {
          setDocCommentResolved?: (id: string, resolved: boolean) => boolean;
          appendDocCommentReply?: (
            id: string,
            reply: FormCommentReply,
          ) => boolean;
          deleteDocCommentReply?: (id: string, replyId: string) => boolean;
        })
      | undefined;

  const resolveComment = (id: string) => {
    if (!editor) return;
    commentCmds()?.setDocCommentResolved?.(id, true);
    setComments(collectCommentThreads(editor));
    persistCommentChange();
  };

  const reopenComment = (id: string) => {
    if (!editor) return;
    commentCmds()?.setDocCommentResolved?.(id, false);
    setComments(collectCommentThreads(editor));
    persistCommentChange();
  };

  const replyToComment = (id: string, text: string) => {
    if (!editor) return;
    const reply: FormCommentReply = {
      id:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `r-${Date.now()}`,
      text: text.trim(),
      author: commentAuthor(),
      createdAt: new Date().toISOString(),
    };
    if (!reply.text) return;
    commentCmds()?.appendDocCommentReply?.(id, reply);
    setComments(collectCommentThreads(editor));
    setCommentsOpen(true);
    persistCommentChange();
  };

  const deleteReply = (id: string, replyId: string) => {
    if (!editor) return;
    commentCmds()?.deleteDocCommentReply?.(id, replyId);
    setComments(collectCommentThreads(editor));
    persistCommentChange();
  };

  const deleteComment = (id: string) => {
    if (!editor) return;
    const { tr } = editor.state;
    editor.state.doc.descendants((node, pos) => {
      if (!node.isText) return;
      const mark = node.marks.find(
        (m) => m.type.name === "docComment" && String(m.attrs.id) === id,
      );
      if (!mark) return;
      tr.removeMark(pos, pos + node.nodeSize, mark);
    });
    if (tr.docChanged) editor.view.dispatch(tr);
    setComments(collectCommentThreads(editor));
    persistCommentChange();
  };

  const shellClass = [
    "joc-shell",
    "joc-shell-minimal",
    commentsOpen ? "joc-shell--comments" : "",
    agentOpen ? "joc-shell--agent" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={shellClass}>
      {commentsOpen ? (
        <FormCommentsSidebar
          comments={comments}
          accountName={commentAuthor()}
          onFocus={focusComment}
          onResolve={resolveComment}
          onReopen={reopenComment}
          onDelete={deleteComment}
          onReply={replyToComment}
          onDeleteReply={deleteReply}
          onClose={() => setCommentsOpen(false)}
        />
      ) : null}

      <div className="joc-editor-col">
        <main className="joc-main">
          {similarOffer ? (
            <div className="joc-similar" role="dialog" aria-label="Similar answer">
              <p>You’ve written something similar in the past.</p>
              <div className="joc-similar__row">
                <button
                  type="button"
                  onClick={() => {
                    if (!editor) return;
                    const value = similarOffer.value;
                    const html = meta?.isEmail
                      ? `<p>${value
                          .replace(/&/g, "&amp;")
                          .replace(/</g, "&lt;")
                          .replace(/>/g, "&gt;")}</p>`
                      : normalizeFormEditorHtml(plainTextToHtml(value));
                    editor.commands.setContent(html);
                    setRefineOffer({
                      previousQuestion: similarOffer.previousQuestion,
                      value,
                      label: similarOffer.label || meta?.label || "",
                    });
                    setSimilarOffer(null);
                    revealTopOffer();
                  }}
                >
                  Populate
                </button>
                <button
                  type="button"
                  className="quiet"
                  onClick={() => {
                    rejectSimilarAnswer(
                      similarOffer.label || meta?.label || "",
                      similarOffer.value,
                    );
                  }}
                >
                  Reject
                </button>
              </div>
            </div>
          ) : null}
          {refineOffer ? (
            <div className="joc-similar" role="dialog" aria-label="Refine answer">
              <p>Refine this answer for this question with AI?</p>
              <div className="joc-similar__row">
                <button
                  type="button"
                  disabled={refining}
                  onClick={() => {
                    if (!editor || !refineOffer) return;
                    const answer = plainTextAcceptingChanges(editor);
                    const question = meta?.label || "";
                    const previousQuestion = refineOffer.previousQuestion || "";
                    if (!answer.trim() || !question.trim()) {
                      setHint("Nothing to refine yet");
                      window.setTimeout(() => setHint(null), 2500);
                      return;
                    }
                    setRefining(true);
                    void sendBg<{ ok?: boolean; text?: string; error?: string }>(
                      {
                        type: "REFINE_FORM_ANSWER",
                        question,
                        previousQuestion,
                        answer,
                      },
                    )
                      .then((result) => {
                        const text = result?.text?.trim() || "";
                        if (!text || !editor) {
                          setHint(
                            result?.error?.slice(0, 56) ||
                              "Could not refine — try again",
                          );
                          window.setTimeout(() => setHint(null), 3500);
                          return;
                        }
                        const html = meta?.isEmail
                          ? `<p>${text
                              .replace(/&/g, "&amp;")
                              .replace(/</g, "&lt;")
                              .replace(/>/g, "&gt;")}</p>`
                          : normalizeFormEditorHtml(plainTextToHtml(text));
                        editor.commands.setContent(html);
                        setRefineOffer(null);
                      })
                      .catch((err) => {
                        setHint(
                          err instanceof Error
                            ? err.message.slice(0, 56)
                            : "Could not refine — try again",
                        );
                        window.setTimeout(() => setHint(null), 3500);
                      })
                      .finally(() => {
                        setRefining(false);
                      });
                  }}
                >
                  {refining ? "Refining…" : "Refine"}
                </button>
                <button
                  type="button"
                  className="quiet"
                  disabled={refining}
                  onClick={() => setRefineOffer(null)}
                >
                  Keep
                </button>
                <button
                  type="button"
                  className="quiet"
                  disabled={refining}
                  onClick={() => {
                    rejectSimilarAnswer(
                      refineOffer.label || meta?.label || "",
                      refineOffer.value ||
                        (editor ? plainTextAcceptingChanges(editor) : ""),
                    );
                  }}
                >
                  Reject
                </button>
              </div>
            </div>
          ) : null}
          <EditorContent editor={editor} />
          <FormSelectionToolbar
            editor={editor}
            onComment={openCommentComposer}
            onAgent={openAgentFromSelection}
            agentEnabled={agentAllowed}
          />
        </main>

        <FormCommentComposer
          key={commentOpen ? commentQuote : "closed"}
          open={commentOpen}
          quote={commentQuote}
          onApply={applyComment}
          onClose={() => setCommentOpen(false)}
        />

        {pendingCount > 0 ? (
          <div className="joc-tc-bar">
            <button
              type="button"
              className="joc-btn ghost joc-btn-sm joc-tc-nav"
              aria-label="Previous suggestion"
              disabled={pendingCount <= 1}
              onClick={() => goToChange(activeChangeIdx - 1)}
            >
              ‹
            </button>
            <span className="joc-tc-bar__label">
              {Math.min(activeChangeIdx + 1, pendingCount)}/{pendingCount}
            </span>
            <button
              type="button"
              className="joc-btn ghost joc-btn-sm joc-tc-nav"
              aria-label="Next suggestion"
              disabled={pendingCount <= 1}
              onClick={() => goToChange(activeChangeIdx + 1)}
            >
              ›
            </button>
            <button
              type="button"
              className="joc-btn primary joc-btn-sm"
              onClick={acceptActive}
            >
              Accept
            </button>
            <button
              type="button"
              className="joc-btn ghost joc-btn-sm"
              onClick={rejectActive}
            >
              Reject
            </button>
            {pendingCount > 1 ? (
              <button
                type="button"
                className="joc-btn ghost joc-btn-sm"
                title="Accept all remaining"
                onClick={() => {
                  acceptAllFormChanges(editor);
                  refreshPending();
                }}
              >
                All ✓
              </button>
            ) : null}
          </div>
        ) : null}

        <footer className="joc-footer">
          <div className="joc-footer-left">
            <button
              type="button"
              className={`joc-btn ghost joc-btn-sm${commentsOpen ? " joc-btn-active" : ""}`}
              title="Comments beside this field"
              onClick={() => setCommentsOpen((o) => !o)}
            >
              {comments.filter((c) => !c.resolved).length > 0
                ? `Comments (${comments.filter((c) => !c.resolved).length})`
                : "Comments"}
            </button>
            {agentAllowed ? (
              <button
                type="button"
                className={`joc-btn ghost joc-btn-sm${agentOpen ? " joc-btn-active" : ""}`}
                title="Open agent beside this field"
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={(e) => toggleAgent(e)}
              >
                Agent
              </button>
            ) : (
              <span
                className="joc-hint"
                title="Your admin disabled AI agent for this account"
              >
                Agent off
              </span>
            )}
            {session.signedIn && !autofillAllowed ? (
              <span
                className="joc-hint"
                title="Your admin disabled auto complete for this account"
              >
                Auto complete off
              </span>
            ) : null}
            {hint && <span className="joc-hint">{hint}</span>}
          </div>
          <div className="joc-footer-right">
            <button
              type="button"
              className="joc-btn ghost joc-btn-sm"
              onClick={() => void openDocument()}
            >
              Open doc
            </button>
            <button
              type="button"
              className="joc-btn primary joc-btn-sm"
              onClick={onDone}
            >
              Done
            </button>
          </div>
        </footer>
      </div>

      {agentOpen ? (
        <Suspense
          fallback={
            <aside className="joc-agent-sidebar" aria-label="AI Chatbot">
              <p className="joc-agent-sidebar__empty">Loading agent…</p>
            </aside>
          }
        >
          <FormAgentSidebarLazy
            documentId={docId}
            workspaceTabId={tabId}
            fieldLabel={meta?.label || "Form field"}
            getFieldText={plainNow}
            editorRef={editorRef}
            onEditsApplied={() => {
              refreshPending();
              requestAnimationFrame(() => {
                const list = listPendingChanges(editor);
                if (list.length === 0) return;
                const idx = list.length - 1;
                setActiveChangeIdx(idx);
                focusPendingChange(editor, list[idx]!);
              });
            }}
            onApplyDraft={(text) => {
              if (!editor) return;
              const html = meta?.isEmail
                ? `<p>${text
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;")}</p>`
                : normalizeFormEditorHtml(plainTextToHtml(text));
              editor.commands.setContent(html);
              refreshPending();
            }}
            onRequestSignIn={requestSignIn}
            sendBg={sendBg}
            profileFacts={profileFactsForAgent(profile)}
            selectionQuote={agentQuote}
            onSelectionQuoteClear={() => setAgentQuote(null)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <FormShellErrorBoundary>
        <FormEditorApp />
      </FormShellErrorBoundary>
    </StrictMode>,
  );
}
