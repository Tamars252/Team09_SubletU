# Email verification

**Story:** TM09-138 · **Workspaces:** `server/`, `web/`

Posting a listing and messaging a host are for verified students. An account is verified
by entering a six-digit code emailed to its school (`.edu`) address.

## Flow

1. **Register.** Every new account starts unverified (`users.verified = 0`). For a `.edu`
   address the server emails a code and the web app sends the person to `/verify`. The
   register response carries `verification: { required, schoolEmail, emailSent }`; if the
   email could not be sent the account is still created, and "Send a new code" retries.
2. **Verify.** `POST /api/auth/verify` with `{ "code": "123456" }`. Success sets
   `verified = 1` and spends the code.
3. **Browse freely.** An unverified account can still browse, swipe and save. It is blocked
   from `POST /api/listings`, `POST /api/listings/:id/photos`, `POST /api/messages/conversations`
   and `POST /api/messages/conversations/:id/messages` with
   `403 { error, details: { code: "email_not_verified" } }`. The Post screen shows a prompt to
   verify instead of the form.

A non-`.edu` address cannot be verified: no code is sent, `POST /verify/resend` answers 400, and
the Verify screen says so.

## Limits

| Rule | Value | Where |
|---|---|---|
| Code length | 6 digits, random, leading zeros kept | `server/src/lib/verification.ts` |
| Lifetime | 10 minutes | `CODE_TTL_MS` |
| Wrong guesses per code | 5, then locked until a new code is sent | `MAX_ATTEMPTS` |
| Resend cooldown | 60 seconds (`429` with `retryAfterSeconds`) | `RESEND_COOLDOWN_MS` |
| Verify requests | 10 per 15 minutes per account | `routes/auth.ts` |
| Resend requests | 5 per hour per account | `routes/auth.ts` |

Only an HMAC of the code (keyed with `JWT_SECRET`) is stored, in `email_verifications`, one row
per account. Sending a new code replaces the old one, so an old code stops working immediately.
The five-guess cap is the real defence: a six-digit space is only a million.

## Email delivery

`server/src/lib/mailer.ts` is a single `sendMail()` with a pluggable transport
(`setMailTransport`). With no transport:

- **development** prints the email to the server console, which is how you read a code locally;
- **production** refuses, and registration reports `emailSent: false` rather than failing.

No mail library is installed. A real transport (SMTP, a mail API) is one function handed to
`setMailTransport` at startup. TM09-156 (log undeliverable mail in development) builds on this.

## Try it locally

```
npm run dev                      # server prints the code when you register
# register at http://localhost:5173/register with a @syr.edu address,
# read the 6-digit code in the server terminal, enter it on /verify
```

The seeded demo account (`demo@syr.edu`) is already verified.

## Tests

- `server/test/lib/verification.test.ts`: code shape, hashing, expiry, guess cap, cooldown.
- `server/test/routes/emailVerification.test.ts`: one block per acceptance criterion, over real HTTP.
- `web/test/verifyEmail.test.ts`: code normalising, cooldown labels, every failure's message.
- `server/test/helpers/http.ts`: `seedUser` now creates verified users by default; pass
  `{ verified: false }` for the unverified case.
