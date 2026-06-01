import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildDocumentShareUrl,
  fetchDocumentSharing,
  inviteDocumentMember,
  removeDocumentMember,
  searchProfilesForShare,
  updateDocumentLinkAccess,
  type DocumentMemberRow,
  type DocumentSharingState,
  type LinkAccess,
  type MemberRole,
  type ProfileSearchResult,
} from "../lib/documentShare";

type DocumentShareDialogProps = {
  documentId: string;
  currentUserId: string;
  open: boolean;
  onClose: () => void;
};

const LINK_OPTIONS: { value: LinkAccess; label: string; hint: string }[] = [
  {
    value: "restricted",
    label: "Restricted",
    hint: "Only people you add can open with the link.",
  },
  {
    value: "link_view",
    label: "Anyone with the link can view",
    hint: "Anyone signed in with the link can read the document.",
  },
  {
    value: "link_edit",
    label: "Anyone with the link can edit",
    hint: "Anyone signed in with the link can edit the document.",
  },
];

function displayName(m: DocumentMemberRow | ProfileSearchResult): string {
  return m.fullName?.trim() || m.email?.split("@")[0] || "User";
}

function profileLabel(p: ProfileSearchResult): string {
  const name = displayName(p);
  return p.email ? `${name} · ${p.email}` : name;
}

