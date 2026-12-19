import { useEffect, useRef, useState, type RefObject } from "react";

const PHASES = [
  { id: "idle", at: 0 },
  { id: "type", at: 900 },
  { id: "suggest", at: 2800 },
  { id: "tab", at: 4300 },
  { id: "accept", at: 5000 },
  { id: "suggest2", at: 6400 },
  { id: "tab2", at: 7800 },
  { id: "saved", at: 8600 },
] as const;

const DURATION = 12400;

type Phase = (typeof PHASES)[number]["id"];

const FORM_TITLE = "Robotics club interest form";
const DOC_TITLE = "Form · stem-club.lincoln.edu";
const NAME_LABEL = "First name";
const NAME_VALUE = "Maya Chen";
const QUESTION = "Why do you want to join this club?";
const PREFIX = "I stayed late after every";
const GHOST_ONE = " match until the arm stopped jamming.";
const GHOST_TWO =
  " I want to join so I can keep being the person who stays until it works.";
const ACCEPTED_ONE = `${PREFIX}${GHOST_ONE}`;
const ANSWER = `${ACCEPTED_ONE}${GHOST_TWO}`;
const CHAR_MS = 0.042;

const SUGGESTING: Phase[] = ["suggest", "tab", "suggest2", "tab2"];
const TYPING: Phase[] = [
  "type",
  "suggest",
  "tab",
  "accept",
  "suggest2",
  "tab2",
];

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

function LockIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden>
      <rect
        x="3.2"
        y="7"
        width="9.6"
        height="6.2"
        rx="1.4"
        fill="currentColor"
      />
      <path
        d="M5.2 7V5.2a2.8 2.8 0 0 1 5.6 0V7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
    </svg>
  );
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
  print:
    "M640-640v-120H320v120h-80v-200h480v200h-80Zm-480 80h640-640Zm560 100q17 0 28.5-11.5T760-500q0-17-11.5-28.5T720-540q-17 0-28.5 11.5T680-500q0 17 11.5 28.5T720-460Zm-80 260v-160H320v160h320Zm80 80H240v-160H80v-240q0-51 35-85.5t85-34.5h560q51 0 85.5 34.5T880-520v240H720v160Zm80-240v-160q0-17-11.5-28.5T760-560H200q-17 0-28.5 11.5T160-520v160h80v-80h480v80h80Z",
  bold: "M272-200v-560h221q65 0 120 40t55 111q0 51-23 78.5T602-491q25 11 55.5 41t30.5 90q0 89-65 124.5T501-200H272Zm121-112h104q48 0 58.5-24.5T566-372q0-11-10.5-35.5T494-432H393v120Zm0-228h93q33 0 48-17t15-38q0-24-17-39t-44-15h-95v109Z",
  italic: "M200-200v-100h160l120-360H320v-100h400v100H580L460-300h140v100H200Z",
  underline:
    "M200-120v-80h560v80H200Zm123-223q-56-63-56-167v-330h103v336q0 56 28 91t82 35q54 0 82-35t28-91v-336h103v330q0 104-56 167t-157 63q-101 0-157-63Z",
  strike:
    "M486-160q-76 0-135-45t-85-123l88-38q14 48 48.5 79t85.5 31q42 0 76-20t34-64q0-18-7-33t-19-27h112q5 14 7.5 28.5T694-340q0 86-61.5 133T486-160ZM80-480v-80h800v80H80Zm402-326q66 0 115.5 32.5T674-674l-88 39q-9-29-33.5-52T484-710q-41 0-68 18.5T386-640h-96q2-69 54.5-117.5T482-806Z",
  link: "M440-280H280q-83 0-141.5-58.5T80-480q0-83 58.5-141.5T280-680h160v80H280q-50 0-85 35t-35 85q0 50 35 85t85 35h160v80ZM320-440v-80h320v80H320Zm200 160v-80h160q50 0 85-35t35-85q0-50-35-85t-85-35H520v-80h160q83 0 141.5 58.5T880-480q0 83-58.5 141.5T680-280H520Z",
  comment:
    "M240-400h480v-80H240v80Zm0-120h480v-80H240v80Zm0-120h480v-80H240v80ZM80-80v-720q0-33 23.5-56.5T160-880h640q33 0 56.5 23.5T880-800v480q0 33-23.5 56.5T800-240H240L80-80Zm126-240h594v-480H160v525l46-45Zm-46 0v-480 480Z",
  align:
    "M120-120v-80h720v80H120Zm0-160v-80h480v80H120Zm0-160v-80h720v80H120Zm0-160v-80h480v80H120Zm0-160v-80h720v80H120Z",
  spacing:
    "M240-160 80-320l56-56 64 62v-332l-64 62-56-56 160-160 160 160-56 56-64-62v332l64-62 56 56-160 160Zm240-40v-80h400v80H480Zm0-240v-80h400v80H480Zm0-240v-80h400v80H480Z",
  checklist:
    "M200-120q-33 0-56.5-23.5T120-200v-560q0-33 23.5-56.5T200-840h560q33 0 56.5 23.5T840-760v560q0 33-23.5 56.5T760-120H200Zm0-80h560v-560H200v560Zm80-80h80v-80h-80v80Zm0-160h80v-80h-80v80Zm0-160h80v-80h-80v80Zm160 320h240v-80H440v80Zm0-160h240v-80H440v80Zm0-160h240v-80H440v80Z",
  bullets:
    "M360-200v-80h480v80H360Zm0-240v-80h480v80H360Zm0-240v-80h480v80H360ZM200-160q-33 0-56.5-23.5T120-240q0-33 23.5-56.5T200-320q33 0 56.5 23.5T280-240q0 33-23.5 56.5T200-160Zm0-240q-33 0-56.5-23.5T120-480q0-33 23.5-56.5T200-560q33 0 56.5 23.5T280-480q0 33-23.5 56.5T200-400Zm-56.5-263.5Q120-687 120-720t23.5-56.5Q167-800 200-800t56.5 23.5Q280-753 280-720t-23.5 56.5Q233-640 200-640t-56.5-23.5Z",
  numbers:
    "M120-80v-60h100v-30h-60v-60h60v-30H120v-60h120q17 0 28.5 11.5T280-280v40q0 17-11.5 28.5T240-200q17 0 28.5 11.5T280-160v40q0 17-11.5 28.5T240-80H120Zm0-280v-110q0-17 11.5-28.5T160-510h60v-30H120v-60h120q17 0 28.5 11.5T280-560v70q0 17-11.5 28.5T240-450h-60v30h100v60H120Zm60-280v-180h-60v-60h120v240h-60Zm180 440v-80h480v80H360Zm0-240v-80h480v80H360Zm0-240v-80h480v80H360Z",
  outdent:
    "M120-120v-80h720v80H120Zm320-160v-80h400v80H440Zm0-160v-80h400v80H440Zm0-160v-80h400v80H440ZM120-760v-80h720v80H120Zm160 440L120-480l160-160v320Z",
  indent:
    "M120-120v-80h720v80H120Zm320-160v-80h400v80H440Zm0-160v-80h400v80H440Zm0-160v-80h400v80H440ZM120-760v-80h720v80H120Zm0 440v-320l160 160-160 160Z",
  clear:
    "m528-546-93-93-121-121h486v120H568l-40 94ZM792-56 460-388l-80 188H249l119-280L56-792l56-56 736 736-56 56Z",
  caret: "M480-360 280-560h400L480-360Z",
  pencil:
    "M160-400h280v-80H160v80Zm0-160h440v-80H160v80Zm0-160h440v-80H160v80Zm360 360v-123l221-220q9-9 20-13t22-4q12 0 23 4.5t20 13.5l37 37q8 9 12.5 20t4.5 22q0 11-4 22.5T863-380L643-160H520Zm300-263-37-37 37 37ZM580-220h38l121-122-18-19-19-18-122 121v38Zm141-141-19-18 37 37-18-19Z",
  minus: "M200-440v-80h560v80H200Z",
  plus: "M440-440H200v-80h240v-240h80v240h240v80H520v240h-80v-240Z",
  highlight:
    "M544-400 440-504 240-304l104 104 200-200Zm-47-161 104 104 199-199-104-104-199 199Zm-84-28 216 216-229 229q-24 24-56 24t-56-24l-2-2-26 26H60l126-126-2-2q-24-24-24-56t24-56l229-229Zm0 0 227-227q24-24 56-24t56 24l104 104q24 24 24 56t-24 56L629-373 413-589Z",
} as const;

