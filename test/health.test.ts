import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

process.env.DRY_RUN = "1";
process.env.OWNER_USER_IDS = "op1";
process.env.GATEWAY_TOKEN = "";
const health = await import("../src/health.ts");
const { issueLink } = await import("../src/board/auth.ts");
const { startGateway } = await import("../src/gateway.ts");

const clean = () => {
  fs.rmSync("data/health.dry", { recursive: true, force: true });
  for (const f of ["vault.dry.enc", "vault-audit.dry.jsonl", "board-auth.dry.json"]) fs.rmSync(`data/${f}`, { force: true });
};

const NOW = Date.parse("2026-12-05T09:00:00+09:00");
const day = (n: number) => new Date(NOW - n * 86400_000 + 9 * 3600_000).toISOString().slice(0, 10); // 한국 날짜
const hae = (date: string, h = 0) => `${date} ${String(h).padStart(2, "0")}:00:00 +0900`;

/** Health Auto Export v2 모양: 지난 30일 평범한 날 + 마지막 날은 잠 부족·심박 상승 */
function haePayload(opts: { bad?: boolean } = {}) {
  const steps: object[] = [];
  const hr: object[] = [];
  const rhr: object[] = [];
  const hrv: object[] = [];
  const sleep: object[] = [];
  for (let i = 30; i >= 0; i--) {
    const d = day(i);
    const last = i === 0 && opts.bad;
    if (i > 0) for (let h = 8; h < 20; h++) steps.push({ date: hae(d, h), qty: 700 + (i % 3) * 10, source: "Apple Watch|iPhone" });
    hr.push({ date: hae(d, 8), Min: 55, Avg: 70, Max: last ? 160 : 120, source: "Apple Watch" });
    rhr.push({ date: hae(d), qty: last ? 66 : 56 + (i % 3), source: "Apple Watch" });
    hrv.push({ date: hae(d), qty: last ? 30 : 48 + (i % 4), source: "Apple Watch" });
    sleep.push({
      date: hae(d),
      totalSleep: last ? 4.5 : 7.2,
      asleep: 0,
      core: last ? 3 : 4.2,
      deep: last ? 0.5 : 1.2,
      rem: last ? 1 : 1.8,
      awake: 0.3,
      inBed: 0,
      sleepStart: `${day(i + 1)} 23:50:00 +0900`,
      sleepEnd: hae(d, 7),
      source: "Apple Watch",
    });
  }
  return {
    data: {
      metrics: [
        { name: "step_count", units: "count", data: steps },
        { name: "heart_rate", units: "count/min", data: hr },
        { name: "resting_heart_rate", units: "count/min", data: rhr },
        { name: "heart_rate_variability", units: "ms", data: hrv },
        { name: "sleep_analysis", units: "hr", data: sleep },
        { name: "active_energy", units: "kJ", data: [{ date: hae(day(1), 10), qty: 418.4 }] },
        { name: "blood_oxygen_saturation", units: "%", data: [{ date: hae(day(0), 3), qty: 0.97 }] },
        { name: "dietary_water", units: "mL", data: [{ date: hae(day(1), 3), qty: 500 }] },
      ],
      workouts: [
        {
          id: "w1", name: "실외 달리기", start: hae(day(2), 7), end: `${day(2)} 07:32:00 +0900`, duration: 1920,
          activeEnergyBurned: { qty: 310, units: "kcal" }, distance: { qty: 5.1, units: "km" },
          heartRate: { min: { qty: 110, units: "bpm" }, avg: { qty: 152, units: "bpm" }, max: { qty: 178, units: "bpm" } },
        },
      ],
    },
  };
}

test("건강 데이터: 시간 형식 해석", () => {
  assert.equal(health.parseTime("2026-12-05 08:00:00 +0900"), Date.parse("2026-12-05T08:00:00+09:00"));
  assert.equal(health.parseTime("2026-12-05 8:00:00 -0800"), Date.parse("2026-12-05T08:00:00-08:00"));
  assert.equal(health.parseTime("2026-12-05T08:00:00Z"), Date.parse("2026-12-05T08:00:00Z"));
  assert.equal(health.parseTime("2026-12-05 08:00"), Date.parse("2026-12-05T08:00:00+09:00"), "시간대 없으면 한국 시간");
  assert.equal(health.parseTime(1764889200), 1764889200000);
  assert.equal(health.parseTime("아무거나"), null);
});

