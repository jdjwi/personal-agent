import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DRY_RUN = "1";
const { joinText } = await import("../src/brain.ts");
const { costOf } = await import("../src/budget.ts");
const { stripCitations } = await import("../src/board/aside.ts");

test("답 조각 합치기: 도구 사이 조각은 빈 줄로, 인용으로 쪼개진 문장은 그대로", () => {
  assert.equal(
    joinText([{ type: "text", text: "찾아볼게요." }, { type: "server_tool_use" }, { type: "web_search_tool_result" }, { type: "text", text: "민수님, 시세 조사 결과예요" }]),
    "찾아볼게요.\n\n민수님, 시세 조사 결과예요",
  );
  assert.equal(joinText([{ type: "text", text: "오늘 " }, { type: "text", text: "비가 와요" }, { type: "text", text: "." }]), "오늘 비가 와요.");
  assert.equal(joinText([{ type: "server_tool_use" }, { type: "text", text: "  끝  " }]), "끝");
});

test("1시간 캐시 쓰기는 입력 단가의 2배", () => {
  // Sonnet 5.5 입력 $2/1M → 1시간 캐시 쓰기 $4/1M, 5분 캐시 쓰기 $2.5/1M
  assert.equal(costOf("claude-sonnet-5-5", { in: 0, out: 0, cacheRead: 0, cacheWrite: 1_000_000, cacheWrite1h: 1_000_000, searches: 0 }), 4);
  assert.equal(costOf("claude-sonnet-5-5", { in: 0, out: 0, cacheRead: 0, cacheWrite: 1_000_000, searches: 0 }), 2.5);
});

test("Aside 답의 인용 태그 제거", () => {
  assert.equal(stripCitations('설치는 <citation refs="abc">안드로이드 9 이상</citation>에서만 돼.'), "설치는 안드로이드 9 이상에서만 돼.");
  assert.equal(stripCitations('a &lt;citation refs="x"&gt;b&lt;/citation&gt; c'), "a b c");
  assert.equal(stripCitations("그대로"), "그대로");
});

test("오래 멈춘 '만드는 중' 컴퓨터는 실패로", async () => {
  const fs = await import("node:fs");
  const { expireStale } = await import("../src/cloud.ts");
  const old = new Date(Date.now() - 2 * 86400_000).toISOString();
  const fresh = new Date().toISOString();
  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync("data/cloud.dry.json", JSON.stringify([
    { name: "my-pc", provider: "own", owner: "u", keySecret: "K", status: "creating", statusText: "", createdAt: old },
    { name: "new-pc", provider: "own", owner: "u", keySecret: "K2", status: "creating", statusText: "", createdAt: fresh },
  ]));
  assert.deepEqual(expireStale(), ["my-pc"]);
  const recs = JSON.parse(fs.readFileSync("data/cloud.dry.json", "utf8")) as { name: string; status: string }[];
  assert.equal(recs.find((r) => r.name === "my-pc")!.status, "error");
  assert.equal(recs.find((r) => r.name === "new-pc")!.status, "creating");
  fs.rmSync("data/cloud.dry.json", { force: true });
});

test("법카: 평일 근무시간에 결제한 것만 기록", async () => {
  const fs = await import("node:fs");
  const ex = await import("../src/expenses.ts");
  for (const f of ["expenses.dry.jsonl", "expenses-settings.dry.json"]) fs.rmSync(`data/${f}`, { force: true });
  const w = ex.DEFAULT_WORK_HOURS;
  // 2026-12-01 은 화요일 (한국 시간)
  assert.equal(ex.inWorkHours("2026-12-01T00:00:00.000Z", w), true, "화 09:00");
  assert.equal(ex.inWorkHours("2026-12-01T08:59:00.000Z", w), true, "화 17:59");
  assert.equal(ex.inWorkHours("2026-12-01T09:00:00.000Z", w), false, "화 18:00 은 밖");
  assert.equal(ex.inWorkHours("2026-11-30T23:59:00.000Z", w), false, "화 08:59");
  assert.equal(ex.inWorkHours("2026-12-05T03:00:00.000Z", w), false, "토 12:00");
  assert.equal(ex.inWorkHours("2026-12-05T03:00:00.000Z", { ...w, enabled: false }), true, "끄면 다 기록");

  const nope = (async () => new Response("ok")) as typeof fetch;
  assert.equal(await ex.recordPayment("u", "유", "신한카드(1234)승인 김*우 9,000원(일시불) 12/05 12:00 주말식당", nope), null, "주말은 안 적음");
  assert.equal(await ex.recordPayment("u", "유", "신한카드(1234)승인 김*우 9,000원(일시불) 12/01 21:30 저녁술집", nope), null, "평일 밤은 안 적음");
  const ok = await ex.recordPayment("u", "유", "신한카드(1234)승인 김*우 8,000원(일시불) 12/01 12:30 점심식당", nope);
  assert.equal(ok?.amount, 8000, "평일 점심은 적음");
  const cancel = await ex.recordPayment("u", "유", "신한카드(1234)승인취소 김*우 8,000원(일시불) 12/01 20:00 점심식당", nope);
  assert.equal(cancel?.kind, "cancel", "근무시간 결제를 밤에 취소한 건 받음");
  assert.equal(await ex.recordPayment("u", "유", "신한카드(1234)승인취소 김*우 5,000원(일시불) 12/01 22:00 다른가게", nope), null, "근무시간 밖 결제의 취소는 안 적음");

  assert.throws(() => ex.validWorkHours({ start: "18:00", end: "09:00" }), /늦어야/);
  assert.throws(() => ex.validWorkHours({ days: [] }), /요일/);
  assert.deepEqual(ex.validWorkHours({ start: "08:30", end: "19:00" }), { enabled: true, start: "08:30", end: "19:00", days: [1, 2, 3, 4, 5] });
  for (const f of ["expenses.dry.jsonl", "expenses-settings.dry.json"]) fs.rmSync(`data/${f}`, { force: true });
});

test("SMTP 비밀번호는 쓰는 시점에 읽음 (금고 참조가 풀린 뒤 값)", async () => {
  // bootstrap 이 vault:SMTP_PASS 를 실제 값으로 바꾸기 전에 config 가 먼저 평가되는 순서 재현
  process.env.SMTP_PASS = "vault:SMTP_PASS";
  const { config } = await import("../src/config.ts");
  process.env.SMTP_PASS = "real-app-password";
  assert.equal(config.smtp.pass, "real-app-password");
  delete process.env.SMTP_PASS;
});
