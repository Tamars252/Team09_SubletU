import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell.tsx";
import { SsoComplete } from "./screens/SsoComplete.tsx";
import { SSO_COMPLETE_PATH } from "./auth/sso.ts";
import { ProtectedRoute } from "./components/ProtectedRoute.tsx";
import { RequireVerified } from "./components/RequireVerified.tsx";
import {
  HOME_PATH,
  MAP_PATH,
  MESSAGES_PATH,
  POST_PATH,
  REGISTER_PATH,
  SAVED_PATH,
  SIGN_IN_PATH,
  FORGOT_PASSWORD_PATH,
  RESET_PASSWORD_PATH,
  VERIFY_PATH,
} from "./auth/guard.ts";
import { Browse } from "./screens/Browse.tsx";
import { MapScreen } from "./screens/MapScreen.tsx";
import { Messages } from "./screens/Messages.tsx";
import { Post } from "./screens/Post.tsx";
import { Register } from "./screens/Register.tsx";
import { Saved } from "./screens/Saved.tsx";
import { ForgotPassword } from "./screens/ForgotPassword.tsx";
import { ResetPassword } from "./screens/ResetPassword.tsx";
import { SignIn } from "./screens/SignIn.tsx";
import { Thread } from "./screens/Thread.tsx";
import { VerifyEmail } from "./screens/VerifyEmail.tsx";

/**
 * Routes. The auth screens are public; everything else sits behind
 * ProtectedRoute, which sends signed-out visitors to the sign-in screen and
 * remembers where they were headed. AppShell is the layout the signed-in
 * screens render into — header, screen, bottom nav.
 */
export function App() {
  return (
    <Routes>
      <Route path={SIGN_IN_PATH} element={<SignIn />} />
      <Route path={REGISTER_PATH} element={<Register />} />
      <Route path={SSO_COMPLETE_PATH} element={<SsoComplete />} />
      <Route path={FORGOT_PASSWORD_PATH} element={<ForgotPassword />} />
      <Route path={RESET_PASSWORD_PATH} element={<ResetPassword />} />
      <Route element={<ProtectedRoute />}>
        <Route path={VERIFY_PATH} element={<VerifyEmail />} />
        <Route element={<AppShell />}>
          <Route path={HOME_PATH} element={<Browse />} />
          <Route path={MAP_PATH} element={<MapScreen />} />
          <Route
            path={POST_PATH}
            element={
              <RequireVerified>
                <Post />
              </RequireVerified>
            }
          />
          <Route path={SAVED_PATH} element={<Saved />} />
          <Route path={MESSAGES_PATH} element={<Messages />} />
          <Route path={`${MESSAGES_PATH}/:id`} element={<Thread />} />
        </Route>
      </Route>
      {/* Unknown URLs go through the guard rather than 404-ing, so a stale
          deep link still ends at sign-in when there is no session. */}
      <Route path="*" element={<Navigate to={HOME_PATH} replace />} />
    </Routes>
  );
}
