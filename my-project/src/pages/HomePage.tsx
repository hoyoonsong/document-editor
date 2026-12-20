import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CitationStory } from "../components/home/CitationStory";
import { ExtensionStory } from "../components/home/ExtensionStory";
import { HeroPanda } from "../components/home/HeroPanda";
import { SchoolControlStory } from "../components/home/SchoolControlStory";
import { SchoolsOnboardPreview } from "../components/home/SchoolsOnboardPreview";
import { SyncStory } from "../components/home/SyncStory";
import { useAuth } from "../auth/AuthProvider";
import { adminConsoleHref, isDocsHost, isEdHost } from "../lib/padderHosts";
import { isPlatformAdmin } from "../lib/platformAdmin";
import "./home.css";

type ProductTab = "extension" | "editor" | "schools";

/** Override with VITE_CHROME_EXTENSION_URL when the listing is live. */
const CHROME_STORE_URL =
  import.meta.env.VITE_CHROME_EXTENSION_URL ??
  "https://chromewebstore.google.com/";

const ROTATING_PHRASES = [
  "college applications",
  "online forms",
  "scholarship essays",
  "Common App",
  "club applications",
] as const;

const ROTATE_MS = 2800;
const SCHOOL_SETUP_HREF = "/schools/setup";

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function parseProductParam(value: string | null): ProductTab | null {
  if (value === "extension") return "extension";
  if (value === "editor" || value === "document") return "editor";
  if (value === "schools" || value === "school" || value === "ed") {
    return "schools";
  }
  return null;
}

function initialProductTab(searchProduct: string | null): ProductTab {
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (isEdHost(host)) return "schools";
    if (isDocsHost(host)) return "editor";
  }
  return parseProductParam(searchProduct) ?? "extension";
}

function ChromeWebStoreIcon() {
  return (
    <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden>
      <circle cx="24" cy="24" r="20" fill="#fff" />
      <path
        fill="#EA4335"
        d="M24 4a20 20 0 0 0-17.32 10l8.66 15A10 10 0 0 1 24 14h17.32A20 20 0 0 0 24 4Z"
      />
      <path
        fill="#FBBC04"
        d="M6.68 14A20 20 0 0 0 24 44a20 20 0 0 0 15.32-7.2l-8.66-15A10 10 0 0 1 14 29Z"
      />
      <path
        fill="#34A853"
        d="M39.32 36.8A20 20 0 0 0 41.32 14H24a10 10 0 0 1 8.66 15Z"
      />
      <circle cx="24" cy="24" r="8" fill="#fff" />
      <circle cx="24" cy="24" r="6" fill="#4285F4" />
    </svg>
  );
}

function RotatingSlogan() {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    const id = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % ROTATING_PHRASES.length);
    }, ROTATE_MS);
    return () => window.clearInterval(id);
  }, []);

  return (
    <h1 className="home-hero__title">
      <span className="home-hero__stem">A smarter way to write</span>
      <span className="home-hero__wheel" aria-live="polite">
        <span key={ROTATING_PHRASES[index]} className="home-hero__wheel-item">
          {ROTATING_PHRASES[index]}
        </span>
      </span>
    </h1>
  );
}

function LiteracySection() {
  return (
    <section
      id="literacy"
      className="home-feature home-band home-band--literacy"
    >
      <div className="home-band__inner">
        <div className="home-feature__copy">
          <h2>
            AI that works with students, <br />
            <span className="home-hero__accent">not for them.</span>
          </h2>
        </div>
        <div className="home-terms" aria-hidden>
          <div className="home-terms__card">
            <span className="home-terms__label">Classroom AI bans</span>
            <p>No AI.</p>
          </div>
          <span className="home-terms__arrow" />
          <div className="home-terms__card home-terms__card--padder">
            <span className="home-terms__brand">
              <img src="/logo.png" alt="" />
              Padder
            </span>
            <p>AI on your terms.</p>
          </div>
          <span className="home-terms__arrow home-terms__arrow--accent" />
          <div className="home-terms__card">
            <span className="home-terms__label">Workplace expectations</span>
            <p>Know AI.</p>
          </div>
        </div>
      </div>
    </section>
  );
}

