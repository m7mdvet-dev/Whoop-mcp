import { OAuthProvider, OAuthError, AuthorizationError, CimdFetchError, authorizationErrorRedirect } from "@cloudflare/workers-oauth-provider";
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildServer } from "./tools";
import { handleIngest, lastSync } from "./health";
import { whoopAuthUrl, setWhoopOrigin, WHOOP_SCOPES, exchangeCode, refreshTokens, whoopGet, WhoopError } from "./whoop";

export interface Env {
  OAUTH_KV: KVNamespace;
  WHOOP_CLIENT_ID: string;
  WHOOP_CLIENT_SECRET: string;
  /** Optional: only this WHOOP user id may connect (shown on the home page after first login attempt). */
  ALLOWED_WHOOP_USER_ID?: string;
  /** Testing only. */
  WHOOP_API_ORIGIN?: string;
  /** Password the iPhone Shortcut sends to POST /health/ingest (Apple Health data). */
  HEALTH_INGEST_TOKEN?: string;
  /** Owner's UTC offset for dating Apple Health uploads, e.g. "+04:00" (default). */
  HEALTH_TZ_OFFSET?: string;
  OAUTH_PROVIDER: OAuthHelpers;
}

interface Props {
  whoopUserId: string;
  whoopAccessToken: string;
  whoopRefreshToken: string;
  whoopExpiresAt: number; // ms epoch
  [key: string]: unknown;
}

const escape = (v: string) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(title: string, body: string, headers = new Headers(), status = 200) {
  headers.set("Content-Type", "text/html; charset=utf-8");
  const html = `<!doctype html><html lang="ar" dir="auto"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)}</title>
<style>body{font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;line-height:1.6;color:#111;background:#fafafa}
code{background:#eee;padding:2px 6px;border-radius:4px;word-break:break-all;direction:ltr;unicode-bidi:embed}
.card{background:#fff;border:1px solid #ddd;border-radius:12px;padding:20px;margin:16px 0}
button{font-size:16px;padding:10px 20px;border-radius:8px;border:0;cursor:pointer;margin-inline-end:8px}
.ok{color:#0a7d32}.bad{color:#b00020}.primary{background:#111;color:#fff}.secondary{background:#e5e5e5}
@media (prefers-color-scheme:dark){body{background:#111;color:#eee}.card{background:#1b1b1b;border-color:#333}code{background:#2a2a2a}.secondary{background:#333;color:#eee}.primary{background:#eee;color:#111}}</style>
</head><body>${body}</body></html>`;
  return new Response(html, { status, headers });
}

// ---------- browser-facing routes: home page, consent, WHOOP callback ----------

