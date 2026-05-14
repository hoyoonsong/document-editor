import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import {
  DocxEditor,
  createEmptyDocument,
  type Comment,
  type Document,
  type Paragraph,
} from "@eigenpal/docx-js-editor";
import "@eigenpal/docx-js-editor/styles.css";
import { useAuth } from "../auth/AuthProvider";

type DemoContent = Paragraph["content"][number];

function demoRun(
  text: string,
  formatting: Record<string, unknown> = {},
): DemoContent {
  return {
    type: "run",
    content: [{ type: "text", text }],
    formatting: {
      fontSize: 22,
      fontSizeCs: 22,
      fontFamily: {
        ascii: "Arial",
        hAnsi: "Arial",
      },
      ...formatting,
    },
  } as DemoContent;
}

function demoParagraph(
  text: string,
  options: { styleId?: string; bold?: boolean; fontSize?: number } = {},
): Paragraph {
  return {
    type: "paragraph",
    content: [
      {
        type: "run",
        content: [{ type: "text", text }],
        formatting: {
          bold: options.bold,
          boldCs: options.bold,
          fontSize: options.fontSize ?? 22,
          fontSizeCs: options.fontSize ?? 22,
          fontFamily: {
            ascii: "Arial",
            hAnsi: "Arial",
          },
        },
      },
    ],
    formatting: {
      styleId: options.styleId,
      lineSpacing: 276,
    },
  };
}

function demoComment(id: number, text: string, author: string): Comment {
  return {
    id,
    author,
    initials: author
      .split(/\s+/)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase(),
    date: new Date().toISOString(),
    content: [demoParagraph(text)],
  };
}

function createHomeDemoDocument(): Document {
  const doc = createEmptyDocument();
  doc.package.document.content = [
    demoParagraph("AI in Writing Done Right", {
      styleId: "Heading1",
      bold: true,
      fontSize: 40,
    }),
    {
      type: "paragraph",
      content: [
        demoRun("This is the same document editor experience "),
        demoRun("students, writers, and teachers", {
          bold: true,
          boldCs: true,
        }),
        demoRun(
          " use in the product. Try typing, formatting, commenting, and editing here.",
        ),
      ],
      formatting: { lineSpacing: 276 },
    },
    demoParagraph("Peace of mind for classrooms", {
      styleId: "Heading2",
      bold: true,
      fontSize: 30,
    }),
    {
      type: "paragraph",
      content: [
        demoRun("Give students powerful AI support while giving teachers "),
        { type: "commentRangeStart", id: 1 },
        demoRun("visibility into process"),
        { type: "commentRangeEnd", id: 1 },
        demoRun(", authorship signals, revision, and pasted content."),
      ],
      formatting: { lineSpacing: 276 },
    },
    {
      type: "paragraph",
      content: [
        demoRun("Generic AI shortcuts", {
          strike: true,
        }),
        demoRun(
          " become guided revision, teacher context, and writing that still sounds like the student.",
        ),
      ],
      formatting: { lineSpacing: 276 },
    },
    {
      type: "paragraph",
      content: [
        demoRun("AI tutor note: "),
        { type: "commentRangeStart", id: 2 },
        demoRun("strengthen the claim with one concrete example", {
          underline: { style: "single", color: null },
        }),
        { type: "commentRangeEnd", id: 2 },
        demoRun(" before turning it in."),
      ],
      formatting: { lineSpacing: 276 },
    },
    demoParagraph(
      "Demo note: your edits here are local only and reset when the page refreshes.",
    ),
  ];
  doc.package.document.comments = [
    demoComment(
      1,
      "This is the kind of process visibility teachers need without blocking students from using helpful AI.",
      "Ms. Rivera",
    ),
    demoComment(
      2,
      "Great place for the writing tutor to coach revision instead of writing the paragraph for the student.",
      "Writing Tutor",
    ),
  ];
  return doc;
}

