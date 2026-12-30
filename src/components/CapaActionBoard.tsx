"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Board } from "@/components/Board";

type Action = { id: string; case_id: string; description: string; title: string; owner_name: string | null; due_date: string;
  completed_at: string | null; completion_note: string | null; state: "todo" | "overdue" | "done"; can_complete: boolean; state_total: number };
const COLUMNS = [
  { id: "todo", label: "To do", empty: "No actions to do." },
  { id: "overdue", label: "Overdue", empty: "Nothing is overdue.", tone: "late" },
  { id: "done", label: "Done", empty: "No actions completed yet.", tone: "done" },
] as const;

export function CapaActionBoard({ search, onChanged }: { search: string; onChanged: () => void }) {
  const [actions, setActions] = useState<Action[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/quality?${new URLSearchParams({ view: "actions", search })}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Actions could not be loaded.");
        setActions(data.actions); setError("");
      } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, revision]);

  async function complete(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const note = new FormData(event.currentTarget).get("note");
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/quality", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "completeAction", id, note }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The action could not be completed.");
      setEditing(null); setRevision((v) => v + 1); onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  return <>
    {error && <p role="alert" className="task-empty">{error} <button type="button" onClick={() => setRevision((v) => v + 1)}>Reload</button></p>}
    {!actions ? !error && <p role="status" className="task-empty">Loading actions…</p> :
      <Board label="CAPA actions" columns={COLUMNS.map((column) => {
        const rows = actions.filter((a) => a.state === column.id);
        return { ...column, total: rows[0]?.state_total || 0, cards: rows.map((a) => ({ key: a.id, body: <>
          <strong>{a.description}</strong>
          <p>CAPA: <Link href={`/quality/${a.case_id}`}>{a.title}</Link></p>
          <p>{a.owner_name || "No owner"} · {a.completed_at
            ? `Done ${new Date(a.completed_at).toLocaleDateString()}`
            : <span className={a.state === "overdue" ? "is-late" : undefined}>Due {a.due_date}</span>}</p>
          {a.completion_note && <p>{a.completion_note}</p>}
          {a.can_complete && (editing === a.id
            ? <form onSubmit={(e) => void complete(e, a.id)}>
              <label>What was done?<textarea name="note" required minLength={3} maxLength={2000} rows={2} autoFocus/></label>
              <div><button type="submit" disabled={busy}>{busy ? "Saving…" : "Save as done"}</button>
                <button type="button" onClick={() => setEditing(null)}>Cancel</button></div>
            </form>
            : <button type="button" onClick={() => setEditing(a.id)}>Mark done</button>)}
        </> })) };
      })}/>}
  </>;
}
