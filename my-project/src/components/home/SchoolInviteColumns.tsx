import { useEffect, useRef, useState } from "react";
import { parseInviteEmails } from "../../lib/schoolOrg";

type Role = "admin" | "student";

type Props = {
  adminChips: string[];
  studentChips: string[];
  adminDraft: string;
  studentDraft: string;
  onAdminChips: (next: string[]) => void;
  onStudentChips: (next: string[]) => void;
  onAdminDraft: (next: string) => void;
  onStudentDraft: (next: string) => void;
};

function mergeEmails(prev: string[], raw: string) {
  const next = parseInviteEmails(raw);
  if (next.length === 0) return prev;
  const seen = new Set(prev);
  const merged = [...prev];
  for (const email of next) {
    if (!seen.has(email)) {
      seen.add(email);
      merged.push(email);
    }
  }
  return merged;
}

function chipKey(role: Role, email: string) {
  return `${role}:${email}`;
}

function parseChipKey(key: string): { role: Role; email: string } | null {
  const i = key.indexOf(":");
  if (i < 0) return null;
  const role = key.slice(0, i);
  if (role !== "admin" && role !== "student") return null;
  return { role, email: key.slice(i + 1) };
}

function rangeKeys(
  chips: string[],
  role: Role,
  fromEmail: string,
  toEmail: string,
) {
  const a = chips.indexOf(fromEmail);
  const b = chips.indexOf(toEmail);
  if (a < 0 || b < 0) return [chipKey(role, toEmail)];
  const start = Math.min(a, b);
  const end = Math.max(a, b);
  return chips.slice(start, end + 1).map((email) => chipKey(role, email));
}

function InviteColumn({
  label,
  role,
  chips,
  draft,
  selected,
  dragging,
  onChips,
  onDraft,
  onChipPointerDown,
  onArrowSelect,
  onDeleteSelected,
  onSelectAllInColumn,
  onClearSelection,
}: {
  label: string;
  role: Role;
  chips: string[];
  draft: string;
  selected: Set<string>;
  dragging: boolean;
  onChips: (next: string[]) => void;
  onDraft: (next: string) => void;
  onChipPointerDown: (role: Role, email: string, shiftKey: boolean) => void;
  onArrowSelect: (
    role: Role,
    direction: "left" | "right" | "up" | "down",
    shiftKey: boolean,
  ) => void;
  onDeleteSelected: () => void;
  onSelectAllInColumn: (role: Role) => void;
  onClearSelection: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  function commit(value: string) {
    onChips(mergeEmails(chips, value));
    onDraft("");
  }

  return (
    <div className="schools-invite-col">
      <span className="schools-invite-col__label">{label}</span>
      <div
        className={
          dragging
            ? "schools-invite__field is-dragging"
            : "schools-invite__field"
        }
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest(".schools-invite__chip")) return;
          onClearSelection();
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
      >
        {chips.map((email) => {
          const key = chipKey(role, email);
          const isSelected = selected.has(key);
          return (
            <span
              key={email}
              data-chip-key={key}
              className={
                isSelected
                  ? "schools-invite__chip is-selected"
                  : "schools-invite__chip"
              }
              onPointerDown={(e) => {
                if ((e.target as HTMLElement).closest(".schools-invite__chip-x")) {
                  return;
                }
                e.preventDefault();
                onChipPointerDown(role, email, e.shiftKey);
              }}
            >
              <span className="schools-invite__chip-text">{email}</span>
              <button
                type="button"
                className="schools-invite__chip-x"
                aria-label={`Remove ${email}`}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onChips(chips.filter((x) => x !== email));
                }}
              >
                ×
              </button>
            </span>
          );
        })}
        <input
          ref={inputRef}
          type="text"
          value={draft}
          placeholder={chips.length === 0 ? "email@example.com" : ""}
          size={Math.max(4, draft.length + 1)}
          onChange={(e) => {
            onClearSelection();
            onDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "," || e.key === ";") {
              e.preventDefault();
              commit(draft);
              return;
            }
            if (
              !draft &&
              (e.key === "ArrowLeft" ||
                e.key === "ArrowRight" ||
                e.key === "ArrowUp" ||
                e.key === "ArrowDown")
            ) {
              e.preventDefault();
              const dir =
                e.key === "ArrowLeft"
                  ? "left"
                  : e.key === "ArrowRight"
                    ? "right"
                    : e.key === "ArrowUp"
                      ? "up"
                      : "down";
              onArrowSelect(role, dir, e.shiftKey);
              return;
            }
            if ((e.key === "Backspace" || e.key === "Delete") && !draft) {
              if (selected.size > 0) {
                e.preventDefault();
                onDeleteSelected();
              } else if (e.key === "Backspace" && chips.length > 0) {
                onChips(chips.slice(0, -1));
              }
              return;
            }
            if (e.key === "a" && (e.metaKey || e.ctrlKey) && !draft) {
              e.preventDefault();
              onSelectAllInColumn(role);
            }
          }}
          onBlur={() => commit(draft)}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (parseInviteEmails(text).length > 0) {
              e.preventDefault();
              commit(text);
            }
          }}
        />
      </div>
      <p className="schools-invite__count">
        {chips.length} address{chips.length === 1 ? "" : "es"}
      </p>
    </div>
  );
}

