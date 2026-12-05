import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config, DATA_DIR } from "./config.ts";
import { audit, deleteSecret, getSecret, hasSecret, listSecrets, setSecret } from "./vault.ts";

/**
 * 애플워치(아이폰 '건강' 앱) 데이터 받기.
 *
 * 아이폰은 건강 데이터를 바깥으로 직접 내보내는 API 가 없어서, 아이폰 앱이 각자 전용 주소(/health-data/:token)로 보낸다.
 *  - 추천: 'Health Auto Export' 앱의 REST API 자동화 (JSON, 버전 2, 시간별 묶음). 몇 분~몇 시간마다 알아서 보냄.
 *  - 직접 만든 단축어·스크립트: {"samples":[{"type":"steps","value":1234,"start":"2026-12-05T09:00:00+09:00"}]} 같은 단순 형식.
 *
 * 저장: data/health/<사람 태그>/<YYYY-MM>.json (한국 시간 기준 달). 같은 시각 값은 덮어써서 여러 번 받아도 두 번 세지 않음.
 * 원본 그대로가 아니라 쓸 칸(값·시각·최저/최고)만 남긴다. 400일 지난 달은 지움.
 * 볼 수 있는 사람: 데이터 주인 본인만 (에이전트 도구·보드 모두 주인 userId 로만 꺼냄).
 */

// ───────── 항목 정의 ─────────

type Kind = "sum" | "avg" | "last";
interface MetricDef {
  key: string;
  label: string;
  unit: string;
  kind: Kind;
  aliases: string[];
  /** 보낸 단위 → 우리 단위 */
  convert?: (v: number, unit: string) => number;
}

const energy = (v: number, u: string) => (/kj/i.test(u) ? v / 4.184 : v);
const km = (v: number, u: string) => (/^mi/i.test(u) ? v * 1.609344 : u === "m" || /^met(er|re)/i.test(u) ? v / 1000 : /^ft/i.test(u) ? v * 0.0003048 : v);
const minutes = (v: number, u: string) => (/^(hr|h|hour)/i.test(u) ? v * 60 : /^(s|sec)/i.test(u) ? v / 60 : v);
const percent = (v: number) => (v > 0 && v <= 1 ? v * 100 : v);
const celsius = (v: number, u: string) => (/f/i.test(u) && !/c/i.test(u) ? ((v - 32) * 5) / 9 : v);
const kg = (v: number, u: string) => (/lb/i.test(u) ? v * 0.45359237 : /^g$/i.test(u) ? v / 1000 : v);

export const METRICS: MetricDef[] = [
  { key: "steps", label: "걸음", unit: "걸음", kind: "sum", aliases: ["step_count", "steps", "stepcount", "HKQuantityTypeIdentifierStepCount"] },
  { key: "active_kcal", label: "활동 칼로리", unit: "kcal", kind: "sum", aliases: ["active_energy", "active_energy_burned", "activeenergyburned", "active_calories", "HKQuantityTypeIdentifierActiveEnergyBurned"], convert: energy },
  { key: "resting_kcal", label: "휴식 칼로리", unit: "kcal", kind: "sum", aliases: ["basal_energy_burned", "resting_energy", "HKQuantityTypeIdentifierBasalEnergyBurned"], convert: energy },
  { key: "exercise_min", label: "운동 시간", unit: "분", kind: "sum", aliases: ["apple_exercise_time", "exercise_time", "exercise_minutes", "HKQuantityTypeIdentifierAppleExerciseTime"], convert: minutes },
  { key: "stand_hours", label: "일어선 시간", unit: "시간", kind: "sum", aliases: ["apple_stand_hour", "stand_hours", "stand_hour"] },
  { key: "distance_km", label: "걷기·달리기 거리", unit: "km", kind: "sum", aliases: ["walking_running_distance", "distance_walking_running", "walking_and_running_distance", "distance", "HKQuantityTypeIdentifierDistanceWalkingRunning"], convert: km },
  { key: "flights", label: "오른 층수", unit: "층", kind: "sum", aliases: ["flights_climbed", "HKQuantityTypeIdentifierFlightsClimbed"] },
  { key: "daylight_min", label: "햇빛 쬔 시간", unit: "분", kind: "sum", aliases: ["time_in_daylight", "daylight"], convert: minutes },
  { key: "mindful_min", label: "마음 챙기기", unit: "분", kind: "sum", aliases: ["mindful_minutes", "mindful_session", "mindfulness"], convert: minutes },
  { key: "heart_rate", label: "심박수", unit: "bpm", kind: "avg", aliases: ["heart_rate", "heartrate", "HKQuantityTypeIdentifierHeartRate"] },
  { key: "resting_hr", label: "안정시 심박수", unit: "bpm", kind: "avg", aliases: ["resting_heart_rate", "HKQuantityTypeIdentifierRestingHeartRate"] },
  { key: "walking_hr", label: "걷기 평균 심박수", unit: "bpm", kind: "avg", aliases: ["walking_heart_rate_average", "HKQuantityTypeIdentifierWalkingHeartRateAverage"] },
  { key: "hrv", label: "심박 변이(HRV)", unit: "ms", kind: "avg", aliases: ["heart_rate_variability", "heart_rate_variability_sdnn", "hrv", "HKQuantityTypeIdentifierHeartRateVariabilitySDNN"] },
  { key: "spo2", label: "혈중 산소", unit: "%", kind: "avg", aliases: ["blood_oxygen_saturation", "oxygen_saturation", "spo2", "HKQuantityTypeIdentifierOxygenSaturation"], convert: percent },
  { key: "resp_rate", label: "호흡수", unit: "회/분", kind: "avg", aliases: ["respiratory_rate", "HKQuantityTypeIdentifierRespiratoryRate"] },
  { key: "wrist_temp", label: "수면 중 손목 온도", unit: "°C", kind: "avg", aliases: ["apple_sleeping_wrist_temperature", "sleeping_wrist_temperature", "wrist_temperature", "HKQuantityTypeIdentifierAppleSleepingWristTemperature"], convert: celsius },
  { key: "vo2max", label: "심폐 체력(VO2max)", unit: "ml/kg/min", kind: "last", aliases: ["vo2_max", "vo2max", "HKQuantityTypeIdentifierVO2Max"] },
  { key: "weight", label: "체중", unit: "kg", kind: "last", aliases: ["weight_body_mass", "body_mass", "weight", "HKQuantityTypeIdentifierBodyMass"], convert: kg },
  { key: "bp_sys", label: "혈압(수축기)", unit: "mmHg", kind: "avg", aliases: ["blood_pressure_systolic", "systolic"] },
  { key: "bp_dia", label: "혈압(이완기)", unit: "mmHg", kind: "avg", aliases: ["blood_pressure_diastolic", "diastolic"] },
];

