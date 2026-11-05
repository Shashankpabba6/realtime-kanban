import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { api, token, type User } from "./lib/api";
import AuthPage from "./pages/AuthPage";
import BoardPage from "./pages/BoardPage";
import BoardsPage from "./pages/BoardsPage";
import "./styles.css";

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(!!token.get());
  useEffect(() => {
    if (token.get()) api.me().then((r) => setUser(r.user)).catch(() => token.set(null)).finally(() => setLoading(false));
  }, []);
  if (loading) return null;
  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<AuthPage onAuth={setUser} />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route path="/" element={<BoardsPage user={user} onLogout={() => { token.set(null); setUser(null); }} />} />
      <Route path="/b/:id" element={<BoardPage user={user} />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>,
);
