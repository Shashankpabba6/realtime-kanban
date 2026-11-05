import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type User } from "../lib/api";

export default function BoardsPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [boards, setBoards] = useState<{ id: number; name: string; role: string; card_count: number }[]>([]);
  const [name, setName] = useState("");
  const nav = useNavigate();
  useEffect(() => { api.boards().then((r) => setBoards(r.boards)); }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    const r = await api.createBoard(name);
    nav(`/b/${r.board.id}`);
  }

  return (
    <div className="page">
      <header className="bar">
        <div className="logo-row"><span className="logo" /> Flowboard</div>
        <div className="bar-right"><span className="muted">{user.name}</span><button className="btn ghost" onClick={onLogout}>Log out</button></div>
      </header>
      <main className="boards">
        <h1>Your boards</h1>
        <form className="new-board" onSubmit={create}>
          <input placeholder="New board name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
          <button className="btn primary">Create</button>
        </form>
        <div className="board-grid">
          {boards.map((b) => (
            <Link key={b.id} to={`/b/${b.id}`} className="panel board-tile">
              <b>{b.name}</b>
              <span className="muted small">{b.card_count} cards · {b.role}</span>
            </Link>
          ))}
          {!boards.length && <p className="muted">No boards yet.</p>}
        </div>
      </main>
    </div>
  );
}