const norm = (s: string) => s.toLowerCase().replace(/[\s-]+/g, "_");
const BY_ALIAS = new Map<string, MetricDef>();
for (const m of METRICS) for (const a of [m.key, ...m.aliases]) BY_ALIAS.set(norm(a), m);
export const metricDef = (key: string) => METRICS.find((m) => m.key === key);

// ───────── 저장 형식 ─────────

interface Sample {
  t: number; // 시작 (ms)
  e?: number; // 끝 (ms)
  v: number;
  lo?: number;
  hi?: number;
}
type Stage = "core" | "deep" | "rem" | "asleep" | "awake" | "inbed";
interface SleepSeg {
  t: number;
  e: number;
  stage: Stage;
  src?: string;
}
/** 하룻밤 (date = 깬 날) — 분 단위 */
interface SleepNight {
  asleep: number;
  deep?: number;
  rem?: number;
  core?: number;
  awake?: number;
  inBed?: number;
  start?: number;
  end?: number;
}
interface Workout {
  name: string;
  t: number;
  e: number;
  min: number;
  kcal?: number;
  km?: number;
  hrAvg?: number;
  hrMax?: number;
}
interface MonthFile {
  s: Record<string, Record<string, Sample>>;
  sleepNight: Record<string, SleepNight>;
  sleepSeg: Record<string, SleepSeg>;
  workouts: Record<string, Workout>;
}
interface Meta {
  lastReceivedAt?: string;
  lastSaved?: Record<string, number>;
  ignored?: string[];
}

const ROOT = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "health.dry" : "health");
const tag = (owner: string) => crypto.createHash("sha256").update(owner).digest("hex").slice(0, 12);
const ownerDir = (owner: string) => path.join(ROOT(), tag(owner));
const KEEP_DAYS = 400;

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}
function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
const emptyMonth = (): MonthFile => ({ s: {}, sleepNight: {}, sleepSeg: {}, workouts: {} });
const monthPath = (owner: string, month: string) => path.join(ownerDir(owner), `${month}.json`);
const metaPath = (owner: string) => path.join(ownerDir(owner), "meta.json");

// ───────── 시간 (설정한 시간대 기준 날짜) ─────────

