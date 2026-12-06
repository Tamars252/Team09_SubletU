# Microsoft SSO setup (TM09-132)

SubletU signs students in with their Syracuse Microsoft account using OpenID Connect
(authorization-code flow with PKCE). The server does it all with `node:crypto` and `fetch`;
there is no auth library.

## How it works

1. `GET /api/auth/sso/start` sets a signed, HttpOnly transaction cookie (state, nonce, PKCE
   verifier) and redirects to Microsoft.
2. Microsoft redirects to `GET /api/auth/sso/callback`. The server checks `state` against the
   cookie, exchanges the code, then verifies the ID token: RS256 signature against the tenant's
   published keys, issuer, tenant, audience, expiry and nonce.
3. The address must be on `SSO_ALLOWED_DOMAINS`. An existing account with that email is signed
   in as itself (and marked verified); otherwise a verified account is created with no password.
4. The server redirects to `/sso/complete?code=...`. The code is single-use and lasts 60 seconds;
   the page trades it for a session token with `POST /api/auth/sso/exchange`, so the token never
   appears in a URL.

Password-less accounts store `sso$none` in `password_hash`, which no password verifies against.

## Azure app registration

1. Entra admin center, App registrations, New registration. Supported account types:
   **Single tenant**.
2. Redirect URI (Web): `https://yourdomain.com/api/auth/sso/callback`. For local testing against
   real Microsoft also add `http://localhost:5173/api/auth/sso/callback`.
3. Certificates & secrets: create a client secret.
4. Put the tenant ID, client ID and secret in `server/.env` as `MS_TENANT_ID`, `MS_CLIENT_ID` and
   `MS_CLIENT_SECRET` (all listed in `server/.env.example` and the README's Configuration table).

Needs an admin at Syracuse to create or consent to the registration. Until then, use dev mode.

## Development mode

With `SSO_DEV_MODE=true` (the default outside production) Microsoft is skipped: type a
`@syr.edu` address on the sign-in page and press **Sign in with Microsoft**. The same domain
allowlist applies. The server refuses to start in production with dev mode on, or without the
`MS_*` settings.
