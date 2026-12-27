import { useEffect, useState } from "react";
import { api, type UserProfile } from "./api";
import { AuthScreen } from "./components/AuthScreen";
import { ChatCounter } from "./components/ChatCounter";
import { OnboardingScreen } from "./components/OnboardingScreen";
import { OrdersScreen } from "./components/OrdersScreen";
import { ProfileScreen } from "./components/ProfileScreen";

type Screen = "onboarding" | "chat" | "orders" | "profile";

export function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [screen, setScreen] = useState<Screen>("chat");

  useEffect(() => {
    api<{ user: UserProfile }>("/api/me")
      .then((d) => setUser(d.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  async function logout() {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    setUser(null);
    setScreen("chat");
  }

  if (loading) {
    return (
      <div className="auth-wrap">
        <p className="muted">Opening the kitchen counter...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="page-shell">
        <AuthScreen
          onAuthed={(u, isSignup) => {
            setUser(u);
            setScreen(isSignup ? "onboarding" : "chat");
          }}
        />
      </div>
    );
  }

  return (
    <div className="page-shell">
      <header className="topbar">
        <a
          href="#chat"
          className="brand"
          onClick={(e) => {
            e.preventDefault();
            setScreen("chat");
          }}
        >
          <span className="brand-dot" aria-hidden="true" />
          <span>Twiggy Genie</span>
          <span className="brand-sub">{user.city}</span>
        </a>
        <nav className="nav" aria-label="Main navigation">
          <button
            type="button"
            className={`nav-btn ${screen === "chat" ? "active" : ""}`}
            onClick={() => setScreen("chat")}
          >
            Counter
          </button>
          <button
            type="button"
            className={`nav-btn ${screen === "orders" ? "active" : ""}`}
            onClick={() => setScreen("orders")}
          >
            Orders
          </button>
          <button
            type="button"
            className={`nav-btn ${screen === "profile" ? "active" : ""}`}
            onClick={() => setScreen("profile")}
          >
            Profile
          </button>
          <button type="button" className="nav-btn" onClick={() => void logout()}>
            Log out
          </button>
        </nav>
      </header>

      {screen === "onboarding" && (
        <OnboardingScreen
          user={user}
          onSaved={(updated) => {
            setUser(updated);
            setScreen("chat");
          }}
        />
      )}
      {screen === "chat" && <ChatCounter user={user} />}
      {screen === "orders" && <OrdersScreen />}
      {screen === "profile" && <ProfileScreen user={user} onUpdated={setUser} />}
    </div>
  );
}
