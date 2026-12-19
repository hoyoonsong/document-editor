import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import {
  fetchSchoolOrgName,
  listSchoolPeople,
  type SchoolPerson,
} from "../lib/schoolOrg";
import "./home.css";
import "./schoolSetup.css";

function PeopleColumn({
  label,
  people,
}: {
  label: string;
  people: SchoolPerson[];
}) {
  return (
    <section className="school-roster__col">
      <h2>{label}</h2>
      {people.length === 0 ? (
        <p className="school-roster__empty">None yet</p>
      ) : (
        <ul className="school-roster__list">
          {people.map((person) => (
            <li key={`${person.role}-${person.email}-${person.status}`}>
              <span className="school-roster__email">{person.email}</span>
              {person.status === "invited" ? (
                <em className="school-roster__status">Invited</em>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <p className="school-roster__count">
        {people.length} {people.length === 1 ? "person" : "people"}
      </p>
    </section>
  );
}

export function SchoolAdminPage() {
  const { user, profile, loading } = useAuth();
  const orgId = profile?.organization_id ?? null;
  const [schoolName, setSchoolName] = useState("Your school");
  const [people, setPeople] = useState<SchoolPerson[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!user || !orgId) {
      setReady(true);
      return;
    }

    let cancelled = false;
    void (async () => {
      const [peopleRes, nameRes] = await Promise.all([
        listSchoolPeople(orgId),
        fetchSchoolOrgName(orgId),
      ]);
      if (cancelled) return;
      if (nameRes.ok && nameRes.name) setSchoolName(nameRes.name);
      if (!peopleRes.ok) {
        setErr(peopleRes.error);
        setPeople([]);
      } else {
        setErr(null);
        setPeople(peopleRes.people);
      }
      setReady(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [loading, user, orgId]);

  if (loading || !ready) {
    return (
      <main className="school-setup">
        <p className="school-setup__loading">Loading…</p>
      </main>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (!orgId) {
    return <Navigate to="/schools/setup" replace />;
  }

  const admins = people.filter((p) => p.role === "admin");
  const students = people.filter((p) => p.role === "student");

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
      </header>

      <section className="school-setup__hero">
        <h1>{schoolName}</h1>
        <p>Admins and students</p>
      </section>

      <div className="school-setup__panel">
        <div className="schools-onboard__card school-roster">
          <div className="school-roster__grid">
            <PeopleColumn label="Admins" people={admins} />
            <PeopleColumn label="Students" people={students} />
          </div>
          {err ? <p className="school-setup__error">{err}</p> : null}
        </div>
      </div>
    </main>
  );
}