function SyncTbIcon({ name }: { name: keyof typeof I }) {
  return <MsIcon d={I[name]} />;
}

function SyncTbBtn({
  name,
  active,
  className,
}: {
  name: keyof typeof I;
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      className={["sync-tb-ic", active ? "is-active" : "", className ?? ""]
        .filter(Boolean)
        .join(" ")}
    >
      <SyncTbIcon name={name} />
    </span>
  );
}

function SyncTbSelect({
  label,
  wide,
}: {
  label: string;
  wide?: "zoom" | "style" | "font";
}) {
  return (
    <span
      className={["sync-tb-select", wide ? `sync-tb-select--${wide}` : ""]
        .filter(Boolean)
        .join(" ")}
    >
      {label}
      <SyncTbIcon name="caret" />
    </span>
  );
}

function TypeLine({
  text,
  active,
  className,
}: {
  text: string;
  active: boolean;
  className?: string;
}) {
  return (
    <span className={className ? `sync-type ${className}` : "sync-type"}>
      {Array.from(text).map((ch, index) => (
        <i
          key={`${text}-${index}`}
          className={active ? "is-on" : undefined}
          style={{ animationDelay: `${index * CHAR_MS}s` }}
        >
          {ch}
        </i>
      ))}
    </span>
  );
}

