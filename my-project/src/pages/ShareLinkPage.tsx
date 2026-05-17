import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { resolveDocumentShareCode } from "../lib/documentShare";
import { supabase } from "../lib/supabaseClient";

export function ShareLinkPage() {
  const { shareCode } = useParams<{ shareCode: string }>();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user?.id) return;
    if (!shareCode?.trim()) {
      setError("Invalid link");
      return;
    }

    let cancelled = false;
    void (async () => {
      const code = shareCode.trim();
      try {
        const id = await resolveDocumentShareCode(code);
        if (!cancelled) navigate(`/document/${id}`, { replace: true });
        return;
      } catch {
        /* try member / owner access via RLS */
      }

      const { data, error: qErr } = await supabase
        .from("documents")
        .select("id")
        .eq("share_code", code)
        .maybeSingle();

      if (cancelled) return;
      if (qErr || !data?.id) {
        setError("This link is invalid or you do not have access.");
        return;
      }
      navigate(`/document/${data.id}`, { replace: true });
    })();

    return () => {
      cancelled = true;
    };
  }, [authLoading, user?.id, shareCode, navigate]);

  if (authLoading) {
    return (
      <div className="share-link-page">
        <p>Loading…</p>
      </div>
    );
  }

  if (!user) {
    const next = encodeURIComponent(`/d/${shareCode ?? ""}`);
    return (
      <div className="share-link-page">
        <h1>Sign in to open this document</h1>
        <p>You need an account to view a shared document.</p>
        <Link className="share-link-page__btn" to={`/login?next=${next}`}>
          Sign in
        </Link>
      </div>
    );
  }

  if (error) {
    return (
      <div className="share-link-page">
        <h1>Cannot open document</h1>
        <p>{error}</p>
        <Link className="share-link-page__btn" to="/dashboard">
          Go to documents
        </Link>
      </div>
    );
  }

  return (
    <div className="share-link-page">
      <p>Opening document…</p>
    </div>
  );
}
