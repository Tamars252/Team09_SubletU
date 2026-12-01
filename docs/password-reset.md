# Password policy and password reset

**Story:** TM09-135 · **Requirement:** FR-1.8 · **Workspaces:** `server/`, `web/`

Passwords follow [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b/authenticators)
§3.1.1.2, final since July 2025. A person who forgets their password gets an emailed link
that expires.

## The policy

Length is the only rule a person has to meet. There are **no composition rules**: no
"one capital, one digit, one symbol". NIST says verifiers SHALL NOT impose them, because
they produce `Passw0rd!` rather than longer passwords.

| Rule | SubletU | NIST SP 800-63B-4 |
|---|---|---|
| Minimum length | **15** characters | SHALL be at least 15 for a password that is the only factor. (8 is allowed only as part of multi-factor sign-in, which SubletU does not have.) |
| Maximum length | 200 characters | SHOULD allow at least 64 |
| How length is counted | Unicode code points: an emoji or `é` is one character | SHALL count each code point as one character |
| Characters allowed | Anything, including spaces and any Unicode | SHALL accept printing ASCII and space; SHOULD accept Unicode |
| Normalisation | Trimmed, then NFC-normalised before checking and hashing | SHOULD normalise Unicode before hashing; MAY trim leading and trailing spaces |
| Composition rules | None | SHALL NOT impose |
| Blocklist | Refused if the whole password is common, predictable, or built from the person's name or email | SHALL compare against commonly used, expected or compromised values, checking the whole password |
| Rejection message | Says why, and suggests a few unrelated words | SHALL tell the person why |
| Periodic change | Never forced | SHALL NOT require |
| Hints, security questions | None | SHALL NOT offer |
| Paste and password managers | Allowed (`autocomplete` set, no paste blocking) | SHALL allow |
| Show password | "Show" toggle on every field | SHOULD offer |
| Failed sign-ins | Rate-limited per IP and email | SHALL rate-limit |
| Storage | scrypt with a 128-bit random salt | SHALL salt (at least 32 bits) and hash |

The policy applies wherever a password is **chosen**: registration, password change and
reset. It never applies at sign-in, so accounts made under the old 8-character rule keep
working. NIST does not require existing passwords to be changed unless there is evidence
of compromise.

### What the blocklist catches

`checkPassword()` derives a few forms of the whole password: lower-cased, with separators
removed, with digits and symbols trimmed off either end, with only its letters, and each
with common swaps undone (`@`→`a`, `0`→`o`, `$`→`s` and so on). It refuses the password
when any form is:

- one of `COMMON_PASSWORDS` (common passwords, and the words that make up the most-used
  long ones, including `syracuse`, `orange` and `subletu`);
- one short unit repeated (`aaaaaaaaaaaaaaa`, `abcabcabcabcabc`);
- a run along the alphabet, the digits or a keyboard row (`123456789012345`,
  `qwertyuiopasdfgh`, `1qaz2wsx3edc4rfv`);
- the person's name, email or email username, alone, repeated, or with digits
  (`MayaOkafor123456`).

So `P@ssw0rd!P@ssw0rd!`, `Password123456789` and `subletu2027subletu` are refused, while
`my dragon ate tuesday` is fine: a common word **inside** a phrase is not a match.

In a sweep of 25,000 random passphrases and password-manager strings, none were refused.
The only realistic refusals were a single word typed twice plus a number
(`winter winter 5166`), which really is easy to guess.

**Not yet:** a check against breach corpora. NIST lists "compromised values" as part of
the blocklist. Have I Been Pwned's [range API](https://haveibeenpwned.com/API/v3#PwnedPasswords)
would add it without sending the password anywhere (only the first 5 characters of its
SHA-1 hash leave the server), but it needs network access at registration time.

### One policy, two copies

| File | Role |
|---|---|
| `server/src/lib/passwordPolicy.ts` | The rule. The routes call `checkPassword()` |
| `web/src/auth/passwordPolicy.ts` | A copy so the form can explain a refusal before anything is sent |
| `server/test/lib/passwordPolicyParity.test.ts` | Fails if the copies differ below their headers, or give a different verdict |

Edit the server copy, then copy everything from `export const MIN_PASSWORD_LENGTH` down
into the web copy.

The strength meter (`web/src/auth/passwordMeter.ts`) reads the same policy, so it can
never call a password "Good" that the server will refuse. It scores **length only**: the
old meter added points for each character type and rated `Passw0rd!` as Good.

## Password reset

1. **Ask.** "Forgot your password?" on the sign-in screen opens `/forgot-password`, with
   the email already typed carried over. `POST /api/auth/password/forgot` answers the same
   whether or not the address has an account, and the email goes out after the response,
   so neither the answer nor its timing says who is registered.
2. **Email.** The link is `APP_URL/reset-password#token=…`. The token is 256 random bits.
   It sits in the `#fragment`, which browsers never send to a server, so it stays out of
   request logs and `Referer` headers. In development the email is printed to the API's
   console, like verification codes.
3. **Reset.** `/reset-password` takes the token off the address bar straight away, asks
   for the new password (with the meter) twice, and calls `POST /api/auth/password/reset`.
   Success changes the password, signs out every other session, and signs this browser in.

| Rule | Value | Where |
|---|---|---|
| Link lifetime | 30 minutes | `RESET_TTL_MS` in `server/src/lib/passwordReset.ts` |
| Uses | One. Asking again replaces the link; changing the password cancels it | `password_resets`, one row per account |
| Stored as | HMAC-SHA256 of the token, never the token | `token_hash` |
| Emails | At most one a minute per account, of either kind, silently | `RESET_COOLDOWN_MS`; `ssoNoticeCoolingDown()` for Microsoft-only accounts |
| Requests | 5 an hour per IP + email to ask; 30 per 15 minutes per IP to reset | `forgotLimiter`, `resetLimiter` in `routes/auth.ts` |
| A refused new password | Does not spend the link | `POST /password/reset` checks the policy first |
| Microsoft-only account (TM09-132) | No link. The email says the account signs in with Microsoft | `ssoOnlyEmail()`; a link would quietly add a password that skips Microsoft |

Set `APP_URL` in production so links point at the real site. It is the same setting SSO
uses for its redirects (TM09-132) and defaults to the Vite dev server,
`http://localhost:5173`.

## Tests

| File | Covers |
|---|---|
| `server/test/lib/passwordPolicy.test.ts` | AC1: length, code points, NFC, no composition rules, the blocklist |
| `server/test/lib/passwordPolicyParity.test.ts` | The browser copy agrees with the server |
| `server/test/routes/passwords.test.ts` | AC1 at register, change and sign-in; AC2: same answer for any address, link format, hashed storage, one use, 30-minute expiry, replacement, cooldown, limits, sessions signed out |
| `web/test/passwords.test.ts` | The meter, reading the link, mapping refusals to fields |
