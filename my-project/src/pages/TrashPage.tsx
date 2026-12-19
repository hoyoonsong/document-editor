/* eslint-disable react-hooks/set-state-in-effect -- load trash when auth resolves */
import { Link } from "react-router-dom";
import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { DocumentCardPreview } from "../components/DocumentCardPreview";
import { useDocumentCardPreviews } from "../hooks/useDocumentCardPreviews";
import { restoreDocument, trashPurgeLabel } from "../lib/documents";
import { adminConsoleHref } from "../lib/padderHosts";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../auth/AuthProvider";

type TrashRow = {
  id: string;
  title: string;
  updated_at: string;
  deleted_at: string | null;
};

export function TrashPage() {
  const { user, profile, loading, signOut } = useAuth();
  const [trashDocs, setTrashDocs] = useState<TrashRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const { previews, loadingIds } = useDocumentCardPreviews(trashDocs);

  const loadTrash = useCallback(async () => {
    if (!user?.id) {
      setTrashDocs([]);
      return;
    }
    const { data, error } = await supabase
      .from("documents")
      .select("id,title,updated_at,deleted_at")
      .eq("owner_id", user.id)
      .not("deleted_at", "is", null)
      .order("deleted_at", { ascending: false })
      .limit(100);

    if (error) {
      setErr(error.message);
      return;
    }
    setErr(null);
    setTrashDocs((data ?? []) as TrashRow[]);
  }, [user?.id]);

  useEffect(() => {
    void loadTrash();
  }, [loadTrash]);

  const restoreDoc = useCallback(
    async (doc: TrashRow, event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setRestoringId(doc.id);
      setErr(null);
      const { ok, error } = await restoreDocument(doc.id);
      setRestoringId(null);
      if (!ok) {
        setErr(error ?? "Could not restore document.");
        return;
      }
      await loadTrash();
    },
    [loadTrash],
  );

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

  const trashCountLabel =
    trashDocs.length === 1
      ? "1 document"
      : `${trashDocs.length} documents`;

  return (
    <div className="lander">
      <header className="lander-topbar">
        <Link to="/dashboard" className="lander-brand">
          <img
            src="/logo.png"
            alt=""
            width={36}
            height={36}
            className="lander-brand__logo"
          />
          <span className="lander-brand__text">Padder</span>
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
                <Link className="lander-btn lander-btn--gold" to="/pricing">
                  Upgrade
                </Link>
              ) : null}
              <Link className="lander-btn lander-btn--ghost" to="/settings">
                Settings
              </Link>
              {profile?.role === "admin" || profile?.role === "superadmin" ? (
                <a className="lander-btn lander-btn--ghost" href={adminConsoleHref()}>
                  Admin
                </a>
              ) : null}
              {profile?.role === "superadmin" ? (
                <Link className="lander-btn lander-btn--ghost" to="/superadmin">
                  Super admin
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
            <Link className="lander-btn lander-btn--ghost" to="/login">
              Sign in with Google
            </Link>
          )}
        </div>
      </header>

      <section className="lander-hero">
        <div className="lander-hero__inner">
          <p className="lander-hero__kicker">Trash</p>
          <h1 className="lander-hero__title">Deleted documents</h1>
          <p className="lander-hero__sub">
            Items stay here for 30 days, then they are permanently deleted. Open
            a document to preview it before restoring or waiting out retention.
          </p>
          <div className="lander-hero__actions">
            <Link
              className="lander-btn lander-btn--ghost lander-import-btn"
              to="/dashboard"
            >
              Back to documents
            </Link>
          </div>
          {err ? <p className="lander-error">{err}</p> : null}
        </div>
      </section>

      <section className="lander-section">
        <div className="lander-section__head lander-section__head--with-search">
          <h2>
            {user?.id && trashDocs.length > 0
              ? `In trash (${trashCountLabel})`
              : "In trash"}
          </h2>
          {user?.id ? (
            <div className="lander-doc-tools">
              <Link className="lander-trash-link" to="/dashboard">
                Back to documents
              </Link>
            </div>
          ) : null}
        </div>

        {!user?.id ? (
          <p className="lander-empty">
            <Link to="/login">Sign in</Link> to view trash.
          </p>
        ) : trashDocs.length === 0 ? (
          <p className="lander-empty">Trash is empty.</p>
        ) : (
          <ul className="lander-doc-grid">
            {trashDocs.map((d) => (
              <li key={d.id} className="lander-doc-grid__item">
                <Link className="lander-doc-card" to={`/document/${d.id}`}>
                  <div className="lander-doc-card__thumb-wrap">
                    <DocumentCardPreview
                      preview={previews[d.id]}
                      loading={loadingIds.has(d.id)}
                      trash
                    />
                    {d.deleted_at ? (
                      <span className="lander-doc-card__trash-banner">
                        Deletes in {trashPurgeLabel(d.deleted_at)}
                      </span>
                    ) : null}
                  </div>
                  <div className="lander-doc-card__meta">
                    <span className="lander-doc-card__title">{d.title}</span>
                    <span className="lander-doc-card__time">
                      Deleted {fmtDate(d.deleted_at ?? d.updated_at)}
                    </span>
                  </div>
                </Link>
                <button
                  type="button"
                  className="lander-doc-card__restore"
                  disabled={restoringId === d.id}
                  onClick={(event) => void restoreDoc(d, event)}
                >
                  {restoringId === d.id ? "Restoring…" : "Restore"}
                </button>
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
