import { Link } from "react-router-dom";
import { useState } from "react";
import { SchoolInviteColumns } from "./SchoolInviteColumns";
import { formatSchoolUsd, schoolYearlyTotal } from "../../lib/schoolPrice";

const STEPS = [
  { id: 1 as const, label: "Admin" },
  { id: 2 as const, label: "People" },
  { id: 3 as const, label: "Pay" },
];

export function SchoolsOnboardPreview({ setupHref }: { setupHref: string }) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [schoolName, setSchoolName] = useState("Lincoln High");
  const [adminChips, setAdminChips] = useState<string[]>([
    "ms.park@lincoln.edu",
  ]);
  const [studentChips, setStudentChips] = useState<string[]>([
    "j.lee@lincoln.edu",
    "sam@lincoln.edu",
  ]);
  const [adminDraft, setAdminDraft] = useState("");
  const [studentDraft, setStudentDraft] = useState("");

  const studentCount = studentChips.length;
  const yearlyTotal = schoolYearlyTotal(studentCount);

  return (
    <div className="schools-onboard">
      <div
        className="schools-onboard__steps"
        role="tablist"
        aria-label="Preview steps"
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
              onClick={() => setStep(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </div>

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
              onChange={(e) => setSchoolName(e.target.value)}
            />
          </label>
          <div className="schools-onboard__actions">
            <Link to={setupHref} className="home-btn home-btn--primary">
              Create school admin
            </Link>
            <button
              type="button"
              className="home-btn home-btn--ghost"
              onClick={() => setStep(2)}
            >
              Preview next →
            </button>
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="schools-onboard__card schools-invite-card">
          <p className="schools-onboard__kicker">Step 2</p>
          <h3>Invite by email</h3>
          <SchoolInviteColumns
            adminChips={adminChips}
            studentChips={studentChips}
            adminDraft={adminDraft}
            studentDraft={studentDraft}
            onAdminChips={setAdminChips}
            onStudentChips={setStudentChips}
            onAdminDraft={setAdminDraft}
            onStudentDraft={setStudentDraft}
          />
          <div className="schools-invite__footer">
            <button
              type="button"
              className="home-btn home-btn--ghost"
              onClick={() => setStep(1)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="home-btn home-btn--primary"
              onClick={() => setStep(3)}
            >
              Done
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
              onClick={() => setStep(2)}
            >
              ← Back
            </button>
            <Link to={setupHref} className="home-btn home-btn--primary">
              Start for real
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
