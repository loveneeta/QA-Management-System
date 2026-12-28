"use client";

import { useState, type ReactNode } from "react";

export type BoardColumn = { id: string; label: string; total: number; tone?: "late" | "done"; empty: string; cards: { key: string; body: ReactNode }[] };

/** Status columns side by side. A phone shows one column at a time, with every status and its count above it. */
export function Board({ label, columns }: { label: string; columns: BoardColumn[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  // Open on work someone can act on now, not on what is still waiting for another step.
  const shown = columns.some((c) => c.id === picked) ? picked : (columns.find((c) => c.total && c.id !== "waiting" && c.tone !== "done") || columns.find((c) => c.total) || columns[0])?.id;
  return <><div className="board-picker" role="group" aria-label={`${label}, choose a status`}>{columns.map((c) => <button key={c.id} type="button" aria-pressed={shown === c.id} onClick={() => setPicked(c.id)}>{c.label}<span>{c.total}</span></button>)}</div>
  <div className="board" role="group" aria-label={label} tabIndex={0}>
    {columns.map((column) => <section key={column.id} className={`board-column${column.tone && column.total ? ` is-${column.tone}` : ""}${column.cards.length ? "" : " is-empty"}${column.id === shown ? " is-shown" : ""}`} aria-labelledby={`column-${column.id}`}>
      <h3 id={`column-${column.id}`}>{column.label}<span>{column.total}</span></h3>
      <ul>{column.cards.map((card) => <li key={card.key} className="board-card">{card.body}</li>)}</ul>
      {!column.cards.length && <p>{column.empty}</p>}
      {column.total > column.cards.length && <p>Showing {column.cards.length} of {column.total}. Search to narrow the list.</p>}
    </section>)}
  </div></>;
}
