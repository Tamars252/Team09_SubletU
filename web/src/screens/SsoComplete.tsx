import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { AuthLayout } from "../components/AuthLayout.tsx";
import { HOME_PATH, SIGN_IN_PATH } from "../auth/guard.ts";
import { useAuth } from "../state/AuthContext.tsx";

/**
 * Where /api/auth/sso/callback lands the browser. Trades the one-time code in
 * the URL for a session, then goes home.
 */
export function SsoComplete() {
  const { completeSso, user } = useAuth();
  const [params] = useSearchParams();
  const code = params.get("code");
  const [failed, setFailed] = useState(false);
  // StrictMode runs effects twice in development, and the code works once.
  const started = useRef(false);

  useEffect(() => {
    if (!code || started.current) return;
    started.current = true;
    completeSso(code).catch(() => setFailed(true));
  }, [code, completeSso]);

  if (user) return <Navigate to={HOME_PATH} replace />;
  if (!code || failed) return <Navigate to={`${SIGN_IN_PATH}?sso_error=expired`} replace />;

  return (
    <AuthLayout>
      <p className="auth-links" role="status">
        Signing you in… <Link className="linkish" to={SIGN_IN_PATH}>Cancel</Link>
      </p>
    </AuthLayout>
  );
}
