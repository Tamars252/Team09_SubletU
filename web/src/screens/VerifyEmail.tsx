import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { api } from "../api/client.ts";
import { TextField } from "../components/TextField.tsx";
import { HOME_PATH, returnTo } from "../auth/guard.ts";
import {
  CODE_LENGTH,
  RESEND_COOLDOWN_SECONDS,
  isCompleteCode,
  isSchoolEmail,
  mapVerifyError,
  normalizeCode,
  resendLabel,
  secondsLeft,
} from "../auth/verify.ts";
import { useAuth } from "../state/AuthContext.tsx";

type Notice = { tone: "error" | "info"; text: string };

/**
 * TM09-138: confirm a school email with the six-digit code we sent.
 *
 * Reached right after registering, from the Post screen's prompt, or by URL.
 * Skipping is allowed — an unverified account can still browse and save — it
 * just cannot post or message until it is verified.
 */
export function VerifyEmail() {
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as { from?: unknown; sent?: unknown } | null;

  const [code, setCode] = useState("");
  const [notice, setNotice] = useState<Notice | undefined>(
    state?.sent
      ? { tone: "info", text: `We emailed a ${CODE_LENGTH}-digit code to ${user?.email ?? "your school email"}.` }
      : undefined,
  );
  const [pending, setPending] = useState(false);
  const [sending, setSending] = useState(false);
  // A code was just sent when they arrive from registration, so the cooldown is already running.
  const [readyAt, setReadyAt] = useState(() => (state?.sent ? Date.now() + RESEND_COOLDOWN_SECONDS * 1000 : 0));
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (readyAt <= Date.now()) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [readyAt]);

  if (user?.verified) return <Navigate to={returnTo(state?.from)} replace />;

  const wait = secondsLeft(readyAt, now);
  const canVerify = !!user && isSchoolEmail(user.email);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const entered = normalizeCode(code);
    if (!isCompleteCode(entered)) {
      setNotice({ tone: "error", text: `Enter the ${CODE_LENGTH}-digit code from your email.` });
      return;
    }
    setPending(true);
    setNotice(undefined);
    try {
      await api.verifyEmail(entered);
      await refresh();
      navigate(returnTo(state?.from), { replace: true });
    } catch (err) {
      const outcome = mapVerifyError(err);
      setNotice({ tone: "error", text: outcome.message });
      if (outcome.kind === "reset" || outcome.kind === "wrong") setCode("");
    } finally {
      setPending(false);
    }
  }

  async function onResend() {
    setSending(true);
    setNotice(undefined);
    try {
      await api.resendVerification();
      setReadyAt(Date.now() + RESEND_COOLDOWN_SECONDS * 1000);
      setNow(Date.now());
      setCode("");
      setNotice({ tone: "info", text: `We sent a new code to ${user?.email}.` });
    } catch (err) {
      const outcome = mapVerifyError(err);
      setNotice({ tone: "error", text: outcome.message });
      if (outcome.kind === "wait" && outcome.retryAfterSeconds) {
        setReadyAt(Date.now() + outcome.retryAfterSeconds * 1000);
        setNow(Date.now());
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="auth">
      <h1 className="auth-logo">
        Sublet<span>U</span>
      </h1>
      <p className="auth-tag">Confirm your school email.</p>

      {notice && (
        <div className={`banner ${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>
          {notice.text}
        </div>
      )}

      {canVerify ? (
        <form onSubmit={onSubmit} noValidate>
          <TextField
            label={`${CODE_LENGTH}-digit code`}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={CODE_LENGTH + 1}
            value={code}
            onChange={(next) => setCode(normalizeCode(next))}
            autoFocus
          />

          <button type="submit" className="btn btn-primary btn-block" disabled={pending}>
            {pending ? "Checking…" : "Verify"}
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-block"
            onClick={onResend}
            disabled={sending || wait > 0}
            style={{ marginTop: 10 }}
          >
            {sending ? "Sending…" : resendLabel(wait)}
          </button>

          <p className="auth-hint">
            Codes expire after 10 minutes. After 5 wrong tries you will need a new one.
          </p>
        </form>
      ) : (
        <div className="banner info" role="status">
          Only school (<code>.edu</code>) email addresses can be verified. You can still browse and
          save listings, but you cannot post or message.
        </div>
      )}

      <p className="auth-links">
        <Link className="linkish" to={returnTo(state?.from, HOME_PATH)}>
          Skip for now
        </Link>
      </p>
    </div>
  );
}