const dayFmt = () => new Intl.DateTimeFormat("sv-SE", { timeZone: config.timezone, year: "numeric", month: "2-digit", day: "2-digit" });
const hourFmt = () => new Intl.DateTimeFormat("en-GB", { timeZone: config.timezone, hour: "2-digit", minute: "2-digit", hour12: false });
export const localDate = (ms: number) => dayFmt().format(new Date(ms));
const localHM = (ms: number) => hourFmt().format(new Date(ms));
const localHour = (ms: number) => Number(localHM(ms).slice(0, 2)) % 24;
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const WD = ["일", "월", "화", "수", "목", "금", "토"];
const dayLabel = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}(${WD[new Date(`${date}T12:00:00Z`).getUTCDay()]})`;

/** "2026-12-05 08:00:00 +0900", ISO, 유닉스 초/밀리초 → ms */
export function parseTime(x: unknown): number | null {
  if (typeof x === "number" && Number.isFinite(x)) return x > 1e12 ? x : x * 1000;
  if (typeof x !== "string" || !x.trim()) return null;
  const s = x.trim();
  if (/^\d{9,13}$/.test(s)) return parseTime(Number(s));
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*([+-]\d{2}):?(\d{2})$/);
  if (m) {
    const hms = m[2].indexOf(":") === 1 ? `0${m[2]}` : m[2];
    const t = Date.parse(`${m[1]}T${hms}${m[3]}:${m[4]}`);
    return Number.isFinite(t) ? t : null;
  }
  // 시간대가 없으면 설정한 시간대(기본 한국)로 봄
  const local = s.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?$/);
  if (local) {
    const off = tzOffset();
    const t = Date.parse(`${local[1]}T${(local[2] ?? "00:00").padStart(5, "0")}${off}`);
    return Number.isFinite(t) ? t : null;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}
function tzOffset(): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: config.timezone, timeZoneName: "longOffset" }).formatToParts(new Date());
  const v = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT+09:00";
  return v === "GMT" ? "+00:00" : v.replace("GMT", "");
}

const num = (x: unknown): number | null => {
  if (typeof x === "number") return Number.isFinite(x) ? x : null;
  if (typeof x === "string") {
    const n = Number(x.replace(/,/g, "").replace(/[^\d.+-eE]/g, ""));
    return x.trim() && Number.isFinite(n) ? n : null;
  }
  if (x && typeof x === "object" && "qty" in x) return num((x as { qty: unknown }).qty);
  return null;
};
const unitOf = (x: unknown) => (x && typeof x === "object" && "units" in x ? String((x as { units: unknown }).units ?? "") : "");

// ───────── 받기 ─────────

export interface IngestResult {
  ok: boolean;
  saved: Record<string, number>;
  ignored: string[];
}

interface Batch {
  samples: { m: MetricDef; s: Sample }[];
  nights: { date: string; n: SleepNight }[];
  segs: SleepSeg[];
  workouts: { id: string; w: Workout }[];
  ignored: Set<string>;
}

const STAGES: Record<string, Stage> = { core: "core", deep: "deep", rem: "rem", asleep: "asleep", unspecified: "asleep", asleepunspecified: "asleep", awake: "awake", inbed: "inbed", in_bed: "inbed" };
const stageOf = (x: unknown): Stage | null => STAGES[String(x ?? "").toLowerCase().replace(/[\s_]/g, "")] ?? STAGES[String(x ?? "").toLowerCase()] ?? null;

function addSample(b: Batch, name: string, unit: string, d: Record<string, unknown>) {
  if (/^blood_pressure$/i.test(name)) {
    const t = parseTime(d.date ?? d.start ?? d.startDate);
    if (t == null) return;
    const sys = num(d.systolic);
    const dia = num(d.diastolic);
    if (sys != null) b.samples.push({ m: metricDef("bp_sys")!, s: { t, v: sys } });
    if (dia != null) b.samples.push({ m: metricDef("bp_dia")!, s: { t, v: dia } });
    return;
  }
  const m = BY_ALIAS.get(norm(name));
  if (!m) return void b.ignored.add(name);
  const t = parseTime(d.date ?? d.start ?? d.startDate ?? d.time ?? d.timestamp);
  if (t == null) return;
  const e = parseTime(d.end ?? d.endDate) ?? undefined;
  const u = String(d.unit ?? d.units ?? unit ?? "");
  const conv = (x: number | null) => (x == null ? null : m.convert ? m.convert(x, u) : x);
  // 심박수처럼 Min/Avg/Max 로 오는 것
  const avg = conv(num(d.qty ?? d.value ?? d.Avg ?? d.avg ?? d.average));
  if (avg == null) return;
  const lo = conv(num(d.Min ?? d.min));
  const hi = conv(num(d.Max ?? d.max));
  b.samples.push({ m, s: { t, ...(e && e > t ? { e } : {}), v: round(avg), ...(lo != null ? { lo: round(lo) } : {}), ...(hi != null ? { hi: round(hi) } : {}) } });
}

function addSleep(b: Batch, d: Record<string, unknown>, unit: string) {
  const toMin = (x: unknown) => {
    const n = num(x);
    if (n == null) return undefined;
    return Math.round(/min/i.test(unit) ? n : /^s/i.test(unit) ? n / 60 : n * 60);
  };
  // 하룻밤 요약 (Health Auto Export '데이터 요약' 켬)
  if (d.totalSleep != null || d.asleep != null || d.deep != null || d.core != null || d.inBed != null) {
    const end = parseTime(d.sleepEnd ?? d.inBedEnd);
    const date = end != null ? localDate(end + 6 * 3600_000) : (() => {
      const t = parseTime(d.date);
      return t == null ? null : localDate(t);
    })();
    if (!date) return;
    const stages = { deep: toMin(d.deep), rem: toMin(d.rem), core: toMin(d.core) };
    const unspecified = toMin(d.asleep) ?? 0;
    const total = toMin(d.totalSleep) ?? (stages.deep ?? 0) + (stages.rem ?? 0) + (stages.core ?? 0) + unspecified;
    if (!total && !toMin(d.inBed)) return;
    const start = parseTime(d.sleepStart ?? d.inBedStart) ?? undefined;
    b.nights.push({
      date,
      n: clean({ asleep: total, ...stages, awake: toMin(d.awake), inBed: toMin(d.inBed), start, end: end ?? undefined }),
    });
    return;
  }
  // 구간 하나하나 (요약 끔, 단축어)
  const t = parseTime(d.startDate ?? d.start ?? d.date);
  const e = parseTime(d.endDate ?? d.end);
  const stage = stageOf(d.value ?? d.stage);
  if (t == null || e == null || e <= t || !stage) return;
  const src = typeof d.source === "string" ? d.source.slice(0, 40) : undefined;
  b.segs.push({ t, e, stage, ...(src ? { src } : {}) });
}

function addWorkout(b: Batch, d: Record<string, unknown>) {
  const t = parseTime(d.start ?? d.startDate);
  const e = parseTime(d.end ?? d.endDate);
  if (t == null || e == null) return;
  const dur = num(d.duration);
  // duration 은 초 (Health Auto Export v2). 없거나 앞뒤가 안 맞으면 시작~끝
  const span = (e - t) / 60_000;
  const min = dur != null && dur > 0 && dur / 60 <= span + 1 ? dur / 60 : span;
  const kcalRaw = d.activeEnergyBurned ?? d.activeEnergy ?? d.totalEnergy;
  const kcal = Array.isArray(kcalRaw) ? kcalRaw.reduce((a: number, x) => a + (num(x) ?? 0), 0) : num(kcalRaw);
  const dist = num(d.distance);
  const hr = d.heartRate as Record<string, unknown> | undefined;
  const hrAvg = num(hr?.avg ?? d.avgHeartRate ?? d.averageHeartRate);
  const hrMax = num(hr?.max ?? d.maxHeartRate);
  const name = String(d.name ?? d.type ?? d.workoutActivityType ?? "운동").slice(0, 40);
  const w: Workout = clean({
    name,
    t,
    e,
    min: Math.round(min),
    kcal: kcal != null ? Math.round(energy(kcal, unitOf(Array.isArray(kcalRaw) ? kcalRaw[0] : kcalRaw))) : undefined,
    km: dist != null ? round(km(dist, unitOf(d.distance) || "km")) : undefined,
    hrAvg: hrAvg != null ? Math.round(hrAvg) : undefined,
    hrMax: hrMax != null ? Math.round(hrMax) : undefined,
  });
  b.workouts.push({ id: String(d.id ?? `${t}-${name}`).slice(0, 80), w });
}

/** 받은 본문을 해석해서 저장. 형식이 맞지 않으면 ok:false */
export function ingestHealth(owner: string, body: unknown, now = Date.now()): IngestResult {
  const b: Batch = { samples: [], nights: [], segs: [], workouts: [], ignored: new Set() };
  const root = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const data = (root.data && typeof root.data === "object" && !Array.isArray(root.data) ? root.data : root) as Record<string, unknown>;
  // Health Auto Export: data.metrics[{name, units, data:[...]}]
  const metrics = Array.isArray(data.metrics) ? data.metrics : Array.isArray(root.metrics) ? root.metrics : [];
  for (const m of metrics as Record<string, unknown>[]) {
    const name = String(m?.name ?? "");
    const unit = String(m?.units ?? m?.unit ?? "");
    const rows = Array.isArray(m?.data) ? (m.data as Record<string, unknown>[]) : [];
    for (const d of rows.slice(0, 50_000)) {
      if (!d || typeof d !== "object") continue;
      if (/sleep/i.test(name)) addSleep(b, d, unit || "hr");
      else addSample(b, name, unit, d);
    }
  }
  // 단순 형식: samples[{type, value, unit, start, end}]
  const samples = Array.isArray(data.samples) ? data.samples : Array.isArray(root.samples) ? root.samples : [];
  for (const s of (samples as Record<string, unknown>[]).slice(0, 50_000)) {
    if (!s || typeof s !== "object") continue;
    const name = String(s.type ?? s.name ?? s.metric ?? "");
    if (/sleep/i.test(name)) addSleep(b, s, String(s.unit ?? "hr"));
    else addSample(b, name, String(s.unit ?? s.units ?? ""), s);
  }
  for (const s of (Array.isArray(data.sleep) ? data.sleep : []) as Record<string, unknown>[]) if (s && typeof s === "object") addSleep(b, s, String(s.unit ?? "hr"));
  const workouts = Array.isArray(data.workouts) ? data.workouts : Array.isArray(root.workouts) ? root.workouts : [];
  for (const w of (workouts as Record<string, unknown>[]).slice(0, 2000)) if (w && typeof w === "object") addWorkout(b, w);

  const total = b.samples.length + b.nights.length + b.segs.length + b.workouts.length;
  const ignored = [...b.ignored].slice(0, 30);
  // 형식은 맞는데 아직 기록이 없는 것(새 아이폰, 권한 일부만 허용)은 정상
  if (!total) return { ok: Array.isArray(data.metrics) || Array.isArray(root.metrics) || Array.isArray(data.samples) || Array.isArray(data.workouts), saved: {}, ignored };

  // 달별로 모아서 한 번씩 쓰기 (미래 1일 넘는 값, 보관 기간 지난 값은 버림)
  const oldest = now - KEEP_DAYS * 86400_000;
  const months = new Map<string, MonthFile>();
  const month = (t: number) => {
    const k = localDate(t).slice(0, 7);
    let f = months.get(k);
    if (!f) months.set(k, (f = readJson(monthPath(owner, k), emptyMonth())));
    return f;
  };
  const ok = (t: number) => t >= oldest && t <= now + 86400_000;
  const saved: Record<string, number> = {};
  const bump = (k: string) => (saved[k] = (saved[k] ?? 0) + 1);
  for (const { m, s } of b.samples) {
    if (!ok(s.t)) continue;
    ((month(s.t).s[m.key] ??= {})[`${s.t}-${s.e ?? ""}`] = s);
    bump(m.key);
  }
  for (const { date, n } of b.nights) {
    const t = Date.parse(`${date}T12:00:00Z`);
    if (!ok(t)) continue;
    month(t).sleepNight[date] = n;
    bump("sleep");
  }
  for (const s of b.segs) {
    if (!ok(s.t)) continue;
    month(s.t).sleepSeg[`${s.t}-${s.e}-${s.stage}-${s.src ?? ""}`] = s;
    bump("sleep");
  }
  for (const { id, w } of b.workouts) {
    if (!ok(w.t)) continue;
    month(w.t).workouts[id] = w;
    bump("workouts");
  }
  for (const [k, f] of months) writeJson(monthPath(owner, k), f);
  writeJson(metaPath(owner), { lastReceivedAt: new Date(now).toISOString(), lastSaved: saved, ignored } satisfies Meta);
  prune(owner, now);
  audit({ op: "health_received", owner, saved });
  return { ok: true, saved, ignored };
}

function prune(owner: string, now: number) {
  const cutoff = localDate(now - KEEP_DAYS * 86400_000).slice(0, 7);
  try {
    for (const f of fs.readdirSync(ownerDir(owner))) if (/^\d{4}-\d{2}\.json$/.test(f) && f.slice(0, 7) < cutoff) fs.rmSync(path.join(ownerDir(owner), f));
  } catch {}
}

// ───────── 주소 토큰 (인증문자 전달과 같은 방식, Vault 에 주인 전용) ─────────

const secretName = (owner: string) => `HEALTH_TOKEN_${tag(owner).slice(0, 8).toUpperCase()}`;

export function healthToken(owner: string, rotate = false): string {
  const name = secretName(owner);
  if (!rotate && hasSecret(name)) return getSecret(name, "health:token", owner);
  const t = crypto.randomBytes(24).toString("base64url");
  setSecret(name, t, [], "건강 데이터 받는 주소 토큰", owner, owner);
  return t;
}

export function ownerOfHealthToken(token: string): string | null {
  const got = Buffer.from(token);
  for (const s of listSecrets()) {
    if (!s.name.startsWith("HEALTH_TOKEN_") || !s.owner) continue;
    const want = Buffer.from(getSecret(s.name, "health:check", s.owner));
    if (want.length === got.length && crypto.timingSafeEqual(want, got)) return s.owner;
  }
  return null;
}

/** 이 사람의 건강 데이터 전부 지우기 (주소 토큰도 새로 바꿔 예전 주소를 끊음) */
export function deleteHealthData(owner: string): void {
  fs.rmSync(ownerDir(owner), { recursive: true, force: true });
  if (hasSecret(secretName(owner))) deleteSecret(secretName(owner), owner, owner);
  audit({ op: "health_deleted", owner });
}

// ───────── 읽기 ─────────

export function healthMeta(owner: string): Meta {
  return readJson<Meta>(metaPath(owner), {});
}
export function hasHealthData(owner: string): boolean {
  return Boolean(healthMeta(owner).lastReceivedAt);
}

/** from~to (YYYY-MM-DD) 를 덮는 달 파일들을 합쳐서 */
function loadRange(owner: string, from: string, to: string): MonthFile {
  const out = emptyMonth();
  let m = from.slice(0, 7);
  const end = to.slice(0, 7);
  for (let i = 0; m <= end && i < 30; i++) {
    const f = readJson(monthPath(owner, m), emptyMonth());
    for (const [k, v] of Object.entries(f.s)) Object.assign((out.s[k] ??= {}), v);
    Object.assign(out.sleepNight, f.sleepNight);
    Object.assign(out.sleepSeg, f.sleepSeg);
    Object.assign(out.workouts, f.workouts);
    const [y, mo] = m.split("-").map(Number);
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
  }
  return out;
}

interface Agg {
  v: number;
  lo?: number;
  hi?: number;
  n: number;
}

function aggregate(def: MetricDef, list: Sample[]): Agg | null {
  if (!list.length) return null;
  if (def.kind === "sum") return { v: round(list.reduce((a, s) => a + s.v, 0)), n: list.length };
  if (def.kind === "last") {
    const s = list.reduce((a, b) => (b.t > a.t ? b : a));
    return { v: s.v, n: list.length };
  }
  const v = list.reduce((a, s) => a + s.v, 0) / list.length;
  const lo = Math.min(...list.map((s) => s.lo ?? s.v));
  const hi = Math.max(...list.map((s) => s.hi ?? s.v));
  return { v: round(v), lo: round(lo), hi: round(hi), n: list.length };
}

function byDay(f: MonthFile, key: string): Map<string, Sample[]> {
  const m = new Map<string, Sample[]>();
  for (const s of Object.values(f.s[key] ?? {})) {
    const d = localDate(s.t);
    m.set(d, [...(m.get(d) ?? []), s]);
  }
  return m;
}

/** 하룻밤 수면 (date = 깬 날). 요약이 있으면 요약, 없으면 구간을 합침 (워치 구간이 있으면 워치 것만) */
function nightOf(f: MonthFile, date: string): SleepNight | null {
  if (f.sleepNight[date]) return f.sleepNight[date];
  let segs = Object.values(f.sleepSeg).filter((s) => localDate(s.e + 6 * 3600_000) === date);
  if (!segs.length) return null;
  if (segs.some((s) => /watch/i.test(s.src ?? ""))) segs = segs.filter((s) => /watch/i.test(s.src ?? ""));
  const mins = (st: Stage[]) => Math.round(segs.filter((s) => st.includes(s.stage)).reduce((a, s) => a + (s.e - s.t) / 60_000, 0));
  const asleepSegs = segs.filter((s) => s.stage !== "awake" && s.stage !== "inbed");
  const asleep = mins(["core", "deep", "rem", "asleep"]);
  if (!asleep && !mins(["inbed"])) return null;
  const has = (st: Stage) => segs.some((s) => s.stage === st);
  return clean({
    asleep,
    deep: has("deep") ? mins(["deep"]) : undefined,
    rem: has("rem") ? mins(["rem"]) : undefined,
    core: has("core") ? mins(["core"]) : undefined,
    awake: has("awake") ? mins(["awake"]) : undefined,
    inBed: has("inbed") ? mins(["inbed"]) : undefined,
    start: asleepSegs.length ? Math.min(...asleepSegs.map((s) => s.t)) : undefined,
    end: asleepSegs.length ? Math.max(...asleepSegs.map((s) => s.e)) : undefined,
  });
}

export interface DaySummary {
  date: string;
  metrics: Record<string, Agg>;
  sleep: SleepNight | null;
  workouts: Workout[];
}

export function daySummaries(owner: string, from: string, to: string): DaySummary[] {
  const f = loadRange(owner, from, to);
  const per = new Map(METRICS.map((m) => [m.key, byDay(f, m.key)]));
  const out: DaySummary[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const metrics: Record<string, Agg> = {};
    for (const m of METRICS) {
      const a = aggregate(m, per.get(m.key)?.get(d) ?? []);
      if (a) metrics[m.key] = a;
    }
    const workouts = Object.values(f.workouts).filter((w) => localDate(w.t) === d).sort((a, b) => a.t - b.t);
    out.push({ date: d, metrics, sleep: nightOf(f, d), workouts });
  }
  return out;
}

// ───────── 에이전트용 요약 ─────────

const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""}` : `${m}분`);
const fmtNum = (v: number, key: string) => (key === "steps" || key === "active_kcal" || key === "resting_kcal" ? Math.round(v).toLocaleString("ko-KR") : String(round(v)));
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