export function SyncStory() {
  const rootRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLElement>(null);
  const inView = useInView(rootRef);
  const [phase, setPhase] = useState<Phase>(() =>
    prefersReducedMotion() ? "saved" : "idle",
  );

  useEffect(() => {
    if (prefersReducedMotion()) {
      setPhase("saved");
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

  function committedText() {
    if (phase === "idle") return "";
    if (phase === "type" || phase === "suggest" || phase === "tab") return PREFIX;
    if (phase === "accept" || phase === "suggest2" || phase === "tab2") {
      return ACCEPTED_ONE;
    }
    return ANSWER;
  }

  function ghostText() {
    if (phase === "suggest" || phase === "tab") return GHOST_ONE;
    if (phase === "suggest2" || phase === "tab2") return GHOST_TWO;
    return "";
  }

  function renderDocAnswer() {
    if (phase === "idle") return null;
    const ghost = ghostText();
    return (
      <>
        {phase === "type" ? (
          <TypeLine text={PREFIX} active />
        ) : (
          <span>{committedText()}</span>
        )}
        <b className={showCaret ? "sync-caret is-on" : "sync-caret"} />
        {ghost ? <span className="sync-ghost">{ghost}</span> : null}
      </>
    );
  }

  function renderFormAnswer() {
    if (phase === "idle") return null;
    if (phase === "type") return <TypeLine text={PREFIX} active />;
    return <span>{committedText()}</span>;
  }

  const saveLabel = phase === "saved" || phase === "idle" ? "Saved" : "Saving…";
  const showTab = SUGGESTING.includes(phase);
  const showCaret = TYPING.includes(phase);

  return (
    <figure ref={rootRef} className="sync-story" data-phase={phase}>
      <div className="sync-split" aria-hidden>
        <div className="sync-pane sync-pane--doc">
          <div className="sync-docs-chrome">
            <header className="sync-docs-top">
              <div className="sync-docs-brand">
                <img src="/logo.png" alt="" />
                <div>
                  <strong>{DOC_TITLE}</strong>
                  <span className={saveLabel === "Saved" ? "is-saved" : ""}>
                    {saveLabel}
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
                <SyncTbIcon name="caret" />
              </span>
              <span>Help</span>
            </nav>
          </div>
          <div className="sync-docs-tools">
            <div className="sync-tb-scroll">
              <span className="sync-tb-group">
                <SyncTbBtn name="undo" />
                <SyncTbBtn name="redo" />
              </span>
              <i className="sync-tb-sep" />
              <span className="sync-tb-group">
                <SyncTbBtn name="print" />
              </span>
              <i className="sync-tb-sep" />
              <span className="sync-tb-group">
                <SyncTbSelect label="100%" wide="zoom" />
                <SyncTbSelect label="Normal text" wide="style" />
                <SyncTbSelect label="Arial" wide="font" />
                <span className="sync-tb-fs">
                  <SyncTbBtn name="minus" className="sync-tb-ic--fs" />
                  <b>11</b>
                  <SyncTbBtn name="plus" className="sync-tb-ic--fs" />
                </span>
              </span>
              <i className="sync-tb-sep" />
              <span className="sync-tb-group">
                <SyncTbBtn name="bold" active />
                <SyncTbBtn name="italic" />
                <SyncTbBtn name="underline" />
                <SyncTbBtn name="strike" />
                <span className="sync-tb-color">
                  <b>A</b>
                  <i />
                </span>
                <SyncTbBtn name="highlight" />
                <SyncTbBtn name="link" />
                <SyncTbBtn name="comment" />
              </span>
              <i className="sync-tb-sep" />
              <span className="sync-tb-group">
                <SyncTbBtn name="align" />
                <SyncTbBtn name="spacing" />
                <SyncTbBtn name="checklist" />
                <SyncTbBtn name="bullets" />
                <SyncTbBtn name="numbers" />
                <SyncTbBtn name="outdent" />
                <SyncTbBtn name="indent" />
                <SyncTbBtn name="clear" />
              </span>
              <span className="sync-tb-mode">
                <SyncTbIcon name="pencil" />
                Editing
                <SyncTbIcon name="caret" />
              </span>
            </div>
          </div>
          <div className="sync-docs-body sync-docs-body--solo">
            <div className="sync-docs-canvas">
              <div className="sync-docs-paper">
                <p className="sync-docs-source">
                  <strong>Form pulled from:</strong>{" "}
                  <span className="sync-docs-link">{FORM_TITLE}</span>
                </p>
                <h3>{NAME_LABEL}</h3>
                <p>{NAME_VALUE}</p>
                <h3>{QUESTION}</h3>
                <p className="sync-doc__live">{renderDocAnswer()}</p>
                <span
                  className={
                    showTab
                      ? phase === "tab" || phase === "tab2"
                        ? "sync-tabkey is-on is-press"
                        : "sync-tabkey is-on"
                      : "sync-tabkey"
                  }
                >
                  Tab
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="sync-pane sync-pane--form">
          <div className="sync-chrome sync-chrome--form">
            <span className="story-dots">
              <i />
              <i />
              <i />
            </span>
            <span className="story-url">
              <LockIcon />
              <span>docs.google.com/forms/d/e/viewform</span>
            </span>
          </div>
          <div className="gform sync-gform">
            <div className="gform-scroll">
              <div className="gform-head">
                <h3>{FORM_TITLE}</h3>
                <p>STEM academy · spring sign-up</p>
                <em>* Required</em>
              </div>
              <div className="gform-q">
                <label>
                  {NAME_LABEL}
                  <i>*</i>
                </label>
                <div className="gform-line">
                  <span className="gform-ph">Your answer</span>
                  <span className="gform-val is-filled">{NAME_VALUE}</span>
                </div>
              </div>
              <div className="gform-q gform-q--long">
                <label>
                  {QUESTION}
                  <i>*</i>
                </label>
                <div className="gform-line gform-line--long sync-gform__essay">
                  <span className="gform-ph">Your answer</span>
                  <div className="sync-gform__answer">
                    <p>{renderFormAnswer()}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="story-progress sync-progress" aria-hidden>
        <i ref={barRef} />
      </div>

      <p className="home-sr">
        A split view shows a Padder document typing a club interest answer. A
        gray auto complete suggestion appears, Tab accepts it, and the Google
        Form updates with the same text before the document saves.
      </p>
    </figure>
  );
}
