export interface User { id: number; name: string; email: string }
export interface Column { id: number; name: string; position: string; wip_limit: number | null }
export interface Card {
  id: number; column_id: number; title: string; description: string; position: string;
  assignee_id: number | null; labels: string[]; due_date: string | null; version: number; updated_at: string;
}
export interface Member extends User { role: string }
export interface BoardData { board: { id: number; name: string; owner_id: number }; role: string; columns: Column[]; cards: Card[]; members: Member[] }

export const clientId = Math.random().toString(36).slice(2, 10);   // identifies this tab in broadcasts
const TOKEN = "flowboard.token";
export const token = {
  get: () => { try { return localStorage.getItem(TOKEN); } catch { return null; } },
  set: (t: string | null) => { try { t ? localStorage.setItem(TOKEN, t) : localStorage.removeItem(TOKEN); } catch { /* ignore */ } },
};

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) { super(message); }
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const t = token.get();
  const res = await fetch(`/api${path}`, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(t ? { Authorization: `Bearer ${t}` } : {}), "X-Client-Id": clientId },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && t) { token.set(null); location.href = "/login"; }
  if (!res.ok) throw new ApiError(res.status, data.error ?? res.statusText, data);
  return data as T;
}

export const api = {
  register: (name: string, email: string, password: string) => req<{ token: string; user: User }>("POST", "/auth/register", { name, email, password }),
  login: (email: string, password: string) => req<{ token: string; user: User }>("POST", "/auth/login", { email, password }),
  me: () => req<{ user: User }>("GET", "/auth/me"),
  boards: () => req<{ boards: { id: number; name: string; role: string; card_count: number }[] }>("GET", "/boards"),
  createBoard: (name: string) => req<{ board: { id: number } }>("POST", "/boards", { name }),
  board: (id: number) => req<BoardData>("GET", `/boards/${id}`),
  addMember: (id: number, email: string) => req("POST", `/boards/${id}/members`, { email }),
  addColumn: (id: number, name: string) => req<{ column: Column }>("POST", `/boards/${id}/columns`, { name }),
  addCard: (columnId: number, title: string) => req<{ card: Card }>("POST", `/columns/${columnId}/cards`, { title }),
  updateCard: (id: number, patch: Record<string, unknown>) => req<{ card: Card }>("PATCH", `/cards/${id}`, patch),
  moveCard: (id: number, columnId: number, afterCardId: number | null, beforeCardId: number | null) =>
    req<{ card: Card }>("POST", `/cards/${id}/move`, { columnId, afterCardId, beforeCardId }),
  deleteCard: (id: number) => req<void>("DELETE", `/cards/${id}`),
};