test("건강 데이터: Health Auto Export 받기 → 단위 변환, 여러 번 받아도 두 번 세지 않음, 모르는 항목은 알려 줌", () => {
  clean();
  const r = health.ingestHealth("alice", haePayload(), NOW);
  assert.equal(r.ok, true);
  assert.equal(r.saved.steps, 30 * 12);
  assert.equal(r.saved.sleep, 31);
  assert.equal(r.saved.workouts, 1);
  assert.deepEqual(r.ignored, ["dietary_water"]);
  health.ingestHealth("alice", haePayload(), NOW); // 같은 걸 또 받음
  const [y] = health.daySummaries("alice", day(1), day(1));
  assert.equal(y.metrics.steps.v, 12 * (700 + 10), "두 번 받아도 하루 걸음은 그대로");
  assert.equal(y.metrics.active_kcal.v, 100, "kJ → kcal");
  const [t] = health.daySummaries("alice", day(0), day(0));
  assert.equal(t.metrics.spo2.v, 97, "0.97 → 97%");
  assert.deepEqual({ lo: t.metrics.heart_rate.lo, hi: t.metrics.heart_rate.hi }, { lo: 55, hi: 120 });
  assert.equal(t.sleep?.asleep, Math.round(7.2 * 60));
  const [w] = health.daySummaries("alice", day(2), day(2))[0].workouts;
  assert.deepEqual({ min: w.min, km: w.km, kcal: w.kcal, hrAvg: w.hrAvg }, { min: 32, km: 5.1, kcal: 310, hrAvg: 152 });
  assert.match(health.healthHint("bob"), /아직 연결하지 않았음/, "연결 안 한 사람에게는 연결 방법 안내");
  assert.match(health.healthHint("alice", NOW), /health_overview/);
  // 다른 사람 데이터는 섞이지 않음
  assert.equal(health.hasHealthData("bob"), false);
  assert.equal(health.daySummaries("bob", day(1), day(1))[0].metrics.steps, undefined);
  clean();
});

