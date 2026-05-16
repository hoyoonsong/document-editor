import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { ListKeymap } from "@tiptap/extension-list";
import Placeholder from "@tiptap/extension-placeholder";
import TextAlign from "@tiptap/extension-text-align";
import { TableCell } from "@tiptap/extension-table/cell";
import { TableHeader } from "@tiptap/extension-table/header";
import { TableRow } from "@tiptap/extension-table/row";
import { TextStyle } from "@tiptap/extension-text-style";
import { Color } from "@tiptap/extension-color";
import { FontFamily } from "@tiptap/extension-text-style/font-family";
import { FontSize } from "@tiptap/extension-text-style/font-size";
import Highlight from "@tiptap/extension-highlight";
import type { Editor } from "@tiptap/core";
import { getMarksBetween, type JSONContent } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { StyledBulletList } from "./extensions/styledBulletList";
import { DashListInherit } from "./extensions/dashListInherit";
import { SmartSubstitutions } from "./extensions/smartSubstitutions";
import { handleListAdvancedKeys } from "./extensions/emptyListItemDelete";
import { ListNormalization } from "./extensions/listNormalization";
import { OrderedListWithAlphaInput } from "./extensions/orderedListWithAlphaInput";
import { PatchedTable } from "./extensions/patchedTable";
import { DocsImage } from "./extensions/docsImage";
import { DocumentTabsSidebar } from "./components/DocumentTabsSidebar";
import { MenuBar, type MenuId } from "./components/MenuBar";
import { FormatToolbar } from "./components/FormatToolbar";
import { WordCountModal } from "./components/WordCountModal";
import { LinkModal } from "./components/LinkModal";
import { DocComment } from "./extensions/docComment";
import { CommentModal } from "./components/CommentModal";
import { CommentThreads } from "./components/CommentThreads";
import { ImageSelectionChrome } from "./components/ImageSelectionChrome";
import type { DocTab } from "./components/DocumentTabsSidebar";
import {
  DocsPageHfOverlays,
  DOCS_PAGE_GAP_PX,
  DOCS_PAGE_HEIGHT_PX,
} from "./components/DocsPageHfOverlays";
import {
  DEFAULT_HEADER_FOOTER,
  type HeaderFooterModel,
  type HfEditState,
  normalizeHeaderFooter,
} from "./headerFooter";
import {
  IcCloudDone,
  IcComment,
  IcDocLogo,
  IcDriveFolder,
  IcHistory,
  IcOutline,
  IcPencil,
  IcRailTabs,
  IcStar,
  IcVideocam,
} from "./components/DocsIcons";

const EMPTY_DOC: JSONContent = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

type PersistedBundleV1 = {
  v: 1;
  documentTitle: string;
  tabs: DocTab[];
  activeTabId: string;
  contents: Record<string, JSONContent>;
};

type PersistedBundleV2 = {
  v: 2;
  documentTitle: string;
  tabs: DocTab[];
  activeTabId: string;
  contents: Record<string, JSONContent>;
  headerFooter: HeaderFooterModel;
};

type PersistedBundle = PersistedBundleV1 | PersistedBundleV2;

function newTabId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `t.${Date.now()}`;
}

/** Snap canvas height to full page stripes (matches repeating-linear-gradient in `.docs-page`). */
function canvasHeightForContentPx(contentScrollPx: number) {
  const period = DOCS_PAGE_HEIGHT_PX + DOCS_PAGE_GAP_PX;
  const pages = Math.max(
    1,
    Math.ceil((contentScrollPx + DOCS_PAGE_GAP_PX) / period),
  );
  return pages * period - DOCS_PAGE_GAP_PX;
}

