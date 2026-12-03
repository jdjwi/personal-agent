import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

process.env.DRY_RUN = "1";
const { addTask, takeDue, advance, listTasks } = await import("../src/tasks.ts");
const { propose, take } = await import("../src/pending.ts");
const { append, search } = await import("../src/archive.ts");
const { remember, renderMemory, forget } = await import("../src/memory.ts");

const clean = () => {
  for (const f of ["tasks.dry.json", "pending.dry.json", "reminders.dry.json"]) fs.rmSync(`data/${f}`, { force: true });
  fs.rmSync("data/memory.dry", { recursive: true, force: true });
  fs.rmSync("data/archive.dry", { recursive: true, force: true });
};

test("예약 작업: 1회성은 실행 후 삭제, 반복은 다음 시각으로", () => {
  clean();
  const soon = new Date(Date.now() + 60_000).toISOString();
  addTask("c", { at: soon, kind: "message", text: "알림", createdBy: "u" });
  const daily = addTask("c", { at: soon, kind: "agent", text: "날씨", repeat: "daily", createdBy: "u" });
  const { due } = takeDue(Date.now() + 120_000);
  assert.equal(due.length, 2);
  const left = listTasks("c");
  assert.equal(left.length, 1);
  assert.equal(left[0].id, daily.id);
  assert.ok(new Date(left[0].next).getTime() > Date.now() + 23 * 3600_000);
  clean();
});

test("평일 반복은 주말을 건너뜀", () => {
  // 2026-12-04 는 금요일 08:00 KST → 다음은 월요일 12-07
  const next = advance("2026-12-03T23:00:00.000Z", "weekdays", new Date("2026-12-03T23:30:00Z").getTime());
  assert.equal(next, "2026-12-06T23:00:00.000Z");
});

test("초안은 만든 호출에서 바로 실행 불가, 다음 호출에서만 실행", () => {
  clean();
  const p = propose("c", "call-1", "calendar_create", {}, "테스트");
  assert.throws(() => take("c", "call-1", p.id), /바로 실행할 수 없음/);
  const got = take("c", "call-2", p.id);
  assert.equal(got.id, p.id);
  assert.throws(() => take("c", "call-3", p.id), /없음/);
  clean();
});

test("대화 아카이브 검색", () => {
  clean();
  append("c", { logId: "1", at: 1_764_000_000, author: "최현우", authorId: "a", text: "shopline 대만몰 링크 https://x.tw" });
  append("c", { logId: "2", at: 1_764_000_100, author: "박지은", authorId: "b", text: "오 좋네요" });
  append("c", { logId: "1", at: 1_764_000_000, author: "최현우", authorId: "a", text: "중복" });
  const r = search("c", { query: "shopline 링크" });
  assert.match(r, /▶.*최현우: shopline/);
  assert.match(r, /박지은: 오 좋네요/);
  assert.match(search("c", { query: "없는말" }), /찾은 메시지 없음/);
  clean();
});

test("기억: 규칙이 맨 위, 사람별로 묶임", () => {
  clean();
  remember("c1", "박지은 이메일", "a@b.co", "사람", "박지은");
  remember("c1", "이어서 답하기", "대화가 이어지면 태그 없어도 답하기", "규칙");
  const out = renderMemory("c1");
  assert.ok(out.indexOf("[방 규칙") < out.indexOf("[사람: 박지은]"));
  assert.ok(forget("c1", "박지은 이메일"));
  clean();
});

test("기억은 방마다 완전히 분리 (다른 방에서 안 보임)", () => {
  clean();
  remember("group-1", "박지은 이메일", "a@b.co", "사람", "박지은");
  remember("dm-2", "개발 TODO", "전화 기능", "일정");
  assert.ok(renderMemory("group-1").includes("a@b.co"));
  assert.ok(!renderMemory("group-1").includes("전화 기능"));
  assert.ok(!renderMemory("dm-2").includes("a@b.co"));
  assert.ok(!forget("dm-2", "박지은 이메일"));
  assert.throws(() => remember("../", "k", "v")); // 경로 탈출 문자만 있으면 거부
  clean();
});

test("기억 만료: 지난 항목은 안 보이고 정리됨", async () => {
  clean();
  remember("c1", "지난 약속", "11/1 저녁", "일정", undefined, { expiresAt: "2020-01-01T00:00:00Z" });
  remember("c1", "다음 약속", "12/3 저녁", "일정", undefined, { expiresAt: "2099-01-01T00:00:00Z" });
  assert.ok(!renderMemory("c1").includes("지난 약속"));
  const { pruneExpired } = await import("../src/memory.ts");
  assert.deepEqual(pruneExpired("c1"), ["지난 약속"]);
  clean();
});
