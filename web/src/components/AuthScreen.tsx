import { useState, type FormEvent } from "react";
import { api, type UserProfile } from "../api";

interface Props {
  onAuthed: (user: UserProfile, isSignup: boolean) => void;
}

export function AuthScreen({ onAuthed }: Props) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const endpoint = mode === "signup" ? "/api/auth/signup" : "/api/auth/login";
      const data = await api<{ user: UserProfile }>(endpoint, {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      onAuthed(data.user, mode === "signup");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-panel">
        <div className="slip-kicker">Twiggy Genie</div>
        <h1>{mode === "login" ? "Pull up a stool." : "Set your plate."}</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          Safe, allergen-aware ordering across 6 Indian cities.
        </p>

        {error && (
          <div className="banner-error" role="alert" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}

        <form className="stack" onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              className="input"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              className="input"
              type="password"
              required
              minLength={6}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Please wait..." : mode === "login" ? "Log in" : "Create account"}
          </button>
        </form>

        <div style={{ marginTop: 16 }}>
          <button
            type="button"
            className="trace-toggle"
            onClick={() => {
              setError(null);
              setMode(mode === "login" ? "signup" : "login");
            }}
          >
            {mode === "login" ? "New here? Sign up" : "Already have an account? Log in"}
          </button>
        </div>
      </div>
    </div>
  );
}