export function SchoolInviteColumns({
  adminChips,
  studentChips,
  adminDraft,
  studentDraft,
  onAdminChips,
  onStudentChips,
  onAdminDraft,
  onStudentDraft,
}: Props) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [dragging, setDragging] = useState(false);
  const dragRole = useRef<Role | null>(null);
  const dragOrigin = useRef<string | null>(null);
  const anchor = useRef<{ role: Role; email: string } | null>(null);
  const focus = useRef<{ role: Role; email: string } | null>(null);
  const adminChipsRef = useRef(adminChips);
  const studentChipsRef = useRef(studentChips);
  adminChipsRef.current = adminChips;
  studentChipsRef.current = studentChips;

  useEffect(() => {
    setSelected((prev) => {
      const next = new Set<string>();
      for (const email of adminChips) {
        const key = chipKey("admin", email);
        if (prev.has(key)) next.add(key);
      }
      for (const email of studentChips) {
        const key = chipKey("student", email);
        if (prev.has(key)) next.add(key);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [adminChips, studentChips]);

  function chipsFor(role: Role) {
    return role === "admin" ? adminChipsRef.current : studentChipsRef.current;
  }

  function applyRange(role: Role, fromEmail: string, toEmail: string) {
    const keys = rangeKeys(chipsFor(role), role, fromEmail, toEmail);
    setSelected(new Set(keys));
  }

  useEffect(() => {
    function onMove(e: PointerEvent) {
      if (!dragRole.current || !dragOrigin.current) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const chip = el?.closest?.("[data-chip-key]") as HTMLElement | null;
      if (!chip) return;
      const parsed = parseChipKey(chip.dataset.chipKey ?? "");
      if (!parsed || parsed.role !== dragRole.current) return;
      applyRange(parsed.role, dragOrigin.current, parsed.email);
      focus.current = parsed;
    }

    function endDrag() {
      setDragging(false);
      dragRole.current = null;
      dragOrigin.current = null;
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
    };
  }, []);

  function onChipPointerDown(role: Role, email: string, shiftKey: boolean) {
    if (shiftKey && anchor.current && anchor.current.role === role) {
      applyRange(role, anchor.current.email, email);
      focus.current = { role, email };
      return;
    }

    anchor.current = { role, email };
    focus.current = { role, email };
    dragRole.current = role;
    dragOrigin.current = email;
    setDragging(true);
    setSelected(new Set([chipKey(role, email)]));
  }

  function onArrowSelect(
    role: Role,
    direction: "left" | "right" | "up" | "down",
    shiftKey: boolean,
  ) {
    const chips = chipsFor(role);
    if (chips.length === 0) return;

    const focusedInColumn =
      focus.current?.role === role && chips.includes(focus.current.email);

    // First arrow from the typing caret: land on one chip only.
    if (!focusedInColumn) {
      const startEmail =
        direction === "left" || direction === "up"
          ? chips[chips.length - 1]
          : chips[0];
      anchor.current = { role, email: startEmail };
      focus.current = { role, email: startEmail };
      setSelected(new Set([chipKey(role, startEmail)]));
      return;
    }

    const current = focus.current!.email;
    const idx = chips.indexOf(current);
    const delta = direction === "left" || direction === "up" ? -1 : 1;
    const nextIdx = Math.min(chips.length - 1, Math.max(0, idx + delta));
    if (nextIdx === idx) return;
    const nextEmail = chips[nextIdx];

    if (shiftKey) {
      if (!anchor.current || anchor.current.role !== role) {
        anchor.current = { role, email: current };
      }
      applyRange(role, anchor.current.email, nextEmail);
    } else {
      anchor.current = { role, email: nextEmail };
      setSelected(new Set([chipKey(role, nextEmail)]));
    }
    focus.current = { role, email: nextEmail };
  }

  function clearSelection() {
    setSelected(new Set());
    anchor.current = null;
    focus.current = null;
  }

  function onSelectAllInColumn(role: Role) {
    const chips = chipsFor(role);
    if (chips.length === 0) return;
    anchor.current = { role, email: chips[0] };
    focus.current = { role, email: chips[chips.length - 1] };
    setSelected(new Set(chips.map((email) => chipKey(role, email))));
  }

  function deleteSelected() {
    if (selected.size === 0) return;
    onAdminChips(
      adminChips.filter((email) => !selected.has(chipKey("admin", email))),
    );
    onStudentChips(
      studentChips.filter((email) => !selected.has(chipKey("student", email))),
    );
    setSelected(new Set());
    anchor.current = null;
    focus.current = null;
  }

  return (
    <div className="schools-invite-split">
      <div className="schools-invite-split__grid">
        <InviteColumn
          label="Admins"
          role="admin"
          chips={adminChips}
          draft={adminDraft}
          selected={selected}
          dragging={dragging && dragRole.current === "admin"}
          onChips={onAdminChips}
          onDraft={onAdminDraft}
          onChipPointerDown={onChipPointerDown}
          onArrowSelect={onArrowSelect}
          onDeleteSelected={deleteSelected}
          onSelectAllInColumn={onSelectAllInColumn}
          onClearSelection={clearSelection}
        />
        <InviteColumn
          label="Students"
          role="student"
          chips={studentChips}
          draft={studentDraft}
          selected={selected}
          dragging={dragging && dragRole.current === "student"}
          onChips={onStudentChips}
          onDraft={onStudentDraft}
          onChipPointerDown={onChipPointerDown}
          onArrowSelect={onArrowSelect}
          onDeleteSelected={deleteSelected}
          onSelectAllInColumn={onSelectAllInColumn}
          onClearSelection={clearSelection}
        />
      </div>
    </div>
  );
}

export function flushInviteDrafts(args: {
  adminChips: string[];
  studentChips: string[];
  adminDraft: string;
  studentDraft: string;
}) {
  return {
    admins: mergeEmails(args.adminChips, args.adminDraft),
    students: mergeEmails(args.studentChips, args.studentDraft),
  };
}
