import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

type Props = {
  rootRef: RefObject<HTMLElement | null>;
};

const TOOLS = [
  { id: "research", label: "Research bot", plan: "Premium" },
  { id: "citer", label: "Source citer", plan: "Plus" },
] as const;

function findMenubar(from: HTMLElement | null): HTMLElement | null {
  const root = from?.closest(".ep-root") ?? document.querySelector(".ep-root");
  const bar = root?.querySelector('[role="menubar"]');
  return bar instanceof HTMLElement ? bar : null;
}

export function AiToolsMenu({ rootRef }: Props) {
  const [menubar, setMenubar] = useState<HTMLElement | null>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const noticeTimer = useRef<number | null>(null);

  useLayoutEffect(() => {
    const bar = findMenubar(rootRef.current);
    setMenubar((prev) => (prev === bar ? prev : bar));
  });

  useLayoutEffect(() => {
    if (!menubar) {
      setHost(null);
      return;
    }

    let node = menubar.querySelector(
      ":scope > .docx-ai-tools-host",
    ) as HTMLElement | null;
    if (!node) {
      node = document.createElement("div");
      node.className = "docx-ai-tools-host";
      const help = menubar.lastElementChild;
      if (help) menubar.insertBefore(node, help);
      else menubar.appendChild(node);
    }
    setHost(node);

    return () => {
      node?.remove();
    };
  }, [menubar]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (noticeTimer.current != null) window.clearTimeout(noticeTimer.current);
    };
  }, []);

  function showComingSoon(label: string) {
    setOpen(false);
    setNotice(`${label} — coming soon`);
    if (noticeTimer.current != null) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 2200);
  }

  const menu =
    host != null ? (
      <div className="docx-ai-tools" ref={wrapRef}>
        <button
          type="button"
          className={`docx-ai-tools__trigger${open ? " is-open" : ""}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          AI tools
        </button>
        {open ? (
          <div className="docx-ai-tools__menu" role="menu">
            {TOOLS.map((tool) => (
              <button
                key={tool.id}
                type="button"
                role="menuitem"
                className="docx-ai-tools__option"
                onClick={() => showComingSoon(tool.label)}
              >
                <span>{tool.label}</span>
                <em>{tool.plan} · Coming soon</em>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    ) : null;

  return (
    <>
      {host && menu ? createPortal(menu, host) : null}
      {notice
        ? createPortal(
            <div
              className="docx-ai-tools__toast"
              role="status"
              aria-live="polite"
            >
              {notice}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
