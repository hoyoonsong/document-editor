import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { AiToolsMenu } from "./AiToolsMenu";

type Props = {
  saveLabel: string;
  showHistory: boolean;
  onHistory: () => void;
  showAgent: boolean;
  agentOpen: boolean;
  onAgent: () => void;
  reportTo: string | null;
  showShare: boolean;
  onShare: () => void;
  profileName: string;
  profileEmail: string | null;
  onSignOut: () => void;
};

function titleRowSlot(from: HTMLElement | null): HTMLElement | null {
  const bar = from?.closest('[data-testid="title-bar"]');
  const row = bar?.children[1]?.firstElementChild;
  return row instanceof HTMLElement ? row : null;
}

function statusCopy(label: string): string {
  if (label.startsWith("Could not save")) return "Couldn't save";
  return label;
}

export function DocumentEditorChrome({
  saveLabel,
  showHistory,
  onHistory,
  showAgent,
  agentOpen,
  onAgent,
  reportTo,
  showShare,
  onShare,
  profileName,
  profileEmail,
  onSignOut,
}: Props) {
  const [accountOpen, setAccountOpen] = useState(false);
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const letter = (profileName.trim().charAt(0) || "J").toUpperCase();

  useLayoutEffect(() => {
    const next = titleRowSlot(rootRef.current);
    setTitleSlot((prev) => (prev === next ? prev : next));
  });

  useEffect(() => {
    if (!accountOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) {
        setAccountOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccountOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [accountOpen]);

  const titleMeta =
    saveLabel || showHistory ? (
      <span className="docx-title-meta">
        {saveLabel ? (
          <span
            className={`docx-title-meta__status${
              saveLabel.startsWith("Could not save")
                ? " is-error"
                : saveLabel === "Saved"
                  ? " is-saved"
                  : ""
            }`}
            title={saveLabel}
            aria-live="polite"
          >
            {statusCopy(saveLabel)}
          </span>
        ) : null}
        {showHistory ? (
          <button
            type="button"
            className="docx-title-meta__history"
            title="Version history"
            aria-label="Version history"
            onClick={onHistory}
          >
            <HistoryIcon />
          </button>
        ) : null}
      </span>
    ) : null;

  return (
    <div className="docx-chrome" ref={rootRef}>
      {titleSlot && titleMeta ? createPortal(titleMeta, titleSlot) : null}
      <AiToolsMenu rootRef={rootRef} />
      {showAgent ? (
        <button
          type="button"
          className={`docx-chrome__agent${agentOpen ? " is-on" : ""}`}
          title="Agent"
          aria-label="Agent"
          aria-pressed={agentOpen}
          onClick={onAgent}
        >
          Agent
        </button>
      ) : null}
      {reportTo ? (
        <Link className="docx-chrome__report" to={reportTo}>
          AI report
        </Link>
      ) : null}
      {showShare ? (
        <button type="button" className="docx-chrome__share" onClick={onShare}>
          Share
        </button>
      ) : null}
      <div className="docx-chrome__account" ref={accountRef}>
        <button
          type="button"
          className="docx-chrome__avatar"
          aria-label={`Account menu for ${profileName}`}
          aria-expanded={accountOpen}
          title={profileName}
          onClick={() => setAccountOpen((open) => !open)}
        >
          {letter}
        </button>
        {accountOpen ? (
          <div className="docx-chrome__menu" role="menu">
            <div className="docx-chrome__who">
              <strong>{profileName}</strong>
              {profileEmail ? <span>{profileEmail}</span> : null}
            </div>
            <Link
              role="menuitem"
              to="/dashboard"
              onClick={() => setAccountOpen(false)}
            >
              Documents
            </Link>
            <Link
              role="menuitem"
              to="/settings"
              onClick={() => setAccountOpen(false)}
            >
              Settings
            </Link>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setAccountOpen(false);
                onSignOut();
              }}
            >
              Sign out
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function HistoryIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path
        fill="currentColor"
        d="M13 3a9 9 0 0 0-9 9H1l3.9 3.9.1.1L9 12H6a7 7 0 1 1 2.1 5H6.2A9 9 0 1 0 13 3zm-1 5v5l4.3 2.5.7-1.2-3.5-2.1V8H12z"
      />
    </svg>
  );
}

