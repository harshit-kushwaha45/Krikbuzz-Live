import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { logIn, signUp } from "./session.js";

/** Login and signup in one dialog. The browser keeps the focus inside while it is open. */
export function SignIn({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isNew = mode === "signup";

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "");
    setBusy(true);
    setError(null);
    try {
      if (isNew) await signUp(value("name"), value("email"), value("password"));
      else await logIn(value("email"), value("password"));
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="sign-in"
      aria-labelledby="sign-in-title"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === dialog.current) onClose(); // A click outside the form
      }}
    >
      <form onSubmit={submit}>
        <h2 id="sign-in-title">{isNew ? "Join the game" : "Welcome back"}</h2>
        <p className="quiet">
          {isNew ? "Predict each over and climb the leaderboard." : "Log in to keep your points."}
        </p>
        {isNew && (
          <label>
            Name on the leaderboard
            <input name="name" autoComplete="nickname" required maxLength={60} />
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={isNew ? "new-password" : "current-password"}
            required
            minLength={isNew ? 8 : undefined}
          />
          {isNew && <span className="quiet">At least 8 characters</span>}
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "One moment" : isNew ? "Sign up" : "Log in"}
        </button>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setMode(isNew ? "login" : "signup");
            setError(null);
          }}
        >
          {isNew ? "I already have an account" : "I'm new here"}
        </button>
        <button type="button" className="close" aria-label="Close" onClick={onClose}>
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </form>
    </dialog>
  );
}