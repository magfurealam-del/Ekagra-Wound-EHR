"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { createBrowserClient } from "@/lib/supabase/browser";

export default function UpdateStaffPasswordPage() {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [checking, setChecking] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const supabase = createBrowserClient();
    if (!supabase) {
      setChecking(false);
      return;
    }
    void supabase.auth.getUser().then(({ data, error: authError }) => {
      setReady(!authError && Boolean(data.user));
      setChecking(false);
    });
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (password.length < 12) {
      setError("Use at least 12 characters for your password.");
      return;
    }
    if (password !== confirmPassword) {
      setError("The passwords don't match.");
      return;
    }

    const supabase = createBrowserClient();
    if (!supabase) {
      setError("The sign-in service is not configured. Contact your administrator.");
      return;
    }
    setSaving(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      setError("We couldn't update your password. Request a fresh setup link and try again.");
      setSaving(false);
      return;
    }
    setMessage("Password saved. Opening staff messages…");
    window.location.assign("/app/messages");
  }

  return (
    <main className="portal-page messaging-login-page">
      <section className="portal-card login-card">
        <div className="brand-mark login-brand"><span>EK</span><div><strong>Ekagra</strong><small>Staff Messaging</small></div></div>
        <p className="eyebrow">Secure your account</p>
        <h1>Choose a password</h1>
        <p>Use at least 12 characters. You’ll use this password for your Ekagra staff sign-in.</p>
        {checking ? <p className="login-access-note">Verifying your secure link…</p> : ready ? (
          <form onSubmit={submit} className="login-form">
            <label htmlFor="new-password">New password</label>
            <input id="new-password" type="password" required minLength={12} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
            <label htmlFor="confirm-password">Confirm password</label>
            <input id="confirm-password" type="password" required minLength={12} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
            {error && <p className="login-error" role="alert">{error}</p>}
            {message && <p className="login-success" role="status">{message}</p>}
            <button className="primary-button login-submit" disabled={saving}>{saving ? "Saving…" : "Save password and open messages"}</button>
          </form>
        ) : (
          <div className="login-session-error">
            <p className="login-error" role="alert">This setup link has expired or was already used.</p>
            <Link className="login-help-link" href="/auth/staff/reset-password">Request a new setup link</Link>
          </div>
        )}
      </section>
    </main>
  );
}