export function HomePage() {
  const { user, profile } = useAuth();
  const ctaHref = user ? "/dashboard" : "/login";
  const ctaLabel = user ? "Open dashboard" : "Start writing";
  const [demoDocument, setDemoDocument] = useState<Document | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDemoDocument(createHomeDemoDocument());
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <main className="home-page">
      <header className="home-nav">
        <Link
          to="/"
          className="home-brand"
          aria-label="Document Editor AI home"
        >
          <img src="/logo.png" alt="" className="home-brand__logo" />
          <span>Document Editor AI</span>
        </Link>
        <nav className="home-nav__links" aria-label="Homepage navigation">
          <a href="#features">Features</a>
          <a href="#demo">Demo</a>
          <a href="#agents">AI agents</a>
          <a href="#report">AI report</a>
          {user ? (
            <span className="home-nav__plan">
              Plan: {profile?.subscription_tier ?? "free"}
            </span>
          ) : null}
          <Link to={ctaHref} className="home-btn home-btn--ghost">
            {ctaLabel}
          </Link>
        </nav>
      </header>

      <section className="home-hero">
        <div className="home-hero__copy">
          <p className="home-eyebrow">
            The document editor for the next generation
          </p>
          <h1>AI in writing done right.</h1>
          <p className="home-hero__sub">
            Programmers have Cursor. Writers have Document Editor AI.
          </p>
          <div className="home-hero__actions">
            <Link to={ctaHref} className="home-btn home-btn--primary">
              {ctaLabel}
            </Link>
            <a href="#demo" className="home-btn home-btn--secondary">
              Live demo
            </a>
          </div>
        </div>

        <div
          className="home-paper-stage"
          aria-label="Animated document preview"
        >
          <div className="home-paper">
            <div className="home-paper__toolbar" aria-hidden>
              <span />
              <span />
              <span />
            </div>
            <p className="home-paper__old">a document editor for the future</p>
            <p className="home-paper__new">
              a document editor that thinks with you
            </p>
            <div className="home-paper__cursor" aria-hidden />
            <div className="home-paper__note home-paper__note--agent">
              Writing tutor: tighten the claim and keep your voice.
            </div>
            <div className="home-paper__note home-paper__note--report">
              AI report: 3 external paste flags, 2 unclear citations.
            </div>
          </div>
        </div>
      </section>

      <section id="features" className="home-section">
        <div className="home-section__head">
          <p className="home-eyebrow">Built for schools</p>
          <h2>Peace of mind for classrooms.</h2>
          <p className="home-section__copy">
            Give students powerful AI support while giving teachers visibility
            into process, authorship signals, revision, and pasted content.
          </p>
        </div>
        <div className="home-feature-grid">
          <article className="home-card">
            <span className="home-card__icon">01</span>
            <h3>Students get support</h3>
            <p>
              Writing help lives inside the document, so AI can coach structure,
              clarity, citations, and revision without replacing the writer.
            </p>
          </article>
          <article className="home-card">
            <span className="home-card__icon">02</span>
            <h3>AI Report - Full Transparency</h3>
            <p>
              AI Report shows the story behind the work: pasted text, authorship
              signals, comments, outlines, and revision context.
            </p>
          </article>
          <article className="home-card">
            <span className="home-card__icon">03</span>
            <h3>Schools get confidence</h3>
            <p>
              Schools can adopt AI writing tools without giving up trust,
              process visibility, or a familiar classroom workflow.
            </p>
          </article>
        </div>
        <div className="home-school-cta">
          <div>
            <span className="home-school-cta__eyebrow">
              Schools, districts, and universities:
            </span>
            <strong>Teach writing in the age of AI the right way</strong>
            <span>
              Let's talk about enterprise accounts, school accounts, and writing
              policies that match your needs
            </span>
          </div>
          <a
            className="home-btn home-btn--primary"
            href="mailto:hoyoon@stanford.edu?subject=Document%20Editor%20AI%20for%20schools"
          >
            Contact us
          </a>
        </div>
      </section>

      <section id="demo" className="home-section home-demo-section">
        <div className="home-section__head">
          <p className="home-eyebrow">Live demo</p>
          <h2>The editor is the product.</h2>
          <p className="home-section__copy">
            Not reinventing the wheel, just making it better. Try it!
          </p>
        </div>
        <div className="home-demo-frame">
          <DocxEditor
            document={demoDocument}
            documentName="Live Demo Document"
            author="Demo Writer"
            showToolbar
            showRuler
            showOutline={false}
            showOutlineButton={false}
            showPrintButton={false}
            initialZoom={0.72}
            onSave={() => undefined}
            className="home-demo-editor"
            editorLeftPanelReservePx={190}
            editorLeftPanel={
              <aside className="home-demo-outline" aria-label="Demo outline">
                <span className="home-demo-outline__eyebrow">Outline</span>
                <a href="#demo">AI in Writing Done Right</a>
                <a href="#demo">Peace of mind for classrooms</a>
                <a href="#demo">Guided revision</a>
              </aside>
            }
            renderLogo={() => (
              <img src="/logo.png" alt="" className="home-demo-logo" />
            )}
            loadingIndicator={
              <div className="home-demo-loading">Loading live demo...</div>
            }
          />
        </div>
      </section>

      <section id="agents" className="home-section home-section--dark">
        <div className="home-split">
          <div>
            <p className="home-eyebrow">Embedded AI agents</p>
            <h2>No more AI Slop in Writing</h2>
          </div>
          <div className="home-agent-list">
            <div>
              <strong>Trained on your writing</strong>
              <span>
                All of your writing is used to train the AI to help you. The
                more you write, the better the AI gets.
              </span>
            </div>
            <div>
              <strong>Research Agent</strong>
              <span>
                Finds most up to date sources, citations, and evidence to
                support your writing. No Hallucinations.
              </span>
            </div>
            <div>
              <strong>Document agent</strong>
              <span>
                Comments on paragraphs, proposes edits, and works with document
                context.
              </span>
            </div>
          </div>
        </div>
      </section>

      <section id="report" className="home-section">
        <div className="home-report-preview">
          <div>
            <p className="home-eyebrow">Turned in with the document</p>
            <h2>AI Report</h2>
            <p>
              Because writing is done in the document, for the first time in
              history, an AI Report can be 100% sure and shows the complete
              story behind the work from pasted text to AI usage.
            </p>
            <Link to={ctaHref} className="home-btn home-btn--primary">
              Try it now
            </Link>
          </div>
          <div className="home-report-card" aria-hidden>
            <div className="home-report-card__top">
              <span>AI report</span>
              <b>Live</b>
            </div>
            <div className="home-report-card__page">
              <div className="home-report-essay">
                <h3>Essay Draft: The Promise and Risk of AI in Schools</h3>
                <p>
                  Schools should treat AI as a writing tool, not a replacement
                  for student thinking. When used well, AI can help students
                  revise claims, organize evidence, and understand feedback.
                </p>
                <p>
                  <span className="home-report-mark home-report-mark--paste">
                    Artificial intelligence systems can generate fluent prose at
                    scale, changing how learners draft, edit, and submit written
                    work.
                  </span>
                </p>
                <p>
                  The student then revised the paragraph to connect the source
                  to the class argument. The technology gives students support
                  while still making the writing process visible.
                  <span className="home-report-mark home-report-mark--ai">
                    This balance matters because classrooms need both trust and
                    room for experimentation.
                  </span>
                </p>
                <p>
                  <span className="home-report-mark home-report-mark--tutor">
                    In a ninth grade English class, that could mean using AI to
                    strengthen a topic sentence, then showing the teacher
                    exactly where the support happened.
                  </span>
                </p>
                <div className="home-report-legend">
                  <span>
                    <b className="is-paste" /> Pasted text
                  </span>
                  <span>
                    <b className="is-ai" /> AI usage
                  </span>
                  <span>
                    <b className="is-tutor" /> AI tutor help
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <footer className="home-footer">
        <div>
          <Link to="/" className="home-footer__brand">
            <img src="/logo.png" alt="" />
            <span>Document Editor AI</span>
          </Link>
          <p>
            Cursor for writing: an AI document editor for students, teachers,
            schools, and anyone who wants better writing without AI slop.
          </p>
        </div>
        <nav className="home-footer__links" aria-label="Footer navigation">
          <a href="#features">About</a>
          <a href="#features">Schools</a>
          <a href="#demo">Live demo</a>
          <a href="#report">AI report</a>
          <a href="mailto:hoyoon@stanford.edu">Contact</a>
          <Link to="/login">Sign in</Link>
        </nav>
      </footer>
    </main>
  );
}
