import type {
  Conversation,
  Filters,
  Listing,
  Message,
  Reference,
  Settings,
  User,
} from "./types.ts";
import { filtersToQuery } from "./types.ts";
import { OFFLINE_MESSAGE } from "../lib/apiError.ts";

const TOKEN_KEY = "subletu.token";

export class ApiError extends Error {
  status: number;
  problems: string[];
  /** Extra, endpoint-specific detail the API attaches — e.g. `retryAfterSeconds` on a 429. */
  details: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    problems: string[] = [],
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.status = status;
    this.problems = problems;
    this.details = details;
  }
}

let token: string | null = localStorage.getItem(TOKEN_KEY);

type TokenListener = (token: string | null) => void;
const tokenListeners = new Set<TokenListener>();

/**
 * Notifies when the stored token changes — including when `request` drops it
 * after a 401. Without this the session state and the token can disagree: the
 * token is gone but the UI still shows a signed-in person until they next
 * reload. Returns an unsubscribe function.
 */
export function onTokenChange(listener: TokenListener): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

export function setToken(next: string | null): void {
  if (token === next) return;
  token = next;
  if (next) localStorage.setItem(TOKEN_KEY, next);
  else localStorage.removeItem(TOKEN_KEY);
  for (const listener of tokenListeners) listener(next);
}

export function getToken(): string | null {
  return token;
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch (err) {
    // fetch only rejects when the request never got a reply — the API is down,
    // the dev proxy has nothing to talk to, or the network dropped. Saying so
    // is far more useful than a generic failure, which sends people hunting
    // through their own form for a mistake that isn't there.
    console.error(`[api] could not reach ${path}:`, err);
    throw new ApiError(0, OFFLINE_MESSAGE);
  }

  if (res.status === 204) return undefined as T;

  const text = await res.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const data = (payload ?? {}) as {
      error?: string;
      problems?: string[];
      details?: Record<string, unknown>;
    };
    // An expired or revoked token should drop us back to the sign-in screen.
    if (res.status === 401 && token) setToken(null);
    // Every real API error answers with JSON. No JSON at all means something
    // other than the API replied — usually the dev proxy, with an empty 500,
    // because nothing is listening behind it.
    const fallback =
      payload === null
        ? `Couldn't reach the SubletU server (${res.status}). It may be offline — try again.`
        : `Request failed (${res.status})`;
    throw new ApiError(res.status, data.error ?? fallback, data.problems ?? [], data.details ?? {});
  }

  return payload as T;
}

/* ------------------------------------------------------------------- auth */

