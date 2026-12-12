/* eslint-disable react-hooks/set-state-in-effect -- sync list when auth resolves */
import { Link, useNavigate } from "react-router-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConfirmModal } from "../components/ConfirmModal";
import { CreateDocumentNameModal } from "../components/CreateDocumentNameModal";
import { DocumentCardPreview } from "../components/DocumentCardPreview";
import { useDocumentCardPreviews } from "../hooks/useDocumentCardPreviews";
import {
  createDocumentWithTitle,
  softDeleteDocument,
  uploadDocumentDocx,
} from "../lib/documents";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../auth/AuthProvider";

type DocRow = {
  id: string;
  title: string;
  updated_at: string;
  deleted_at?: string | null;
  shared?: boolean;
};

function titleFromFilename(name: string): string {
  return name.replace(/\.docx$/i, "").trim() || "Untitled document";
}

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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [sharedDocs, setSharedDocs] = useState<DocRow[]>([]);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [checkoutErr, setCheckoutErr] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [nameModalOpen, setNameModalOpen] = useState(false);
  const [nameModalTitle, setNameModalTitle] = useState("Untitled document");
  const [pendingUpload, setPendingUpload] = useState<ArrayBuffer | null>(null);
  const [nameModalBusy, setNameModalBusy] = useState(false);
  const [nameModalErr, setNameModalErr] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocRow | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const reloadDocs = useCallback(async () => {
    if (!user?.id) {
      setDocs([]);
      setSharedDocs([]);
      return;
    }
    const [ownedRes, sharedRes] = await Promise.all([
      supabase
        .from("documents")
        .select("id,title,updated_at,deleted_at")
        .eq("owner_id", user.id)
        .is("deleted_at", null)
        .order("updated_at", { ascending: false })
        .limit(24),
      supabase
        .from("document_members")
        .select("documents(id,title,updated_at,owner_id)")
        .eq("user_id", user.id),
    ]);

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
  }, [user?.id]);

  useEffect(() => {
    void reloadDocs();
  }, [reloadDocs]);

  const openDocument = useCallback(
    (id: string, focusTitle = false) => {
      const q = focusTitle ? "?focusTitle=1" : "";
      navigate(`/document/${id}${q}`);
    },
    [navigate],
  );

  const createBlank = useCallback(async () => {
    if (!user?.id) return;
    setCreateErr(null);
    setCreating(true);
    const { id, error } = await createDocumentWithTitle(
      "Untitled document",
      user.id,
    );
    setCreating(false);
    if (error || !id) {
      setCreateErr(error ?? "Could not create document. Try again.");
      return;
    }
    openDocument(id, true);
  }, [user, openDocument]);

  const startImport = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const onFilePicked = useCallback(async (file: File) => {
    try {
      const buffer = await file.arrayBuffer();
      setPendingUpload(buffer);
      setNameModalTitle(titleFromFilename(file.name));
      setNameModalErr(null);
      setNameModalOpen(true);
    } catch {
      setCreateErr("Could not read that file.");
    }
  }, []);

  const cancelNameModal = useCallback(() => {
    if (nameModalBusy) return;
    setNameModalOpen(false);
    setPendingUpload(null);
    setNameModalErr(null);
  }, [nameModalBusy]);

  const confirmNameModal = useCallback(
    async (title: string) => {
      if (!user?.id) return;
      setNameModalBusy(true);
      setNameModalErr(null);

      const { id, error } = await createDocumentWithTitle(title, user.id);
      if (error || !id) {
        setNameModalBusy(false);
        setNameModalErr(error ?? "Could not create document.");
        return;
      }

      if (pendingUpload) {
        const up = await uploadDocumentDocx(user.id, id, pendingUpload);
        if (!up.ok) {
          setNameModalBusy(false);
          setNameModalErr(up.error ?? "Upload failed.");
          return;
        }
      }

      setNameModalOpen(false);
      setPendingUpload(null);
      setNameModalBusy(false);
      openDocument(id, !pendingUpload);
    },
    [user?.id, pendingUpload, openDocument],
  );

  const confirmMoveToTrash = useCallback(async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setCreateErr(null);
    const { ok, error } = await softDeleteDocument(deleteTarget.id);
    setDeleteBusy(false);
    if (!ok) {
      setCreateErr(error ?? "Could not delete document.");
      return;
    }
    setDeleteTarget(null);
    await reloadDocs();
  }, [deleteTarget, reloadDocs]);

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
  const previewDocs = useMemo(
    () => [...docs, ...sharedDocs],
    [docs, sharedDocs],
  );
  const { previews, loadingIds } = useDocumentCardPreviews(previewDocs);

  return (
    <div className="lander">
      <input
        ref={fileInputRef}
        type="file"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="docs-sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void onFilePicked(f);
        }}
      />

      <CreateDocumentNameModal
        open={nameModalOpen}
        initialTitle={nameModalTitle}
        busy={nameModalBusy}
        error={nameModalErr}
        onCancel={cancelNameModal}
        onConfirm={(title) => void confirmNameModal(title)}
      />

      <ConfirmModal
        open={deleteTarget !== null}
        title="Move to trash?"
        message={
          <>
            <strong>{deleteTarget?.title}</strong> will move to trash. You can
            restore it within 30 days.
          </>
        }
        confirmLabel="Move to trash"
        cancelLabel="Cancel"
        busy={deleteBusy}
        variant="danger"
        onCancel={() => {
          if (!deleteBusy) setDeleteTarget(null);
        }}
        onConfirm={() => void confirmMoveToTrash()}
      />

      <header className="lander-topbar">
        <Link to="/" className="lander-brand">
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
                to="/settings/autofill"
              >
                Autofill
              </Link>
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
            {user?.id ? (
              <button
                type="button"
                className="lander-btn lander-btn--ghost lander-import-btn"
                onClick={startImport}
                disabled={creating || nameModalBusy}
              >
                Import .docx
              </button>
            ) : null}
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
          {user?.id ? (
            <div className="lander-doc-tools">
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
              <Link className="lander-trash-link" to="/dashboard/trash">
                Trash
              </Link>
            </div>
          ) : null}
        </div>
        {!user?.id ? (
          <p className="lander-empty">
            Sign in to see documents you’ve opened here.
          </p>
        ) : docs.length === 0 ? (
          <p className="lander-empty">
            No documents yet — create a blank one or import a .docx above.
          </p>
        ) : filteredDocs.length === 0 ? (
          <p className="lander-empty">
            No documents match “{searchQuery.trim()}”.
          </p>
        ) : (
          <ul className="lander-doc-grid">
            {filteredDocs.map((d) => (
              <li key={d.id} className="lander-doc-grid__item">
                <Link className="lander-doc-card" to={`/document/${d.id}`}>
                  <DocumentCardPreview
                    preview={previews[d.id]}
                    loading={loadingIds.has(d.id)}
                  />
                  <div className="lander-doc-card__meta">
                    <span className="lander-doc-card__title">{d.title}</span>
                    <span className="lander-doc-card__time">
                      {fmtDate(d.updated_at)}
                    </span>
                  </div>
                </Link>
                <button
                  type="button"
                  className="lander-doc-card__delete"
                  aria-label={`Delete ${d.title}`}
                  title="Move to trash"
                  onClick={() => setDeleteTarget(d)}
                >
                  ×
                </button>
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
                  <DocumentCardPreview
                    preview={previews[d.id]}
                    loading={loadingIds.has(d.id)}
                  />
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
