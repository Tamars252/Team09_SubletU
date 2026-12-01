/**
 * TM09-135: the strength meter under a new-password field.
 *
 * It reads the same policy the server enforces (passwordPolicy.ts), so the
 * meter can never call a password "Good" that the server will refuse. It
 * scores length only: the old meter added points for mixing capitals, digits
 * and symbols, which rated "Passw0rd!" as Good. That is composition rules in
 * all but name, and NIST SP 800-63B-4 asks for neither.
 */
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, checkPassword, passwordLength } from "./passwordPolicy.ts";
import type { PasswordContext } from "./passwordPolicy.ts";

export type Meter = { score: 1 | 2 | 3 | 4 | 5; label: string };

/** Length at which a password is labelled Strong rather than Good. */
export const STRONG_LENGTH = 20;

/** What the meter shows before anything is typed. */
export const METER_HINT = `At least ${MIN_PASSWORD_LENGTH} characters. A few unrelated words work well.`;

/** The meter for what has been typed so far, or null for an empty field. */
export function passwordMeter(value: string, context: PasswordContext = {}): Meter | null {
  if (!value.trim()) return null;
  const length = passwordLength(value);
  switch (checkPassword(value, context)) {
    case "too_short":
      return {
        score: length >= MIN_PASSWORD_LENGTH - 5 ? 2 : 1,
        label: `${length} of ${MIN_PASSWORD_LENGTH} characters`,
      };
    case "too_long":
      return { score: 1, label: `Too long: ${length} of ${MAX_PASSWORD_LENGTH} characters` };
    case "personal":
      return { score: 1, label: "Too close to your name or email" };
    case "common":
      return { score: 1, label: "Too easy to guess" };
    default:
      return length >= STRONG_LENGTH ? { score: 5, label: "Strong" } : { score: 4, label: "Good" };
  }
}
