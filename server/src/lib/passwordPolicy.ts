/**
 * TM09-135: the password policy, aligned with NIST SP 800-63B-4 §3.1.1.2
 * (final, July 2025).
 *
 * Length is the only rule a person has to satisfy. There are no composition
 * rules (no "one uppercase, one digit, one symbol"): NIST says verifiers SHALL
 * NOT impose them, because they push people to predictable substitutions
 * like "Passw0rd!" instead of longer passwords.
 *
 *   - At least 15 characters. SubletU passwords are the only factor at sign-in,
 *     and 15 is NIST's minimum for a single-factor password. (Eight is allowed
 *     only when the password is one part of multi-factor authentication.)
 *   - At most 200 characters, well over NIST's "at least 64".
 *   - Length counts Unicode code points, so an emoji or an accented letter is
 *     one character, as NIST requires.
 *   - Spaces and any Unicode are welcome, so passphrases work. The password is
 *     trimmed and NFC-normalised before it is checked or hashed, so the same
 *     word typed on two keyboards is the same password.
 *   - It is checked as a whole against a blocklist of common, predictable and
 *     account-specific values, and a rejection says why.
 *
 * web/src/auth/passwordPolicy.ts is a copy for the browser. The parity test
 * (server/test/lib/passwordPolicyParity.test.ts) fails if the two disagree.
 */

export const MIN_PASSWORD_LENGTH = 15;
export const MAX_PASSWORD_LENGTH = 200;

/**
 * The longest raw string a request may carry in a password field, in UTF-16
 * units. Only a guard against absurd payloads: 200 code points can take up to
 * 400 units, and the real limit is MAX_PASSWORD_LENGTH.
 */
export const MAX_PASSWORD_INPUT = 1000;

/** Trimmed and NFC-normalised: the form that is checked, hashed and compared. */
export function normalizePassword(raw: string): string {
  return raw.trim().normalize("NFC");
}

/** Length in Unicode code points, after normalising. */
export function passwordLength(raw: string): number {
  return [...normalizePassword(raw)].length;
}

/** Facts about the account a password must not simply repeat. */
export type PasswordContext = { email?: string; name?: string };

export type PasswordProblem = "too_short" | "too_long" | "common" | "personal";

/* -------------------------------------------------------------- blocklist */

/**
 * Common passwords and words that make up the most-used long passwords. A
 * password is refused if, after canonicalising, it IS one of these, one
 * repeated, or one followed only by digits and symbols ("password123456789").
 * A password that merely contains one of them, like "my dragon ate tuesday",
 * is fine: NIST asks for the whole value to be checked, not substrings.
 */
export const COMMON_PASSWORDS: readonly string[] = [
  "password", "passwords", "iloveyou", "iloveyouforever", "iloveyousomuch", "qwerty",
  "letmein", "welcome", "welcometo", "admin", "administrator", "monkey", "dragon",
  "football", "baseball", "basketball", "soccer", "hockey", "sunshine", "princess",
  "superman", "batman", "spiderman", "starwars", "pokemon", "trustno", "whatever",
  "master", "shadow", "michael", "jennifer", "jessica", "ashley", "charlie", "hello",
  "helloworld", "freedom", "login", "abc", "secret", "changeme", "default", "guest",
  "computer", "internet", "samsung", "iphone", "google", "facebook", "instagram",
  "mustang", "harley", "ginger", "pepper", "summer", "winter", "autumn", "spring",
  "loveme", "lovely", "babygirl", "angel", "flower", "cookie", "chocolate", "cheese",
  "qwertyuiop", "asdfghjkl", "zxcvbnm", "correcthorsebatterystaple",
  "thequickbrownfoxjumpsoverthelazydog", "subletu", "sublet", "syracuse",
  "syracuseuniversity", "orange", "otto", "cuse", "goorange", "student", "university",
  "college", "campus", "apartment", "roommate",
];

/** Runs that typing along a row of keys, or counting, produces. */
const SEQUENCES: readonly string[] = [
  "abcdefghijklmnopqrstuvwxyz",
  "0123456789",
  "qwertyuiopasdfghjklzxcvbnm",
  "1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik9ol0p",
  "qazwsxedcrfvtgbyhnujmikolp",
  "zaq1xsw2cde3vfr4bgt5nhy6mju7",
  "1q2w3e4r5t6y7u8i9o0p",
];

const LEET: Record<string, string> = {
  "@": "a", "4": "a", "8": "b", "(": "c", "3": "e", "6": "g", "9": "g", "#": "h",
  "1": "i", "!": "i", "|": "l", "0": "o", "$": "s", "5": "s", "7": "t", "+": "t", "2": "z",
};

