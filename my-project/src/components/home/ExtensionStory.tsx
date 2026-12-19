import { useEffect, useRef, useState, type RefObject } from "react";

const FULL_PHASES = [
  { id: "click", at: 0 },
  { id: "filled", at: 1470 },
  { id: "scroll", at: 3730 },
  { id: "wave", at: 5200 },
  { id: "blank", at: 6800 },
  { id: "ask", at: 7730 },
  { id: "draft", at: 9600 },
  { id: "select", at: 10800 },
  { id: "cpress", at: 12130 },
  { id: "ctype", at: 13830 },
  { id: "comments", at: 16230 },
  { id: "apress", at: 18130 },
  { id: "atype", at: 19300 },
  { id: "gen", at: 23030 },
  { id: "both", at: 25230 },
  { id: "end", at: 26030 },
] as const;

const AUTOFILL_PHASES = [
  { id: "click", at: 0 },
  { id: "filled", at: 1100 },
  { id: "essaydone", at: 3400 },
] as const;

const EDITOR_PHASES = [
  { id: "seeded", at: 0 },
  { id: "wave", at: 1400 },
  { id: "draft", at: 3000 },
  { id: "select", at: 4200 },
  { id: "cpress", at: 5400 },
  { id: "ctype", at: 6900 },
  { id: "comments", at: 9100 },
  { id: "apress", at: 10700 },
  { id: "atype", at: 11900 },
  { id: "gen", at: 15100 },
  { id: "both", at: 17100 },
] as const;

const CLIP_CONFIG = {
  full: { phases: FULL_PHASES, duration: 31430, hold: "end" },
  autofill: { phases: AUTOFILL_PHASES, duration: 5200, hold: "essaydone" },
  editor: { phases: EDITOR_PHASES, duration: 19800, hold: "both" },
} as const;

export type StoryClip = keyof typeof CLIP_CONFIG;
type Phase =
  | (typeof FULL_PHASES)[number]["id"]
  | (typeof AUTOFILL_PHASES)[number]["id"]
  | (typeof EDITOR_PHASES)[number]["id"];

const SHORT = [
  { label: "First name", value: "Maya" },
  { label: "Last name", value: "Chen" },
  { label: "High school", value: "Boise High School" },
];

const ESSAY_FILL =
  "I stayed late after every match until the arm stopped jamming. I want to join so I can keep being that person.";
const ESSAY_NEXT =
  "I bring calm under pressure, and I don’t leave until the robot works.";

const BEFORE =
  "Last season I stayed late and rebuilt the arm until the jam was gone. ";
const KEEP = "I like being the person who stays until it works.";
const FORM_DRAFT = `${BEFORE}${KEEP}`;
const CLOSER =
  "I want to join this club so I can be the one who stays until the robot works.";
const COMMENT = "Fix later";
const AGENT_ASK = "Word this closer to the prompt.";

