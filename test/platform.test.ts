import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

process.env.DRY_RUN = "1";
process.env.OWNER_USER_IDS = "op1";
const vault = await import("../src/vault.ts");
const { handleCommand } = await import("../src/commands.ts");
const { propose, take } = await import("../src/pending.ts");
const comps = await import("../src/computers.ts");
const conns = await import("../src/connections.ts");

const clean = () => {
  for (const f of ["vault.dry.enc", "vault-audit.dry.jsonl", "pending.dry.json", "computers.dry.json", "connections.dry.json"]) fs.rmSync(`data/${f}`, { force: true });
};

test("Vault: 암호화 저장, 값은 목록에 안 나옴, 허용 호스트에만 주입", () => {
  clean();
  vault.setSecret("GITHUB_TOKEN", "ghp_secretvalue123", ["api.github.com"]);
  assert.ok(!fs.readFileSync("data/vault.dry.enc").toString("utf8").includes("ghp_secretvalue123"));
  assert.equal(JSON.stringify(vault.listSecrets()).includes("ghp_"), false);
  assert.equal(vault.resolveFor("Bearer {{vault:GITHUB_TOKEN}}", "api.github.com", "t"), "Bearer ghp_secretvalue123");
  assert.throws(() => vault.resolveFor("{{vault:GITHUB_TOKEN}}", "evil.com", "t"), /보낼 수 없음/);
  assert.equal(vault.scrub("echo ghp_secretvalue123 done"), "echo [REDACTED:GITHUB_TOKEN] done");
  assert.ok(vault.hostAllowed("*.github.com", "api.github.com"));
  clean();
});

test("Vault: 개인 비밀은 주인만 사용·조회·삭제", () => {
  clean();
  vault.setSecret("HOMETAX_PW", "pw-of-alice-123", ["www.hometax.go.kr"], undefined, "chat", "alice");
  assert.throws(() => vault.getSecret("HOMETAX_PW", "t", "bob"), /다른 사람/);
  assert.equal(vault.getSecret("HOMETAX_PW", "t", "alice"), "pw-of-alice-123");
  assert.throws(() => vault.resolveFor("{{vault:HOMETAX_PW}}", "www.hometax.go.kr", "t", "bob"), /다른 사람/);
  assert.equal(vault.listSecrets("bob").length, 0);
  assert.throws(() => vault.setSecret("HOMETAX_PW", "x", [], undefined, "chat", "bob"), /덮어쓸 수 없음/);
  assert.throws(() => vault.deleteSecret("HOMETAX_PW", "chat", "bob"));
  clean();
});

test("/vault 명령: 개인톡에서만 저장, 단톡방에선 거부", () => {
  clean();
  assert.match(handleCommand("/vault set HOMETAX_ID www.hometax.go.kr myid", { userId: "alice", where: "group" }), /단톡방/);
  assert.equal(vault.listSecrets().length, 0);
  assert.match(handleCommand("/vault set hometax_id www.hometax.go.kr myid", { userId: "alice", where: "dm" }), /저장했어요/);
  assert.equal(vault.getSecret("HOMETAX_ID", "t", "alice"), "myid");
  assert.match(handleCommand("/vault list", { userId: "alice", where: "dm" }), /HOMETAX_ID/);
  assert.doesNotMatch(handleCommand("/vault list", { userId: "bob", where: "dm" }), /HOMETAX_ID/);
  clean();
});

test("승인 권한: 운영자 / 본인 / 누구나", () => {
  clean();
  const a = propose("c", "call1", "computer_run", {}, "x", { approval: "owner", requestedBy: "u1" });
  assert.throws(() => take("c", "call2", a.id, "u1"), /운영자만/);
  assert.equal(take("c", "call2", a.id, "op1").id, a.id);
  const b = propose("c", "call1", "delete_my_data", {}, "x", { approval: "self", requestedBy: "u1" });
  assert.throws(() => take("c", "call2", b.id, "u2"), /본인만/);
  assert.equal(take("c", "call2", b.id, "u1").id, b.id);
  clean();
});

test("개인 컴퓨터는 주인에게만 보임, 키도 본인 소유여야 함", () => {
  clean();
  vault.setSecret("SSH_KEY_ALICE", "-----BEGIN KEY-----abc", [], undefined, "chat", "alice");
  vault.setSecret("SSH_KEY_TEAM", "-----BEGIN KEY-----team", []);
  assert.match(String(comps.validateComputer({ name: "pc", host: "1.2.3.4", user: "agent", port: 22, keySecret: "SSH_KEY_TEAM", owner: "alice" })), /본인 소유/);
  comps.addComputer({ name: "alice-pc", host: "1.2.3.4", user: "agent", port: 22, keySecret: "SSH_KEY_ALICE", owner: "alice", scopes: ["dm-alice"], addedBy: "alice", addedAt: "" });
  comps.addComputer({ name: "prod", host: "5.6.7.8", user: "deploy", port: 22, keySecret: "SSH_KEY_TEAM", scopes: ["group"], addedBy: "op1", addedAt: "" });
  assert.deepEqual(comps.computersFor("dm-alice", "alice").map((c) => c.name), ["alice-pc"]);
  assert.deepEqual(comps.computersFor("dm-alice", "bob").map((c) => c.name), []);
  assert.deepEqual(comps.computersFor("group", "alice").map((c) => c.name), ["prod"]);
  assert.ok(comps.commandRisks(comps.computersFor("group")[0], "sudo rm -rf /var/www").length >= 3);
  clean();
});

test("MCP 연결: https 만, 토큰은 해당 호스트 허용이어야 함", () => {
  clean();
  vault.setSecret("LINEAR_TOKEN", "lin_123456", ["mcp.linear.app"]);
  assert.match(String(conns.validateConnection({ name: "linear", url: "http://mcp.linear.app/sse" })), /https/);
  assert.match(String(conns.validateConnection({ name: "linear", url: "https://evil.com/mcp", tokenSecret: "LINEAR_TOKEN" })), /허용 호스트/);
  assert.equal(conns.validateConnection({ name: "linear", url: "https://mcp.linear.app/mcp", tokenSecret: "LINEAR_TOKEN" }), null);
  assert.ok(conns.httpRisks({ method: "POST", url: "http://10.0.0.5/api", body: "{{vault:LINEAR_TOKEN}}" }).length === 3);
  assert.equal(conns.httpRisks({ method: "GET", url: "https://api.example.com/x" }).length, 0);
  clean();
});

test("게이트웨이: 토큰 없으면 401, health 는 공개, notify 동작", async () => {
  process.env.GATEWAY_TOKEN = "test-token-abc";
  process.env.GATEWAY_PORT = "18799";
  const { startGateway } = await import("../src/gateway.ts");
  const sent: string[] = [];
  const server = startGateway({ version: "t", notify: async (_c, t) => void sent.push(t) })!;
  await new Promise((r) => setTimeout(r, 100));
  const base = "http://127.0.0.1:18799";
  assert.equal((await fetch(`${base}/health`)).status, 200);
  assert.equal((await fetch(`${base}/v1/notify`, { method: "POST", body: "{}" })).status, 401);
  const ok = await fetch(`${base}/v1/notify`, { method: "POST", headers: { authorization: "Bearer test-token-abc" }, body: JSON.stringify({ text: "배포 완료" }) });
  assert.equal(ok.status, 200);
  assert.deepEqual(sent, ["배포 완료"]);
  server.close();
});
