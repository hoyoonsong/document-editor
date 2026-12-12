import { useEffect, useRef, useState } from "react";
import type { OutlineItem } from "../docxOutline";
import {
  IcAdd,
  IcArrowBack,
  IcChevronDown,
  IcChevronRight,
  IcDocsTab,
  IcMoreVert,
} from "./DocsIcons";

export type DocTab = {
  id: string;
  label: string;
  /** Page this section was captured from (a form, application, etc.). */
  sourceUrl?: string;
};

type Props = {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  tabs: DocTab[];
  activeId: string;
  /** When this changes, outline panel re-expands (new tab selection). */
  activeTabKey?: string;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, label: string) => void;
  onCloseTab: (id: string) => void;
  /** Outline for the active tab only (heading-based), shown nested under that tab. Omit to hide outline UI. */
  outlineItems?: OutlineItem[] | null;
  outlineActiveParaId?: string | null;
  onOutlineSelect?: (paraId: string) => void;
  /** DocxEditorApp grid column: full-width rail, no outer border (host adds one). */
  embedded?: boolean;
  /** Heading for the tab rail (e.g. "Sections" vs "Document tabs"). */
  railTitle?: string;
  /** When false, hide the add-tab control (e.g. cloud single-tab workspace). */
  showAddTab?: boolean;
  /** Read-only consumers like the AI report can show tabs/outline without menus. */
  canEditTabs?: boolean;
};

