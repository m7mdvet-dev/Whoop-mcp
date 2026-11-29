// Apple Health bridge: an iPhone Shortcut POSTs daily numbers here, we keep them in KV,
// and MCP tools read them back. Apple Health has no web API, so the phone has to push.

const DAY_PREFIX = "ah:day:";
const LAST_KEY = "ah:last";
const MAX_BODY = 64 * 1024;

/** Known fields and the aliases a Shortcut might send for them. Everything else is kept as-is. */
const FIELDS: Record<string, string[]> = {
  steps: ["steps", "step_count", "stepcount"],
  active_kcal: ["active_kcal", "active_energy", "activeenergy", "active_calories", "move_kcal", "acrive_kcal", "activ_kcal"],
  resting_kcal: ["resting_kcal", "resting_energy", "basal_energy"],
  exercise_min: ["exercise_min", "exercise_minutes", "exercise_time", "exercise", "exercise_mins", "exercise_mins_", "exercise_m"],
  stand_hours: ["stand_hours", "stand", "stand_hrs", "stand_hr"],
  distance_km: ["distance_km", "distance", "walking_running_distance", "walking_km", "walk_km"],
  flights: ["flights", "flights_climbed", "flight_climbed", "flight_climb", "flights_climb"],
  resting_hr: ["resting_hr", "resting_heart_rate", "rhr", "restind_hr", "rest_hr"],
  avg_hr: ["avg_hr", "heart_rate", "average_heart_rate"],
  walking_hr: ["walking_hr", "walking_heart_rate"],
  hrv_ms: ["hrv_ms", "hrv", "heart_rate_variability", "hr_var", "hrvar"],
  vo2max: ["vo2max", "vo2_max"],
  respiratory_rate: ["respiratory_rate", "respiratory", "resp_rate"],
  spo2_pct: ["spo2_pct", "spo2", "oxygen_saturation", "blood_oxygen", "blood_o2", "o2"],
  sleep_h: ["sleep_h", "sleep_hours", "sleep"],
  weight_kg: ["weight_kg", "weight", "body_mass"],
  body_fat_pct: ["body_fat_pct", "body_fat", "body_fat_percentage"],
  water_ml: ["water_ml", "water"],
  mindful_min: ["mindful_min", "mindful_minutes"],
};
const ALIAS = new Map<string, string>();
for (const [k, names] of Object.entries(FIELDS)) for (const n of names) ALIAS.set(n, k);

/** Tolerate shortened or slightly different names, e.g. "respiratory" or "exercise_minutes_today". */
function prefixMatch(key: string): string | undefined {
  if (key.length < 5) return undefined;
  for (const [alias, field] of ALIAS) if (alias.length >= 5 && (alias.startsWith(key) || key.startsWith(alias))) return field;
  return undefined;
}

const normKey = (k: string) => k.trim().toLowerCase().replace(/[\s\-]+/g, "_");

/** Numbers from Shortcuts can arrive as text, with Arabic digits, thousands separators or units. */
export function toNumber(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v !== "string") return undefined;
  let s = v
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, ".") // Arabic decimal separator
    .replace(/[٬  \s]/g, ""); // Arabic thousands separator, spaces
  // "8,532" -> 8532, but "72,5" -> 72.5
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?/.test(s)) s = s.replace(/,/g, "");
  else s = s.replace(",", ".");
  const m = /-?\d+(\.\d+)?/.exec(s);
  if (!m) return undefined;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : undefined;
}

function normDate(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).trim();
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (!m) return undefined;
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