function sleepLine(n: SleepNight): string {
  const parts = [fmtMin(n.asleep)];
  const st = [n.deep != null ? `깊은 ${fmtMin(n.deep)}` : "", n.rem != null ? `렘 ${fmtMin(n.rem)}` : "", n.core != null ? `코어 ${fmtMin(n.core)}` : "", n.awake ? `깸 ${fmtMin(n.awake)}` : ""].filter(Boolean);
  if (st.length) parts.push(`(${st.join(", ")})`);
  if (n.start && n.end) parts.push(`${localHM(n.start)}~${localHM(n.end)}`);
  return parts.join(" ");
}

const COLS = ["resting_hr", "hrv", "steps", "active_kcal", "exercise_min", "spo2", "resp_rate", "wrist_temp"];

function workoutLine(w: Workout): string {
  return [`${localHM(w.t)} ${w.name} ${w.min}분`, w.km ? `${w.km}km` : "", w.kcal ? `${w.kcal}kcal` : "", w.hrAvg ? `평균 심박 ${w.hrAvg}` : "", w.hrMax ? `최고 ${w.hrMax}` : ""].filter(Boolean).join(" ");
}

/** 기준(평소)과 비교한 눈에 띄는 점. 자동 계산일 뿐 진단 아님 */
export function signals(days: DaySummary[], today: string): { flags: string[]; good: string[]; baseline: string; enough: boolean } {
  const flags: string[] = [];
  const good: string[] = [];
  const idx = days.findIndex((d) => d.date === today);
  const latest = days[idx] ?? days.at(-1)!;
  const yesterday = days[idx - 1];
  // 평소 = 비교하는 날 전 28일
  const base = days.filter((d) => d.date < addDays(today, -1) && d.date >= addDays(today, -29));
  const vals = (key: string) => base.map((d) => d.metrics[key]?.v).filter((v): v is number => v != null);
  const sleeps = base.map((d) => d.sleep?.asleep).filter((v): v is number => v != null);
  const enough = Math.max(vals("resting_hr").length, vals("steps").length, sleeps.length) >= 7;
  const parts: string[] = [];
  if (sleeps.length >= 5) parts.push(`수면 ${fmtMin(Math.round(median(sleeps)))}`);
  for (const k of ["resting_hr", "hrv", "steps", "active_kcal", "spo2", "resp_rate"]) {
    const v = vals(k);
    if (v.length >= 5) parts.push(`${metricDef(k)!.label} ${fmtNum(median(v), k)}${k === "steps" ? "" : metricDef(k)!.unit === "%" ? "%" : ` ${metricDef(k)!.unit}`}`);
  }
  const baseline = parts.length ? `평소(지난 28일 중간값, ${base.length}일 중): ${parts.join(", ")}` : "평소 기준을 만들 데이터가 아직 부족함 (최소 5~7일 필요)";
  if (!enough) return { flags, good, baseline, enough };

  const cmp = (key: string, d: DaySummary | undefined) => {
    const v = d?.metrics[key]?.v;
    const b = vals(key);
    return v != null && b.length >= 5 ? { v, b: median(b), sd: Math.sqrt(mean(b.map((x) => (x - mean(b)) ** 2))) } : null;
  };
  const rhr = cmp("resting_hr", latest) ?? cmp("resting_hr", yesterday);
  if (rhr && rhr.v - rhr.b >= Math.max(5, 2 * rhr.sd)) flags.push(`안정시 심박수가 평소보다 ${Math.round(rhr.v - rhr.b)} 높음 (${Math.round(rhr.v)} vs 평소 ${Math.round(rhr.b)}) — 피로·수면 부족·음주·감기 초기·스트레스 때 흔함`);
  else if (rhr && rhr.b - rhr.v >= 3) good.push(`안정시 심박수 평소보다 낮음 (${Math.round(rhr.v)} vs ${Math.round(rhr.b)})`);
  const hrv = cmp("hrv", latest) ?? cmp("hrv", yesterday);
  if (hrv && hrv.v <= hrv.b * 0.8) flags.push(`HRV 가 평소보다 ${Math.round((1 - hrv.v / hrv.b) * 100)}% 낮음 (${Math.round(hrv.v)}ms vs ${Math.round(hrv.b)}ms) — 회복이 덜 된 신호일 수 있음`);
  else if (hrv && hrv.v >= hrv.b * 1.15) good.push(`HRV 평소보다 높음 (${Math.round(hrv.v)}ms vs ${Math.round(hrv.b)}ms) — 회복 상태 좋음`);
  if (sleeps.length >= 5) {
    const b = median(sleeps);
    const last = latest.sleep?.asleep;
    if (last != null && last < 360) flags.push(`어젯밤 수면 ${fmtMin(last)} (6시간 미만)`);
    const recent = days.filter((d) => d.date <= today && d.date > addDays(today, -3)).map((d) => d.sleep?.asleep).filter((v): v is number => v != null);
    if (recent.length >= 2 && b - mean(recent) >= 60) flags.push(`최근 ${recent.length}일 평균 수면 ${fmtMin(Math.round(mean(recent)))} — 평소보다 ${fmtMin(Math.round(b - mean(recent)))} 적음 (수면 빚)`);
    if (last != null && last >= b && last >= 420) good.push(`어젯밤 충분히 잠 (${fmtMin(last)})`);
  }
  const steps = cmp("steps", yesterday);
  if (steps && steps.v < steps.b * 0.5) flags.push(`어제 걸음 ${fmtNum(steps.v, "steps")} — 평소의 절반 아래 (${fmtNum(steps.b, "steps")})`);
  const spo2 = latest.metrics.spo2 ?? yesterday?.metrics.spo2;
  if (spo2 && (spo2.v < 94 || (spo2.lo ?? 100) < 90)) flags.push(`혈중 산소가 낮게 잡힘 (평균 ${spo2.v}%, 최저 ${spo2.lo ?? spo2.v}%) — 워치 착용 상태 탓일 수도 있지만 계속되면 확인 필요`);
  const resp = cmp("resp_rate", latest);
  if (resp && resp.v - resp.b >= 2) flags.push(`수면 중 호흡수가 평소보다 높음 (${resp.v} vs ${round(resp.b)}회/분)`);
  const temp = cmp("wrist_temp", latest);
  if (temp && temp.v - temp.b >= 0.5) flags.push(`수면 중 손목 온도가 평소보다 ${round(temp.v - temp.b)}°C 높음 — 몸살·감기 초기, 음주, 생리 주기 등`);
  const hrMax = latest.metrics.heart_rate?.hi;
  const workedOut = latest.workouts.length > 0;
  if (hrMax && hrMax >= 150 && !workedOut) flags.push(`오늘 운동 기록 없이 심박 ${hrMax} 까지 오른 적 있음`);
  return { flags, good, baseline, enough };
}