export function DocumentTabsSidebar({
  collapsed,
  onToggleCollapsed,
  tabs,
  activeId,
  activeTabKey,
  onSelect,
  onAdd,
  onRename,
  onCloseTab,
  outlineItems,
  outlineActiveParaId = null,
  onOutlineSelect = () => {},
  embedded = false,
  railTitle = "Document tabs",
  showAddTab = true,
  canEditTabs = true,
}: Props) {
  const railAriaLabel = `${railTitle} and outline`;
  const [menuForId, setMenuForId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const outlineResetKey = activeTabKey ?? activeId;
  const [outlineState, setOutlineState] = useState({
    key: outlineResetKey,
    open: true,
  });
  const outlineOpen =
    outlineState.key === outlineResetKey ? outlineState.open : true;

  useEffect(() => {
    if (!menuForId) return;
    const onDoc = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuForId(null);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [menuForId]);

  if (collapsed) {
    return (
      <aside
        className="docs-tab-sidebar docs-tab-sidebar--collapsed"
        aria-label={railAriaLabel}
      >
        <button
          type="button"
          className="docs-tab-sidebar__peek"
          onClick={onToggleCollapsed}
          title={`Show ${railTitle.toLowerCase()}`}
          aria-label={`Show ${railTitle.toLowerCase()}`}
        >
          <IcChevronRight />
        </button>
      </aside>
    );
  }

  return (
    <aside
      className={`docs-tab-sidebar${embedded ? " docs-tab-sidebar--docx-grid" : ""}`}
      aria-label={railAriaLabel}
    >
      <div className="docs-tab-sidebar__head">
        <button
          type="button"
          className="docs-tab-sidebar__back"
          onClick={onToggleCollapsed}
          title="Collapse tabs sidebar"
          aria-label="Collapse tabs sidebar"
        >
          <IcArrowBack />
        </button>
        <span className="docs-tab-sidebar__title">{railTitle}</span>
        {showAddTab ? (
          <button
            type="button"
            className="docs-tab-sidebar__plus"
            onClick={onAdd}
            title="Add tab to this document"
            aria-label="Add tab to this document"
          >
            <IcAdd />
          </button>
        ) : (
          <span className="docs-tab-sidebar__plus-spacer" aria-hidden />
        )}
      </div>
      <div className="docs-tab-sidebar__scroll">
      <ul className="docs-tab-sidebar__list" role="tablist">
        {tabs.map((tab) => (
          <li
            key={tab.id}
            role="none"
            className="docs-tab-sidebar__tab-block"
            onClick={(event) => {
              const target = event.target as HTMLElement;
              if (
                target.closest(
                  ".docs-tab-sidebar__tab, .docs-tab-sidebar__more, .docs-tab-sidebar__menu, .docs-tab-sidebar__outline-wrap",
                )
              ) {
                return;
              }
              onSelect(tab.id);
            }}
          >
            <div
              role="tab"
              aria-selected={tab.id === activeId}
              className={`docs-tab-sidebar__row${tab.id === activeId ? " is-active" : ""}`}
            >
              <button
                type="button"
                className="docs-tab-sidebar__tab"
                onClick={() => onSelect(tab.id)}
                onDoubleClick={() => {
                  if (!canEditTabs) return;
                  const next = window.prompt("Rename tab", tab.label);
                  if (next?.trim()) onRename(tab.id, next.trim());
                }}
              >
                <span className="docs-tab-sidebar__docicon" aria-hidden>
                  <IcDocsTab />
                </span>
                <span className="docs-tab-sidebar__label">{tab.label}</span>
              </button>
              {canEditTabs ? (
                <div
                  className="docs-tab-sidebar__menu-wrap"
                  ref={menuForId === tab.id ? menuRef : undefined}
                >
                  <button
                    type="button"
                    className="docs-tab-sidebar__more"
                    title="Tab options"
                    aria-label={`Options for ${tab.label}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuForId((id) => (id === tab.id ? null : tab.id));
                    }}
                  >
                    <IcMoreVert />
                  </button>
                  {menuForId === tab.id && (
                    <div className="docs-tab-sidebar__menu" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        className="docs-tab-sidebar__menu-item"
                        onClick={() => {
                          setMenuForId(null);
                          const next = window.prompt("Rename tab", tab.label);
                          if (next?.trim()) onRename(tab.id, next.trim());
                        }}
                      >
                        Rename
                      </button>
                      {tabs.length > 1 ? (
                        <button
                          type="button"
                          role="menuitem"
                          className="docs-tab-sidebar__menu-item docs-tab-sidebar__menu-item--danger"
                          onClick={() => {
                            setMenuForId(null);
                            if (
                              window.confirm(
                                `Remove “${tab.label}” from this document?`,
                              )
                            )
                              onCloseTab(tab.id);
                          }}
                        >
                          Remove tab
                        </button>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
            {tab.id === activeId && outlineItems != null ? (
              <div className="docs-tab-sidebar__outline-wrap">
                <button
                  type="button"
                  className="docs-tab-sidebar__outline-toggle"
                  aria-expanded={outlineOpen}
                  onClick={() =>
                    setOutlineState({
                      key: outlineResetKey,
                      open: !outlineOpen,
                    })
                  }
                >
                  <span className="docs-tab-sidebar__outline-chevron" aria-hidden>
                    {outlineOpen ? <IcChevronDown /> : <IcChevronRight />}
                  </span>
                  <span className="docs-tab-sidebar__outline-toggle-label">
                    Outline
                  </span>
                  {outlineItems.length > 0 ? (
                    <span className="docs-tab-sidebar__outline-count">
                      {outlineItems.length}
                    </span>
                  ) : null}
                </button>
                {outlineOpen ? (
                  outlineItems.length > 0 ? (
                    <ul
                      className="docs-tab-sidebar__outline"
                      aria-label="Document outline"
                    >
                      {outlineItems.map((item) => (
                        <li key={item.paraId}>
                          <button
                            type="button"
                            className={`docs-tab-sidebar__outline-item${
                              outlineActiveParaId === item.paraId
                                ? " is-active"
                                : ""
                            }`}
                            style={{
                              paddingLeft: `${18 + (item.level - 1) * 14}px`,
                            }}
                            title={item.text}
                            onClick={() => onOutlineSelect(item.paraId)}
                          >
                            <span className="docs-tab-sidebar__outline-item-label">
                              {item.text}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="docs-tab-sidebar__outline-empty">
                      Headings you add in this tab will show here.
                    </p>
                  )
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      </div>
    </aside>
  );
}