function linkDraftFromView(view: EditorView) {
  const { from, to } = view.state.selection;
  const selectedText = view.state.doc.textBetween(from, to, " ");
  let url = "";
  if (from < to) {
    const marks = getMarksBetween(from, to, view.state.doc);
    const hit = marks.find((m) => m.mark.type.name === "link");
    url = (hit?.mark.attrs.href as string) || "";
  } else {
    const linkType = view.state.schema.marks.link;
    if (linkType) {
      const $pos = view.state.selection.$from;
      const stored = view.state.storedMarks?.find((m) => m.type === linkType);
      const atCursor = $pos.marks().find((m) => m.type === linkType);
      const mark = stored ?? atCursor;
      url = (mark?.attrs.href as string) || "";
    }
  }
  return { text: selectedText, url };
}

export function DocsApp() {
  const [bootstrapId] = useState(newTabId);

  const [documentTitle, setDocumentTitle] = useState("Untitled document");
  const [tabs, setTabs] = useState<DocTab[]>([
    { id: bootstrapId, label: "Tab 1" },
  ]);
  const [activeId, setActiveId] = useState(bootstrapId);
  const [contents, setContents] = useState<Record<string, JSONContent>>({
    [bootstrapId]: EMPTY_DOC,
  });
  const [activeMenu, setActiveMenu] = useState<MenuId | null>(null);
  const [wordCountOpen, setWordCountOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState({ text: "", url: "" });
  const [commentOpen, setCommentOpen] = useState(false);
  const [tabsSidebarCollapsed, setTabsSidebarCollapsed] = useState(false);
  const [showRuler, setShowRuler] = useState(false);
  const [headerFooter, setHeaderFooter] = useState<HeaderFooterModel>({
    ...DEFAULT_HEADER_FOOTER,
  });
  const [hfEdit, setHfEdit] = useState<HfEditState>(null);
  const [pageHeightPx, setPageHeightPx] = useState(DOCS_PAGE_HEIGHT_PX);

  const imageInputRef = useRef<HTMLInputElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const editorHostRef = useRef<HTMLDivElement>(null);
  const [pageCanvasHeightPx, setPageCanvasHeightPx] =
    useState(DOCS_PAGE_HEIGHT_PX);
  const contentsRef = useRef(contents);
  const activeIdRef = useRef(activeId);
  const editorRef = useRef<Editor | null>(null);

  useLayoutEffect(() => {
    contentsRef.current = contents;
  }, [contents]);

  useLayoutEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const persistTab = useCallback((ed: Editor, tabId: string) => {
    setContents((c) => ({ ...c, [tabId]: ed.getJSON() }));
  }, []);

  const addTab = useCallback(
    (ed: Editor | null) => {
      if (ed) persistTab(ed, activeIdRef.current);
      const id = newTabId();
      setTabs((t) => [...t, { id, label: `Tab ${t.length + 1}` }]);
      setContents((c) => ({ ...c, [id]: EMPTY_DOC }));
      setActiveId(id);
    },
    [persistTab],
  );

  const selectTab = useCallback(
    (id: string, ed: Editor | null) => {
      if (id === activeIdRef.current) return;
      if (ed) persistTab(ed, activeIdRef.current);
      setActiveId(id);
    },
    [persistTab],
  );

  const closeTab = useCallback(
    (id: string, ed: Editor | null) => {
      if (tabs.length <= 1) return;
      if (ed) persistTab(ed, activeIdRef.current);
      const nextTabs = tabs.filter((t) => t.id !== id);
      setTabs(nextTabs);
      setContents((c) => {
        const next = { ...c };
        delete next[id];
        return next;
      });
      if (activeId === id) setActiveId(nextTabs[0].id);
    },
    [tabs, activeId, persistTab],
  );

  const renameTab = useCallback((id: string, label: string) => {
    setTabs((rows) => rows.map((t) => (t.id === id ? { ...t, label } : t)));
  }, []);

  const resetDocument = useCallback(() => {
    const id = newTabId();
    setDocumentTitle("Untitled document");
    setTabs([{ id, label: "Tab 1" }]);
    setContents({ [id]: EMPTY_DOC });
    setActiveId(id);
    setHeaderFooter({ ...DEFAULT_HEADER_FOOTER });
  }, []);

  const initialDoc = contents[activeId] ?? EMPTY_DOC;

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          bulletList: false,
          orderedList: false,
          listKeymap: false,
          heading: { levels: [1, 2, 3] },
          link: {
            openOnClick: false,
            autolink: true,
            defaultProtocol: "https",
            HTMLAttributes: {
              rel: "noopener noreferrer",
              target: "_blank",
              class: "docs-link",
            },
          },
        }),
        StyledBulletList,
        OrderedListWithAlphaInput,
        ListKeymap,
        ListNormalization,
        DashListInherit,
        SmartSubstitutions,
        TextStyle.configure({ mergeNestedSpanStyles: true }),
        Color.configure({ types: ["textStyle"] }),
        FontFamily.configure({ types: ["textStyle"] }),
        FontSize.configure({ types: ["textStyle"] }),
        Highlight.configure({ multicolor: true }),
        DocComment,
        TextAlign.configure({
          types: ["heading", "paragraph", "listItem"],
        }),
        PatchedTable.configure({
          resizable: true,
        }),
        TableRow,
        TableHeader,
        TableCell,
        DocsImage.configure({
          inline: false,
          allowBase64: true,
          HTMLAttributes: { class: "docs-image" },
        }),
        Placeholder.configure({
          placeholder:
            'Type "-" or "*" then Space for bullets, "1." or "a." + Space for lists…',
        }),
      ],
      content: initialDoc,
      editorProps: {
        attributes: {
          class: "docs-prose",
          spellcheck: "true",
        },
        handleKeyDown: (_view, event) => {
          if (handleListAdvancedKeys(_view, event)) return true;
          if (
            (event.metaKey || event.ctrlKey) &&
            event.altKey &&
            event.key.toLowerCase() === "m"
          ) {
            event.preventDefault();
            const { from, to } = _view.state.selection;
            if (from === to) {
              window.alert("Select some text to attach a comment.");
              return true;
            }
            setCommentOpen(true);
            return true;
          }
          if (
            (event.metaKey || event.ctrlKey) &&
            event.shiftKey &&
            event.key.toLowerCase() === "c"
          ) {
            event.preventDefault();
            setWordCountOpen(true);
            return true;
          }
          if (
            (event.metaKey || event.ctrlKey) &&
            event.key.toLowerCase() === "k"
          ) {
            event.preventDefault();
            setLinkDraft(linkDraftFromView(_view));
            setLinkOpen(true);
            return true;
          }
          if ((event.metaKey || event.ctrlKey) && event.key === "\\") {
            event.preventDefault();
            editorRef.current
              ?.chain()
              .focus()
              .clearNodes()
              .unsetAllMarks()
              .run();
            return true;
          }
          return false;
        },
      },
    },
    [activeId],
  );

  useLayoutEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  const wordCountModalSource = useMemo(() => {
    if (!wordCountOpen || !editor) {
      return { text: "", countsSelection: false };
    }
    const { from, to, empty } = editor.state.selection;
    if (empty) {
      return { text: editor.getText(), countsSelection: false };
    }
    return {
      text: editor.state.doc.textBetween(from, to, "\n"),
      countsSelection: true,
    };
  }, [editor, wordCountOpen]);

  const handleMenuAction = useCallback(
    async (action: string) => {
      const ed = editorRef.current;
      const tabId = activeIdRef.current;
      if (!ed && !action.startsWith("file.") && action !== "extensions.addons")
        return;

      switch (action) {
        case "file.newDocument": {
          resetDocument();
          break;
        }
        case "file.save": {
          if (!ed) break;
          const merged: Record<string, JSONContent> = {
            ...contents,
            [tabId]: ed.getJSON(),
          };
          const bundle: PersistedBundleV2 = {
            v: 2,
            documentTitle,
            tabs,
            activeTabId: tabId,
            contents: merged,
            headerFooter,
          };
          const payload = JSON.stringify(bundle, null, 2);
          const blob = new Blob([payload], { type: "application/json" });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          const safeName =
            documentTitle.replace(/[/\\?%*:|"<>]/g, "").trim() || "document";
          a.download = `${safeName}.gdoc.json`;
          a.click();
          URL.revokeObjectURL(a.href);
          break;
        }
        case "file.open": {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = ".json,application/json";
          input.onchange = () => {
            const f = input.files?.[0];
            if (!f) return;
            const reader = new FileReader();
            reader.onload = () => {
              try {
                const raw = JSON.parse(String(reader.result)) as unknown;
                if (
                  raw &&
                  typeof raw === "object" &&
                  "v" in raw &&
                  ((raw as PersistedBundle).v === 1 ||
                    (raw as PersistedBundle).v === 2)
                ) {
                  const p = raw as PersistedBundleV1 | PersistedBundleV2;
                  setDocumentTitle(p.documentTitle);
                  setTabs(p.tabs);
                  setContents(p.contents);
                  if (p.v === 2) {
                    setHeaderFooter(normalizeHeaderFooter(p.headerFooter));
                  } else {
                    setHeaderFooter({ ...DEFAULT_HEADER_FOOTER });
                  }
                  const nextActive =
                    p.activeTabId in p.contents
                      ? p.activeTabId
                      : (p.tabs[0]?.id ?? newTabId());
                  setActiveId(nextActive);
                  return;
                }
                if (
                  raw &&
                  typeof raw === "object" &&
                  (raw as JSONContent).type === "doc"
                ) {
                  const current = editorRef.current;
                  if (current) persistTab(current, activeIdRef.current);
                  const id = newTabId();
                  setDocumentTitle("Imported document");
                  setTabs([{ id, label: "Tab 1" }]);
                  setContents({ [id]: raw as JSONContent });
                  setActiveId(id);
                  return;
                }
                window.alert(
                  "Unrecognized file. Use a .gdoc.json bundle or a legacy TipTap doc JSON.",
                );
              } catch {
                window.alert("Could not read document file.");
              }
            };
            reader.readAsText(f);
          };
          input.click();
          break;
        }
        case "file.print":
          window.print();
          break;
        case "edit.undo":
          ed?.chain().focus().undo().run();
          break;
        case "edit.redo":
          ed?.chain().focus().redo().run();
          break;
        case "edit.selectAll":
          ed?.chain().focus().selectAll().run();
          break;
        case "edit.pastePlain": {
          if (!ed) break;
          try {
            const text = await navigator.clipboard.readText();
            ed.chain().focus().insertContent(text).run();
          } catch {
            document.execCommand("paste");
          }
          break;
        }
        case "edit.cut": {
          if (!ed) break;
          const { from, to } = ed.state.selection;
          const text = ed.state.doc.textBetween(from, to);
          try {
            await navigator.clipboard.writeText(text);
            ed.chain().focus().deleteRange({ from, to }).run();
          } catch {
            document.execCommand("cut");
          }
          break;
        }
        case "edit.copy": {
          if (!ed) break;
          const { from, to } = ed.state.selection;
          const text = ed.state.doc.textBetween(from, to);
          try {
            await navigator.clipboard.writeText(text);
          } catch {
            document.execCommand("copy");
          }
          break;
        }
        case "edit.paste": {
          if (!ed) break;
          try {
            const text = await navigator.clipboard.readText();
            ed.chain().focus().insertContent(text).run();
          } catch {
            document.execCommand("paste");
          }
          break;
        }
        case "insert.link": {
          if (!ed) break;
          setLinkDraft(linkDraftFromView(ed.view));
          setLinkOpen(true);
          break;
        }
        case "insert.image": {
          imageInputRef.current?.click();
          break;
        }
        case "insert.table":
          ed?.chain()
            .focus()
            .insertTable({ rows: 3, cols: 3, withHeaderRow: false })
            .run();
          break;
        case "insert.tab":
          addTab(ed);
          break;
        case "insert.horizontalRule":
          ed?.chain().focus().setHorizontalRule().run();
          break;
        case "insert.comment": {
          if (!ed) break;
          const { from, to } = ed.state.selection;
          if (from === to) {
            window.alert("Select some text to attach a comment.");
            break;
          }
          setCommentOpen(true);
          break;
        }
        case "format.bold":
          ed?.chain().focus().toggleBold().run();
          break;
        case "format.italic":
          ed?.chain().focus().toggleItalic().run();
          break;
        case "format.underline":
          ed?.chain().focus().toggleUnderline().run();
          break;
        case "format.clear":
          ed?.chain().focus().clearNodes().unsetAllMarks().run();
          break;
        case "tools.wordCount":
          setWordCountOpen(true);
          break;
        case "extensions.addons":
          window.alert("Extensions marketplace will plug in here later.");
          break;
        case "help.shortcuts":
          window.alert(
            "Examples: ⌘/Ctrl+B/I/U, ⌘/Ctrl+\\ (clear formatting), ⌘/Ctrl+K (link), ⌘/Ctrl+⇧C (word count), ⇧F11 (new document tab), ⌘/Ctrl+⇧8 (bullets), ⌘/Ctrl+⇧7 (numbered list).",
          );
          break;
        case "doc.share":
          window.alert(
            "Sharing, permissions, and live co-editing will hook up to your backend later.",
          );
          break;
        case "view.fullScreen": {
          const root = document.documentElement;
          if (document.fullscreenElement) {
            await document.exitFullscreen();
          } else {
            await root.requestFullscreen();
          }
          break;
        }
        default:
          break;
      }
    },
    [
      addTab,
      contents,
      documentTitle,
      headerFooter,
      persistTab,
      resetDocument,
      tabs,
    ],
  );

  useLayoutEffect(() => {
    const pageEl = pageRef.current;
    const host = editorHostRef.current;
    if (!pageEl || !host) return;

    let scheduled = 0;

    const measureContentExtentPx = (): number => {
      const p = pageRef.current;
      const h = editorHostRef.current;
      if (!p || !h) return DOCS_PAGE_HEIGHT_PX;

      const pr = p.getBoundingClientRect();
      const hr = h.getBoundingClientRect();

      let extent = Math.ceil(hr.bottom - pr.top);

      const prose = editorRef.current?.view?.dom;
      if (prose instanceof HTMLElement) {
        const proseR = prose.getBoundingClientRect();
        const padBottom = parseFloat(getComputedStyle(h).paddingBottom) || 96;
        extent = Math.max(
          extent,
          Math.ceil(proseR.bottom - pr.top + padBottom),
        );
      }

      extent = Math.max(
        extent,
        Math.ceil(h.scrollHeight),
        Math.ceil(p.scrollHeight),
      );

      return extent;
    };

    const sync = () => {
      cancelAnimationFrame(scheduled);
      scheduled = requestAnimationFrame(() => {
        const raw = measureContentExtentPx();
        const snapped = canvasHeightForContentPx(raw);
        setPageCanvasHeightPx(snapped);
        requestAnimationFrame(() => {
          const canvas = pageRef.current;
          if (canvas) setPageHeightPx(canvas.getBoundingClientRect().height);
        });
      });
    };

    const ro = new ResizeObserver(sync);
    ro.observe(host);
    ro.observe(pageEl);
    const proseRoot = editorRef.current?.view?.dom;
    if (proseRoot instanceof HTMLElement) ro.observe(proseRoot);

    const ed = editorRef.current;
    ed?.on("transaction", sync);

    sync();

    return () => {
      cancelAnimationFrame(scheduled);
      ro.disconnect();
      ed?.off("transaction", sync);
    };
  }, [activeId, editor]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("tab");
    if (q && contentsRef.current[q]) setActiveId(q);
  }, []);

  useEffect(() => {
    const u = new URL(window.location.href);
    u.searchParams.set("tab", activeId);
    window.history.replaceState(null, "", u.toString());
  }, [activeId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F11" && e.shiftKey) {
        e.preventDefault();
        addTab(editorRef.current);
      }
      if (!(e.metaKey || e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if (k === "s") {
        e.preventDefault();
        void handleMenuAction("file.save");
      }
      if (k === "n") {
        e.preventDefault();
        void handleMenuAction("file.newDocument");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addTab, handleMenuAction]);

  const onImageChosen = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f || !editorRef.current) return;
    const reader = new FileReader();
    reader.onload = () => {
      const src = String(reader.result);
      editorRef.current?.chain().focus().setImage({ src }).run();
    };
    reader.readAsDataURL(f);
  };

  const handleApplyLink = (text: string, url: string) => {
    const ed = editorRef.current;
    if (!ed) return;
    const { from, to } = ed.state.selection;
    const display = text.trim() || url;
    if (from === to) {
      ed.chain()
        .focus()
        .insertContent({
          type: "text",
          text: display,
          marks: [{ type: "link", attrs: { href: url } }],
        })
        .run();
      return;
    }
    ed.chain()
      .focus()
      .deleteRange({ from, to })
      .insertContent({
        type: "text",
        text: display,
        marks: [{ type: "link", attrs: { href: url } }],
      })
      .run();
  };

  const handleRemoveLink = () => {
    const ed = editorRef.current;
    if (!ed) return;
    ed.chain().focus().extendMarkRange("link").unsetLink().run();
    setLinkOpen(false);
  };

  const profileLetter = (documentTitle.trim().charAt(0) || "U").toUpperCase();

  return (
    <div className="docs-shell">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className="docs-hidden-input"
        onChange={onImageChosen}
        aria-hidden
      />

      <div className="docs-chrome-sticky">
        <header className="docs-header-main">
          <div className="docs-header-main__left">
            <span className="docs-doc-logo-wrap" aria-hidden>
              <IcDocLogo />
            </span>
            <input
              type="text"
              className="docs-title-input docs-title-input--primary"
              value={documentTitle}
              onChange={(e) => setDocumentTitle(e.target.value)}
              aria-label="Document title"
            />
            <button
              type="button"
              className="docs-icon-ghost docs-icon-ghost--muted"
              title="Star"
              disabled
            >
              <IcStar />
            </button>
            <button
              type="button"
              className="docs-icon-ghost docs-icon-ghost--muted"
              title="Move"
              disabled
            >
              <IcDriveFolder />
            </button>
            <button
              type="button"
              className="docs-icon-ghost"
              title="Document saved to Drive"
              disabled
              aria-label="All changes saved in Drive"
            >
              <IcCloudDone />
            </button>
          </div>
          <div className="docs-header-main__right">
            <button
              type="button"
              className="docs-icon-ghost docs-icon-ghost--muted"
              title="Version history"
              disabled
            >
              <IcHistory />
            </button>
            <button
              type="button"
              className="docs-icon-ghost docs-icon-ghost--muted"
              title="Comments"
              disabled
            >
              <IcComment />
            </button>
            <button
              type="button"
              className="docs-icon-ghost docs-icon-ghost--muted"
              title="Google Meet"
              disabled
            >
              <IcVideocam />
            </button>
            <button
              type="button"
              className="docs-share-btn"
              onClick={() => void handleMenuAction("doc.share")}
            >
              <svg
                className="docs-share-lock"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                aria-hidden
              >
                <path
                  fill="currentColor"
                  d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.29-3.1 3-3.1 1.71 0 3.1 1.39 3.1 3.1v2z"
                />
              </svg>
              Share
            </button>
            <div
              className="docs-avatar"
              aria-hidden="true"
              title="Google account"
            >
              {profileLetter}
            </div>
          </div>
        </header>

        <MenuBar
          activeMenu={activeMenu}
          onOpenMenu={setActiveMenu}
          onMenuAction={handleMenuAction}
          showRuler={showRuler}
          onToggleRuler={() => setShowRuler((r) => !r)}
        />

        <FormatToolbar
          editor={editor}
          onInsertImage={() => imageInputRef.current?.click()}
          onReplaceImage={() => imageInputRef.current?.click()}
          onInsertLink={() => void handleMenuAction("insert.link")}
          onAddComment={() => void handleMenuAction("insert.comment")}
        />
      </div>

      <div className="docs-body">
        <nav className="docs-left-rail" aria-label="Workspace">
          <button
            type="button"
            className={`docs-rail-btn${!tabsSidebarCollapsed ? " is-active" : ""}`}
            title="Document tabs"
            onClick={() => setTabsSidebarCollapsed((c) => !c)}
            aria-pressed={!tabsSidebarCollapsed}
          >
            <IcRailTabs />
          </button>
          <button
            type="button"
            className="docs-rail-btn"
            title="Document outline"
            disabled
          >
            <IcOutline />
          </button>
          <button
            type="button"
            className="docs-rail-btn"
            title="Gemini (stub)"
            disabled
          >
            <IcPencil />
          </button>
        </nav>

        <DocumentTabsSidebar
          collapsed={tabsSidebarCollapsed}
          onToggleCollapsed={() => setTabsSidebarCollapsed((c) => !c)}
          tabs={tabs}
          activeId={activeId}
          onSelect={(id) => selectTab(id, editor)}
          onAdd={() => addTab(editor)}
          onRename={renameTab}
          onCloseTab={(id) => closeTab(id, editor)}
        />

        <div className="docs-main-split">
          <div className="docs-canvas-col">
            {showRuler && (
              <div className="docs-ruler docs-ruler--horizontal" aria-hidden>
                {Array.from({ length: 40 }, (_, i) => (
                  <span key={i} className="docs-ruler__tick" />
                ))}
              </div>
            )}
            <main className="docs-page-wrap">
              <div className="docs-editor-sync">
                <div
                  className="docs-page"
                  ref={pageRef}
                  data-docs-page-canvas
                  style={{
                    minHeight: pageCanvasHeightPx,
                    height: pageCanvasHeightPx,
                  }}
                >
                  <DocsPageHfOverlays
                    model={headerFooter}
                    pageHeightPx={pageHeightPx}
                    editing={hfEdit}
                    onSetEditing={setHfEdit}
                    onChange={setHeaderFooter}
                  />
                  <div ref={editorHostRef} className="docs-editor-host">
                    <EditorContent editor={editor} />
                  </div>
                  <ImageSelectionChrome
                    editor={editor}
                    pageRef={pageRef}
                    onAddComment={() => void handleMenuAction("insert.comment")}
                  />
                </div>
                <aside
                  className="docs-comments-rail"
                  aria-label="Comments in margin"
                >
                  <CommentThreads
                    editor={editor}
                    anchorRef={pageRef}
                    avatarLetter={profileLetter}
                    displayName="Hoyoon Song"
                  />
                </aside>
              </div>
            </main>
          </div>
        </div>
      </div>

      <WordCountModal
        open={wordCountOpen}
        text={wordCountModalSource.text}
        countsSelection={wordCountModalSource.countsSelection}
        onClose={() => setWordCountOpen(false)}
      />

      <LinkModal
        open={linkOpen}
        initialText={linkDraft.text}
        initialUrl={linkDraft.url}
        onApply={handleApplyLink}
        onRemove={handleRemoveLink}
        onClose={() => setLinkOpen(false)}
      />

      <CommentModal
        open={commentOpen}
        initialText=""
        avatarLetter={profileLetter}
        displayName="You"
        onClose={() => setCommentOpen(false)}
        onApply={(text) => {
          const ed = editorRef.current;
          if (!ed) return;
          const id =
            typeof crypto !== "undefined" && crypto.randomUUID
              ? crypto.randomUUID()
              : `c-${Date.now()}`;
          ed.chain()
            .focus()
            .setMark("docComment", { id, text, resolved: false })
            .run();
        }}
      />
    </div>
  );
}
