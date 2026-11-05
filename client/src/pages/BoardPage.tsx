import { useCallback, useEffect, useState, type DragEvent, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import CardEditor from "../components/CardEditor";
import { api, ApiError, type BoardData, type Card, type User } from "../lib/api";
import { keyBetween } from "../lib/fractional";
import { cardsIn } from "../lib/order";
import { useBoardSocket, type ServerEvent } from "../lib/realtime";

export default function BoardPage({ user }: { user: User }) {
  const boardId = Number(useParams().id);
  const [data, setData] = useState<BoardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [drop, setDrop] = useState<{ columnId: number; index: number } | null>(null);
  const [editing, setEditing] = useState<Card | null>(null);

  const load = useCallback(() => api.board(boardId).then(setData).catch((e) => setError(e.message)), [boardId]);
  useEffect(() => { void load(); }, [load]);

  const flash = (m: string) => { setToast(m); setTimeout(() => setToast(null), 3500); };

  const upsertCard = (c: Card) => setData((d) => d && ({ ...d, cards: [...d.cards.filter((x) => x.id !== c.id), c] }));

  const onEvent = useCallback((e: ServerEvent) => {
    if (e.data?.refetch) { void load(); return; }
    setData((d) => {
      if (!d) return d;
      switch (e.type) {
        case "card.created": case "card.updated": case "card.moved": {
          const cur = d.cards.find((c) => c.id === e.data.id);
          if (cur && cur.version > e.data.version) return d;        // already have something newer
          return { ...d, cards: [...d.cards.filter((c) => c.id !== e.data.id), e.data] };
        }
        case "card.deleted": return { ...d, cards: d.cards.filter((c) => c.id !== e.data.id) };
        case "column.created": case "column.updated":
          return { ...d, columns: [...d.columns.filter((c) => c.id !== e.data.id), e.data] };
        case "member.added": return { ...d, members: [...d.members.filter((m) => m.id !== e.data.id), e.data] };
        default: return d;
      }
    });
    setEditing((cur) => (cur && e.data?.id === cur.id && e.type === "card.deleted" ? null : cur));
  }, [load]);

  const { status, present } = useBoardSocket(boardId, onEvent, load);

  if (error) return <div className="page"><p className="error">{error}</p><Link to="/">Back</Link></div>;
  if (!data) return null;
  const canEdit = data.role !== "viewer";
  const columns = [...data.columns].sort((a, b) => (a.position < b.position ? -1 : 1));

  // ---- drag and drop --------------------------------------------------------------------------
  function overColumn(e: DragEvent, columnId: number) {
    if (dragId === null) return;
    e.preventDefault();
    const list = e.currentTarget.querySelectorAll<HTMLElement>("[data-card]");
    let index = 0;
    list.forEach((el) => {
      if (Number(el.dataset.card) === dragId) return;
      const r = el.getBoundingClientRect();
      if (e.clientY > r.top + r.height / 2) index += 1;
    });
    if (!drop || drop.columnId !== columnId || drop.index !== index) setDrop({ columnId, index });
  }

  async function dropCard() {
    if (dragId === null || !drop || !data) return;
    const moving = data.cards.find((c) => c.id === dragId)!;
    const target = cardsIn(data.cards, drop.columnId).filter((c) => c.id !== dragId);
    const after = target[drop.index - 1] ?? null;
    const before = target[drop.index] ?? null;
    setDragId(null); setDrop(null);
    // dropped back where it already was: nothing to do
    if (moving.column_id === drop.columnId && cardsIn(data.cards, drop.columnId).indexOf(moving) === drop.index) return;
    const snapshot = data.cards;
    upsertCard({ ...moving, column_id: drop.columnId, position: keyBetween(after?.position ?? null, before?.position ?? null) });
    try {
      const r = await api.moveCard(moving.id, drop.columnId, after?.id ?? null, before?.id ?? null);
      upsertCard(r.card);
    } catch (err) {
      setData((d) => d && { ...d, cards: snapshot });           // roll back the optimistic move
      if (err instanceof ApiError && err.body.stale) { flash("The board changed under you, refreshed."); void load(); }
      else flash((err as Error).message);
    }
  }

  async function addCard(columnId: number, title: string) {
    try { upsertCard((await api.addCard(columnId, title)).card); }
    catch (err) { flash((err as Error).message); }
  }

  async function addMember(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem("email") as HTMLInputElement;
    try { await api.addMember(boardId, input.value); input.value = ""; void load(); flash("Member added"); }
    catch (err) { flash((err as Error).message); }
  }

  return (
    <div className="page">
      <header className="bar">
        <div className="logo-row"><Link to="/" className="logo" aria-label="All boards" /> <b>{data.board.name}</b></div>
        <div className="bar-right">
          <span className={`status ${status}`} title="Realtime connection">{status === "live" ? "Live" : status === "connecting" ? "Connecting…" : "Reconnecting…"}</span>
          <div className="avatars" aria-label="People viewing this board">
            {present.map((p) => <span key={p.id} className="avatar" title={`${p.name}${p.id === user.id ? " (you)" : ""}`}>{p.name[0]}</span>)}
          </div>
          {data.role === "owner" && (
            <form onSubmit={addMember} className="invite"><input name="email" type="email" placeholder="Invite by email" required /></form>
          )}
        </div>
      </header>

      <main className="board">
        {columns.map((col) => {
          const cards = cardsIn(data.cards, col.id);
          const over = col.wip_limit !== null && cards.length >= col.wip_limit;
          return (
            <section key={col.id} className={`column ${drop?.columnId === col.id ? "over" : ""}`}
              onDragOver={(e) => overColumn(e, col.id)} onDrop={(e) => { e.preventDefault(); void dropCard(); }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}>
              <h2>{col.name} <span className={`count ${over ? "full" : ""}`}>{cards.length}{col.wip_limit ? `/${col.wip_limit}` : ""}</span></h2>
              <div className="cards">
                {cards.filter((c) => c.id !== dragId || !drop).map((c, i) => (
                  <div key={c.id}>
                    {drop?.columnId === col.id && drop.index === i && <div className="drop-line" />}
                    <article data-card={c.id} className={`card ${dragId === c.id ? "dragging" : ""}`} draggable={canEdit}
                      onDragStart={(e) => { setDragId(c.id); e.dataTransfer.effectAllowed = "move"; }}
                      onDragEnd={() => { setDragId(null); setDrop(null); }}
                      onClick={() => setEditing(c)}>
                      <div className="title">{c.title}</div>
                      <div className="meta">
                        {c.labels.map((l) => <span key={l} className="label">{l}</span>)}
                        {c.due_date && <span className="due">{c.due_date.slice(5)}</span>}
                        {c.assignee_id && <span className="avatar sm">{data.members.find((m) => m.id === c.assignee_id)?.name[0]}</span>}
                      </div>
                    </article>
                  </div>
                ))}
                {drop?.columnId === col.id && drop.index >= cards.filter((c) => c.id !== dragId).length && <div className="drop-line" />}
              </div>
              {canEdit && <AddCard onAdd={(t) => addCard(col.id, t)} />}
            </section>
          );
        })}
      </main>

      {editing && (
        <CardEditor card={data.cards.find((c) => c.id === editing.id) ?? editing} members={data.members} readOnly={!canEdit}
          onClose={() => setEditing(null)} onSaved={upsertCard}
          onDeleted={(id) => { setData((d) => d && { ...d, cards: d.cards.filter((c) => c.id !== id) }); setEditing(null); }} />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

function AddCard({ onAdd }: { onAdd: (title: string) => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  if (!open) return <button className="add" onClick={() => setOpen(true)}>+ Add card</button>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (title.trim()) onAdd(title.trim()); setTitle(""); }}>
      <textarea autoFocus className="new-card" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What needs doing?"
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } if (e.key === "Escape") setOpen(false); }} />
      <div className="row"><button className="btn primary sm">Add</button><button type="button" className="btn ghost sm" onClick={() => setOpen(false)}>Cancel</button></div>
    </form>
  );
}