/** Lower case, compatibility forms folded, separators and whitespace removed. */
function canonical(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\-_.,'"`~]+/g, "");
}

/** canonical() with common character swaps undone: "p@ssw0rd" becomes "password". */
function unleet(value: string): string {
  return [...value].map((ch) => LEET[ch] ?? ch).join("");
}

/** The shortest unit that, repeated two or more times, makes up the whole string. */
function repeatedUnit(value: string): string | null {
  for (let unit = 1; unit <= value.length / 2; unit += 1) {
    if (value.length % unit === 0 && value.slice(0, unit).repeat(value.length / unit) === value) {
      return value.slice(0, unit);
    }
  }
  return null;
}

/** True when the whole string is a run along one of SEQUENCES, either way, wrapping round. */
function isSequence(value: string): boolean {
  if (value.length < 4) return false;
  return SEQUENCES.some((seq) => {
    const loop = seq.repeat(Math.ceil(value.length / seq.length) + 1);
    const reversed = [...loop].reverse().join("");
    return loop.includes(value) || reversed.includes(value);
  });
}

/**
 * The forms a password is compared in, all derived from the whole value:
 * as typed, with digits and symbols trimmed off either end ("password2027!"),
 * with only its letters ("subletu2027subletu"), each with character swaps
 * undone ("p@ssw0rd"). Swaps are undone only after trimming, so a trailing
 * "!" stays a symbol instead of becoming an "i".
 */
function formsOf(plain: string): string[] {
  const forms = new Set<string>();
  for (const form of [
    plain,
    plain.replace(/[\d\W]+$/u, ""),
    plain.replace(/^[\d\W]+/u, ""),
    plain.replace(/^[\d\W]+|[\d\W]+$/gu, ""),
    plain.replace(/[\d\W]+/gu, ""),
  ]) {
    if (form) {
      forms.add(form);
      forms.add(unleet(form));
    }
  }
  return [...forms];
}

/**
 * True when any form of the password, or the unit it repeats, is in `words`,
 * or is a short repetition or a keyboard or counting sequence.
 */
function matches(password: string, words: ReadonlySet<string>, patterns: boolean): boolean {
  // The patterns only apply to a form of 8 or more characters: two x's left
  // after taking the digits out of "7392 x 1846 x 2205" are not a pattern.
  const test = (form: string) =>
    words.has(form) ||
    (patterns &&
      [...form].length >= 8 &&
      (isSequence(form) || (repeatedUnit(form)?.length ?? Infinity) <= 5));
  for (const form of formsOf(canonical(password))) {
    if (test(form)) return true;
    const unit = repeatedUnit(form);
    if (unit && formsOf(unit).some(test)) return true;
  }
  return false;
}

const COMMON = new Set(COMMON_PASSWORDS);

/** The account's own email, its local part and the person's name, canonicalised. */
function personalWords(context: PasswordContext): Set<string> {
  const words = new Set<string>();
  const email = context.email?.trim() ?? "";
  if (email) {
    words.add(canonical(email));
    words.add(canonical(email.split("@")[0] ?? ""));
  }
  const name = context.name?.trim() ?? "";
  if (name) {
    words.add(canonical(name));
    for (const part of name.split(/\s+/)) words.add(canonical(part));
  }
  for (const word of words) if (word.length < 3) words.delete(word);
  return words;
}

/* ------------------------------------------------------------------ check */

/** The first problem with a new password, or null when it is acceptable. */
export function checkPassword(raw: string, context: PasswordContext = {}): PasswordProblem | null {
  const length = passwordLength(raw);
  if (length < MIN_PASSWORD_LENGTH) return "too_short";
  if (length > MAX_PASSWORD_LENGTH) return "too_long";
  const password = normalizePassword(raw);
  if (matches(password, personalWords(context), false)) return "personal";
  if (matches(password, COMMON, true)) return "common";
  return null;
}

/** What to tell the person, with a way forward (NIST: say why, and how to fix it). */
export function passwordProblemMessage(problem: PasswordProblem): string {
  switch (problem) {
    case "too_short":
      return `Use at least ${MIN_PASSWORD_LENGTH} characters. A few unrelated words are long and easy to remember.`;
    case "too_long":
      return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
    case "personal":
      return "Don't build your password from your name or email address.";
    case "common":
      return "That password is too common or too easy to guess. Try a few unrelated words.";
  }
}
