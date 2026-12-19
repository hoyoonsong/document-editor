import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { adminConsoleHref } from "../lib/padderHosts";
import { isPlatformAdmin } from "../lib/platformAdmin";
import { formatSchoolUsd, SCHOOL_PRICE_USD } from "../lib/schoolPrice";
import "./home.css";
import "./pricing.css";

const SCHOOL_SETUP_HREF = "/schools/setup";
const CONTACT_HREF = "mailto:hoyoon@stanford.edu";

export function OrganizationsPage() {
  const { user, profile } = useAuth();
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
        : "Set up a school";

  useEffect(() => {
    const previous = document.title;
    document.title = "Organizations · Padder";
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <main className="home-page pricing-page">
      <header className="home-nav">
        <div className="home-nav__start">
          <Link to="/" className="home-brand" aria-label="Padder home">
            <img src="/logo.png" alt="" />
            <span>Padder</span>
          </Link>
        </div>
        <nav className="home-nav__links" aria-label="Organizations">
          <Link to="/pricing">Personal pricing</Link>
          <Link
            to={user ? "/dashboard" : "/login"}
            className="home-btn home-btn--primary"
            style={{ color: "white" }}
          >
            {user ? "Open dashboard" : "Get Padder"}
          </Link>
        </nav>
      </header>

      <section className="pricing-hero home-band">
        <div className="home-band__inner">
          <h1>Padder for schools and teams.</h1>
          <p className="pricing-hero__sub">
            Classroom controls, AI reports, and higher limits for organizations.
          </p>
        </div>
      </section>

      <section className="pricing-plans" aria-label="Organization plans">
        <div className="home-band__inner pricing-plans__grid pricing-plans__grid--two">
          <article className="pricing-card pricing-card--featured">
            <p className="pricing-card__badge">Schools</p>
            <p className="pricing-card__name">Schools</p>
            <p className="pricing-card__price">
              {formatSchoolUsd(SCHOOL_PRICE_USD)}
              <span>/student/year</span>
            </p>
            {schoolsHref.startsWith("http") ? (
              <a href={schoolsHref} className="home-btn home-btn--primary">
                {schoolsCtaLabel}
              </a>
            ) : (
              <Link to={schoolsHref} className="home-btn home-btn--primary">
                {schoolsCtaLabel}
              </Link>
            )}
            <ul className="pricing-card__list">
              <li>Writing tools for students and teachers</li>
              <li>Writing-style memory</li>
              <li>Source citer and Research bot when they ship</li>
              <li>Org rules for AI use</li>
              <li>Class AI reports</li>
              <li>Watermark checks</li>
              <li>Billed yearly by student seat</li>
            </ul>
          </article>

          <article className="pricing-card">
            <p className="pricing-card__badge">Enterprise</p>
            <p className="pricing-card__name">Enterprise</p>
            <p className="pricing-card__price">
              Custom
              <span>/team</span>
            </p>
            <a href={CONTACT_HREF} className="home-btn home-btn--ghost">
              Contact us
            </a>
            <ul className="pricing-card__list">
              <li>Higher AI limits for a team</li>
              <li>Admin controls</li>
              <li>Help setting up seats and billing</li>
            </ul>
          </article>
        </div>
        <p className="pricing-org-link">
          Looking for a personal plan? <Link to="/pricing">See pricing</Link>.
        </p>
      </section>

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
          <a href={CONTACT_HREF}>Contact</a>
          <Link to="/login">Sign in</Link>
        </nav>
      </footer>
    </main>
  );
}