test("건강 데이터: 평소와 비교해 눈에 띄는 점 (잠 부족·안정시 심박 상승·HRV 하락)", () => {
  clean();
  health.ingestHealth("alice", haePayload({ bad: true }), NOW);
  const o = health.healthOverview("alice", 7, NOW);
  assert.match(o, /안정시 심박수가 평소보다 \d+ 높음/);
  assert.match(o, /HRV 가 평소보다 \d+% 낮음/);
  assert.match(o, /어젯밤 수면 4시간 30분/);
  assert.match(o, /운동 기록 없이 심박 160/);
  assert.match(o, /실외 달리기 32분 5\.1km 310kcal 평균 심박 152/);
  assert.match(o, /평소\(지난 28일 중간값/);
  // 평범한 날이면 경고 없음
  clean();
  health.ingestHealth("alice", haePayload(), NOW);
  const ok = health.healthOverview("alice", 7, NOW);
  assert.doesNotMatch(ok, /눈에 띄는 점/);
  assert.match(ok, /평소와 크게 다른 점 없음/);
  // 데이터가 적으면 비교하지 않음
  clean();
  health.ingestHealth("alice", { samples: [{ type: "steps", value: "1,234", start: "2026-12-05T08:00:00+09:00" }] }, NOW);
  assert.match(health.healthOverview("alice", 7, NOW), /평소 기준을 만들 데이터가 아직 부족함/);
  clean();
});

test("건강 데이터: 수면 구간(요약 끔·단축어)은 합치고, 워치 기록이 있으면 아이폰 기록은 빼고 셈", () => {
  clean();
  const seg = (s: string, e: string, value: string, source: string) => ({ startDate: `2026-12-0${s}`, endDate: `2026-12-0${e}`, value, source });
  health.ingestHealth(
    "alice",
    {
      data: {
        metrics: [
          {
            name: "sleep_analysis",
            units: "hr",
            data: [
              seg("4 23:30:00 +0900", "5 01:30:00 +0900", "Core", "Apple Watch"),
              seg("5 01:30:00 +0900", "5 02:30:00 +0900", "Deep", "Apple Watch"),
              seg("5 02:30:00 +0900", "5 02:45:00 +0900", "Awake", "Apple Watch"),
              seg("5 02:45:00 +0900", "5 06:45:00 +0900", "REM", "Apple Watch"),
              seg("4 23:00:00 +0900", "5 07:00:00 +0900", "Asleep", "iPhone"),
            ],
          },
        ],
      },
    },
    NOW,
  );
  const n = health.daySummaries("alice", "2026-12-05", "2026-12-05")[0].sleep!;
  assert.deepEqual({ asleep: n.asleep, deep: n.deep, rem: n.rem, awake: n.awake }, { asleep: 420, deep: 60, rem: 240, awake: 15 });
  assert.match(health.healthQuery("alice", "sleep", "2026-12-01", "2026-12-05"), /12\/5\(토\) 7시간 \(깊은 1시간, 렘 4시간, 코어 2시간, 깸 15분\) 23:30~06:45/);
  clean();
});

test("건강 데이터: 시간별 조회", () => {
  clean();
  health.ingestHealth("alice", haePayload(), NOW);
  const q = health.healthQuery("alice", "heart_rate", day(0), day(0), "hour");
  assert.match(q, /08시: 70 \(최저 55, 최고 120\)/);
  assert.match(health.healthQuery("alice", "nope", day(0), day(0)), /모르는 항목/);
  clean();
});

test("건강 데이터: 전용 주소로 받기, 보드에서 내 것만 보기·주소 바꾸기·지우기", async () => {
  clean();
  const port = 18970;
  process.env.BOARD_URL = `http://localhost:${port}`;
  const server = startGateway({ version: "t", notify: async () => {}, port });
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${port}`;
  const login = async (userId: string) => {
    const r = await fetch(`${base}/login`, { method: "POST", body: new URLSearchParams({ t: issueLink(userId, userId) }), redirect: "manual" });
    return r.headers.get("set-cookie")!.split(";")[0];
  };
  try {
    const alice = await login("alice");
    const bob = await login("bob");
    const st = await (await fetch(`${base}/api/wellness`, { headers: { cookie: alice } })).json();
    assert.equal(st.reachable, false, "바깥 주소가 없으면 폰에서 못 닿음");
    assert.equal(st.url, null);
    const token = health.healthToken("alice");
    const post = (t: string, body: string) => fetch(`${base}/health-data/${t}`, { method: "POST", headers: { "content-type": "application/json" }, body });
    assert.equal((await post("x".repeat(32), JSON.stringify(haePayload()))).status, 404, "모르는 주소");
    assert.equal((await post(token, "not json")).status, 400);
    assert.equal((await post(token, JSON.stringify({ hello: 1 }))).status, 400, "건강 데이터가 아님");
    assert.equal((await post(token, JSON.stringify({ data: { metrics: [], workouts: [] }, client: "healthlink-ios/1" }))).status, 200, "형식은 맞고 기록만 없는 것은 정상");
    const ok = await post(token, JSON.stringify(haePayload()));
    assert.equal(ok.status, 200);
    assert.ok(((await ok.json()) as { saved: Record<string, number> }).saved.steps > 0);
    const mine = await (await fetch(`${base}/api/wellness`, { headers: { cookie: alice } })).json();
    assert.ok(mine.lastReceivedAt);
    assert.ok(mine.kinds.includes("수면"));
    assert.equal(mine.days.length, 7);
    const theirs = await (await fetch(`${base}/api/wellness`, { headers: { cookie: bob } })).json();
    assert.equal(theirs.lastReceivedAt, undefined, "다른 사람 것은 안 보임");
    assert.equal((await fetch(`${base}/health-data/${token}/iphone`)).status, 200);
    // 주소를 바꾸면 예전 주소는 끊김
    await fetch(`${base}/api/wellness/rotate`, { method: "POST", headers: { cookie: alice } });
    assert.equal((await post(token, JSON.stringify(haePayload()))).status, 404);
    // 지우기
    assert.equal((await fetch(`${base}/api/wellness`, { method: "DELETE", headers: { cookie: alice } })).status, 200);
    assert.equal(health.hasHealthData("alice"), false);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    clean();
  }
});
