# WHOOP connector for Claude (free, self-hosted)

A small remote MCP server that lets Claude read your own WHOOP data through the
official, free [WHOOP Developer API](https://developer.whoop.com/api/). It runs on
Cloudflare Workers' free plan.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/m7mdvet-dev/whoop-mcp)

## Tools

| Tool | What it returns |
| --- | --- |
| `whoop_daily_overview` | One row per day: recovery, HRV, resting HR, SpO2, skin temp, sleep hours/stages, day strain, calories, workouts |
| `whoop_recovery` | Recovery score, resting HR, HRV, SpO2, skin temperature |
| `whoop_sleep` | Sleeps and naps: stages, performance, efficiency, consistency, respiratory rate, sleep need |
| `whoop_cycles` | Daily strain, calories, average/max HR |
| `whoop_workouts` | Sport, duration, strain, HR, calories, distance, HR zone minutes |
| `whoop_profile` | Name, email, height, weight, max HR |
| `apple_health_daily` | Apple Health daily totals pushed by an iPhone Shortcut: steps, active kcal, exercise min, distance, resting HR, HRV, weight |

Range tools take `days` (default 7), or `start` / `end` (`YYYY-MM-DD`), `limit` (default 100) and `raw` (full WHOOP JSON).

## How it works

- Claude connects with OAuth 2.1 (dynamic client registration + PKCE), handled by
  `@cloudflare/workers-oauth-provider`. A consent page is shown before handing off to WHOOP.
- The Worker signs you in to WHOOP (scopes: `offline read:profile read:body_measurement read:cycles read:recovery read:sleep read:workout`)
  and stores the WHOOP tokens encrypted inside the grant.
- Claude's access token lives slightly less than WHOOP's (1 h). When Claude refreshes,
  the Worker refreshes WHOOP too (WHOOP rotates refresh tokens).
- The connection stays alive as long as it is used at least once every 30 days.

## Setup (short)

1. Deploy (button above, or `npm install && npx wrangler deploy`).
2. Open the Worker's home page: it shows the **Redirect URL** and **Connector URL**.
3. At <https://developer-dashboard.whoop.com> create an app with that Redirect URL and all read scopes.
4. Set the secrets `WHOOP_CLIENT_ID` and `WHOOP_CLIENT_SECRET` (Cloudflare dashboard → Worker → Settings → Variables and Secrets, or `npx wrangler secret put …`).
5. In Claude: Settings → Connectors → Add custom connector → paste the Connector URL (`https://<worker>/mcp`) → Connect.

Optional secret `ALLOWED_WHOOP_USER_ID` restricts the connector to one WHOOP account.

Arabic step-by-step guide: [SETUP-AR.md](SETUP-AR.md).

## Apple Health

Apple Health has no web API, so an iPhone Shortcut pushes the day's totals to
`POST /health/ingest` (header `Authorization: Bearer <HEALTH_INGEST_TOKEN>`, JSON body such as
`{"steps": 8532, "active_kcal": 410, "resting_hr": 58}`; optional `date` `YYYY-MM-DD`, otherwise
today in `HEALTH_TZ_OFFSET`, default `+04:00`). Days are stored in the Worker's KV and read back with
`apple_health_daily`. `GET /health` shows whether the secret is set and the last upload time.
Arabic Shortcut guide: [APPLE-HEALTH-AR.md](APPLE-HEALTH-AR.md).

## Local test

`.dev.vars` with `WHOOP_CLIENT_ID`, `WHOOP_CLIENT_SECRET` (and `WHOOP_API_ORIGIN` to point at a mock), then `npx wrangler dev`.
