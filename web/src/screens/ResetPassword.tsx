import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AuthLayout } from "../components/AuthLayout.tsx";
import { PasswordField } from "../components/PasswordField.tsx";
import { mapAuthError } from "../auth/errors.ts";
import { FORGOT_PASSWORD_PATH, HOME_PATH, RESET_PASSWORD_PATH } from "../auth/guard.ts";
import { deadLinkReason, readResetToken } from "../auth/reset.ts";
import { validateNewPassword } from "../auth/validation.ts";
import { useAuth } from "../state/AuthContext.tsx";

/** Read once, on first render: the effect below wipes it from the address bar. */
const tokenFromLink = () => readResetToken(window.location.hash);

/**
 * TM09-135: the page an emailed reset link opens.
 *
 * Choosing a new password here spends the link, signs out every other
 * session, and signs this browser in. The link's token is taken off the
 * address bar as soon as the page has it, so it does not linger in history.
 */
export function ResetPassword() {
  const { resetPassword } = useAuth();
  const navigate = useNavigate();
  const [token, setToken] = useState(tokenFromLink);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [formMessage, setFormMessage] = useState<string | undefined>();
  const [pending, setPending] = useState(false);
  const [dead, setDead] = useState<"expired" | "invalid" | null>(token ? null : "invalid");
  const [done, setDone] = useState(false);

  useEffect(() => {
    const wipe = () => {
      if (window.location.hash) window.history.replaceState(window.history.state, "", RESET_PASSWORD_PATH);
    };
    wipe();
    // A newer link pasted into this same tab changes only the #fragment, so
    // the page does not reload. Start over with the new token.
    const onHashChange = () => {
      const next = readResetToken(window.location.hash);
      wipe();
      if (!next) return;
      setToken(next);
      setDead(null);
      setDone(false);
      setErrors({});
      setFormMessage(undefined);
      setPassword("");
      setConfirm("");
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setFormMessage(undefined);

    const problem = validateNewPassword(password);
    // As on Register: no word about the confirmation until the password itself is fine.
    let confirmProblem: string | undefined;
    if (!problem && !confirm) confirmProblem = "Re-enter your new password.";
    else if (!problem && confirm !== password) confirmProblem = "Passwords do not match.";
    const found = { password: problem, confirm: confirmProblem };
    setErrors(found);
    if (found.password || found.confirm) return;

    setPending(true);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (err) {
      const reason = deadLinkReason(err);
      if (reason) {
        setDead(reason);
        return;
      }
      const mapped = mapAuthError(err, "register");
      setFormMessage(mapped.formMessage);
      setErrors({ password: mapped.fieldErrors.newPassword });
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return (
      <AuthLayout>
        <div className="auth-done" role="status">
          <h2 className="auth-done-title">Password changed</h2>
          <p>You're signed in with your new password. Any other device you were signed in on has been signed out.</p>
        </div>
        <button type="button" className="btn btn-primary btn-block" onClick={() => navigate(HOME_PATH, { replace: true })}>
          Continue to SubletU
        </button>
      </AuthLayout>
    );
  }

  if (dead) {
    return (
      <AuthLayout>
        <div className="auth-done" role="alert">
          <h2 className="auth-done-title">{dead === "expired" ? "This link has expired" : "This link doesn't work"}</h2>
          <p>
            {dead === "expired"
              ? "Reset links work for 30 minutes. Ask for a new one and use it soon after it arrives."
              : "It may already have been used, or a newer link has replaced it. Ask for a new one."}
          </p>
        </div>
        <Link className="btn btn-primary btn-block" to={FORGOT_PASSWORD_PATH}>
          Send a new link
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form onSubmit={onSubmit} noValidate>
        <h2 className="auth-done-title">Choose a new password</h2>
        {formMessage && (
          <div className="banner error" role="alert">
            {formMessage}
          </div>
        )}
        <PasswordField
          label="New password"
          autoComplete="new-password"
          value={password}
          onChange={(next) => {
            setPassword(next);
            // The meter speaks for the new text; an error about the old text would contradict it.
            if (errors.password) setErrors((current) => ({ ...current, password: undefined }));
          }}
          error={errors.password}
          showStrength
        />
        <PasswordField
          label="Confirm new password"
          autoComplete="new-password"
          value={confirm}
          onChange={(next) => {
            setConfirm(next);
            if (errors.confirm) setErrors((current) => ({ ...current, confirm: undefined }));
          }}
          error={errors.confirm}
        />
        <button type="submit" className="btn btn-primary btn-block" disabled={pending}>
          {pending ? "Saving…" : "Set new password"}
        </button>
      </form>
    </AuthLayout>
  );
}