const defaultHandler: ExportedHandler<Env> = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const oauth = env.OAUTH_PROVIDER;
    const callbackUrl = `${url.origin}/callback`;
    try {
      if (url.pathname === "/" && request.method === "GET") {
        const configured = Boolean(env.WHOOP_CLIENT_ID && env.WHOOP_CLIENT_SECRET);
        return page(
          "WHOOP connector",
          `<h1>WHOOP connector for Claude</h1>
<div class="card"><p>${configured ? '<b class="ok">✓ WHOOP keys are set.</b>' : '<b class="bad">✗ WHOOP_CLIENT_ID / WHOOP_CLIENT_SECRET are not set yet.</b>'}</p>
<p><b>1. Redirect URL</b> (paste in the WHOOP developer dashboard):<br><code>${escape(callbackUrl)}</code></p>
<p><b>Privacy policy URL</b> (if WHOOP asks for one):<br><code>${escape(url.origin)}/privacy</code></p>
<p><b>2. Connector URL</b> (paste in Claude → Settings → Connectors → Add custom connector):<br><code>${escape(url.origin)}/mcp</code></p>
<p><b>Apple Health</b>: <a href="/health">${escape(url.origin)}/health</a></p></div>`,
        );
      }

      if (url.pathname === "/health/ingest") return handleIngest(request, env);

      if (url.pathname === "/health" && request.method === "GET") {
        const last = await lastSync(env.OAUTH_KV);
        const tokenSet = Boolean(env.HEALTH_INGEST_TOKEN && env.HEALTH_INGEST_TOKEN.length >= 12);
        return page(
          "Apple Health",
          `<h1>Apple Health → Claude</h1>
<div class="card"><p>${tokenSet ? '<b class="ok">✓ HEALTH_INGEST_TOKEN is set.</b>' : '<b class="bad">✗ HEALTH_INGEST_TOKEN is not set yet (Cloudflare → Settings → Variables and Secrets, at least 12 characters).</b>'}</p>
<p><b>Shortcut URL</b>:<br><code>${escape(url.origin)}/health/ingest</code></p>
<p><b>Last upload / آخر إرسال</b>: ${last ? `<b class="ok">${escape(last.at)}</b> (${escape(last.dates.join(", "))})` : "<b>none yet / لسه مفيش</b>"}</p></div>`,
        );
      }

      if (url.pathname === "/privacy") {
        return page(
          "Privacy",
          `<h1>Privacy</h1><p>This is a personal connector run by its owner. It reads the owner's WHOOP data only when Claude asks for it, and passes it to Claude. It does not sell, share or keep copies of WHOOP data; daily Apple Health totals that the owner's iPhone sends are stored so Claude can read them; only the sign-in tokens are stored (encrypted) so the connection keeps working. Disconnect anytime in Claude's connector settings or in the WHOOP app.</p>`,
        );
      }

      if (url.pathname === "/authorize") {
        if (request.method === "GET") {
          const authReq = await oauth.parseAuthRequest(request);
          const details = await oauth.describeConsent(authReq);
          const consent = await oauth.beginConsent(authReq);
          return page(
            "Connect WHOOP",
            `<h1>Connect your WHOOP data?</h1>
<div class="card"><p><b>${escape(details.clientName || "An app")}</b> is asking for read-only access to your WHOOP data (sleep, recovery, strain, workouts, profile).</p>
<p>Access will be sent to: <code>${escape(details.redirectHost)}</code></p>
${details.clientDomain ? `<p>Published by <b>${escape(details.clientDomain)}</b>.</p>` : "<p>This app registered itself; its name is not verified. Only continue if you just clicked Connect in Claude.</p>"}
${details.redirectIsLoopback ? '<p class="bad"><b>This sends access to an app on your computer.</b> Continue only if you just started signing in from it.</p>' : ""}
<form method="post"><input type="hidden" name="handle" value="${escape(consent.handle)}">
<button class="primary" name="decision" value="approve">Allow / سماح</button>
<button class="secondary" name="decision" value="deny">Deny / رفض</button></form></div>`,
            consent.headers,
          );
        }
        if (request.method === "POST") {
          const form = await request.formData();
          const handle = String(form.get("handle") ?? "");
          if (form.get("decision") !== "approve") {
            const denied = await oauth.denyConsent(request, handle);
            return new Response(null, { status: 302, headers: denied.headers });
          }
          if (!env.WHOOP_CLIENT_ID || !env.WHOOP_CLIENT_SECRET)
            return page("Not configured", "<h1>WHOOP keys are not set on this server yet.</h1>", new Headers(), 500);
          const approved = await oauth.approveConsent(request, handle);
          const { state, headers } = await oauth.beginUpstream(approved.request, { headers: approved.headers });
          const whoop = new URL(whoopAuthUrl());
          whoop.searchParams.set("response_type", "code");
          whoop.searchParams.set("client_id", env.WHOOP_CLIENT_ID);
          whoop.searchParams.set("redirect_uri", callbackUrl);
          whoop.searchParams.set("scope", WHOOP_SCOPES.join(" "));
          whoop.searchParams.set("state", state);
          headers.set("Location", whoop.toString());
          return new Response(null, { status: 302, headers });
        }
      }

      if (url.pathname === "/callback" && request.method === "GET") {
        const { request: original, headers } = await oauth.finishUpstream(request);
        const code = url.searchParams.get("code");
        if (url.searchParams.get("error") || !code) {
          headers.set("Location", authorizationErrorRedirect(original as any, "access_denied"));
          return new Response(null, { status: 302, headers });
        }
        const tokens = await exchangeCode(code, callbackUrl, env.WHOOP_CLIENT_ID, env.WHOOP_CLIENT_SECRET);
        if (!tokens.refresh_token) throw new Error("WHOOP did not return a refresh token (the 'offline' scope is required).");
        const profile = await whoopGet<{ user_id: number; first_name?: string }>(tokens.access_token, "/v2/user/profile/basic");
        const whoopUserId = String(profile.user_id);
        if (env.ALLOWED_WHOOP_USER_ID && env.ALLOWED_WHOOP_USER_ID !== whoopUserId) {
          return page("Not allowed", `<h1>This connector is private.</h1><p>WHOOP user ${escape(whoopUserId)} is not allowed.</p>`, headers, 403);
        }
        const props: Props = {
          whoopUserId,
          whoopAccessToken: tokens.access_token,
          whoopRefreshToken: tokens.refresh_token,
          whoopExpiresAt: Date.now() + tokens.expires_in * 1000,
        };
        const { redirectTo } = await oauth.completeAuthorization({
          request: original,
          userId: whoopUserId,
          metadata: { name: profile.first_name ?? "" },
          scope: original.scope,
          props,
        });
        headers.set("Location", redirectTo);
        return new Response(null, { status: 302, headers });
      }

      return new Response("Not found", { status: 404 });
    } catch (error) {
      if (error instanceof AuthorizationError && (error as any).redirectTo) {
        return Response.redirect((error as any).redirectTo, 302);
      }
      if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
        const msg = error instanceof AuthorizationError ? error.description : "This app could not be verified.";
        return page("Error", `<h1>Something went wrong</h1><p>${escape(msg)}</p><p>Go back to Claude and click Connect again.</p>`, new Headers(), 400);
      }
      if (error instanceof WhoopError) {
        return page("WHOOP error", `<h1>WHOOP returned an error</h1><p><code>${escape(error.message)}</code></p>`, new Headers(), 502);
      }
      throw error;
    }
  },
};

