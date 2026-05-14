/* eslint-disable react-hooks/set-state-in-effect -- sync list when auth resolves */
import { Link } from "react-router-dom";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../auth/AuthProvider";

type DocRow = {
  id: string;
  title: string;
  updated_at: string;
};

function firstNameFromProfile(
  profile: ReturnType<typeof useAuth>["profile"],
  fallbackEmail?: string | null,
) {
  const fullName = profile?.full_name?.trim();
  if (fullName) return fullName.split(/\s+/)[0];
  const email = profile?.email ?? fallbackEmail;
  return email?.split("@")[0] || "there";
}

function greetingForNow() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export function LanderPage() {
  const { user, profile, loading, signOut } = useAuth();
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [creating, setCreating] = useState(false);
  const [checkoutErr, setCheckoutErr] = useState<string | null>(null);

  useEffect(() => {
    if (!user?.id) {
      setDocs([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from("documents")
        .select("id,title,updated_at")
        .eq("owner_id", user.id)
        .order("updated_at", { ascending: false })
        .limit(24);
      if (!cancelled && data) setDocs(data as DocRow[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const createBlank = useCallback(async () => {
    if (!user?.id) return;
    setCreating(true);
    const { data, error } = await supabase
      .from("documents")
      .insert({
        owner_id: user.id,
        title: "Untitled document",
      })
      .select("id")
      .single();
    setCreating(false);
    if (error || !data) return;
    window.location.href = `/document/${data.id}`;
  }, [user]);

  const openCheckout = useCallback(async () => {
    setCheckoutErr(null);
    const { data, error } = await supabase.functions.invoke<{ url?: string }>(
      "create-checkout-session",
      { body: {} },
    );
    if (error) {
      setCheckoutErr(error.message);
      return;
    }
    if (data?.url) window.location.href = data.url;
  }, []);

  const fmtDate = (iso: string) => {
    try {
      return new Date(iso).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
    } catch {
      return iso;
    }
  };

  const displayName = firstNameFromProfile(profile, user?.email);

  return (
    <div className="lander">
      <header className="lander-topbar">
        <Link to="/" className="lander-brand">
          <img
            src="/logo.png"
            alt=""
            width={36}
            height={36}
            className="lander-brand__logo"
          />
          <span className="lander-brand__text">Document Editor AI</span>
        </Link>
        <div className="lander-topbar__actions">
          {loading ? (
            <span className="lander-muted">Loading…</span>
          ) : user ? (
            <>
              <span className="lander-tier">
                Plan: {profile?.subscription_tier ?? "free"}
              </span>
              {profile?.subscription_tier === "free" ? (
                <button
                  type="button"
                  className="lander-btn lander-btn--gold"
                  onClick={() => void openCheckout()}
                >
                  Upgrade
                </button>
              ) : null}
              <Link
                className="lander-btn lander-btn--ghost"
                to="/settings/integrations"
              >
                Integrations
              </Link>
              {profile?.role === "admin" ? (
                <Link className="lander-btn lander-btn--ghost" to="/admin">
                  Admin
                </Link>
              ) : null}
              <button
                type="button"
                className="lander-btn lander-btn--ghost"
                onClick={() => void signOut()}
              >
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link className="lander-btn lander-btn--ghost" to="/login">
                Sign in with Google
              </Link>
            </>
          )}
        </div>
      </header>

      <section className="lander-hero">
        <h1 className="lander-hero__title">
          {greetingForNow()}, {displayName}
        </h1>
        {checkoutErr ? <p className="lander-error">{checkoutErr}</p> : null}
      </section>

      <section className="lander-section lander-section--muted">
        <div className="lander-section__head">
          <h2>Start a new document</h2>
        </div>
        <div className="lander-templates">
          <button
            type="button"
            className="lander-template-card lander-template-card--blank"
            onClick={() => void createBlank()}
            disabled={!user?.id || creating}
          >
            <span className="lander-template-card__plus" aria-hidden>
              +
            </span>
            <span className="lander-template-card__label">Blank document</span>
          </button>
          <div className="lander-template-card lander-template-card--placeholder">
            <span className="lander-template-card__label">Essay</span>
            <span className="lander-template-card__hint">Soon</span>
          </div>
          <div className="lander-template-card lander-template-card--placeholder">
            <span className="lander-template-card__label">Report</span>
            <span className="lander-template-card__hint">Soon</span>
          </div>
        </div>
        {!user?.id ? (
          <p className="lander-hint">
            <Link to="/login">Sign in</Link> to create and sync documents.
          </p>
        ) : null}
      </section>

      <section className="lander-section">
        <div className="lander-section__head">
          <h2>Recent documents</h2>
        </div>
        {!user?.id ? (
          <p className="lander-empty">
            Sign in to see documents you’ve opened here.
          </p>
        ) : docs.length === 0 ? (
          <p className="lander-empty">
            No documents yet — create a blank one above.
          </p>
        ) : (
          <ul className="lander-doc-grid">
            {docs.map((d) => (
              <li key={d.id}>
                <Link className="lander-doc-card" to={`/document/${d.id}`}>
                  <div className="lander-doc-card__thumb" aria-hidden />
                  <div className="lander-doc-card__meta">
                    <span className="lander-doc-card__title">{d.title}</span>
                    <span className="lander-doc-card__time">
                      {fmtDate(d.updated_at)}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer className="lander-footer">
        <span>Schools & districts: contact sales for volume pricing.</span>
      </footer>
    </div>
  );
}