function SchoolsReportSection() {
  return (
    <section
      id="report"
      className="home-feature home-band home-band--report home-band--report-peak"
    >
      <div className="home-band__inner">
        <div className="home-feature__copy">
          <h2>AI Report: down to the source</h2>
          <p className="home-hero__sub">
            Others predict AI authorship. We know where it came from.
          </p>
        </div>
        <div
          className="home-report-card home-report-card--solo home-report-card--peak home-report-card--scan"
          aria-hidden
        >
          <div className="home-report-card__top">
            <span>AI report</span>
            <b>Generated by Padder</b>
          </div>
          <div className="home-report-card__page">
            <div className="home-report-scan" />
            <div className="home-report-watermark">Watermark found</div>
            <div className="home-report-essay">
              <h3>Essay Draft: The Promise and Risk of AI in Schools</h3>
              <p>
                Schools should treat AI as a writing tool, not a replacement for
                student thinking. When used well, AI can help students revise
                claims, organize evidence, and understand feedback.
              </p>
              <p>
                <span className="home-report-mark home-report-mark--paste">
                  Artificial intelligence systems can generate fluent prose at
                  scale, changing how learners draft, edit, and submit written
                  work.
                </span>
                <span className="home-report-source">
                  Pasted from en.wikipedia.org
                </span>
              </p>
              <p>
                The student then revised the paragraph to connect the source to
                the class argument. The technology gives students support while
                still making the writing process visible.
                <span className="home-report-mark home-report-mark--ai home-report-mark--watermark">
                  This balance matters because classrooms need both trust and
                  room for experimentation.
                </span>
              </p>
              <p>
                <span className="home-report-mark home-report-mark--tutor">
                  In a ninth grade English class, that could mean using AI to
                  strengthen a topic sentence, then showing the teacher exactly
                  where the support happened.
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
                <span>
                  <b className="is-watermark" /> Watermark
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function HomePage() {
  const { user, profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [product, setProduct] = useState<ProductTab>(() =>
    initialProductTab(searchParams.get("product")),
  );

  const ctaHref = user ? "/dashboard" : "/login";
  const ctaLabel = user ? "Open dashboard" : "Get Padder";
  const schoolsHref =
    profile?.organization_id && isPlatformAdmin(profile.role)
      ? adminConsoleHref()
      : profile?.organization_id
        ? "/dashboard"
        : SCHOOL_SETUP_HREF;
  const schoolsCtaLabel =
    profile?.organization_id && isPlatformAdmin(profile.role)
      ? "Open school"
      : profile?.organization_id
        ? "Open dashboard"
        : "Create school admin";

  useEffect(() => {
    const fromQuery = parseProductParam(searchParams.get("product"));
    if (fromQuery) {
      setProduct(fromQuery);
      return;
    }
    const host = window.location.hostname;
    if (isEdHost(host)) {
      setProduct("schools");
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set("product", "schools");
      setSearchParams(nextParams, { replace: true });
      return;
    }
    if (isDocsHost(host)) {
      setProduct("editor");
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set("product", "editor");
      setSearchParams(nextParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  function selectProduct(next: ProductTab) {
    setProduct(next);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("product", next);
    setSearchParams(nextParams, { replace: true });
  }

  return (
    <main className="home-page">
      <header className="home-nav">
        <div className="home-nav__start">
          <Link to="/" className="home-brand" aria-label="Padder home">
            <img src="/logo.png" alt="" />
            <span>Padder</span>
          </Link>
          <div
            className="home-product-tabs home-product-tabs--nav"
            role="tablist"
            aria-label="Padder products"
          >
            <button
              type="button"
              role="tab"
              id="tab-extension"
              aria-selected={product === "extension"}
              aria-controls="panel-extension"
              className={
                product === "extension"
                  ? "home-product-tab is-active"
                  : "home-product-tab"
              }
              onClick={() => selectProduct("extension")}
            >
              Extension
            </button>
            <button
              type="button"
              role="tab"
              id="tab-editor"
              aria-selected={product === "editor"}
              aria-controls="panel-editor"
              className={
                product === "editor"
                  ? "home-product-tab is-active"
                  : "home-product-tab"
              }
              onClick={() => selectProduct("editor")}
            >
              Document editor
            </button>
            <button
              type="button"
              role="tab"
              id="tab-schools"
              aria-selected={product === "schools"}
              aria-controls="panel-schools"
              className={
                product === "schools"
                  ? "home-product-tab is-active"
                  : "home-product-tab"
              }
              onClick={() => selectProduct("schools")}
            >
              Schools
            </button>
          </div>
        </div>
        <nav className="home-nav__links" aria-label="Homepage">
          <Link to="/pricing">Pricing</Link>
          {product === "schools" ? (
            schoolsHref.startsWith("http") ? (
              <a
                href={schoolsHref}
                className="home-btn home-btn--primary"
                style={{ color: "white" }}
              >
                {schoolsCtaLabel}
              </a>
            ) : (
              <Link
                to={schoolsHref}
                className="home-btn home-btn--primary"
                style={{ color: "white" }}
              >
                {schoolsCtaLabel}
              </Link>
            )
          ) : (
            <Link
              to={ctaHref}
              className="home-btn home-btn--primary"
              style={{ color: "white" }}
            >
              {ctaLabel}
            </Link>
          )}
        </nav>
      </header>

      {product === "extension" ? (
        <section className="home-hero home-hero--mascot home-band home-band--hero">
          <div className="home-band__inner">
            <div className="home-hero__pair">
              <HeroPanda />
              <div className="home-hero__copy">
                <RotatingSlogan />

                <div className="home-hero__actions">
                  <a
                    className="home-btn home-btn--chrome"
                    href={CHROME_STORE_URL}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ChromeWebStoreIcon />
                    Add to Chrome. It's free!
                  </a>
                  <a className="home-hero__see" href="#autofill">
                    See how ↓
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section>
      ) : product === "editor" ? (
        <section className="home-hero home-hero--mascot home-band home-band--docs-hero">
          <div className="home-band__inner">
            <div className="home-hero__pair home-hero__pair--copy-first">
              <div className="home-hero__copy">
                <h1 className="home-hero__title home-hero__title--static">
                  Built for writers <br />
                  <span className="home-hero__accent">in the AI world.</span>
                </h1>

                <div className="home-hero__actions">
                  <Link to={ctaHref} className="home-btn home-btn--primary">
                    {user ? ctaLabel : "Start writing"}
                  </Link>
                  <a className="home-hero__see" href="#cite">
                    See how ↓
                  </a>
                </div>
              </div>
              <HeroPanda src="/padder-editor.mp4" />
            </div>
          </div>
        </section>
      ) : (
        <section className="home-hero home-hero--mascot home-band home-band--ed-hero">
          <div className="home-band__inner">
            <div className="home-hero__pair">
              <HeroPanda src="/padder-schools.mp4" />
              <div className="home-hero__copy">
                <h1 className="home-hero__title home-hero__title--static">
                  Keep teaching your way. <br />
                  <span className="home-hero__accent">
                    We&apos;ll handle the AI.
                  </span>
                </h1>

                <div className="home-hero__actions">
                  {schoolsHref.startsWith("http") ? (
                    <a
                      href={schoolsHref}
                      className="home-btn home-btn--primary"
                    >
                      {profile?.organization_id
                        ? schoolsCtaLabel
                        : "Padder for Schools"}
                    </a>
                  ) : (
                    <Link
                      to={schoolsHref}
                      className="home-btn home-btn--primary"
                    >
                      {profile?.organization_id
                        ? schoolsCtaLabel
                        : "Padder for Schools"}
                    </Link>
                  )}
                  <a className="home-hero__see" href="#literacy">
                    See how ↓
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {product === "extension" ? (
        <div
          id="panel-extension"
          role="tabpanel"
          aria-labelledby="tab-extension"
          className="home-features"
        >
          <section
            id="autofill"
            className="home-feature home-band home-band--autofill"
          >
            <div className="home-band__inner">
              <div className="home-feature__copy">
                <h2>Fill the form in one click</h2>
                <p>We remember your form answers and fill them in for you.</p>
              </div>
              <ExtensionStory clip="autofill" />
            </div>
          </section>

          <section
            id="editor-demo"
            className="home-feature home-band home-band--editor"
          >
            <div className="home-band__inner">
              <div className="home-feature__copy">
                <h2>Why paste into a separate doc?</h2>
                <p>Draft, comment, share, and rewrite — on the form.</p>
              </div>
              <ExtensionStory clip="editor" />
            </div>
          </section>

          <section id="sync" className="home-feature home-band home-band--sync">
            <div className="home-band__inner">
              <div className="home-feature__copy">
                <h2>Forms sync with your document</h2>
                <p>Edit in the document. The form answer updates with it.</p>
              </div>
              <SyncStory />
            </div>
          </section>
        </div>
      ) : product === "editor" ? (
        <div
          id="panel-editor"
          role="tabpanel"
          aria-labelledby="tab-editor"
          className="home-features"
        >
          <section id="cite" className="home-feature home-band home-band--cite">
            <div className="home-band__inner">
              <div className="home-feature__copy">
                <h2>Your favorite editor, upgraded</h2>
                <p>More than ChatGPT or Claude. For less $.</p>
              </div>
              <CitationStory />
            </div>
          </section>
        </div>
      ) : (
        <div
          id="panel-schools"
          role="tabpanel"
          aria-labelledby="tab-schools"
          className="home-features"
        >
          <LiteracySection />

          <section
            id="school-control"
            className="home-feature home-band home-band--schools"
          >
            <div className="home-band__inner">
              <div className="home-feature__copy">
                <h2>Set the rules</h2>
                <p>If students break them, our AI report system knows!</p>
              </div>
              <SchoolControlStory />
            </div>
          </section>

          <SchoolsReportSection />

          <section
            id="school-start"
            className="home-feature home-band home-band--school-start"
          >
            <div className="home-band__inner">
              <div className="home-feature__copy">
                <h2>Get started</h2>
                <p>All this for just $1.99 per student/year.</p>
                <br />
                <SchoolsOnboardPreview setupHref={SCHOOL_SETUP_HREF} />
              </div>
            </div>
          </section>
        </div>
      )}

      <footer className="home-footer">
        <div>
          <Link to="/" className="home-footer__brand">
            <img src="/logo.png" alt="" />
            <span>Padder</span>
          </Link>
          <p>Writing with AI, not by AI.</p>
        </div>
        <nav className="home-footer__links" aria-label="Footer">
          <button
            type="button"
            className="home-footer__link"
            onClick={() => selectProduct("extension")}
          >
            Extension
          </button>
          <button
            type="button"
            className="home-footer__link"
            onClick={() => selectProduct("editor")}
          >
            Document editor
          </button>
          <button
            type="button"
            className="home-footer__link"
            onClick={() => selectProduct("schools")}
          >
            Schools
          </button>
          <Link to="/pricing">Pricing</Link>
          <Link to="/organizations">Organizations</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/support">Support</Link>
          <Link to="/login">Sign in</Link>
        </nav>
      </footer>
    </main>
  );
}
