import { useState } from "react";
import type { FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../api/client.ts";
import { AuthLayout } from "../components/AuthLayout.tsx";
import { TextField } from "../components/TextField.tsx";
import { mapAuthError } from "../auth/errors.ts";
import { SIGN_IN_PATH } from "../auth/guard.ts";
import { validateEmail } from "../auth/validation.ts";

/**
 * TM09-135: "Forgot your password?" — asks for a reset link.
 *
 * The confirmation reads the same whether or not the address has an account,
 * matching the server, so this page cannot be used to find out who is
 * registered.
 */
export function ForgotPassword() {
  const location = useLocation();
  const prefill = (location.state as { email?: unknown } | null)?.email;
  const [email, setEmail] = useState(typeof prefill === "string" ? prefill : "");
  const [error, setError] = useState<string | undefined>();
  const [formMessage, setFormMessage] = useState<string | undefined>();
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState<{ email: string; minutes: number } | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFormMessage(undefined);
    const problem = validateEmail(email);
    setError(problem);
    if (problem) return;

    setPending(true);
    try {
      const { expiresInMinutes } = await api.forgotPassword(email.trim());
      setSent({ email: email.trim(), minutes: expiresInMinutes });
    } catch (err) {
      const mapped = mapAuthError(err, "signin");
      setFormMessage(mapped.formMessage);
      setError(mapped.fieldErrors.email);
    } finally {
      setPending(false);
    }
  }

  if (sent) {
    return (
      <AuthLayout>
        <div className="auth-done" role="status">
          <h2 className="auth-done-title">Check your email</h2>
          <p>
            If <strong>{sent.email}</strong> has a SubletU account, we've sent it a link to choose a
            new password. The link works once and expires in {sent.minutes} minutes.
          </p>
          {/* Said to everyone, so it reveals nothing about this address (TM09-132). */}
          <p className="muted">
            If you sign in with Microsoft, the email will say so instead: those accounts don't have a
            password to reset.
          </p>
          <p className="muted">
            Nothing after a few minutes? Check your spam folder, or{" "}
            <button type="button" className="linkish" onClick={() => setSent(null)}>
              try again
            </button>
            .
          </p>
        </div>
        <p className="auth-links">
          <Link className="linkish" to={SIGN_IN_PATH}>
            Back to sign in
          </Link>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form onSubmit={onSubmit} noValidate>
        <h2 className="auth-done-title">Reset your password</h2>
        <p className="muted auth-intro">
          Enter the email you signed up with and we'll send you a link to choose a new password.
        </p>
        {formMessage && (
          <div className="banner error" role="alert">
            {formMessage}
          </div>
        )}
        <TextField
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="username"
          value={email}
          onChange={setEmail}
          error={error}
          autoFocus
        />
        <button type="submit" className="btn btn-primary btn-block" disabled={pending}>
          {pending ? "Sending…" : "Send reset link"}
        </button>
      </form>
      <p className="auth-links">
        <Link className="linkish" to={SIGN_IN_PATH}>
          Back to sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
