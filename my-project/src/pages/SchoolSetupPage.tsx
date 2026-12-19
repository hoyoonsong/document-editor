import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  SchoolInviteColumns,
  flushInviteDrafts,
} from "../components/home/SchoolInviteColumns";
import { useAuth } from "../auth/AuthProvider";
import {
  SCHOOL_CHECKOUT_NOT_CONFIGURED,
  openSchoolSeatCheckout,
} from "../lib/schoolCheckout";
import { formatSchoolUsd, schoolYearlyTotal } from "../lib/schoolPrice";
import {
  consumeCreateSchoolOrgAfterAuth,
  consumePendingSchoolOrgName,
  createBlankSchoolOrg,
  fetchSchoolOrgName,
  inviteSchoolMembers,
  listSchoolInvites,
  peekPendingSchoolOrgName,
  removeSchoolInvites,
  startSchoolAdminOAuth,
  type SchoolOrgRole,
} from "../lib/schoolOrg";
import "./home.css";
import "./schoolSetup.css";

type Step = 1 | 2 | 3;

const STEPS: { id: Step; label: string }[] = [
  { id: 1, label: "Admin" },
  { id: 2, label: "People" },
  { id: 3, label: "Pay" },
];

export function SchoolSetupPage() {
  const { user, profile, loading, refreshProfile } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [step, setStep] = useState<Step>(1);
  const [orgId, setOrgId] = useState<string | null>(
    profile?.organization_id ?? null,
  );
  const [schoolName, setSchoolName] = useState(
    () => peekPendingSchoolOrgName() ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [adminChips, setAdminChips] = useState<string[]>([]);
  const [studentChips, setStudentChips] = useState<string[]>([]);
  const [adminDraft, setAdminDraft] = useState("");
  const [studentDraft, setStudentDraft] = useState("");
  const [, setSavedInvites] = useState<
    { id: string; email: string; role: SchoolOrgRole }[]
  >([]);
  const chipsHydratedRef = useRef(false);

  const pending = flushInviteDrafts({
    adminChips,
    studentChips,
    adminDraft,
    studentDraft,
  });
  const studentCount = new Set(pending.students).size;
  const yearlyTotal = schoolYearlyTotal(studentCount);

  const refreshRoster = useCallback(async (id: string) => {
    const [invitesRes, nameRes] = await Promise.all([
      listSchoolInvites(id),
      fetchSchoolOrgName(id),
    ]);
    if (invitesRes.ok) {
      setSavedInvites(invitesRes.invites);
      // Hydrate chips once from saved invites. Never re-merge — that put
      // deleted chips back after × / Backspace.
      if (!chipsHydratedRef.current) {
        chipsHydratedRef.current = true;
        setAdminChips(
          invitesRes.invites
            .filter((invite) => invite.role === "admin")
            .map((invite) => invite.email),
        );
        setStudentChips(
          invitesRes.invites
            .filter((invite) => invite.role === "student")
            .map((invite) => invite.email),
        );
      }
    }
    if (nameRes.ok && nameRes.name) setSchoolName(nameRes.name);
  }, []);

  function applyAdminChips(next: string[]) {
    const removed = adminChips.filter((email) => !next.includes(email));
    setAdminChips(next);
    if (removed.length === 0) return;
    setSavedInvites((prev) =>
      prev.filter(
        (invite) =>
          !(invite.role === "admin" && removed.includes(invite.email)),
      ),
    );
    if (orgId) void removeSchoolInvites(orgId, removed);
  }

  function applyStudentChips(next: string[]) {
    const removed = studentChips.filter((email) => !next.includes(email));
    setStudentChips(next);
    if (removed.length === 0) return;
    setSavedInvites((prev) =>
      prev.filter(
        (invite) =>
          !(invite.role === "student" && removed.includes(invite.email)),
      ),
    );
    if (orgId) void removeSchoolInvites(orgId, removed);
  }

  const ensureOrg = useCallback(
    async (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) {
        setErr("Name your school to continue.");
        return null;
      }
      setBusy(true);
      setErr(null);
      const result = await createBlankSchoolOrg(trimmed);
      setBusy(false);
      if (!result.ok) {
        setErr(result.error);
        return null;
      }
      setOrgId(result.orgId);
      setSchoolName(trimmed);
      await refreshProfile();
      await refreshRoster(result.orgId);
      return result.orgId;
    },
    [refreshProfile, refreshRoster],
  );

  useEffect(() => {
    const checkout = searchParams.get("checkout");
    if (checkout === "success" || checkout === "cancel") {
      navigate("/admin", { replace: true });
    }
  }, [searchParams, navigate]);

  useEffect(() => {
    if (loading) return;
    if (!user) return;

    let cancelled = false;
    void (async () => {
      const shouldCreate = consumeCreateSchoolOrgAfterAuth();
      const pendingName = consumePendingSchoolOrgName();
      if (pendingName) setSchoolName(pendingName);

      if (profile?.organization_id) {
        if (cancelled) return;
        setOrgId(profile.organization_id);
        if (pendingName) {
          await createBlankSchoolOrg(pendingName);
        }
        await refreshRoster(profile.organization_id);
        if (shouldCreate || pendingName) setStep(2);
        return;
      }

      if (shouldCreate) {
        const id = await ensureOrg(pendingName || schoolName || "My school");
        if (!cancelled && id) setStep(2);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, user?.id, profile?.organization_id]);

  function goToStep(next: Step) {
    setErr(null);
    if (next === 1) {
      setStep(1);
      return;
    }
    if (!orgId) {
      setErr("Create your school org first.");
      setStep(1);
      return;
    }
    setStep(next);
  }

  async function handleCreateAdmin() {
    const trimmed = schoolName.trim();
    if (!trimmed) {
      setErr("Name your school to continue.");
      return;
    }
    if (user) {
      const id = await ensureOrg(trimmed);
      if (id) setStep(2);
      return;
    }
    setBusy(true);
    setErr(null);
    const result = await startSchoolAdminOAuth("/schools/setup", trimmed);
    setBusy(false);
    if (!result.ok) setErr(result.error);
  }

  async function handleDone() {
    if (!orgId) {
      setErr("Create your school admin account first.");
      return;
    }
    const { admins, students } = flushInviteDrafts({
      adminChips,
      studentChips,
      adminDraft,
      studentDraft,
    });
    const invites = [
      ...admins.map((email) => ({ email, role: "admin" as const })),
      ...students.map((email) => ({ email, role: "student" as const })),
    ];
    setBusy(true);
    setErr(null);
    if (invites.length > 0) {
      const result = await inviteSchoolMembers(orgId, invites);
      if (!result.ok) {
        setBusy(false);
        setErr(result.error);
        return;
      }
      setAdminChips(admins);
      setStudentChips(students);
      setAdminDraft("");
      setStudentDraft("");
      await refreshRoster(orgId);
    } else {
      await refreshRoster(orgId);
    }
    setBusy(false);
    setStep(3);
  }

  async function handlePay() {
    if (!orgId) return;
    setBusy(true);
    setErr(null);
    const result = await openSchoolSeatCheckout({
      organizationId: orgId,
      quantity: Math.max(1, studentCount),
    });
    setBusy(false);
    if (!result.ok) {
      if (result.code === SCHOOL_CHECKOUT_NOT_CONFIGURED) {
        navigate("/admin", { replace: true });
        return;
      }
      setErr(result.error);
    }
  }

  function finishWithoutPaying() {
    navigate("/admin", { replace: true });
  }

  return (
    <main className="school-setup">
      <header className="home-nav">
        <div className="home-nav__start">
          <Link
            to="/?product=schools"
            className="home-brand"
            aria-label="Padder home"
          >
            <img src="/logo.png" alt="" />
            <span>Padder</span>
          </Link>
        </div>
        <nav className="home-nav__links" aria-label="School setup">
          <Link to="/?product=schools" className="home-btn home-btn--ghost">
            Back to Schools
          </Link>
        </nav>
      </header>

      <section className="school-setup__hero">
        <h1>Set up your school</h1>

        <div
          className="schools-onboard__steps"
          role="tablist"
          aria-label="Setup steps"
        >
          {STEPS.map((item) => {
            const active = step === item.id;
            const done = step > item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={
                  active
                    ? "schools-onboard__step is-active"
                    : done
                      ? "schools-onboard__step is-done"
                      : "schools-onboard__step"
                }
                onClick={() => goToStep(item.id)}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </section>

      <div className="school-setup__panel">
        {step === 1 ? (
          <div className="schools-onboard__card">
            <p className="schools-onboard__kicker">Step 1</p>
            <h3>What’s the name of your school?</h3>
            <label className="school-setup__field">
              <span>School name</span>
              <input
                type="text"
                value={schoolName}
                placeholder="Lincoln High School"
                autoComplete="organization"
                onChange={(e) => setSchoolName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateAdmin();
                }}
              />
            </label>
            <div className="schools-onboard__actions schools-onboard__actions--end">
              <button
                type="button"
                className="home-btn home-btn--primary"
                disabled={busy || loading || !schoolName.trim()}
                onClick={() => void handleCreateAdmin()}
              >
                {busy
                  ? "Working…"
                  : user
                    ? "Create school org"
                    : "Continue with Google"}
              </button>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="schools-onboard__card schools-invite-card">
            <p className="schools-onboard__kicker">Step 2</p>
            <h3>Invite by email (you can add more later)</h3>
            <br />
            <SchoolInviteColumns
              adminChips={adminChips}
              studentChips={studentChips}
              adminDraft={adminDraft}
              studentDraft={studentDraft}
              onAdminChips={applyAdminChips}
              onStudentChips={applyStudentChips}
              onAdminDraft={setAdminDraft}
              onStudentDraft={setStudentDraft}
            />

            <div className="schools-invite__footer">
              <button
                type="button"
                className="home-btn home-btn--ghost"
                onClick={() => goToStep(1)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="home-btn home-btn--primary"
                disabled={busy}
                onClick={() => void handleDone()}
              >
                {busy ? "Saving…" : "Done"}
              </button>
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="schools-onboard__card">
            <p className="schools-onboard__kicker">Step 3</p>
            <h3>Pay</h3>
            <p className="schools-pay__simple">
              {studentCount} student{studentCount === 1 ? "" : "s"} × $1.99/year ={" "}
              <strong>{formatSchoolUsd(yearlyTotal)}/year</strong>
            </p>
            <div className="schools-onboard__actions">
              <button
                type="button"
                className="home-btn home-btn--ghost"
                onClick={() => goToStep(2)}
              >
                ← Back
              </button>
              <button
                type="button"
                className="home-btn home-btn--primary"
                disabled={busy || !orgId || studentCount < 1}
                onClick={() => void handlePay()}
              >
                {busy ? "Opening…" : `Pay ${formatSchoolUsd(yearlyTotal)}/year`}
              </button>
              <button
                type="button"
                className="home-btn home-btn--ghost"
                onClick={finishWithoutPaying}
              >
                Continue without paying
              </button>
            </div>
          </div>
        ) : null}

        {err ? <p className="school-setup__error">{err}</p> : null}
      </div>
    </main>
  );
}
