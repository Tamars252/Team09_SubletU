import { Link, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { VERIFY_PATH } from "../auth/guard.ts";
import { useAuth } from "../state/AuthContext.tsx";

/**
 * TM09-138: posting is for verified students. Wraps a screen so an unverified
 * visitor sees why — and the way to fix it — instead of a form the server
 * would turn down anyway. The server enforces the same rule; this is the
 * friendly half of it.
 */
export function RequireVerified({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();

  if (user && !user.verified) {
    return (
      <div className="center-state" role="status">
        <h2>Verify your school email</h2>
        <p className="auth-hint">You need a verified .edu email to post a listing.</p>
        <Link
          className="btn btn-primary"
          to={VERIFY_PATH}
          state={{ from: `${location.pathname}${location.search}` }}
        >
          Verify my email
        </Link>
      </div>
    );
  }

  return <>{children}</>;
}
