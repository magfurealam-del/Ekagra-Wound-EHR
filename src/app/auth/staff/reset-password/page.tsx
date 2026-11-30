"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { createBrowserClient } from "@/lib/supabase/browser";

export default function ResetStaffPasswordPage() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setMessage("");
    setError("");
    const supabase = createBrowserClient();
    if (!supabase) {
      setError("The sign-in service is not configured. Contact your administrator.");
      setLoading(false);
      return;
    }

    const redirectTo = new URL("/auth/callback", window.location.origin);
    redirectTo.searchParams.set("next", "/auth/staff/update-password");
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: redirectTo.toString() });
    if (resetError) setError("We couldn't send a password setup link. Check your email and try again.");
    else setMessage("If this account is registered, a password setup link has been sent.");
    setLoading(false);
  }

  return (
    <main className="portal-page messaging-login-page">
      <section className="portal-card login-card">
        <div className="brand-mark login-brand"><span>EK</span><div><strong>Ekagra</strong><small>Staff Messaging</small></div></div>
        <p className="eyebrow">Account access</p>
        <h1>Set or reset your password</h1>
        <p>We’ll send a secure link to your Ekagra staff email. Open it in this browser to choose a password.</p>
        <form onSubmit={submit} className="login-form">
          <label htmlFor="reset-email">Work email</label>
          <input id="reset-email" type="email" required autoComplete="email" placeholder="you@ekagrahospital.com" value={email} onChange={(event) => setEmail(event.target.value)} />
          {error && <p className="login-error" role="alert">{error}</p>}
          {message && <p className="login-success" role="status">{message}</p>}
          <button className="primary-button login-submit" disabled={loading}>{loading ? "Sending link…" : "Email me a setup link"}</button>
        </form>
        <Link className="login-help-link" href="/auth/staff/login">← Back to staff sign in</Link>
      </section>
    </main>
  );
}
