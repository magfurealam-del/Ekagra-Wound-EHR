"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { createBrowserClient } from "@/lib/supabase/browser";

export function StaffLoginForm({ messagingOnly }: { messagingOnly: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setMessage("");
    const client = createBrowserClient();
    if (!client) {
      setMessage("The sign-in service is not configured. Contact your administrator.");
      setLoading(false);
      return;
    }
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) {
      setMessage("We couldn't sign you in. Check your details and try again.");
      setLoading(false);
      return;
    }
    window.location.href = messagingOnly ? "/app/messages" : "/app";
  }

  return (
    <main className="portal-page messaging-login-page">
      <section className="portal-card login-card">
        <div className="brand-mark login-brand">
          <span>EK</span>
          <div>
            <strong>Ekagra</strong>
            <small>{messagingOnly ? "Staff Messaging" : "Wound Care EHR"}</small>
          </div>
        </div>
        <p className="eyebrow">{messagingOnly ? "Internal · Staff only" : "Staff access"}</p>
        <h1>{messagingOnly ? "Your team, in sync." : "Sign in to the clinical workspace"}</h1>
        <p>
          {messagingOnly
            ? "Use your Ekagra staff account to reach your clinic groups, direct messages, and team updates."
            : "Use your Ekagra staff account. Your clinic role controls what you can view, edit, and confirm."}
        </p>

        <form onSubmit={submit} className="login-form">
          <label htmlFor="staff-email">Work email</label>
          <input
            id="staff-email"
            type="email"
            required
            autoComplete="username"
            placeholder="you@ekagrahospital.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <label htmlFor="staff-password">Password</label>
          <input
            id="staff-password"
            type="password"
            required
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {message && <p className="login-error" role="alert">{message}</p>}
          <button className="primary-button login-submit" disabled={loading}>
            {loading ? "Signing in…" : messagingOnly ? "Open staff messages" : "Sign in"}
            {messagingOnly && <span aria-hidden="true">→</span>}
          </button>
        </form>

        {messagingOnly ? (
          <div className="login-footer">
            <Link className="login-help-link" href="/auth/staff/reset-password">Set up or reset your password</Link>
            <p className="login-access-note">Access follows your active Ekagra clinic membership.</p>
          </div>
        ) : (
          <div className="login-footer">
            <Link className="login-help-link" href="/auth/staff/reset-password">Forgot your password?</Link>
            <Link className="text-link" href="/">← Back to Ekagra EHR</Link>
          </div>
        )}
      </section>
    </main>
  );
}