function offsetMinutes(offset?: string): number {
  const m = /^([+-])(\d{1,2}):?(\d{2})?$/.exec(offset ?? "");
  if (!m) return 4 * 60; // owner lives in Dubai (UTC+4)
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

export function localToday(offset?: string, now = Date.now()): string {
  return new Date(now + offsetMinutes(offset) * 60_000).toISOString().slice(0, 10);
}

const r = (n: number, key: string) =>
  key === "steps" || key === "flights" ? Math.round(n) : Math.round(n * 100) / 100;

/** Turn one posted object into { date, values }. */
export function normalizeDay(obj: Record<string, unknown>, tzOffset?: string): { date: string; values: Record<string, unknown> } {
  let date: string | undefined;
  const values: Record<string, unknown> = {};
  for (const [rawKey, v] of Object.entries(obj)) {
    const key = normKey(rawKey);
    if (key === "date" || key === "day") {
      date = normDate(v);
      continue;
    }
    if (key === "workouts" || key === "workout" || key === "fitonomy") {
      const w = parseWorkouts(v);
      if (w.length) values.workouts = w;
      continue;
    }
    const known = ALIAS.get(key) ?? prefixMatch(key);
    if (known) {
      let n = toNumber(v);
      if (n !== undefined && known === "spo2_pct" && n <= 1) n *= 100; // 0.97 -> 97 %
      if (n !== undefined) values[known] = r(n, known);
    } else if (typeof v === "string" && toNumber(v) !== undefined && /^\s*[-\d\u0660-\u0669\u06F0-\u06F9]/.test(v)) {
      values[key] = r(toNumber(v)!, key);
    } else if (v !== null && v !== "" && key.length <= 64) {
      values[key] = typeof v === "string" ? v.slice(0, 2000) : v;
    }
  }
  return { date: date ?? localToday(tzOffset), values };
}

/** "45 min", "0:45:12", "1:05", "2700 s", "1 hr 5 min" -> minutes */
function toMinutes(v: string): number | undefined {
  const t = v.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).trim();
  const hms = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(t);
  if (hms) return hms[3] !== undefined ? Number(hms[1]) * 60 + Number(hms[2]) + Number(hms[3]) / 60 : Number(hms[1]) + Number(hms[2]) / 60;
  const h = /(\d+(?:\.\d+)?)\s*(h|hr|hour|ساعة)/i.exec(t);
  const m = /(\d+(?:\.\d+)?)\s*(m(?!l)|min|دقيقة)/i.exec(t);
  const sec = /^(\d+(?:\.\d+)?)\s*(s|sec)/i.exec(t);
  if (h || m) return (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
  if (sec) return Number(sec[1]) / 60;
  const n = toNumber(t);
  return n === undefined ? undefined : n > 600 ? n / 60 : n; // bare number: seconds if large
}

/**
 * Workouts from a Shortcut: a list (or newline-separated text) of lines like
 * "Traditional Strength Training | 2026-11-29 18:05 | 52 min | 310 kcal | Fitonomy".
 * Fields are matched loosely; the original line is kept as `raw`.
 */
export function parseWorkouts(v: unknown): Record<string, unknown>[] {
  const lines: unknown[] = Array.isArray(v) ? v : typeof v === "string" ? v.split(/\r?\n/) : [];
  const out: Record<string, unknown>[] = [];
  for (const line of lines.slice(0, 30)) {
    if (line && typeof line === "object") {
      out.push(line as Record<string, unknown>);
      continue;
    }
    if (typeof line !== "string" || !line.trim()) continue;
    const parts = line.split("|").map((p) => p.trim()).filter(Boolean);
    const w: Record<string, unknown> = { raw: line.trim().slice(0, 300) };
    for (const p of parts) {
      if (w.type === undefined && !/\d/.test(p.replace(/[\u0660-\u0669]/g, "0"))) {
        w.type = p;
        continue;
      }
      if (/kcal|cal|سعر/i.test(p)) {
        const n = toNumber(p);
        if (n !== undefined) w.kcal = Math.round(n);
        continue;
      }
      if (/\bkm\b|كم/i.test(p)) {
        const n = toNumber(p);
        if (n !== undefined) w.distance_km = Math.round(n * 100) / 100;
        continue;
      }
      if (w.start === undefined && (/\d{4}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|AM|PM|ص|م$/i.test(p) || /^[A-Za-z]{3,}\s+\d{1,2},/.test(p))) {
        w.start = p;
        continue;
      }
      if (w.duration_min === undefined) {
        const mins = toMinutes(p);
        if (mins !== undefined) {
          w.duration_min = Math.round(mins);
          continue;
        }
      }
      if (w.source === undefined) w.source = p;
    }
    // A lone word after the type is most likely the source app (e.g. "Fitonomy").
    out.push(w);
  }
  return out;
}

function constantTimeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

interface HealthEnv {
  OAUTH_KV: KVNamespace;
  HEALTH_INGEST_TOKEN?: string;
  HEALTH_TZ_OFFSET?: string;
}

/** POST /health/ingest  (Authorization: Bearer <HEALTH_INGEST_TOKEN>) */
export async function handleIngest(request: Request, env: HealthEnv): Promise<Response> {
  if (request.method !== "POST") return json({ ok: false, error: "Use POST" }, 405);
  if (!env.HEALTH_INGEST_TOKEN || env.HEALTH_INGEST_TOKEN.length < 12)
    return json({ ok: false, error: "HEALTH_INGEST_TOKEN secret is not set on the server (min 12 characters)." }, 503);
  const url = new URL(request.url);
  const auth = request.headers.get("Authorization") ?? "";
  const given = auth.replace(/^Bearer\s+/i, "").trim() || url.searchParams.get("key") || "";
  if (!constantTimeEqual(given, env.HEALTH_INGEST_TOKEN)) return json({ ok: false, error: "Wrong or missing token" }, 401);

  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ ok: false, error: "Body too large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: "Body must be JSON" }, 400);
  }
  const items: Record<string, unknown>[] = Array.isArray(body)
    ? body
    : body && typeof body === "object" && Array.isArray((body as any).days)
      ? (body as any).days
      : [body as Record<string, unknown>];

  const tz = typeof (body as any)?.tz_offset === "string" ? (body as any).tz_offset : env.HEALTH_TZ_OFFSET;
  const now = new Date().toISOString();
  const saved: { date: string; fields: string[] }[] = [];
  for (const item of items.slice(0, 60)) {
    if (!item || typeof item !== "object") continue;
    const { date, values } = normalizeDay(item, tz);
    delete values.tz_offset;
    if (!Object.keys(values).length) continue;
    const key = DAY_PREFIX + date;
    const prev = ((await env.OAUTH_KV.get(key, "json")) as Record<string, unknown> | null) ?? {};
    // Later sends of the same day overwrite (totals only grow during the day).
    await env.OAUTH_KV.put(key, JSON.stringify({ ...prev, ...values, date, updated_at: now }));
    saved.push({ date, fields: Object.keys(values) });
  }
  if (!saved.length) return json({ ok: false, error: "No values found in the body" }, 400);
  await env.OAUTH_KV.put(LAST_KEY, JSON.stringify({ at: now, dates: saved.map((s) => s.date) }));
  return json({ ok: true, saved });
}

export async function lastSync(kv: KVNamespace): Promise<{ at: string; dates: string[] } | null> {
  return (await kv.get(LAST_KEY, "json")) as any;
}

/** Stored days in [start, end] (YYYY-MM-DD), newest first. */
export async function readDays(kv: KVNamespace, start: string, end: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let cursor: string | undefined;
  const names: string[] = [];
  do {
    const page = await kv.list({ prefix: DAY_PREFIX, cursor });
    names.push(...page.keys.map((k) => k.name));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  const wanted = names
    .map((n) => n.slice(DAY_PREFIX.length))
    .filter((d) => d >= start && d <= end)
    .sort()
    .reverse();
  for (const d of wanted) {
    const v = await kv.get(DAY_PREFIX + d, "json");
    if (v) out.push(v as Record<string, unknown>);
  }
  return out;
}
