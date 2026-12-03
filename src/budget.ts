import fs from "node:fs";
import path from "node:path";
import { config, DATA_DIR } from "./config.ts";

/**
 * 비용 통제 (코드 쪽 안전장치). 콘솔의 워크스페이스 월 한도가 최종 하드 캡이고,
 * 여기서는 그 전에 먼저 멈추도록 하루/월 예산과 호출 횟수를 제한한다.
 *
 * - 모든 호출의 실제 사용량(토큰, 웹 검색 횟수)을 data/usage.jsonl 에 기록
 * - 하루 예산 / 월 예산을 넘으면 Claude 를 부르지 않음
 * - 한 사람이 1시간에 부를 수 있는 횟수, 하루 전체 호출 수 제한
 */

const FILE = path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "usage.dry.jsonl" : "usage.jsonl");

/** USD per 1M tokens. 캐시 쓰기는 5분 TTL 기준(입력의 1.25배). 1시간 TTL 쓰기는 입력의 2배로 따로 계산. */
const PRICES: Record<string, { in: number; out: number; cacheRead: number; cacheWrite: number }> = {
  "claude-haiku-5-5": { in: 0.1, out: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-sonnet-5-5": { in: 2, out: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-opus-5-5": { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-fable-5-2": { in: 8, out: 40, cacheRead: 0.2, cacheWrite: 10 },
};
const WEB_SEARCH_USD = 0.01; // $10 / 1,000 searches

export interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
}

export interface UsageRecord {
  ts: string;
  chat: string;
  user: string;
  model: string;
  in: number;
  out: number;
  cacheRead: number;
  cacheWrite: number;
  /** cacheWrite 중 1시간 TTL 로 쓴 토큰 (입력 단가의 2배) */
  cacheWrite1h?: number;
  searches: number;
  usd: number;
}

export function costOf(model: string, u: Omit<UsageRecord, "ts" | "chat" | "user" | "model" | "usd">): number {
  // 모르는 모델이면 가장 비싼 단가로 계산해서 예산을 보수적으로 씀
  const p = PRICES[model] ?? PRICES["claude-fable-5-2"];
  return (
    (u.in * p.in + u.out * p.out + u.cacheRead * p.cacheRead + (u.cacheWrite - (u.cacheWrite1h ?? 0)) * p.cacheWrite + (u.cacheWrite1h ?? 0) * p.in * 2) / 1_000_000 +
    u.searches * WEB_SEARCH_USD
  );
}

export function record(chat: string, user: string, model: string, usages: UsageLike[]): UsageRecord {
  const sum = { in: 0, out: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, searches: 0 };
  for (const u of usages) {
    sum.in += u.input_tokens ?? 0;
    sum.out += u.output_tokens ?? 0;
    sum.cacheRead += u.cache_read_input_tokens ?? 0;
    sum.cacheWrite += u.cache_creation_input_tokens ?? 0;
    sum.cacheWrite1h += u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    sum.searches += u.server_tool_use?.web_search_requests ?? 0;
  }
  const rec: UsageRecord = { ts: new Date().toISOString(), chat, user, model, ...sum, usd: costOf(model, sum) };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.appendFileSync(FILE, JSON.stringify(rec) + "\n");
  return rec;
}

function load(): UsageRecord[] {
  try {
    return fs
      .readFileSync(FILE, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as UsageRecord);
  } catch {
    return [];
  }
}

/** 로컬 시간대 기준 오늘 0시 / 이번 달 1일 0시 (epoch ms) */
function periodStarts(now = new Date()): { day: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: config.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const offset = "+09:00"; // Asia/Seoul 고정 (DST 없음)
  return {
    day: new Date(`${get("year")}-${get("month")}-${get("day")}T00:00:00${offset}`).getTime(),
    month: new Date(`${get("year")}-${get("month")}-01T00:00:00${offset}`).getTime(),
  };
}

// ── 한도 바꾸기 (보드에서 운영자가). data/budget.json 이 .env 값보다 우선 ──
const LIMITS = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "budget.dry.json" : "budget.json");
export type Limits = typeof config.budget;
function applySaved() {
  try {
    Object.assign(config.budget, JSON.parse(fs.readFileSync(LIMITS(), "utf8")) as Partial<Limits>);
  } catch {}
}
applySaved();

