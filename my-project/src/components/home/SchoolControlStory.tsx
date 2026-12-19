import { useState } from "react";

const TOOLS = [
  { id: "citer", label: "Source citer", defaultOn: true },
  { id: "research", label: "Research bot", defaultOn: false },
  { id: "autofill", label: "Auto complete", defaultOn: true },
  { id: "agent", label: "AI agent", defaultOn: false },
] as const;

export function SchoolControlStory() {
  const [on, setOn] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(TOOLS.map((t) => [t.id, t.defaultOn])),
  );

  return (
    <div className="school-control-story" aria-hidden>
      <div className="school-control-story__panel">
        <p className="school-control-story__label">AI tools</p>
        <ul className="school-control-story__list">
          {TOOLS.map((tool) => {
            const active = on[tool.id];
            return (
              <li key={tool.id}>
                <span>{tool.label}</span>
                <button
                  type="button"
                  className={
                    active
                      ? "school-control-story__toggle is-on"
                      : "school-control-story__toggle"
                  }
                  aria-pressed={active}
                  onClick={() =>
                    setOn((prev) => ({ ...prev, [tool.id]: !prev[tool.id] }))
                  }
                >
                  <i />
                  <b>{active ? "On" : "Off"}</b>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