/** 에이전트에게 주는 요약 (지난 N일 표 + 평소 기준 + 눈에 띄는 점) */
export function healthOverview(owner: string, days = 7, now = Date.now()): string {
  const meta = healthMeta(owner);
  if (!meta.lastReceivedAt) return "아직 받은 건강 데이터가 없음. 보드의 '건강 데이터' 화면에서 아이폰 연결 방법을 안내해.";
  const today = localDate(now);
  const n = Math.min(Math.max(days, 1), 30);
  const all = daySummaries(owner, addDays(today, -35), today);
  const shown = all.filter((d) => d.date > addDays(today, -n));
  const ago = Math.round((now - Date.parse(meta.lastReceivedAt)) / 60_000);
  const lines: string[] = [];
  lines.push(`마지막으로 받은 시각: ${localDate(Date.parse(meta.lastReceivedAt)).slice(5)} ${localHM(Date.parse(meta.lastReceivedAt))} (${ago < 60 ? `${ago}분` : ago < 2880 ? `${Math.round(ago / 60)}시간` : `${Math.round(ago / 1440)}일`} 전)${ago > 36 * 60 ? " — 오래됨. 아이폰 앱 자동 전송이 멈췄을 수 있다고 알려" : ""}`);
  const cols = COLS.filter((k) => shown.some((d) => d.metrics[k]));
  lines.push(`날짜 | 수면(전날 밤) | ${cols.map((k) => (metricDef(k)!.unit === metricDef(k)!.label ? metricDef(k)!.label : `${metricDef(k)!.label}(${metricDef(k)!.unit})`)).join(" | ")} | 운동`);
  for (const d of [...shown].reverse()) {
    const isToday = d.date === today;
    const row = [
      `${dayLabel(d.date)}${isToday ? " 오늘·진행 중" : ""}`,
      d.sleep ? sleepLine(d.sleep) : "-",
      ...cols.map((k) => {
        const a = d.metrics[k];
        if (!a) return "-";
        return k === "spo2" && a.lo != null && a.lo < a.v - 2 ? `${a.v} (최저 ${a.lo})` : fmtNum(a.v, k);
      }),
      d.workouts.length ? d.workouts.map(workoutLine).join("; ") : "-",
    ];
    lines.push(row.join(" | "));
  }
  const hr = shown.at(-1)?.metrics.heart_rate;
  if (hr) lines.push(`오늘 심박수: 평균 ${Math.round(hr.v)}, 최저 ${hr.lo}, 최고 ${hr.hi}`);
  const vo2 = all.map((d) => d.metrics.vo2max).filter(Boolean).at(-1);
  const weight = all.map((d) => d.metrics.weight).filter(Boolean).at(-1);
  if (vo2 || weight) lines.push([vo2 ? `최근 VO2max ${vo2.v}` : "", weight ? `최근 체중 ${weight.v}kg` : ""].filter(Boolean).join(", "));
  const sig = signals(all, today);
  lines.push(sig.baseline);
  if (sig.flags.length) lines.push(`눈에 띄는 점 (자동 계산, 진단 아님):\n${sig.flags.map((f) => `- ${f}`).join("\n")}`);
  if (sig.good.length) lines.push(`좋은 신호:\n${sig.good.map((f) => `- ${f}`).join("\n")}`);
  if (sig.enough && !sig.flags.length) lines.push("평소와 크게 다른 점 없음.");
  return lines.join("\n");
}

