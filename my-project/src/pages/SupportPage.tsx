import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import "./home.css";
import "./support.css";

const SUPPORT_EMAIL = "padder@neopply.com";
const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}`;
const SUPPORT_FORM_URL =
  "https://www.neopply.com/programs/401b2bf0-6741-4905-aeaa-14e59b69c09f/apply";

export function SupportPage() {
  const { user } = useAuth();

  return (
    <main className="home-page support-page">
      <header className="home-nav">
        <div className="home-nav__start">
          <Link to="/" className="home-brand" aria-label="Padder home">
            <img src="/logo.png" alt="" />
            <span>Padder</span>
          </Link>
        </div>
        <nav className="home-nav__links" aria-label="Support">
          <Link to="/pricing">Pricing</Link>
          <Link
            to={user ? "/dashboard" : "/login"}
            className="home-btn home-btn--primary"
            style={{ color: "white" }}
          >
            {user ? "Open dashboard" : "Get Padder"}
          </Link>
        </nav>
      </header>

      <article className="support-doc">
        <p className="support-kicker">Help</p>
        <h1>Support</h1>
        <p className="support-lead">
          Questions, bugs, or account issues? Email us and we will get back to
          you.
        </p>

        <section className="support-card" aria-labelledby="support-email-heading">
          <h2 id="support-email-heading">Email</h2>
          <p>
            <a className="support-email" href={SUPPORT_MAILTO}>
              {SUPPORT_EMAIL}
            </a>
          </p>
        </section>

        <section className="support-card" aria-labelledby="support-form-heading">
          <h2 id="support-form-heading">Support form</h2>
          <p>
            You can also send a request with details and screenshots. The form
            opens on Neopply.
          </p>
          <a
            className="home-btn home-btn--primary support-form-btn"
            href={SUPPORT_FORM_URL}
            target="_blank"
            rel="noreferrer"
          >
            Open support form
          </a>
        </section>
      </article>

      <footer className="home-footer">
        <div>
          <Link to="/" className="home-footer__brand">
            <img src="/logo.png" alt="" />
            <span>Padder</span>
          </Link>
          <p>Writing with AI, not by AI.</p>
        </div>
        <nav className="home-footer__links" aria-label="Footer">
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