export const api = {
  register(body: { email: string; password: string; name: string; university: string }) {
    return request<{ token: string; user: User }>("/auth/register", { method: "POST", body });
  },

  login(body: { email: string; password: string }) {
    return request<{ token: string; user: User }>("/auth/login", { method: "POST", body });
  },

  ssoConfig() {
    return request<{ enabled: boolean; devMode: boolean; allowedDomains: string[] }>("/auth/sso/config");
  },

  ssoExchange(code: string) {
    return request<{ token: string; user: User }>("/auth/sso/exchange", { method: "POST", body: { code } });
  },

  me() {
    return request<{ user: User }>("/auth/me");
  },

  /** TM09-138: confirm the school email with the six-digit code that was emailed. */
  verifyEmail(code: string) {
    return request<{ ok: boolean; user: User }>("/auth/verify", { method: "POST", body: { code } });
  },

  /** TM09-138: email a fresh code. The server makes people wait a minute between sends. */
  resendVerification() {
    return request<{ ok: boolean; retryAfterSeconds: number }>("/auth/verify/resend", {
      method: "POST",
    });
  },

  updateProfile(body: { name?: string; bio?: string; university?: string }) {
    return request<{ user: User }>("/auth/me", { method: "PATCH", body });
  },

  /** TM09-135: always answers ok, whether or not the address has an account. */
  forgotPassword(email: string) {
    return request<{ ok: true; expiresInMinutes: number }>("/auth/password/forgot", {
      method: "POST",
      body: { email },
    });
  },
  /** TM09-135: spends the emailed link and signs the person in with the new password. */
  resetPassword(token: string, newPassword: string) {
    return request<{ ok: true; token: string; user: User }>("/auth/password/reset", {
      method: "POST",
      body: { token, newPassword },
    });
  },
  changePassword(body: { currentPassword: string; newPassword: string }) {
    // The server answers { ok, token }: no user. A wrong current password is a
    // 400, so it does not trip the sign-out-on-401 rule above.
    return request<{ ok: true; token: string }>("/auth/password", { method: "POST", body });
  },

  /* --------------------------------------------------------------- listings */

  listings(filters: Filters, extra: Record<string, string> = {}) {
    const params = filtersToQuery(filters);
    for (const [k, v] of Object.entries(extra)) params.set(k, v);
    return request<{ total: number; results: Listing[] }>(`/listings?${params}`);
  },

  deck(filters: Filters, limit = 25) {
    const params = filtersToQuery(filters);
    params.set("limit", String(limit));
    return request<{ remaining: number; results: Listing[] }>(`/listings/deck?${params}`);
  },

  listing(id: string) {
    return request<{ listing: Listing }>(`/listings/${id}`);
  },

  myListings() {
    return request<{ results: Listing[] }>("/listings/mine");
  },

  createListing(body: Record<string, unknown>) {
    return request<{ message: string; listing: Listing }>("/listings", { method: "POST", body });
  },

  updateListing(id: string, body: Record<string, unknown>) {
    return request<{ message: string; listing: Listing }>(`/listings/${id}`, {
      method: "PATCH",
      body,
    });
  },

  deleteListing(id: string) {
    return request<{ message: string }>(`/listings/${id}`, { method: "DELETE" });
  },

  /* ----------------------------------------------------------------- swipes */

  swipe(listingId: string, direction: "left" | "right") {
    return request<{ ok: boolean; saved: boolean; remaining: number }>("/swipes", {
      method: "POST",
      body: { listingId, direction },
    });
  },

  undoSwipe() {
    return request<{ ok: boolean; listing: Listing | null; message?: string }>("/swipes/undo", {
      method: "POST",
    });
  },

  resetSwipes(keepSaved = true) {
    return request<{ ok: boolean }>(`/swipes?keepSaved=${keepSaved}`, { method: "DELETE" });
  },

  swipeStats() {
    return request<{ likes: number; passes: number; total: number; remaining: number }>(
      "/swipes/stats",
    );
  },

  /* ------------------------------------------------------------------ saved */

  saved() {
    return request<{ results: Listing[] }>("/saved");
  },

  save(listingId: string) {
    return request<{ ok: boolean; saved: boolean }>("/saved", {
      method: "POST",
      body: { listingId },
    });
  },

  unsave(listingId: string) {
    return request<{ ok: boolean; saved: boolean }>(`/saved/${listingId}`, { method: "DELETE" });
  },

  /* --------------------------------------------------------------- messages */

  conversations(archived = false) {
    return request<{ results: Conversation[] }>(`/messages/conversations?archived=${archived}`);
  },

  /** Starts or reuses the thread for this listing; `body` becomes its next message. */
  startConversation(listingId: string, body: string) {
    return request<{ conversationId: string }>("/messages/conversations", {
      method: "POST",
      body: { listingId, body },
    });
  },

  messages(conversationId: string) {
    return request<{
      conversation: { id: string; listingId: string; role: string; listing: Listing | null };
      results: Message[];
    }>(`/messages/conversations/${conversationId}/messages`);
  },

  sendMessage(conversationId: string, body: string) {
    return request<{ message: Message }>(`/messages/conversations/${conversationId}/messages`, {
      method: "POST",
      body: { body },
    });
  },

  archiveConversation(conversationId: string, archived: boolean) {
    return request<{ ok: boolean; archived: boolean }>(
      `/messages/conversations/${conversationId}/archive`,
      { method: "POST", body: { archived } },
    );
  },

  unreadCount() {
    return request<{ unread: number }>("/messages/unread-count");
  },

  /* ---------------------------------------------------------------- reports */

  report(body: { listingId: string; reason: string; details: string }) {
    return request<{ ok: boolean; message: string }>("/reports", { method: "POST", body });
  },

  /* --------------------------------------------------------------- settings */

  settings() {
    return request<{ settings: Settings }>("/settings");
  },

  saveSettings(body: Partial<Settings>) {
    return request<{ settings: Settings }>("/settings", { method: "PUT", body });
  },

  /* -------------------------------------------------------------------- geo */

  geoSearch(q: string) {
    return request<{
      results: Array<{ lat: number; lng: number; displayName: string; name: string }>;
    }>(`/geo/search?q=${encodeURIComponent(q)}`);
  },

  campuses() {
    return request<{ campuses: Array<{ name: string; lat: number; lng: number }> }>(
      "/geo/campuses",
    );
  },

  reference() {
    return request<Reference>("/reference");
  },
};