function Spark({ name }: { name: string }) {
  return (
    <span className={`gform-spark gform-spark--${name}`} aria-hidden>
      <i />
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

function phaseAt(
  elapsed: number,
  phases: readonly { id: string; at: number }[],
): Phase {
  let current = phases[0]?.id as Phase;
  for (const phase of phases) {
    if (elapsed >= phase.at) current = phase.id as Phase;
  }
  return current;
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function phaseFromLocation(clip: StoryClip): Phase | null {
  if (typeof window === "undefined") return null;
  const beat = new URLSearchParams(window.location.search).get("beat");
  if (!beat) return null;
  const phases = CLIP_CONFIG[clip].phases;
  return phases.some((phase) => phase.id === beat) ? (beat as Phase) : null;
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

function useStoryPhase(
  barRef: RefObject<HTMLElement | null>,
  rootRef: RefObject<HTMLElement | null>,
  clip: StoryClip,
) {
  const { phases, duration, hold } = CLIP_CONFIG[clip];
  const inView = useInView(rootRef);
  const [phase, setPhase] = useState<Phase>(() => {
    return (
      phaseFromLocation(clip) ??
      (prefersReducedMotion() ? (hold as Phase) : (phases[0].id as Phase))
    );
  });

  useEffect(() => {
    const locked = phaseFromLocation(clip);
    if (locked) {
      const at = phases.find((item) => item.id === locked)?.at ?? 0;
      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${(at + 800) / duration})`;
      }
      setPhase(locked);
      return;
    }
    if (prefersReducedMotion()) {
      setPhase(hold as Phase);
      if (barRef.current) barRef.current.style.transform = "scaleX(1)";
      return;
    }
    if (!inView) return;

    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - started) % duration;
      const next = phaseAt(elapsed, phases);
      setPhase((prev) => (prev === next ? prev : next));
      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${elapsed / duration})`;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [barRef, clip, duration, hold, inView, phases]);

  return phase;
}

function Chars({
  text,
  step,
  className,
}: {
  text: string;
  step: number;
  className?: string;
}) {
  return (
    <span className={className ? `gform-chars ${className}` : "gform-chars"}>
      {Array.from(text).map((ch, index) => (
        <i key={index} style={{ animationDelay: `${0.08 + index * step}s` }}>
          {ch === " " ? "\u00a0" : ch}
        </i>
      ))}
      <span className="gform-caret">{"\u200b"}</span>
    </span>
  );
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

type ExtensionStoryProps = {
  clip?: StoryClip;
};

export function ExtensionStory({
  clip = "full",
}: ExtensionStoryProps) {
  const rootRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLElement>(null);
  const phase = useStoryPhase(barRef, rootRef, clip);
  const isAutofill = clip === "autofill";
  const isEditor = clip === "editor";

  return (
    <figure ref={rootRef} className="story" data-phase={phase} data-clip={clip}>
      <div className="story-glow" aria-hidden />
      <div className="story-window">
        <div className="story-top">
          <span className="story-dots" aria-hidden>
            <i />
            <i />
            <i />
          </span>
          <span className="story-url">
            <LockIcon />
            <span>docs.google.com/forms/d/e/viewform</span>
          </span>
        </div>

        <div className="story-body" aria-hidden>
          <div className="gform">
            <div className="gform-scroll">
              <div className="gform-head">
                <h3>Club interest form</h3>
                <p>Robotics club · spring sign-up</p>
                <em>* Required</em>
              </div>

              {SHORT.map((field) => (
                <div className="gform-q" key={field.label}>
                  <label>
                    {field.label}
                    <i>*</i>
                  </label>
                  <div className="gform-line">
                    <span className="gform-ph">Your answer</span>
                    <span className="gform-val">{field.value}</span>
                  </div>
                </div>
              ))}

              <div className="gform-q gform-q--long">
                <label>
                  Why do you want to join this club?
                  <i>*</i>
                </label>
                <div className="gform-line gform-line--long">
                  <span className="gform-ph">Your answer</span>
                  <span className="gform-essay">
                    {isEditor ? FORM_DRAFT : ESSAY_FILL}
                  </span>
                  {clip === "full" || isEditor ? (
                    <>
                      <img className="gform-panda" src="/logo.png" alt="" />
                      <Spark name="panda" />
                      <i className="gform-cursor gform-cursor--panda" />
                    </>
                  ) : null}
                </div>
                {!isAutofill ? (
                  <div className="gform-editor">
                    <aside className="gform-comments">
                      <header>
                        <span>Comments</span>
                        <b>×</b>
                      </header>
                      <p className="gform-empty">
                        Select text and click Comment to leave a note.
                      </p>
                      <div className="gform-note">
                        <q>{KEEP}</q>
                        <div className="gform-field gform-field--note">
                          <Chars
                            className="gform-chars--fix"
                            text={COMMENT}
                            step={0.107}
                          />
                        </div>
                        <b className="gform-post">
                          Comment
                          <Spark name="post" />
                          <i className="gform-cursor gform-cursor--post" />
                        </b>
                      </div>
                      <article className="gform-thread">
                        <q>{KEEP}</q>
                        <div className="gform-meta">
                          <strong>Maya</strong>
                          <time>Dec 12, 10:58 PM</time>
                        </div>
                        <p>{COMMENT}</p>
                        <div className="gform-replyrow">
                          <span>Reply…</span>
                          <b>Reply</b>
                        </div>
                      </article>
                    </aside>
                    <div className="gform-main">
                      <div className="gform-prose">
                        <i className="gform-cursor gform-cursor--flow" />
                        <div className="gform-bubble">
                          <b>B</b>
                          <i>I</i>
                          <u>U</u>
                          <span />
                          <em>
                            Comment
                            <Spark name="comment" />
                            <i className="gform-cursor gform-cursor--cbtn" />
                          </em>
                        </div>
                        <p className="gform-before">
                          {BEFORE}
                          <span className="gform-keep">
                            {KEEP}
                            <i className="gform-cursor gform-cursor--select" />
                          </span>
                        </p>
                        <p className="gform-after">
                          <del>
                            {BEFORE}
                            {KEEP}
                          </del>{" "}
                          <ins className="gform-closer">{CLOSER}</ins>
                          <ins className="gform-stream">
                            <Chars text={CLOSER} step={0.022} />
                          </ins>
                        </p>
                      </div>
                      <div className="gform-pop">
                        <p>You’ve written something similar in the past.</p>
                        <b>
                          Populate
                          <Spark name="pop" />
                        </b>
                        <i className="gform-cursor gform-cursor--pop" />
                      </div>
                      <div className="gform-footer">
                        <span className="gform-comments-btn">
                          Comments
                          <i className="gform-c-count"> (1)</i>
                        </span>
                        <span className="gform-agent-btn">
                          Agent
                          <Spark name="agent" />
                          <i className="gform-cursor gform-cursor--agent" />
                        </span>
                        <span className="gform-spacer" />
                        <span>Open doc</span>
                        <span className="is-primary">Done</span>
                      </div>
                    </div>
                    <aside className="gform-agent">
                      <div className="gform-tabs">
                        <span>+</span>
                        <span className="gform-hist" />
                        <em>
                          New chat
                          <b>×</b>
                        </em>
                      </div>
                      <div className="gform-agent-body">
                        <div className="gform-agent-empty">
                          <p>
                            Ask for an edit — suggestions appear in the draft.
                          </p>
                          <span>Improve clarity and flow.</span>
                          <span>Make this more concise.</span>
                        </div>
                        <div className="gform-ask">{AGENT_ASK}</div>
                        <div className="gform-writing">Writing…</div>
                        <div className="gform-reply">
                          Rewrote it to answer why you want to join.
                        </div>
                      </div>
                      <div className="gform-compose">
                        <div className="gform-field">
                          <span className="gform-compose-ph">
                            Ask the agent…
                          </span>
                          <Chars
                            className="gform-chars--ask"
                            text={AGENT_ASK}
                            step={0.073}
                          />
                        </div>
                        <b className="gform-send">
                          Send
                          <Spark name="send" />
                          <i className="gform-cursor gform-cursor--send" />
                        </b>
                      </div>
                    </aside>
                    <i className="gform-resize" />
                  </div>
                ) : null}
              </div>

              {!isAutofill ? (
                <div className="gform-q gform-q--next">
                  <label>
                    What do you bring to the table?
                    <i>*</i>
                  </label>
                  <div className="gform-line gform-line--long">
                    <span className="gform-ph">Your answer</span>
                    <span className="gform-essay gform-essay--next">
                      {ESSAY_NEXT}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>

            {!isEditor ? (
              <div className="gform-float">
                <b className="gform-go">
                  <span className="gform-go-label">Autofill with Padder</span>
                  <span className="gform-go-done">
                    {isAutofill ? "Filled 4" : "Filled 3"}
                  </span>
                  <Spark name="autofill" />
                </b>
                <span className="gform-undo">Clear Padder autofill</span>
                <i className="gform-cursor" />
              </div>
            ) : null}
          </div>
        </div>
        {clip === "full" ? (
          <div className="story-end">
            <img src="/logo.png" alt="" />
            <strong>Padder</strong>
            <p>Stop pasting into the box.</p>
          </div>
        ) : null}
        <div className="story-progress" aria-hidden>
          <i ref={barRef} />
        </div>
      </div>

      <p className="home-sr">
        {clip === "autofill"
          ? "Autofill with Padder fills short answers and the essay on a Google Form."
          : clip === "editor"
            ? "The form already has a draft. Click the waving panda to open the editor with that text ready, then comment and ask the agent — without a populate prompt."
            : "On one Google Form, Autofill with Padder fills first name, last name, and high school. The page scrolls to the club question, the panda waves and opens a blank editor, and Populate brings in an earlier answer. Comment and Agent rewrite the draft."}
      </p>
    </figure>
  );
}
