/**
 * TM09-138: the one door every outgoing email goes through.
 *
 * The project has no mail dependency, and a course project has no mail account
 * to send from, so the transport is a plug: production code (or a test) hands
 * `setMailTransport` a function that really delivers. With none set, a
 * development server prints the message to its own console — which is how you
 * read a verification code while building — and a production server refuses,
 * because silently dropping a verification email would strand every new user.
 */
import { config } from "../config.ts";

export type Mail = { to: string; subject: string; text: string };
export type MailTransport = (mail: Mail) => Promise<void>;

let transport: MailTransport | null = null;

/** Install (or, with null, remove) the function that really delivers mail. */
export function setMailTransport(next: MailTransport | null): void {
  transport = next;
}

export async function sendMail(mail: Mail): Promise<void> {
  if (transport) {
    await transport(mail);
    return;
  }
  if (config.isProd) throw new Error("No mail transport is configured.");
  console.log(`[mail] to ${mail.to} · ${mail.subject}\n${mail.text}\n`);
}
