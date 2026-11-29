import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { whoopCollection, whoopGet, WhoopError } from "./whoop";
import { lastSync, localToday, readDays } from "./health";

const h = (ms?: number) => (typeof ms === "number" ? Math.round((ms / 3_600_000) * 100) / 100 : undefined);
const min = (ms?: number) => (typeof ms === "number" ? Math.round(ms / 60_000) : undefined);
const r1 = (n?: number) => (typeof n === "number" ? Math.round(n * 10) / 10 : undefined);

/** Local calendar date of an ISO timestamp, using WHOOP's timezone_offset like "+02:00". */
function localDate(iso?: string, offset?: string): string | undefined {
  if (!iso) return undefined;
  const t = Date.parse(iso);
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(offset ?? "");
  const shift = m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60_000 : 0;
  return new Date(t + shift).toISOString().slice(0, 10);
}

function toIso(value: string | undefined, endOfDay = false): string | undefined {
  if (!value) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`;
  const t = Date.parse(value);
  if (Number.isNaN(t)) throw new Error(`Invalid date: ${value}. Use YYYY-MM-DD or an ISO timestamp.`);
  return new Date(t).toISOString();
}

const rangeShape = {
  days: z
    .number()
    .int()
    .min(1)
    .max(3650)
    .optional()
    .describe("Look back this many days from now. Default 7. Ignored when start is given."),
  start: z.string().optional().describe("Start date (YYYY-MM-DD or ISO timestamp), inclusive."),
  end: z.string().optional().describe("End date (YYYY-MM-DD or ISO timestamp). Default: now."),
  limit: z.number().int().min(1).max(1000).optional().describe("Max records to return. Default 100."),
  raw: z.boolean().optional().describe("Return WHOOP's full raw records instead of the compact summary."),
};

type RangeArgs = { days?: number; start?: string; end?: string; limit?: number; raw?: boolean };

function resolveRange(a: RangeArgs) {
  const start = toIso(a.start) ?? new Date(Date.now() - (a.days ?? 7) * 86_400_000).toISOString();
  const end = toIso(a.end, true);
  return { start, end, max: a.limit ?? 100 };
}

export const compact = {
  cycle: (c: any) => ({
    cycle_id: c.id,
    date: localDate(c.start, c.timezone_offset),
    start: c.start,
    end: c.end ?? null,
    score_state: c.score_state,
    strain: r1(c.score?.strain),
    kilojoule: Math.round(c.score?.kilojoule ?? 0) || undefined,
    kcal: c.score?.kilojoule ? Math.round(c.score.kilojoule / 4.184) : undefined,
    avg_hr: c.score?.average_heart_rate,
    max_hr: c.score?.max_heart_rate,
  }),
  recovery: (r: any) => ({
    cycle_id: r.cycle_id,
    sleep_id: r.sleep_id,
    created_at: r.created_at,
    score_state: r.score_state,
    recovery_score: r.score?.recovery_score,
    resting_hr: r.score?.resting_heart_rate,
    hrv_rmssd_ms: r1(r.score?.hrv_rmssd_milli),
    spo2_pct: r1(r.score?.spo2_percentage),
    skin_temp_c: r1(r.score?.skin_temp_celsius),
    calibrating: r.score?.user_calibrating,
  }),
  sleep: (s: any) => {
    const st = s.score?.stage_summary ?? {};
    const need = s.score?.sleep_needed ?? {};
    const asleep =
      (st.total_light_sleep_time_milli ?? 0) +
      (st.total_slow_wave_sleep_time_milli ?? 0) +
      (st.total_rem_sleep_time_milli ?? 0);
    return {
      sleep_id: s.id,
      cycle_id: s.cycle_id,
      date: localDate(s.end, s.timezone_offset),
      start: s.start,
      end: s.end,
      nap: s.nap,
      score_state: s.score_state,
      performance_pct: s.score?.sleep_performance_percentage,
      efficiency_pct: r1(s.score?.sleep_efficiency_percentage),
      consistency_pct: s.score?.sleep_consistency_percentage,
      respiratory_rate: r1(s.score?.respiratory_rate),
      in_bed_h: h(st.total_in_bed_time_milli),
      asleep_h: s.score ? h(asleep) : undefined,
      awake_h: h(st.total_awake_time_milli),
      light_h: h(st.total_light_sleep_time_milli),
      deep_sws_h: h(st.total_slow_wave_sleep_time_milli),
      rem_h: h(st.total_rem_sleep_time_milli),
      sleep_cycles: st.sleep_cycle_count,
      disturbances: st.disturbance_count,
      need_baseline_h: h(need.baseline_milli),
      need_from_debt_h: h(need.need_from_sleep_debt_milli),
      need_from_strain_h: h(need.need_from_recent_strain_milli),
      need_from_nap_h: h(need.need_from_recent_nap_milli),
    };
  },
  workout: (w: any) => {
    const z = w.score?.zone_durations ?? {};
    return {
      workout_id: w.id,
      date: localDate(w.start, w.timezone_offset),
      sport: w.sport_name ?? w.sport_id,
      start: w.start,
      end: w.end,
      duration_min: w.start && w.end ? Math.round((Date.parse(w.end) - Date.parse(w.start)) / 60_000) : undefined,
      score_state: w.score_state,
      strain: r1(w.score?.strain),
      avg_hr: w.score?.average_heart_rate,
      max_hr: w.score?.max_heart_rate,
      kcal: w.score?.kilojoule ? Math.round(w.score.kilojoule / 4.184) : undefined,
      percent_recorded: w.score?.percent_recorded,
      distance_km: w.score?.distance_meter ? Math.round(w.score.distance_meter) / 1000 : undefined,
      altitude_gain_m: w.score?.altitude_gain_meter,
      zone_min: w.score?.zone_durations
        ? [z.zone_zero_milli, z.zone_one_milli, z.zone_two_milli, z.zone_three_milli, z.zone_four_milli, z.zone_five_milli].map(
            (v: number | undefined) => min(v) ?? 0,
          )
        : undefined,
    };
  },
};

const text = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] });

function fail(err: unknown) {
  let msg = err instanceof Error ? err.message : String(err);
  if (err instanceof WhoopError && err.status === 401)
    msg = "WHOOP rejected the access token (expired or revoked). Disconnect and reconnect the WHOOP connector in Claude settings. " + msg;
  if (err instanceof WhoopError && err.status === 429) msg = "WHOOP rate limit hit (100 requests/minute). Wait a minute and retry. " + msg;
  return { content: [{ type: "text" as const, text: msg }], isError: true };
}

export function buildServer(accessToken: string, env: { OAUTH_KV: KVNamespace; HEALTH_TZ_OFFSET?: string }): McpServer {
  const server = new McpServer({ name: "whoop", version: "1.0.0" });
  const ro = { readOnlyHint: true, openWorldHint: true } as const;

  server.registerTool(
    "whoop_profile",
    {
      title: "WHOOP profile and body measurements",
      description: "The WHOOP member's basic profile (name, email) and body measurements (height, weight, max heart rate).",
      inputSchema: {},
      annotations: ro,
    },
    async () => {
      try {
        const [profile, body] = await Promise.all([
          whoopGet(accessToken, "/v2/user/profile/basic"),
          whoopGet(accessToken, "/v2/user/measurement/body"),
        ]);
        return text({ profile, body });
      } catch (e) {
        return fail(e);
      }
    },
  );

  const collections: { name: string; title: string; path: string; fmt: (r: any) => unknown; description: string }[] = [
    {
      name: "whoop_recovery",
      title: "WHOOP recovery",
      path: "/v2/recovery",
      fmt: compact.recovery,
      description:
        "Daily WHOOP Recovery: recovery score (0-100%), resting heart rate, HRV (RMSSD, ms), SpO2 and skin temperature. Newest first.",
    },
    {
      name: "whoop_sleep",
      title: "WHOOP sleep",
      path: "/v2/activity/sleep",
      fmt: compact.sleep,
      description:
        "WHOOP sleeps and naps: time in bed, hours asleep, light/deep/REM stages, sleep performance, efficiency, consistency, respiratory rate, disturbances and sleep need. Newest first.",
    },
    {
      name: "whoop_cycles",
      title: "WHOOP daily strain (cycles)",
      path: "/v2/cycle",
      fmt: compact.cycle,
      description:
        "WHOOP physiological cycles (roughly one per day, from waking to next waking): day strain (0-21), calories, average and max heart rate. Newest first.",
    },
    {
      name: "whoop_workouts",
      title: "WHOOP workouts",
      path: "/v2/activity/workout",
      fmt: compact.workout,
      description:
        "WHOOP workouts/activities: sport, duration, strain, heart rate, calories, distance and minutes in heart-rate zones 0-5. Newest first.",
    },
  ];

  for (const c of collections) {
    server.registerTool(
      c.name,
      { title: c.title, description: c.description, inputSchema: rangeShape, annotations: ro },
      async (args: RangeArgs) => {
        try {
          const range = resolveRange(args);
          const records = await whoopCollection(accessToken, c.path, range);
          return text({
            range: { start: range.start, end: range.end ?? "now" },
            count: records.length,
            records: args.raw ? records : records.map(c.fmt),
          });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }

  server.registerTool(
    "whoop_daily_overview",
    {
      title: "WHOOP daily overview",
      description:
        "One row per day joining recovery, main sleep and day strain (plus workout count) for a date range. Best starting point for trends and analysis. Newest first.",
      inputSchema: { days: rangeShape.days, start: rangeShape.start, end: rangeShape.end },
      annotations: ro,
    },
    async (args: RangeArgs) => {
      try {
        const range = resolveRange({ ...args, limit: 400 });
        const [cycles, recoveries, sleeps, workouts] = await Promise.all([
          whoopCollection(accessToken, "/v2/cycle", range),
          whoopCollection(accessToken, "/v2/recovery", range),
          whoopCollection(accessToken, "/v2/activity/sleep", range),
          whoopCollection(accessToken, "/v2/activity/workout", range),
        ]);
        const recByCycle = new Map(recoveries.map((r) => [r.cycle_id, compact.recovery(r)]));
        const sleepByCycle = new Map<number, any>();
        for (const s of sleeps) if (!s.nap && !sleepByCycle.has(s.cycle_id)) sleepByCycle.set(s.cycle_id, compact.sleep(s));
        const naps = sleeps.filter((s) => s.nap);
        const rows = cycles.map((cy) => {
          const day = compact.cycle(cy);
          const rec = recByCycle.get(cy.id);
          const sl = sleepByCycle.get(cy.id);
          const inCycle = (t: string) => Date.parse(t) >= Date.parse(cy.start) && (!cy.end || Date.parse(t) < Date.parse(cy.end));
          const w = workouts.filter((x) => inCycle(x.start));
          return {
            date: day.date,
            recovery_score: rec?.recovery_score,
            hrv_ms: rec?.hrv_rmssd_ms,
            resting_hr: rec?.resting_hr,
            spo2_pct: rec?.spo2_pct,
            skin_temp_c: rec?.skin_temp_c,
            sleep_h: sl?.asleep_h,
            sleep_performance_pct: sl?.performance_pct,
            deep_h: sl?.deep_sws_h,
            rem_h: sl?.rem_h,
            respiratory_rate: sl?.respiratory_rate,
            naps: naps.filter((n) => inCycle(n.start)).length || undefined,
            day_strain: day.strain,
            kcal: day.kcal,
            workouts: w.length ? w.map((x) => `${x.sport_name ?? x.sport_id} (strain ${r1(x.score?.strain)})`) : undefined,
          };
        });
        return text({ range: { start: range.start, end: range.end ?? "now" }, days: rows.length, rows });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "apple_health_daily",
    {
      title: "Apple Health daily totals",
      description:
        "Daily Apple Health / Apple Watch numbers sent by the owner's iPhone Shortcut: steps, active_kcal, exercise_min, distance_km, resting_hr, hrv_ms (SDNN, not comparable to WHOOP's RMSSD), weight_kg, workouts (list of {type, start, duration_min, kcal, source, raw}, e.g. Fitonomy strength sessions) and any extra fields. One row per local day, newest first. A day's numbers are as of its updated_at (the Shortcut re-sends during the day, so the latest day may be partial). Also returns last_sync.",
      inputSchema: { days: rangeShape.days, start: rangeShape.start, end: rangeShape.end },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args: RangeArgs) => {
      try {
        const today = localToday(env.HEALTH_TZ_OFFSET);
        const end = args.end?.slice(0, 10) ?? today;
        const start =
          args.start?.slice(0, 10) ??
          new Date(Date.parse(end + "T00:00:00Z") - ((args.days ?? 7) - 1) * 86_400_000).toISOString().slice(0, 10);
        const [rows, last] = await Promise.all([readDays(env.OAUTH_KV, start, end), lastSync(env.OAUTH_KV)]);
        return text({
          range: { start, end },
          last_sync: last?.at ?? null,
          note: last ? undefined : "No Apple Health data received yet. The iPhone Shortcut has not sent anything.",
          days: rows.length,
          rows,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}
