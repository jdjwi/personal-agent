import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

process.env.DRY_RUN = "1";
process.env.DAILY_BUDGET_USD = "0.05";
process.env.USER_HOURLY_CALL_LIMIT = "3";
const { record, check, costOf, stats } = await import("../src/budget.ts");

test("비용 계산", () => {
  // Sonnet 5.5: 1M in = $2, 1M out = $10, 검색 1회 = $0.01
  assert.equal(costOf("claude-sonnet-5-5", { in: 1_000_000, out: 0, cacheRead: 0, cacheWrite: 0, searches: 0 }), 2);
  assert.equal(costOf("claude-sonnet-5-5", { in: 0, out: 100_000, cacheRead: 0, cacheWrite: 0, searches: 2 }), 1.02);
});

test("하루 예산과 사람별 호출 제한", () => {
  fs.rmSync("data/usage.dry.jsonl", { force: true });
  assert.ok(check("u1").ok);
  for (let i = 0; i < 3; i++) record("c", "u1", "claude-sonnet-5-5", [{ input_tokens: 1000, output_tokens: 100 }]);
  const g = check("u1");
  assert.ok(!g.ok && g.reason === "user_rate");
  assert.ok(check("u2").ok);
  record("c", "u2", "claude-sonnet-5-5", [{ input_tokens: 30_000, output_tokens: 100, server_tool_use: { web_search_requests: 1 } }]);
  const g2 = check("u2");
  assert.ok(!g2.ok && g2.reason === "daily_budget", JSON.stringify(stats()));
  fs.rmSync("data/usage.dry.jsonl", { force: true });
});
