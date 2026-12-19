import { useEffect, useRef, useState, type RefObject } from "react";

const PHASES = [
  { id: "idle", at: 0 },
  { id: "open", at: 1400 },
  { id: "aim", at: 2400 },
  { id: "press", at: 3200 },
  { id: "build", at: 4000 },
  { id: "done", at: 5600 },
] as const;

const DURATION = 11200;
const CHAR_MS = 0.024;

type Phase = (typeof PHASES)[number]["id"];

const DOC_TITLE = "Essay · AI in Schools";

const PASTES = [
  {
    text: "Artificial intelligence systems can generate fluent prose at scale, changing how learners draft and revise.",
    source: "en.wikipedia.org",
  },
  {
    text: "When teachers can see the process, AI becomes a writing tool instead of a shortcut.",
    source: "edweek.org",
  },
] as const;

const CITATIONS = [
  '"Artificial intelligence." Wikipedia, 12 Mar. 2025.',
  'Heitin, Liana. "Rethinking Writing in the Age of AI." Education Week, 4 Feb. 2025.',
] as const;

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function phaseAt(elapsed: number): Phase {
  let current: Phase = "idle";
  for (const phase of PHASES) {
    if (elapsed >= phase.at) current = phase.id;
  }
  return current;
}

function useInView(ref: RefObject<HTMLElement | null>) {
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { threshold: 0.35 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return inView;
}

function HistoryIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden>
      <circle
        cx="8"
        cy="8"
        r="5.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <path
        d="M8 5.2V8l1.8 1.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MsIcon({ d }: { d: string }) {
  return (
    <svg viewBox="0 -960 960 960" aria-hidden>
      <path d={d} fill="currentColor" />
    </svg>
  );
}

const I = {
  undo: "M280-200v-80h284q63 0 109.5-40T720-420q0-60-46.5-100T564-560H312l104 104-56 56-200-200 200-200 56 56-104 104h252q97 0 166.5 63T800-420q0 94-69.5 157T564-200H280Z",
  redo: "M396-200q-97 0-166.5-63T160-420q0-94 69.5-157T396-640h252L544-744l56-56 200 200-200 200-56-56 104-104H396q-63 0-109.5 40T240-420q0 60 46.5 100T396-280h284v80H396Z",
  bold: "M272-200v-560h221q65 0 120 40t55 111q0 51-23 78.5T602-491q25 11 55.5 41t30.5 90q0 89-65 124.5T501-200H272Zm121-112h104q48 0 58.5-24.5T566-372q0-11-10.5-35.5T494-432H393v120Zm0-228h93q33 0 48-17t15-38q0-24-17-39t-44-15h-95v109Z",
  italic: "M200-200v-100h160l120-360H320v-100h400v100H580L460-300h140v100H200Z",
  underline:
    "M200-120v-80h560v80H200Zm123-223q-56-63-56-167v-330h103v336q0 56 28 91t82 35q54 0 82-35t28-91v-336h103v330q0 104-56 167t-157 63q-101 0-157-63Z",
  link: "M440-280H280q-83 0-141.5-58.5T80-480q0-83 58.5-141.5T280-680h160v80H280q-50 0-85 35t-35 85q0 50 35 85t85 35h160v80ZM320-440v-80h320v80H320Zm200 160v-80h160q50 0 85-35t35-85q0-50-35-85t-85-35H520v-80h160q83 0 141.5 58.5T880-480q0 83-58.5 141.5T680-280H520Z",
  comment:
    "M240-400h480v-80H240v80Zm0-120h480v-80H240v80Zm0-120h480v-80H240v80ZM80-80v-720q0-33 23.5-56.5T160-880h640q33 0 56.5 23.5T880-800v480q0 33-23.5 56.5T800-240H240L80-80Zm126-240h594v-480H160v525l46-45Zm-46 0v-480 480Z",
  caret: "M480-360 280-560h400L480-360Z",
  pencil:
    "M160-400h280v-80H160v80Zm0-160h440v-80H160v80Zm0-160h440v-80H160v80Zm360 360v-123l221-220q9-9 20-13t22-4q12 0 23 4.5t20 13.5l37 37q8 9 12.5 20t4.5 22q0 11-4 22.5T863-380L643-160H520Zm300-263-37-37 37 37ZM580-220h38l121-122-18-19-19-18-122 121v38Zm141-141-19-18 37 37-18-19Z",
} as const;

function TbIcon({ name }: { name: keyof typeof I }) {
  return <MsIcon d={I[name]} />;
}

function TbBtn({ name }: { name: keyof typeof I }) {
  return (
    <span className="sync-tb-ic">
      <TbIcon name={name} />
    </span>
  );
}

