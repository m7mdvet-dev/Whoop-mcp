// Small client for the official WHOOP Developer API (v2).
// Docs: https://developer.whoop.com/api/

let ORIGIN = "https://api.prod.whoop.com";
/** Only for local testing against a mock server; production always uses api.prod.whoop.com. */
export function setWhoopOrigin(origin?: string) {
  if (origin) ORIGIN = origin.replace(/\/$/, "");
}
export const whoopAuthUrl = () => `${ORIGIN}/oauth/oauth2/auth`;
const tokenUrl = () => `${ORIGIN}/oauth/oauth2/token`;
const apiBase = () => `${ORIGIN}/developer`;

// "offline" is what makes WHOOP return a refresh token.
export const WHOOP_SCOPES = [
  "offline",
  "read:profile",
  "read:body_measurement",
  "read:cycles",
  "read:recovery",
  "read:sleep",
  "read:workout",
];

export interface WhoopTokens {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
}

export class WhoopError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function tokenRequest(body: Record<string, string>): Promise<WhoopTokens> {
  const res = await fetch(tokenUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
  const text = await res.text();
  if (!res.ok) throw new WhoopError(res.status, `WHOOP token endpoint ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text) as WhoopTokens;
}

export function exchangeCode(code: string, redirectUri: string, clientId: string, clientSecret: string) {
  return tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    client_secret: clientSecret,
  });
}

export function refreshTokens(refreshToken: string, clientId: string, clientSecret: string) {
  return tokenRequest({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
    scope: "offline",
  });
}

export async function whoopGet<T = any>(
  accessToken: string,
  path: string,
  query: Record<string, string | undefined> = {},
): Promise<T> {
  const url = new URL(apiBase() + path);
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (res.status === 404) return null as T; // e.g. no recovery scored yet for a cycle
  if (!res.ok) {
    const text = await res.text();
    throw new WhoopError(res.status, `WHOOP API ${res.status} on ${path}: ${text.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

/** Fetch a paginated WHOOP collection (records + next_token), up to `max` records. */
export async function whoopCollection(
  accessToken: string,
  path: string,
  opts: { start?: string; end?: string; max: number },
): Promise<any[]> {
  const out: any[] = [];
  let nextToken: string | undefined;
  do {
    const page = await whoopGet<{ records: any[]; next_token?: string | null }>(accessToken, path, {
      limit: String(Math.min(25, opts.max - out.length)),
      start: opts.start,
      end: opts.end,
      nextToken,
    });
    if (!page) break;
    out.push(...(page.records ?? []));
    nextToken = page.next_token ?? undefined;
  } while (nextToken && out.length < opts.max);
  return out;
}