export function setLimits(x: Limits): Limits {
  const ok = (n: number, max: number) => Number.isFinite(n) && n > 0 && n <= max;
  if (!ok(x.dailyUsd, 1000) || !ok(x.monthlyUsd, 10000) || !ok(x.dailyCalls, 100000) || !ok(x.userHourlyCalls, 10000)) throw new Error("0보다 크고 너무 크지 않은 숫자로 넣어 주세요");
  if (x.dailyUsd > x.monthlyUsd) throw new Error("하루 예산이 한 달 예산보다 클 수 없어요");
  const next = { dailyUsd: x.dailyUsd, monthlyUsd: x.monthlyUsd, dailyCalls: Math.round(x.dailyCalls), userHourlyCalls: Math.round(x.userHourlyCalls) };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(LIMITS(), JSON.stringify(next, null, 2));
  Object.assign(config.budget, next);
  return { ...config.budget };
}

/** 보드 사용량 화면용: 모든 기록 */
export function records(): UsageRecord[] {
  return load();
}

export function stats(now = Date.now()) {
  const recs = load();
  const { day, month } = periodStarts(new Date(now));
  const since = (t: number) => recs.filter((r) => new Date(r.ts).getTime() >= t);
  const sumUsd = (rs: UsageRecord[]) => rs.reduce((a, r) => a + r.usd, 0);
  const today = since(day);
  const thisMonth = since(month);
  return {
    todayUsd: sumUsd(today),
    todayCalls: today.length,
    monthUsd: sumUsd(thisMonth),
    monthCalls: thisMonth.length,
    userCallsLastHour: (user: string) => since(now - 60 * 60 * 1000).filter((r) => r.user === user).length,
  };
}

export type Gate = { ok: true } | { ok: false; reason: "daily_budget" | "monthly_budget" | "daily_calls" | "user_rate"; message: string };

export function check(user: string): Gate {
  const s = stats();
  const b = config.budget;
  if (s.monthUsd >= b.monthlyUsd)
    return { ok: false, reason: "monthly_budget", message: `이번 달 예산($${b.monthlyUsd})을 다 써서 다음 달까지 쉴게요 ㅠ 운영자가 한도를 올리면 다시 일할 수 있어요.` };
  if (s.todayUsd >= b.dailyUsd)
    return { ok: false, reason: "daily_budget", message: `오늘 예산($${b.dailyUsd})을 다 써서 내일 다시 불러주세요!` };
  if (s.todayCalls >= b.dailyCalls)
    return { ok: false, reason: "daily_calls", message: `오늘은 너무 많이 불려서(${b.dailyCalls}번) 내일 다시 할게요!` };
  if (s.userCallsLastHour(user) >= b.userHourlyCalls)
    return { ok: false, reason: "user_rate", message: `한 시간에 ${b.userHourlyCalls}번까지만 답할 수 있어요. 조금 있다가 다시 불러주세요!` };
  return { ok: true };
}

export function report(): string {
  const s = stats();
  const b = config.budget;
  const krw = (usd: number) => Math.round(usd * 1400).toLocaleString("ko-KR");
  return [
    `오늘: $${s.todayUsd.toFixed(3)} (약 ${krw(s.todayUsd)}원), ${s.todayCalls}번 호출 / 하루 한도 $${b.dailyUsd}, ${b.dailyCalls}번`,
    `이번 달: $${s.monthUsd.toFixed(3)} (약 ${krw(s.monthUsd)}원), ${s.monthCalls}번 호출 / 월 한도 $${b.monthlyUsd}`,
    `1인당 시간당 최대 ${b.userHourlyCalls}번`,
  ].join("\n");
}