export function DocumentShareDialog({
  documentId,
  currentUserId,
  open,
  onClose,
}: DocumentShareDialogProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<DocumentSharingState | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<MemberRole>("editor");
  const [inviting, setInviting] = useState(false);
  const [copyHint, setCopyHint] = useState<string | null>(null);
  const [savingLink, setSavingLink] = useState(false);
  const [userSuggestions, setUserSuggestions] = useState<ProfileSearchResult[]>(
    [],
  );
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const inviteFieldRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchDocumentSharing(documentId);
      setState(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load sharing");
    } finally {
      setLoading(false);
    }
  }, [documentId]);

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      setInviteEmail("");
      setUserSuggestions([]);
      setShowSuggestions(false);
    }
  }, [open]);

  useEffect(() => {
    const q = inviteEmail.trim();
    if (q.length < 1) {
      setUserSuggestions([]);
      setSearchingUsers(false);
      return;
    }

    let cancelled = false;
    setSearchingUsers(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const results = await searchProfilesForShare(q);
          if (cancelled) return;
          const memberIds = new Set(
            (state?.members ?? []).map((m) => m.userId),
          );
          setUserSuggestions(
            results.filter((r) => !memberIds.has(r.id)),
          );
        } catch {
          if (!cancelled) setUserSuggestions([]);
        } finally {
          if (!cancelled) setSearchingUsers(false);
        }
      })();
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [inviteEmail, state?.members]);

  useEffect(() => {
    if (!showSuggestions) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        inviteFieldRef.current &&
        !inviteFieldRef.current.contains(e.target as Node)
      ) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [showSuggestions]);

  const handleInvite = async (email?: string) => {
    const target = (email ?? inviteEmail).trim();
    if (!target) return;
    setInviting(true);
    setError(null);
    try {
      await inviteDocumentMember(documentId, target, inviteRole);
      setInviteEmail("");
      setUserSuggestions([]);
      setShowSuggestions(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invite failed");
    } finally {
      setInviting(false);
    }
  };

  const handleLinkChange = async (linkAccess: LinkAccess) => {
    setSavingLink(true);
    setError(null);
    try {
      const res = await updateDocumentLinkAccess(documentId, linkAccess);
      setState((prev) =>
        prev
          ? { ...prev, linkAccess: res.linkAccess, shareCode: res.shareCode }
          : prev,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update link access");
    } finally {
      setSavingLink(false);
    }
  };

  const handleCopyLink = async () => {
    if (!state?.shareCode) return;
    const url = buildDocumentShareUrl(state.shareCode);
    try {
      await navigator.clipboard.writeText(url);
      setCopyHint("Link copied");
      window.setTimeout(() => setCopyHint(null), 2000);
    } catch {
      setCopyHint(url);
    }
  };

  const handleRemove = async (userId: string) => {
    setError(null);
    try {
      await removeDocumentMember(documentId, userId);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove member");
    }
  };

  const pickSuggestion = (profile: ProfileSearchResult) => {
    if (!profile.email) return;
    setInviteEmail(profile.email);
    setShowSuggestions(false);
    void handleInvite(profile.email);
  };

  if (!open) return null;

  return (
    <div
      className="share-dialog-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="share-dialog"
        role="dialog"
        aria-labelledby="share-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="share-dialog__header">
          <h2 id="share-dialog-title">Share document</h2>
          <button
            type="button"
            className="share-dialog__close"
            onClick={onClose}
            aria-label="Close"
          >
            ×
          </button>
        </header>

        {loading ? (
          <p className="share-dialog__muted">Loading…</p>
        ) : (
          <>
            <label className="share-dialog__label">
              Add people
              <div ref={inviteFieldRef} className="share-dialog__invite-field">
                <input
                  type="text"
                  className="share-dialog__input"
                  placeholder="Add people by email"
                  value={inviteEmail}
                  autoComplete="off"
                  role="combobox"
                  aria-expanded={showSuggestions && inviteEmail.trim().length > 0}
                  aria-controls="share-user-suggestions"
                  onChange={(e) => {
                    setInviteEmail(e.target.value);
                    setShowSuggestions(true);
                  }}
                  onFocus={() => setShowSuggestions(true)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleInvite();
                  }}
                />
                {showSuggestions && inviteEmail.trim().length > 0 ? (
                  <ul
                    id="share-user-suggestions"
                    className="share-dialog__suggestions"
                    role="listbox"
                  >
                    {searchingUsers ? (
                      <li className="share-dialog__suggestion share-dialog__suggestion--muted">
                        Searching…
                      </li>
                    ) : userSuggestions.length === 0 ? (
                      <li className="share-dialog__suggestion share-dialog__suggestion--muted">
                        No users found
                      </li>
                    ) : (
                      userSuggestions.map((profile) => (
                        <li key={profile.id} role="option">
                          <button
                            type="button"
                            className="share-dialog__suggestion"
                            onClick={() => pickSuggestion(profile)}
                          >
                            <span className="share-dialog__avatar" aria-hidden>
                              {displayName(profile).slice(0, 1).toUpperCase()}
                            </span>
                            <span>{profileLabel(profile)}</span>
                          </button>
                        </li>
                      ))
                    )}
                  </ul>
                ) : null}
              </div>
            </label>
            <div className="share-dialog__invite-row">
              <select
                className="share-dialog__select"
                value={inviteRole}
                onChange={(e) =>
                  setInviteRole(e.target.value as MemberRole)
                }
              >
                <option value="editor">Editor</option>
                <option value="commenter">Commenter</option>
                <option value="viewer">Viewer</option>
              </select>
              <button
                type="button"
                className="share-dialog__btn share-dialog__btn--primary"
                disabled={inviting || !inviteEmail.trim()}
                onClick={() => void handleInvite()}
              >
                {inviting ? "Adding…" : "Add"}
              </button>
            </div>

            <section className="share-dialog__section">
              <h3>People with access</h3>
              <ul className="share-dialog__people">
                {(state?.members ?? []).map((m) => (
                  <li key={m.userId} className="share-dialog__person">
                    <span className="share-dialog__avatar" aria-hidden>
                      {displayName(m).slice(0, 1).toUpperCase()}
                    </span>
                    <span className="share-dialog__person-meta">
                      <strong>
                        {displayName(m)}
                        {m.userId === currentUserId ? " (you)" : ""}
                      </strong>
                      <span>
                        {m.isOwner
                          ? "Owner"
                          : m.role.charAt(0).toUpperCase() + m.role.slice(1)}
                        {m.email ? ` · ${m.email}` : ""}
                      </span>
                    </span>
                    {!m.isOwner ? (
                      <button
                        type="button"
                        className="share-dialog__remove"
                        onClick={() => void handleRemove(m.userId)}
                      >
                        Remove
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>

            <section className="share-dialog__section">
              <h3>General access</h3>
              <select
                className="share-dialog__select share-dialog__select--full"
                value={state?.linkAccess ?? "restricted"}
                disabled={savingLink}
                onChange={(e) =>
                  void handleLinkChange(e.target.value as LinkAccess)
                }
              >
                {LINK_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="share-dialog__hint">
                {
                  LINK_OPTIONS.find((o) => o.value === state?.linkAccess)
                    ?.hint
                }
              </p>
            </section>

            {error ? <p className="share-dialog__error">{error}</p> : null}
          </>
        )}

        <footer className="share-dialog__footer">
          <button
            type="button"
            className="share-dialog__btn share-dialog__btn--ghost"
            onClick={() => void handleCopyLink()}
            disabled={!state?.shareCode}
          >
            {copyHint ?? "Copy link"}
          </button>
          <button
            type="button"
            className="share-dialog__btn share-dialog__btn--primary"
            onClick={onClose}
          >
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}