/** 한 항목을 날짜별/시간별로 (에이전트가 자세히 볼 때) */
export function healthQuery(owner: string, key: string, from: string, to: string, by: "day" | "hour" = "day"): string {
  if (!hasHealthData(owner)) return "아직 받은 건강 데이터가 없음";
  if (to < from) [from, to] = [to, from];
  if (by === "hour" && from < addDays(to, -6)) from = addDays(to, -6);
  if (from < addDays(to, -120)) from = addDays(to, -120);
  if (key === "sleep") {
    const f = loadRange(owner, from, to);
    const rows: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const n = nightOf(f, d);
      if (n) rows.push(`${dayLabel(d)} ${sleepLine(n)}${n.inBed ? ` / 누워 있던 시간 ${fmtMin(n.inBed)}` : ""}`);
    }
    return rows.length ? `수면 (날짜 = 깬 날)\n${rows.join("\n")}` : "그 기간 수면 기록 없음";
  }
  if (key === "workouts") {
    const f = loadRange(owner, from, to);
    const list = Object.values(f.workouts).filter((w) => localDate(w.t) >= from && localDate(w.t) <= to).sort((a, b) => a.t - b.t);
    return list.length ? list.map((w) => `${dayLabel(localDate(w.t))} ${workoutLine(w)}`).join("\n") : "그 기간 운동 기록 없음";
  }
  const def = metricDef(key);
  if (!def) return `모르는 항목: ${key}`;
  const f = loadRange(owner, from, to);
  const list = Object.values(f.s[key] ?? {}).filter((s) => localDate(s.t) >= from && localDate(s.t) <= to);
  if (!list.length) return `그 기간 ${def.label} 기록 없음`;
  const groups = new Map<string, Sample[]>();
  for (const s of list.sort((a, b) => a.t - b.t)) {
    const k = by === "hour" ? `${dayLabel(localDate(s.t))} ${String(localHour(s.t)).padStart(2, "0")}시` : dayLabel(localDate(s.t));
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const rows = [...groups].map(([k, ss]) => {
    const a = aggregate(def, ss)!;
    return `${k}: ${fmtNum(a.v, key)}${a.lo != null && a.hi != null && a.lo !== a.hi ? ` (최저 ${a.lo}, 최고 ${a.hi})` : ""}`;
  });
  return `${def.label} (${def.unit}, ${def.kind === "sum" ? "합계" : def.kind === "avg" ? "평균" : "마지막 값"})\n${rows.slice(-200).join("\n")}`;
}

