import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import "./home.css";
import "./privacy.css";

const CONTACT_HREF = "mailto:hoyoon@stanford.edu";
const CONTACT_EMAIL = "hoyoon@stanford.edu";
const PUBLISHER_EMAIL = "neopplyhq@gmail.com";

export function PrivacyPage() {
  const { user } = useAuth();

  return (
    <main className="home-page privacy-page">
      <header className="home-nav">
        <div className="home-nav__start">
          <Link to="/" className="home-brand" aria-label="Padder home">
            <img src="/logo.png" alt="" />
            <span>Padder</span>
          </Link>
        </div>
        <nav className="home-nav__links" aria-label="Privacy">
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

      <article className="privacy-doc">
        <p className="privacy-kicker">Legal</p>
        <h1>Privacy Policy</h1>
        <p className="privacy-updated">Last updated: December 19, 2026</p>
        <p>
          This policy explains how Padder collects, uses, stores, and shares
          information when you use the Padder website at{" "}
          <a href="https://www.padder.ai/">https://www.padder.ai</a>, the Padder
          Chrome extension, and related school or team features. Padder is an AI
          writing workspace for forms, documents, and schools.
        </p>
        <p>
          Contact: <a href={CONTACT_HREF}>{CONTACT_EMAIL}</a>. Chrome Web Store
          publisher: {PUBLISHER_EMAIL}.
        </p>

        <h2>1. Who this policy covers</h2>
        <p>
          This policy covers visitors to the Padder website, people who create a
          Padder account, people who install the Padder Chrome extension, and
          students or staff who use Padder through a school or organization.
        </p>

        <h2>2. Information we collect</h2>
        <h3>Personally identifiable information</h3>
        <p>
          If you sign in, Padder receives your name and email address. If you
          use form fill, saved details, or the on-page editor, Padder can also
          read answers you enter, such as name, email, phone number, address,
          date of birth, school, and essays. The editor can be used to draft
          emails too.
        </p>
        <h3>Website content</h3>
        <p>
          Padder reads the form questions, field text, copied text, and other
          page content needed to draft, autofill, remember answers, and sync a
          form with a Padder document. We also store documents, comments, and
          AI writing you create in Padder.
        </p>
        <h3>Web history</h3>
        <p>
          The extension reads the current tab’s URL and title, and the URL of a
          page you copy from, so it can run on that site and record paste
          sources. You can turn Padder off for a specific site from the
          extension popup.
        </p>
        <h3>User activity</h3>
        <p>
          Padder notices when you copy text, fill a field, or use the on-page
          editor, so it can save drafts, remember answers, and attach a paste
          source.
        </p>
        <h3>Schools and organizations</h3>
        <p>
          If you use Padder through a school or team, organization admins may
          see classroom membership, AI-use rules, and AI writing reports for
          student work in that organization.
        </p>

        <h2>3. How we use information</h2>
        <ul>
          <li>Provide the editor, Chrome extension, autofill, and document sync</li>
          <li>Remember form answers and restore drafts</li>
          <li>Show where pasted text and AI help came from</li>
          <li>Run AI features you ask for, such as matching, drafting, and rewriting</li>
          <li>Keep you signed in and apply your plan limits</li>
          <li>Provide classroom controls and AI reports to authorized school admins</li>
          <li>Secure the service, prevent abuse, and fix bugs</li>
        </ul>
        <p>
          We do not sell your personal information. We do not use extension data
          for personalized advertising, credit decisions, or lending.
        </p>

        <h2>4. Chrome extension</h2>
        <p>
          The Padder Chrome extension’s single purpose is to help you write and
          reuse your own answers on websites. It uses storage, tabs, scripting,
          alarms, and access to websites to provide the on-page editor, form
          memory, autofill, document sync, and paste-source tracking.
        </p>
        <p>
          Some extension data stays on your device in Chrome storage, including
          saved answers, site on/off settings, and recent copy records. When
          you are signed in and use a cloud feature, form
          questions, remembered answers, drafts, and document content can be
          sent to Padder’s servers.
        </p>
        <p>
          The extension’s use of information received from Google APIs follows
          the Chrome Web Store User Data Policy, including the Limited Use
          requirements.
        </p>

        <h2>5. Who we share information with</h2>
        <p>We share information only as needed to run Padder:</p>
        <ul>
          <li>Supabase, for authentication, database, and backend functions</li>
          <li>Google, for sign-in</li>
          <li>OpenAI and Groq, to process AI requests you make</li>
          <li>Vercel, for website hosting and analytics</li>
          <li>
            School or organization admins, for accounts and writing reports in
            that organization
          </li>
          <li>
            People you share a document or form draft with, according to the
            sharing settings you choose
          </li>
        </ul>
        <p>
          We may also disclose information if required by law, to protect
          Padder or others, or as part of a merger or sale of the service. AI
          providers process prompts and writing only to return the feature you
          requested.
        </p>

        <h2>6. Chrome Web Store Limited Use</h2>
        <p>
          Padder’s use of information received from the Chrome extension, and
          its transfer to other apps, complies with the Chrome Web Store User
          Data Policy, including the Limited Use requirements. We use that data
          only to provide or improve the extension’s writing, autofill, sync,
          and paste-source features. We do not transfer it for advertising. We
          do not allow humans to read your content except with your consent, for
          security, to comply with law, or in aggregated form that does not
          identify you.
        </p>

        <h2>7. Storage, retention, and your choices</h2>
        <p>
          Account data and documents stay in your Padder account until you
          delete them or close the account. Local extension data stays in Chrome
          until you clear it, turn answer tracking off, forget saved details, or
          uninstall the extension. Copy history can be cleared from the
          extension. You can disable Padder on a specific website.
        </p>
        <p>
          To access, correct, or delete personal information, use Padder
          settings or email <a href={CONTACT_HREF}>{CONTACT_EMAIL}</a>. School
          accounts may also be managed by the organization that provided them.
        </p>

        <h2>8. Security</h2>
        <p>
          We transmit data over HTTPS. Access to account data is limited to
          providing the service, and signed-in features use authenticated
          sessions. No method of storage or transmission is completely secure.
        </p>

        <h2>9. Children and schools</h2>
        <p>
          Padder is used by students, including through schools. If a school
          provides Padder to students, the school is responsible for obtaining
          any permission required for those student accounts. Contact us if you
          believe we have personal information from a child that should be
          deleted.
        </p>

        <h2>10. Changes</h2>
        <p>
          We may update this policy. The “Last updated” date at the top will
          change when we do. Continued use of Padder after an update means you
          accept the revised policy.
        </p>

        <h2>11. Contact</h2>
        <p>
          Questions about this policy:{" "}
          <a href={CONTACT_HREF}>{CONTACT_EMAIL}</a>
        </p>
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
