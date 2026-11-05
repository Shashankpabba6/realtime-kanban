import { useState, type FormEvent } from "react";
import { api, token, type User } from "../lib/api";

export default function AuthPage({ onAuth }: { onAuth: (u: User) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = mode === "login" ? await api.login(email, password) : await api.register(name, email, password);
      token.set(r.token);
      onAuth(r.user);
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <div className="auth">
      <form className="panel auth-card" onSubmit={submit}>
        <div className="logo-row"><span className="logo" /> Flowboard</div>
        <p className="muted">Kanban boards that update live for the whole team.</p>
        {mode === "register" && <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required /></label>}
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === "register" ? 8 : 1} /></label>
        {error && <p className="error">{error}</p>}
        <button className="btn primary">{mode === "login" ? "Log in" : "Create account"}</button>
        <button type="button" className="link" onClick={() => setMode(mode === "login" ? "register" : "login")}>
          {mode === "login" ? "New here? Create an account" : "Have an account? Log in"}
        </button>
      </form>
    </div>
  );
}