/** 보드 화면용 */
export function healthStatus(owner: string, now = Date.now()) {
  const meta = healthMeta(owner);
  const today = localDate(now);
  const days = meta.lastReceivedAt ? daySummaries(owner, addDays(today, -6), today) : [];
  const has = new Set<string>();
  for (const d of days) {
    for (const k of Object.keys(d.metrics)) has.add(k);
    if (d.sleep) has.add("sleep");
    if (d.workouts.length) has.add("workouts");
  }
  return {
    lastReceivedAt: meta.lastReceivedAt,
    ignored: meta.ignored ?? [],
    kinds: [...has].map((k) => (k === "sleep" ? "수면" : k === "workouts" ? "운동" : (metricDef(k)?.label ?? k))),
    days: [...days].reverse().map((d) => ({
      date: d.date,
      sleepMin: d.sleep?.asleep,
      restingHr: d.metrics.resting_hr?.v,
      hrv: d.metrics.hrv?.v,
      steps: d.metrics.steps ? Math.round(d.metrics.steps.v) : undefined,
      activeKcal: d.metrics.active_kcal ? Math.round(d.metrics.active_kcal.v) : undefined,
      exerciseMin: d.metrics.exercise_min ? Math.round(d.metrics.exercise_min.v) : undefined,
      workouts: d.workouts.map((w) => `${w.name} ${w.min}분`),
    })),
    signals: meta.lastReceivedAt ? signals(daySummaries(owner, addDays(today, -35), today), today) : undefined,
  };
}

/** 에이전트 컨텍스트에 넣을 한 줄 (데이터가 있을 때만) */
export function healthHint(owner: string, now = Date.now()): string {
  const meta = healthMeta(owner);
  if (!meta.lastReceivedAt)
    return "이 사람은 애플워치 건강 데이터를 아직 연결하지 않았음. 수면·심박·컨디션을 물으면 추측하지 말고, 보드의 '건강 데이터' 화면에서 아이폰 Health Auto Export 앱으로 연결할 수 있다고 짧게 안내해 (보드 링크는 개인톡에서 '/보드').";
  const ago = Math.round((now - Date.parse(meta.lastReceivedAt)) / 60_000);
  return `이 사람의 애플워치 건강 데이터가 연결돼 있음 (마지막으로 받은 지 ${ago < 60 ? `${ago}분` : `${Math.round(ago / 60)}시간`}). 컨디션·피로·수면·운동·스트레스 얘기, 일정이 무리인지, 오늘 운동해도 되는지 같은 판단이 필요하면 health_overview 로 먼저 확인해.`;
}

function round(v: number): number {
  return Math.round(v * 10) / 10;
}
function clean<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}