// ---------- MCP endpoint (only reached with a valid token) ----------

const mcpHandler: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    const props = (ctx as any).props as Props;
    const server = buildServer(props.whoopAccessToken, env);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  },
};

// ---------- OAuth provider (built lazily so it knows its own public URL) ----------

const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
  let p = providers.get(origin);
  if (p) return p;
  p = new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler: mcpHandler as any,
    defaultHandler,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/token",
    clientRegistrationEndpoint: "/register",
    resourceMetadata: { resource: `${origin}/mcp`, resource_name: "WHOOP" },
    refreshTokenTTL: 365 * 86_400,
    refreshTokenIdleTTL: 365 * 86_400, // stays connected as long as it is used at least once a year
    clientRegistrationTTL: undefined,
    tokenExchangeCallback: async ({ grantType, props, env }) => {
      const p = props as Props;
      if (grantType === "authorization_code") {
        const left = Math.floor((p.whoopExpiresAt - Date.now()) / 1000) - 120;
        return { accessTokenTTL: Math.max(60, left) };
      }
      if (grantType === "refresh_token") {
        let t;
        try {
          t = await refreshTokens(p.whoopRefreshToken, env.WHOOP_CLIENT_ID, env.WHOOP_CLIENT_SECRET);
        } catch (e) {
          if (e instanceof WhoopError && (e.status === 400 || e.status === 401))
            throw new OAuthError("invalid_grant", { description: "WHOOP access was revoked or expired; reconnect." });
          throw new OAuthError("temporarily_unavailable", { description: "WHOOP is unavailable", statusCode: 503 });
        }
        const next: Props = {
          ...p,
          whoopAccessToken: t.access_token,
          whoopRefreshToken: t.refresh_token ?? p.whoopRefreshToken,
          whoopExpiresAt: Date.now() + t.expires_in * 1000,
        };
        return { accessTokenProps: next, newProps: next, accessTokenTTL: Math.max(60, t.expires_in - 120) };
      }
    },
  });
  providers.set(origin, p);
  return p;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    setWhoopOrigin(env.WHOOP_API_ORIGIN);
    return providerFor(new URL(request.url).origin).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