function Spark() {
  return (
    <span className="cite-spark" aria-hidden>
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

function TypeLine({
  text,
  active,
  delay = 0,
}: {
  text: string;
  active: boolean;
  delay?: number;
}) {
  return (
    <span className={`cite-type${active ? " is-on" : ""}`}>
      {Array.from(text).map((ch, index) => (
        <i
          key={`${text}-${index}`}
          style={{ animationDelay: `${delay + index * CHAR_MS}s` }}
        >
          {ch === " " ? "\u00a0" : ch}
        </i>
      ))}
    </span>
  );
}

export function CitationStory() {
  const rootRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLElement>(null);
  const inView = useInView(rootRef);
  const [phase, setPhase] = useState<Phase>(() =>
    prefersReducedMotion() ? "done" : "idle",
  );

  useEffect(() => {
    if (prefersReducedMotion()) {
      setPhase("done");
      if (barRef.current) barRef.current.style.transform = "scaleX(1)";
      return;
    }
    if (!inView) return;

    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - started) % DURATION;
      const next = phaseAt(elapsed);
      setPhase((prev) => (prev === next ? prev : next));
      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${elapsed / DURATION})`;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [inView]);

  return (
    <figure ref={rootRef} className="cite-story sync-story" data-phase={phase}>
      <div className="cite-pane sync-pane sync-pane--doc" aria-hidden>
        <div className="sync-docs-chrome">
          <header className="sync-docs-top">
            <div className="sync-docs-brand">
              <img src="/logo.png" alt="" />
              <div>
                <strong>{DOC_TITLE}</strong>
                <span className="is-saved">
                  Saved
                  <HistoryIcon />
                </span>
              </div>
            </div>
            <div className="sync-docs-actions">
              <span>Agent</span>
              <span>AI report</span>
              <b>Share</b>
              <i>H</i>
            </div>
          </header>
          <nav className="sync-docs-menu">
            <span>File</span>
            <span>Format</span>
            <span>Insert</span>
            <span className="sync-docs-ai">
              AI tools
              <TbIcon name="caret" />
              <span className="cite-cursor" />
              <div className="sync-docs-ai__menu">
                <em>Research bot</em>
                <em>
                  Source citer
                  <Spark />
                </em>
              </div>
            </span>
            <span>Help</span>
          </nav>
        </div>
        <div className="sync-docs-tools">
          <div className="sync-tb-scroll">
            <span className="sync-tb-group">
              <TbBtn name="undo" />
              <TbBtn name="redo" />
            </span>
            <i className="sync-tb-sep" />
            <span className="sync-tb-group">
              <span className="sync-tb-select sync-tb-select--style">
                Normal text
                <TbIcon name="caret" />
              </span>
              <span className="sync-tb-select sync-tb-select--font">
                Arial
                <TbIcon name="caret" />
              </span>
            </span>
            <i className="sync-tb-sep" />
            <span className="sync-tb-group">
              <TbBtn name="bold" />
              <TbBtn name="italic" />
              <TbBtn name="underline" />
              <TbBtn name="link" />
              <TbBtn name="comment" />
            </span>
            <span className="sync-tb-mode">
              <TbIcon name="pencil" />
              Editing
              <TbIcon name="caret" />
            </span>
          </div>
        </div>
        <div className="sync-docs-body sync-docs-body--solo">
          <div className="sync-docs-canvas">
            <div className="sync-docs-paper cite-paper">
              <h3>The Promise and Risk of AI in Schools</h3>
              <p>
                Schools should treat AI as a writing tool, not a replacement for
                student thinking. Used well, it helps students revise claims and
                organize evidence.
              </p>
              {PASTES.map((paste) => (
                <p key={paste.source}>
                  <span className="cite-mark">{paste.text}</span>
                  <span className="cite-chip">Pasted from {paste.source}</span>
                </p>
              ))}
              <p>
                The draft still needs a works cited page — built from those same
                sources.
              </p>

              <div className="cite-works">
                <h4>Works Cited</h4>
                <p className="cite-building">Building citations…</p>
                <ol>
                  {CITATIONS.map((line, index) => (
                    <li key={line}>
                      <TypeLine
                        text={line}
                        active={phase === "done"}
                        delay={index * 0.55}
                      />
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="story-progress sync-progress" aria-hidden>
        <i ref={barRef} />
      </div>
      <p className="home-sr">
        A Padder document shows pasted passages with their source pages. AI
        tools opens to Source citer, and a Works Cited list is generated from
        those pastes.
      </p>
    </figure>
  );
}
