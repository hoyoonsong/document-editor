/* eslint-disable react-hooks/set-state-in-effect -- sync list when auth resolves */
import { Link, useNavigate } from "react-router-dom";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../auth/AuthProvider";

type DocRow = {
  id: string;
  title: string;
  updated_at: string;
  shared?: boolean;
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

type GreetingCopy = {
  salutation: string;
  message: string;
};

function greetingForNow(): GreetingCopy {
  const hour = new Date().getHours();
  if (hour < 4) {
    return {
      salutation: "Up late",
      message: "Write the rough version. Future you can clean it up.",
    };
  }
  if (hour < 6) {
    return {
      salutation: "Early start",
      message: "Start small. A title and one paragraph is plenty.",
    };
  }
  if (hour < 12) {
    return {
      salutation: "Good morning",
      message: "Open a draft, make the next sentence easier.",
    };
  }
  if (hour < 17) {
    return {
      salutation: "Good afternoon",
      message: "Pick up a recent document or start a clean one.",
    };
  }
  if (hour < 22) {
    return {
      salutation: "Good evening",
      message: "A short revision session still counts.",
    };
  }
  return {
    salutation: "Late evening",
    message: "Get the thought down before it disappears.",
  };
}

export function LanderPage() {
  const navigate = useNavigate();
  const { user, profile, loading, signOut } = useAuth();
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [sharedDocs, setSharedDocs] = useState<DocRow[]>([]);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [checkoutErr, setCheckoutErr] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    if (!user?.id) {
      setDocs([]);
      setSharedDocs([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const [ownedRes, sharedRes] = await Promise.all([
        supabase
          .from("documents")
          .select("id,title,updated_at")
          .eq("owner_id", user.id)
          .order("updated_at", { ascending: false })
          .limit(24),
        supabase
          .from("document_members")
          .select("documents(id,title,updated_at,owner_id)")
          .eq("user_id", user.id),
      ]);
      if (cancelled) return;
      if (ownedRes.data) setDocs(ownedRes.data as DocRow[]);
      const shared: DocRow[] = [];
      for (const row of sharedRes.data ?? []) {
        const raw = row.documents;
        const doc = (Array.isArray(raw) ? raw[0] : raw) as
          | { id: string; title: string; updated_at: string; owner_id: string }
          | null
          | undefined;
        if (!doc || doc.owner_id === user.id) continue;
        shared.push({
          id: doc.id,
          title: doc.title,
          updated_at: doc.updated_at,
          shared: true,
        });
      }
      shared.sort(
        (a, b) =>
          new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
      );
      setSharedDocs(shared.slice(0, 24));
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const createBlank = useCallback(async () => {
    if (!user?.id) return;
    setCreateErr(null);
    setCreating(true);

    const title = "Untitled document";
    const { data: rpcId, error: rpcErr } = await supabase.rpc(
      "create_user_document",
      { p_title: title },
    );

    if (!rpcErr && rpcId) {
      setCreating(false);
      navigate(`/document/${rpcId}`);
      return;
    }

    const { data, error } = await supabase
      .from("documents")
      .insert({
        owner_id: user.id,
        title,
      })
      .select("id")
      .single();
    setCreating(false);
    if (error) {
      const hint =
        rpcErr?.message?.includes("create_user_document") ||
        error.message.includes("row-level security")
          ? " Database setup is missing document create permissions — run Supabase migrations (create_user_document + documents_insert policy)."
          : "";
      setCreateErr(`${error.message}${hint}`);
      return;
    }
    if (!data?.id) {
      setCreateErr("Could not create document. Try again.");
      return;
    }
    navigate(`/document/${data.id}`);
  }, [user, navigate]);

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
  const greeting = greetingForNow();
  const filteredDocs = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return docs;
    return docs.filter((doc) => doc.title.toLowerCase().includes(query));
  }, [docs, searchQuery]);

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
          <span className="lander-brand__text">Jocument</span>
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
              {profile?.role === "admin" || profile?.role === "superadmin" ? (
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
        <div className="lander-hero__inner">
          <p className="lander-hero__kicker">Dashboard</p>
          <h1 className="lander-hero__title">
            {greeting.salutation}, {displayName}
          </h1>
          <p className="lander-hero__sub">{greeting.message}</p>
          <div className="lander-hero__actions">
            <button
              type="button"
              className="lander-new-doc-btn"
              onClick={() => void createBlank()}
              disabled={!user?.id || creating}
            >
              <span className="lander-new-doc-btn__plus" aria-hidden>
                +
              </span>
              <span>{creating ? "Creating..." : "New blank document"}</span>
            </button>
            {!user?.id ? (
              <Link className="lander-hero__signin" to="/login">
                Sign in to create and sync documents
              </Link>
            ) : null}
          </div>
          {createErr ? <p className="lander-error">{createErr}</p> : null}
          {checkoutErr ? <p className="lander-error">{checkoutErr}</p> : null}
        </div>
      </section>

      <section className="lander-section">
        <div className="lander-section__head lander-section__head--with-search">
          <h2>Recent documents</h2>
          {user?.id && docs.length > 0 ? (
            <label className="lander-search">
              <span className="lander-search__icon" aria-hidden>
                ⌕
              </span>
              <span className="docs-sr-only">Search recent documents</span>
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search documents"
              />
            </label>
          ) : null}
        </div>
        {!user?.id ? (
          <p className="lander-empty">
            Sign in to see documents you’ve opened here.
          </p>
        ) : docs.length === 0 ? (
          <p className="lander-empty">
            No documents yet — create a blank one above.
          </p>
        ) : filteredDocs.length === 0 ? (
          <p className="lander-empty">
            No documents match “{searchQuery.trim()}”.
          </p>
        ) : (
          <ul className="lander-doc-grid">
            {filteredDocs.map((d) => (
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

      {user?.id && sharedDocs.length > 0 ? (
        <section className="lander-section lander-section--shared">
          <div className="lander-section__head">
            <h2>Shared with me</h2>
          </div>
          <ul className="lander-doc-grid">
            {sharedDocs.map((d) => (
              <li key={d.id}>
                <Link className="lander-doc-card" to={`/document/${d.id}`}>
                  <div className="lander-doc-card__thumb" aria-hidden />
                  <div className="lander-doc-card__meta">
                    <span className="lander-doc-card__title">{d.title}</span>
                    <span className="lander-doc-card__badge">Shared</span>
                    <span className="lander-doc-card__time">
                      {fmtDate(d.updated_at)}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <footer className="lander-footer">
        <span>Schools & districts: contact sales for volume pricing.</span>
      </footer>
    </div>
  );
}
