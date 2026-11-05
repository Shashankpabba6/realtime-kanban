import { useEffect, useState } from "react";
import { api, ApiError, type Card, type Member } from "../lib/api";

/** Edits are sent with the card's version. If someone else saved first, the server answers
 *  409 with their version and we show it instead of silently overwriting their work. */
export default function CardEditor({ card, members, readOnly, onClose, onSaved, onDeleted }: {
  card: Card; members: Member[]; readOnly: boolean; onClose: () => void; onSaved: (c: Card) => void; onDeleted: (id: number) => void;
}) {
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description);
  const [labels, setLabels] = useState(card.labels.join(", "));
  const [due, setDue] = useState(card.due_date ?? "");
  const [assignee, setAssignee] = useState<number | "">(card.assignee_id ?? "");
  const [conflict, setConflict] = useState<Card | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [base, setBase] = useState(card.version);

  // someone else changed the card while it's open: note it, but keep the user's unsaved text
  const changedRemotely = card.version > base && !conflict;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function save() {
    setError(null);
    try {
      const r = await api.updateCard(card.id, {
        version: base, title, description, dueDate: due || null, assigneeId: assignee === "" ? null : assignee,
        labels: labels.split(",").map((l) => l.trim()).filter(Boolean),
      });
      onSaved(r.card);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setConflict(err.body.current as Card);
      else setError((err as Error).message);
    }
  }

  function takeTheirs() {
    const c = conflict!;
    setTitle(c.title); setDescription(c.description); setLabels(c.labels.join(", ")); setDue(c.due_date ?? "");
    setAssignee(c.assignee_id ?? ""); setBase(c.version); setConflict(null); onSaved(c);
  }

  return (
    <div className="backdrop" onMouseDown={onClose}>
      <div className="panel editor" role="dialog" aria-modal="true" aria-label="Edit card" onMouseDown={(e) => e.stopPropagation()}>
        {(conflict || changedRemotely) && (
          <div className="warn">
            {conflict ? <>Someone else saved this card while you were editing (now titled “{conflict.title}”).</> : <>This card was just changed by someone else.</>}
            <button className="link" onClick={conflict ? takeTheirs : () => { setConflict(card); }}>{conflict ? "Load their version" : "See what changed"}</button>
            {conflict && <button className="link" onClick={() => { setBase(conflict.version); setConflict(null); }}>Keep mine and overwrite</button>}
          </div>
        )}
        <input className="title-input" value={title} onChange={(e) => setTitle(e.target.value)} disabled={readOnly} aria-label="Title" />
        <label>Description<textarea rows={5} value={description} onChange={(e) => setDescription(e.target.value)} disabled={readOnly} /></label>
        <div className="row3">
          <label>Assignee
            <select value={assignee} onChange={(e) => setAssignee(e.target.value ? Number(e.target.value) : "")} disabled={readOnly}>
              <option value="">Unassigned</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <label>Due<input type="date" value={due} onChange={(e) => setDue(e.target.value)} disabled={readOnly} /></label>
          <label>Labels<input value={labels} onChange={(e) => setLabels(e.target.value)} placeholder="bug, api" disabled={readOnly} /></label>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="row end">
          {!readOnly && <button className="btn danger" onClick={() => confirm("Delete this card?") && api.deleteCard(card.id).then(() => onDeleted(card.id))}>Delete</button>}
          <span className="spacer" />
          <button className="btn ghost" onClick={onClose}>Close</button>
          {!readOnly && <button className="btn primary" onClick={save} disabled={!title.trim()}>Save</button>}
        </div>
      </div>
    </div>
  );
}
