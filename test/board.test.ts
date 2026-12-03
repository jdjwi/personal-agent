import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { test } from "node:test";

/** fetch 는 Host 헤더를 못 바꿔서, 바깥 주소로 들어온 요청을 흉내 낼 때는 http.request */
function raw(url: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const r = http.request(url, { method: opts.method ?? "GET", headers: opts.headers }, (res) => {
      let b = "";
      res.on("data", (c) => (b += c));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: b }));
    });
    r.on("error", reject);
    r.end(opts.body);
  });
}

process.env.DRY_RUN = "1";
process.env.OWNER_USER_IDS = "op1";
process.env.GATEWAY_TOKEN = "";
process.env.BOARD_URL = "http://localhost:18999";
// 가짜 Aside: 받은 작업을 JSON 으로 답함
fs.mkdirSync("data", { recursive: true });
fs.writeFileSync("data/fake-aside.sh", '#!/bin/bash\nsleep 0.2\necho \'{"outcome":"completed","answer":"번호 받음: 010-0000-0000 (월 3,300원)","error":null}\'\n', { mode: 0o755 });
process.env.ASIDE_BIN = `${process.cwd()}/data/fake-aside.sh`;
const { issueLink } = await import("../src/board/auth.ts");
const { startGateway } = await import("../src/gateway.ts");
const conns = await import("../src/connections.ts");
const vault = await import("../src/vault.ts");
const oauth = await import("../src/oauth.ts");
const cloud = await import("../src/cloud.ts");
const { propose } = await import("../src/pending.ts");
const { boardChat, clientIp } = await import("../src/board/api.ts");

const clean = () => {
  for (const f of ["vault.dry.enc", "vault-audit.dry.jsonl", "pending.dry.json", "computers.dry.json", "connections.dry.json", "board-auth.dry.json", "cloud.dry.json"])
    fs.rmSync(`data/${f}`, { force: true });
  fs.rmSync("data/board-chat.dry", { recursive: true, force: true });
};

// ── 가짜 원격 MCP 서버 + 인가 서버 (https://mcp.test). 보호 자원 메타데이터 → DCR → PKCE → 토큰 → 갱신 ──
const AS = "https://mcp.test";
const challenges = new Map<string, string>();
let refreshed = 0;
const fake: typeof fetch = async (input, init) => {
  const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (u.origin !== AS) return fetch(input, init);
  const j = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...headers } });
  if (u.pathname === "/mcp") {
    const auth = new Headers(init?.headers).get("authorization");
    return auth === "Bearer good-token" ? j({ jsonrpc: "2.0", id: 1, result: {} }) : j({}, 401, { "www-authenticate": `Bearer resource_metadata="${AS}/.well-known/oauth-protected-resource/mcp"` });
  }
  if (u.pathname.startsWith("/.well-known/oauth-protected-resource")) return j({ resource: `${AS}/mcp`, authorization_servers: [AS] });
  if (u.pathname === "/.well-known/oauth-authorization-server")
    return j({
      issuer: AS, authorization_endpoint: `${AS}/authorize`, token_endpoint: `${AS}/token`, registration_endpoint: `${AS}/register`,
      response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  if (u.pathname === "/register") {
    const meta = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return j({ ...meta, client_id: "client-123" }, 201);
  }
  if (u.pathname === "/token") {
    const f = new URLSearchParams(String(init?.body));
    if (f.get("grant_type") === "authorization_code") {
      const want = challenges.get(f.get("code")!);
      const got = crypto.createHash("sha256").update(f.get("code_verifier")!).digest("base64url");
      if (want !== got) return j({ error: "invalid_grant" }, 400);
      return j({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, token_type: "Bearer" });
    }
    if (f.get("grant_type") === "refresh_token" && f.get("refresh_token") === "refresh-1") {
      refreshed++;
      return j({ access_token: "access-2", refresh_token: "refresh-1", expires_in: 3600, token_type: "Bearer" });
    }
    return j({ error: "invalid_grant" }, 400);
  }
  return j({ error: "not found" }, 404);
};

/** 로그인 화면의 "보드 열기" 버튼이 보내는 것과 같은 폼 POST */
const postLogin = (base: string, t: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/login`, { method: "POST", headers, body: new URLSearchParams({ t }), redirect: "manual" });

let nextPort = 18990;
async function withBoard(fn: (b: { base: string; login: (userId: string, name?: string) => Promise<string> }) => Promise<void>) {
  const port = nextPort++;
  process.env.BOARD_URL = `http://localhost:${port}`;
  const server = startGateway({ version: "t", notify: async () => {}, port, fetchFn: fake });
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${port}`;
  const login = async (userId: string, name = userId) => {
    const r = await postLogin(base, issueLink(userId, name));
    assert.equal(r.status, 303);
    return r.headers.get("set-cookie")!.split(";")[0];
  };
  try {
    await fn({ base, login });
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
}

test("보드 로그인: 일회용 링크 → 세션, 재사용 불가, 다른 사이트 요청 차단", async () => {
  clean();
  await withBoard(async ({ base, login }) => {
    assert.equal((await fetch(`${base}/api/me`)).status, 401);
    const t = issueLink("alice", "앨리스");
    // 카톡 미리보기 봇처럼 GET 을 두 번 해도 링크는 살아 있고, 버튼 화면만 나온다
    for (let i = 0; i < 2; i++) {
      const g = await fetch(`${base}/login?t=${t}`, { redirect: "manual" });
      assert.equal(g.status, 200);
      assert.equal(g.headers.get("set-cookie"), null, "GET 으로는 로그인 안 됨");
      const html = await g.text();
      assert.match(html, /보드 열기/);
      assert.match(html, /<form method="post" action="\/login">/);
      assert.ok(html.includes(`value="${t}"`));
    }
    assert.equal((await fetch(`${base}/login?t=nope`, { redirect: "manual" })).status, 400, "없는 링크는 GET 에서도 안내");
    // 다른 사이트가 보낸 POST 는 막고, 링크도 쓰지 않음
    assert.equal((await postLogin(base, t, { origin: "https://evil.example" })).status, 403);
    // 버튼(POST)은 한 번만 성공
    const r1 = await postLogin(base, t);
    assert.equal(r1.status, 303);
    assert.equal(r1.headers.get("location"), "/#/home");
    assert.match(r1.headers.get("set-cookie")!, /HttpOnly; SameSite=Lax/);
    assert.equal((await postLogin(base, t)).status, 400, "링크는 한 번만");
    assert.equal((await fetch(`${base}/login?t=${t}`, { redirect: "manual" })).status, 400, "쓴 링크는 GET 에서도 만료 안내");
    // JSON 으로 보내도 됨
    const j = await fetch(`${base}/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ t: issueLink("alice", "앨리스") }), redirect: "manual" });
    assert.equal(j.status, 303);
    const cookie = r1.headers.get("set-cookie")!.split(";")[0];
    const me = await (await fetch(`${base}/api/me`, { headers: { cookie } })).json();
    assert.deepEqual(me, { userId: "alice", name: "앨리스", isOwner: false });
    const evil = await fetch(`${base}/api/secrets`, { method: "POST", headers: { cookie, origin: "https://evil.example" }, body: "{}" });
    assert.equal(evil.status, 403);
    // 운영자는 설치 마무리 화면으로
    const op = await postLogin(base, issueLink("op1", "운영자"));
    assert.equal(op.headers.get("location"), "/#/setup");
  });
  clean();
});

test("원클릭 연결: [연결] → 인가 주소 → 콜백 → 토큰은 Vault, 개인 연결은 주인의 1:1 대화에서만", async () => {
  clean();
  const { CATALOG } = await import("../src/catalog.ts");
  CATALOG.push({ id: "fakesvc", name: "Fake", description: "테스트", category: "업무", url: `${AS}/mcp`, auth: "oauth" });
  const prevValidate = conns.validateConnection;
  try {
    await withBoard(async ({ base, login }) => {
      const cookie = await login("alice");
      const start = await (await fetch(`${base}/api/connect/fakesvc`, { method: "POST", headers: { cookie }, body: "{}" })).json();
      const au = new URL(start.authorizeUrl);
      assert.equal(au.origin + au.pathname, `${AS}/authorize`);
      assert.equal(au.searchParams.get("client_id"), "client-123");
      assert.equal(au.searchParams.get("redirect_uri"), `${base}/oauth/callback`, "이 컴퓨터에서 열었으면 그 주소로 돌아옴");
      assert.equal(au.searchParams.get("code_challenge_method"), "S256");
      // 사용자가 허용했다고 치고, 인가 서버가 콜백으로 돌려보냄
      challenges.set("code-xyz", au.searchParams.get("code_challenge")!);
      const cb = await fetch(`${base}/oauth/callback?code=code-xyz&state=${au.searchParams.get("state")}`);
      const html = await cb.text();
      assert.match(html, /pa:connected/);
      assert.match(html, /"id":"fakesvc"/);

      const cat = await (await fetch(`${base}/api/catalog`, { headers: { cookie } })).json();
      const svc = cat.services.find((s: { id: string }) => s.id === "fakesvc");
      assert.equal(svc.connected, true);
      assert.equal(svc.scope, "me");
      // bob 의 보드에서는 연결 안 된 상태
      const bob = await login("bob");
      const cat2 = await (await fetch(`${base}/api/catalog`, { headers: { cookie: bob } })).json();
      assert.equal(cat2.services.find((s: { id: string }) => s.id === "fakesvc").connected, false);

      // 토큰은 Vault 에만 (연결 파일에는 이름만)
      assert.ok(!fs.readFileSync("data/connections.dry.json", "utf8").includes("access-1"));
      const dm = conns.mcpParams("any-dm", "alice", "dm");
      assert.equal(dm.servers[0]?.authorization_token, "access-1");
      assert.equal(conns.mcpParams("group-room", "alice", "group").servers.length, 0, "개인 연결은 단톡방에서 안 쓰임");
      assert.equal(conns.mcpParams("any-dm", "bob", "dm").servers.length, 0);

      // 만료가 가까우면 갱신
      const names = oauth.secretNames("fakesvc", "alice");
      const st = JSON.parse(vault.getSecret(names.oauth, "t", "alice"));
      vault.setSecret(names.oauth, JSON.stringify({ ...st, obtainedAt: Date.now() - 3590_000 }), [], undefined, "t", "alice");
      await oauth.freshen(conns.connectionsFor("any-dm", "alice", "dm"), fake);
      assert.equal(refreshed, 1);
      assert.equal(conns.mcpParams("any-dm", "alice", "dm").servers[0]?.authorization_token, "access-2");

      // 해제하면 토큰까지 지움
      await fetch(`${base}/api/connections/fakesvc`, { method: "DELETE", headers: { cookie } });
      assert.equal(vault.hasSecret(names.token), false);
      assert.equal(vault.hasSecret(names.oauth), false);
    });
  } finally {
    CATALOG.pop();
    void prevValidate;
  }
  clean();
});

test("만료되거나 위조된 OAuth 콜백은 실패 페이지", async () => {
  clean();
  await withBoard(async ({ base }) => {
    const html = await (await fetch(`${base}/oauth/callback?code=x&state=forged`)).text();
    assert.match(html, /pa:connect-failed/);
  });
  clean();
});

test("클라우드 컴퓨터: 계정 토큰 한 번 → 2GB 이상 사양만, 가장 싼 것 추천 → 만들기 → 준비 완료 후 개인 컴퓨터로 등록", async () => {
  clean();
  const realFetch = globalThis.fetch;
  const created: Record<string, unknown>[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (u.hostname !== "api.hetzner.cloud") return realFetch(input, init);
    if (new Headers(init?.headers).get("authorization") !== "Bearer hz-good") return new Response(JSON.stringify({ error: { message: "unauthorized" } }), { status: 401 });
    const j = (b: unknown) => new Response(JSON.stringify(b), { headers: { "content-type": "application/json" } });
    if (u.pathname === "/v1/server_types")
      return j({ server_types: [
        { name: "tiny", cores: 1, memory: 1, architecture: "x86", prices: [{ location: "sin", price_monthly: { gross: "2.0" } }] },
        { name: "small", cores: 2, memory: 4, architecture: "x86", prices: [{ location: "sin", price_monthly: { gross: "4.5" } }] },
        { name: "big", cores: 4, memory: 8, architecture: "x86", prices: [{ location: "sin", price_monthly: { gross: "9.0" } }] },
        { name: "armish", cores: 2, memory: 4, architecture: "arm", prices: [{ location: "sin", price_monthly: { gross: "3.0" } }] },
      ] });
    if (u.pathname === "/v1/locations") return j({ locations: [{ name: "fsn1", city: "Falkenstein", country: "DE" }, { name: "sin", city: "Singapore", country: "SG" }] });
    if (u.pathname === "/v1/servers" && init?.method === "POST") {
      created.push(JSON.parse(String(init.body)));
      return j({ server: { id: 42 } });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  try {
    await assert.rejects(cloud.saveProviderToken("hetzner", "alice", "hz-bad"), /401/);
    await cloud.saveProviderToken("hetzner", "alice", "hz-good");
    assert.equal(vault.listSecrets("bob").some((s) => s.name.startsWith("HETZNER_TOKEN")), false, "클라우드 토큰은 주인만");
    const [hz] = await cloud.providerViews("alice");
    assert.equal(hz.connected, true);
    assert.deepEqual(hz.plans.map((p) => p.id), ["small", "big"]);
    assert.equal(hz.plans.find((p) => p.recommended)?.id, "small");
    assert.equal(hz.regions.find((r) => r.recommended)?.id, "sin");
    const [hzBob] = await cloud.providerViews("bob");
    assert.equal(hzBob.connected, false);

    const c = await cloud.createCloudComputer({ provider: "hetzner", region: "sin", plan: "small", owner: "alice", displayName: "Alice Kim" });
    assert.equal(c.name, "alicekim-pc");
    assert.ok(["creating", "installing"].includes(c.status));
    // DRY_RUN 이라 실제 생성 호출은 건너뜀. 대신 cloud-init 내용 검사
    const ud = cloud.userData("ssh-ed25519 AAAAtest personal-agent");
    assert.match(ud, /PasswordAuthentication no/);
    assert.match(ud, /bash \/root\/pa-provision\.sh 'ssh-ed25519 AAAAtest personal-agent'/);
    assert.ok(Buffer.from(cloud.ownServerLine("ssh-ed25519 AAAAtest x").split(" ")[1], "base64").toString().includes("pa-provision.sh"));

    for (let i = 0; i < 50 && cloud.getFor(c.name, "alice")?.status !== "ready"; i++) await new Promise((r) => setTimeout(r, 20));
    const done = cloud.getFor(c.name, "alice")!;
    assert.equal(done.status, "ready");
    assert.equal(done.host, "203.0.113.10");
    const { computersFor } = await import("../src/computers.ts");
    assert.equal(computersFor("dm-x", "alice").some((x) => x.name === c.name), true);
    assert.equal(computersFor("dm-x", "bob").some((x) => x.name === c.name), false, "개인 컴퓨터는 주인만");
    assert.equal(cloud.listFor("bob").length, 0);
    // SSH 키는 자동 생성돼 주인의 개인 비밀로
    const key = vault.listSecrets("alice").find((s) => s.name === "SSH_ALICEKIM_PC");
    assert.equal(key?.owner, "alice");
    assert.match(vault.getSecret("SSH_ALICEKIM_PC", "t", "alice"), /BEGIN OPENSSH PRIVATE KEY/);
  } finally {
    globalThis.fetch = realFetch;
  }
  clean();
});

test("보드 승인함: 내 초안만 보이고, 본인 승인 초안은 본인만 승인", async () => {
  clean();
  await withBoard(async ({ base, login }) => {
    const alice = await login("alice");
    const bob = await login("bob");
    const p = propose(boardChat("alice"), "call-1", "connection_remove", { name: "nothing" }, "연결 해제: nothing", { approval: "self", requestedBy: "alice", risks: ["리스크 예시"] });
    const list = await (await fetch(`${base}/api/pending`, { headers: { cookie: alice } })).json();
    assert.equal(list.items[0].id, p.id);
    assert.equal(list.items[0].canApprove, true);
    assert.deepEqual(list.items[0].risks, ["리스크 예시"]);
    assert.equal((await (await fetch(`${base}/api/pending`, { headers: { cookie: bob } })).json()).items.length, 0);
    assert.equal((await fetch(`${base}/api/pending/${p.id}/approve`, { method: "POST", headers: { cookie: bob } })).status, 404);
    const ok = await (await fetch(`${base}/api/pending/${p.id}/approve`, { method: "POST", headers: { cookie: alice } })).json();
    assert.match(ok.result, /그런 연결 없음/);
    assert.equal((await (await fetch(`${base}/api/pending`, { headers: { cookie: alice } })).json()).items.length, 0);
  });
  clean();
});

test("설치 마무리: 실제 상태로 체크 (Claude 키는 확인 후 Vault 에)", async () => {
  clean();
  const { setupState, saveClaudeKey } = await import("../src/board/setup.ts");
  const prev = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "vault:ANTHROPIC_API_KEY";
  try {
    assert.equal(setupState("op1").steps.find((s) => s.id === "claude")!.status, "todo");
    const bad = await saveClaudeKey("sk-ant-api03-" + "x".repeat(30), "op1", (async () => new Response("{}", { status: 401 })) as typeof fetch);
    assert.equal(bad.ok, false);
    assert.equal(vault.hasSecret("ANTHROPIC_API_KEY"), false);
    const good = await saveClaudeKey("sk-ant-api03-" + "y".repeat(30) + "ab12", "op1", (async () => new Response("{}", { status: 200 })) as typeof fetch);
    assert.equal(good.ok, true);
    assert.match(good.detail!, /…ab12/);
    assert.equal(setupState("op1").steps.find((s) => s.id === "claude")!.status, "done");
    // 멤버는 각자 단계만 (로그인·연결·컴퓨터·폰·인증문자)
    assert.deepEqual(setupState("bob").steps.map((s) => s.id), ["vault", "connections", "computer", "phone", "sms"]);
    assert.deepEqual(setupState("op1").steps.slice(0, 3).map((s) => s.id), ["claude", "messenger", "team"]);
  } finally {
    process.env.ANTHROPIC_API_KEY = prev;
  }
  clean();
});

test("앱 등록 후 원클릭 (구글·슬랙류): 운영자가 앱 정보를 넣기 전엔 연결 불가, 넣은 뒤엔 DCR 없이 그 client id 로", async () => {
  clean();
  const { CATALOG } = await import("../src/catalog.ts");
  CATALOG.push({ id: "fakeapp", name: "FakeApp", description: "테스트", category: "업무", url: `${AS}/mcp`, auth: "oauth-app", appSetupUrl: "https://example.com/apps" });
  try {
    await withBoard(async ({ base, login }) => {
      const op = await login("op1");
      const bob = await login("bob");
      const before = await (await fetch(`${base}/api/catalog`, { headers: { cookie: bob } })).json();
      const row = before.services.find((s: { id: string }) => s.id === "fakeapp");
      assert.equal(row.appConfigured, false);
      assert.equal(before.redirectUri, `${base}/oauth/callback`);
      assert.match((await (await fetch(`${base}/api/connect/fakeapp`, { method: "POST", headers: { cookie: bob }, body: "{}" })).json()).error, /운영자/);
      assert.equal((await fetch(`${base}/api/oauth-apps/fakeapp`, { method: "POST", headers: { cookie: bob }, body: JSON.stringify({ clientId: "abcd1234" }) })).status, 403);
      assert.deepEqual(await (await fetch(`${base}/api/oauth-apps/fakeapp`, { method: "POST", headers: { cookie: op }, body: JSON.stringify({ clientId: "preregistered-1", clientSecret: "shh-secret" }) })).json(), { ok: true });
      const start = await (await fetch(`${base}/api/connect/fakeapp`, { method: "POST", headers: { cookie: bob }, body: "{}" })).json();
      const au = new URL(start.authorizeUrl);
      assert.equal(au.searchParams.get("client_id"), "preregistered-1", "동적 등록 대신 운영자가 넣은 앱");
      challenges.set("code-app", au.searchParams.get("code_challenge")!);
      assert.match(await (await fetch(`${base}/oauth/callback?code=code-app&state=${au.searchParams.get("state")}`)).text(), /pa:connected/);
      assert.equal(conns.mcpParams("dm", "bob", "dm").servers[0]?.authorization_token, "access-1");
      // 앱 비밀은 비밀값 화면에서 '앱 정보'로, 지울 수 없음(관리됨)
      const secrets = await (await fetch(`${base}/api/secrets`, { headers: { cookie: op } })).json();
      const app = secrets.secrets.find((x: { name: string }) => x.name === "OAUTH_APP_FAKEAPP");
      assert.equal(app.kind, "app");
      assert.equal(app.managed, true);
      assert.equal(JSON.stringify(secrets).includes("shh-secret"), false);
    });
  } finally {
    CATALOG.pop();
  }
  clean();
});

test("비밀값 화면: 내 것만(운영자는 팀 것도 이름만), 관리되는 비밀은 못 지움", async () => {
  clean();
  vault.setSecret("MY_NOTE_KEY", "v1", ["example.com"], undefined, "t", "alice");
  vault.setSecret("BOB_KEY", "v2", [], undefined, "t", "bob");
  vault.setSecret("TEAM_KEY", "v3", ["api.example.com"]);
  vault.setSecret("ANTHROPIC_API_KEY", "sk-ant-x", ["api.anthropic.com"]);
  await withBoard(async ({ base, login }) => {
    const alice = await login("alice");
    const op = await login("op1");
    const a = (await (await fetch(`${base}/api/secrets`, { headers: { cookie: alice } })).json()).secrets;
    assert.deepEqual(a.map((x: { name: string }) => x.name), ["MY_NOTE_KEY"]);
    const o = (await (await fetch(`${base}/api/secrets`, { headers: { cookie: op } })).json()).secrets;
    assert.deepEqual(o.map((x: { name: string }) => x.name).sort(), ["ANTHROPIC_API_KEY", "TEAM_KEY"]);
    assert.equal(o.find((x: { name: string }) => x.name === "ANTHROPIC_API_KEY").managed, true);
    assert.match((await (await fetch(`${base}/api/secrets/ANTHROPIC_API_KEY`, { method: "DELETE", headers: { cookie: op } })).json()).error, /화면에서/);
    assert.equal((await fetch(`${base}/api/secrets/BOB_KEY`, { method: "DELETE", headers: { cookie: alice } })).status, 404);
    assert.deepEqual(await (await fetch(`${base}/api/secrets/MY_NOTE_KEY`, { method: "DELETE", headers: { cookie: alice } })).json(), { ok: true });
    assert.equal(vault.hasSecret("MY_NOTE_KEY"), false);
  });
  clean();
});

test("사용량: 멤버는 내 것만, 운영자는 팀 전체·예산·사람별", async () => {
  clean();
  fs.rmSync("data/usage.dry.jsonl", { force: true });
  const budget = await import("../src/budget.ts");
  const u = { input_tokens: 1000, output_tokens: 100 };
  budget.record("room1", "alice", "claude-sonnet-5-5", [u]);
  budget.record("room1", "bob", "claude-sonnet-5-5", [u, u]);
  await withBoard(async ({ base, login }) => {
    const alice = await (await fetch(`${base}/api/usage`, { headers: { cookie: await login("alice") } })).json();
    assert.equal(alice.me.monthCalls, 1);
    assert.equal(alice.team, undefined);
    assert.equal(alice.me.days.length, 30);
    const op = await (await fetch(`${base}/api/usage`, { headers: { cookie: await login("op1") } })).json();
    assert.equal(op.team.monthCalls, 2);
    assert.ok(op.team.budget.monthlyUsd > 0);
    assert.equal(op.team.byPerson[0].name, "bob");
  });
  fs.rmSync("data/usage.dry.jsonl", { force: true });
  clean();
});

test("바깥(터널) 주소로 들어온 요청: /v1 API 는 안 열리고, 로그인 실패가 많으면 잠깐 막힘", async () => {
  clean();
  process.env.GATEWAY_TOKEN = "tok-123";
  try {
    await withBoard(async ({ base }) => {
      const tunnelHost = { host: "abc.trycloudflare.com" };
      const v1 = await raw(`${base}/v1/notify`, { method: "POST", headers: { ...tunnelHost, authorization: "Bearer tok-123" }, body: JSON.stringify({ text: "x" }) });
      assert.equal(v1.status, 404);
      const local = await raw(`${base}/v1/notify`, { method: "POST", headers: { authorization: "Bearer tok-123" }, body: JSON.stringify({ text: "x" }) });
      assert.equal(local.status, 200, "이 컴퓨터에서는 그대로");
      for (let i = 0; i < 10; i++) await raw(`${base}/login?t=bad${i}`, { headers: { "cf-connecting-ip": "9.9.9.9" } });
      assert.equal((await raw(`${base}/login?t=bad`, { headers: { "cf-connecting-ip": "9.9.9.9" } })).status, 429);
      assert.equal((await raw(`${base}/login`, { method: "POST", headers: { "cf-connecting-ip": "9.9.9.9", "content-type": "application/x-www-form-urlencoded" }, body: "t=x" })).status, 429, "POST 도 같은 제한");
      // Funnel 뒤: 사람마다 X-Forwarded-For 가 달라서 한 사람이 막혀도 다른 사람은 그대로
      const funnel = (ip: string) => ({ "tailscale-funnel-request": "?1", "x-forwarded-for": ip });
      for (let i = 0; i < 10; i++) await raw(`${base}/login?t=bad${i}`, { headers: funnel("5.5.5.5") });
      assert.equal((await raw(`${base}/login?t=bad`, { headers: funnel("5.5.5.5") })).status, 429);
      assert.equal((await raw(`${base}/login?t=bad`, { headers: funnel("6.6.6.6") })).status, 400, "다른 사람은 안 막힘");
      // 터널로 로그인하면 Secure 쿠키
      const ok = await raw(`${base}/login`, { method: "POST", headers: { ...tunnelHost, "content-type": "application/x-www-form-urlencoded" }, body: `t=${issueLink("alice", "a")}` });
      assert.equal(ok.status, 303);
      assert.match(String(ok.headers["set-cookie"]), /Secure/);
    });
  } finally {
    process.env.GATEWAY_TOKEN = "";
  }
  clean();
});

test("요청한 사람 IP: 이 컴퓨터의 프록시를 거친 요청만 머리글을 믿음", () => {
  const req = (peer: string, headers: Record<string, string | string[]> = {}) => ({ socket: { remoteAddress: peer }, headers }) as unknown as Parameters<typeof clientIp>[0];
  assert.equal(clientIp(req("127.0.0.1")), "127.0.0.1", "이 컴퓨터에서 바로");
  assert.equal(clientIp(req("127.0.0.1", { "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" })), "1.1.1.1", "Cloudflare 터널");
  // Tailscale Funnel: X-Forwarded-For 는 원래 IP 하나로 덮어써지고, cf-connecting-ip 는 바깥 사람이 넣은 가짜일 수 있음
  assert.equal(clientIp(req("127.0.0.1", { "tailscale-funnel-request": "?1", "x-forwarded-for": "3.3.3.3", "cf-connecting-ip": "6.6.6.6" })), "3.3.3.3");
  assert.equal(clientIp(req("::ffff:127.0.0.1", { "x-forwarded-for": "4.4.4.4" })), "4.4.4.4", "Tailscale serve (Funnel 아님)");
  assert.equal(clientIp(req("::1", { "x-forwarded-for": "9.9.9.9, 7.7.7.7" })), "7.7.7.7", "왼쪽 값은 바깥에서 지어낼 수 있어 맨 오른쪽(프록시가 붙인 값)");
  assert.equal(clientIp(req("192.168.0.5", { "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" })), "192.168.0.5", "프록시가 아니면 머리글 무시");
});

test("알림 메일(SMTP) 로그인 실패는 운영자 보드 홈 경고로 (/api/health)", async () => {
  clean();
  const { config } = await import("../src/config.ts");
  const { checkSmtp } = await import("../src/ops.ts");
  const { pass: _p, ...saved } = config.smtp;
  const savedPass = process.env.SMTP_PASS;
  // 아무도 안 듣는 포트 → 접속 실패
  const closed = http.createServer();
  await new Promise<void>((r) => closed.listen(0, "127.0.0.1", r));
  const port = (closed.address() as { port: number }).port;
  await new Promise((r) => closed.close(r));
  Object.assign(config.smtp, { host: "127.0.0.1", port, user: "bot@example.com" });
  process.env.SMTP_PASS = "revoked"; // pass 는 쓰는 시점에 환경변수에서 읽음
  try {
    const st = await checkSmtp();
    assert.equal(st?.ok, false);
    assert.ok(st?.error);
    await withBoard(async ({ base, login }) => {
      const op = await (await fetch(`${base}/api/health`, { headers: { cookie: await login("op1") } })).json();
      assert.equal(op.smtp.ok, false);
      assert.deepEqual(await (await fetch(`${base}/api/health`, { headers: { cookie: await login("alice") } })).json(), {}, "멤버에겐 안 보임");
    });
    Object.assign(config.smtp, { user: "" });
    process.env.SMTP_PASS = "";
    assert.equal(await checkSmtp(), null, "메일 설정이 없으면 확인 안 함");
  } finally {
    Object.assign(config.smtp, saved);
    if (savedPass === undefined) delete process.env.SMTP_PASS;
    else process.env.SMTP_PASS = savedPass;
  }
  clean();
});

test("기억·예약 작업·스킬·한도: 멤버는 내 방만, 운영자는 전부, 한도는 운영자가 바로 바꿈", async () => {
  clean();
  process.env.KAKAO_CHAT_ID = "grp1";
  const memory = await import("../src/memory.ts");
  const archive = await import("../src/archive.ts");
  const tasks = await import("../src/tasks.ts");
  const { config } = await import("../src/config.ts");
  for (const d of ["memory.dry", "archive.dry", "tasks.dry.json", "budget.dry.json"]) fs.rmSync(`data/${d}`, { recursive: true, force: true });
  archive.append("grp1", { logId: "1", at: 1, author: "앨리스", authorId: "alice", text: "안녕" });
  archive.append("dm-bob", { logId: "2", at: 2, author: "밥", authorId: "bob", text: "비밀 얘기" });
  memory.remember("grp1", "모임 장소", "강남 보쌈집", "일정");
  memory.remember("dm-bob", "밥 개인 메모", "치과 예약", "기타");
  const t = tasks.addTask("grp1", { at: new Date(Date.now() + 86400_000).toISOString(), kind: "message", text: "모임 알림", createdBy: "op1" });
  const prevBudget = { ...config.budget };
  try {
    await withBoard(async ({ base, login }) => {
      const alice = await login("alice");
      const op = await login("op1");
      const am = (await (await fetch(`${base}/api/memory`, { headers: { cookie: alice } })).json()).rooms;
      assert.deepEqual(am.map((r: { id: string }) => r.id).sort(), [boardChat("alice"), "grp1"].sort(), "앨리스는 단톡방(멤버)과 내 보드만");
      assert.equal(am.find((r: { id: string }) => r.id === "grp1").canEdit, false);
      const om = (await (await fetch(`${base}/api/memory`, { headers: { cookie: op } })).json()).rooms;
      assert.ok(om.some((r: { id: string; name: string }) => r.id === "dm-bob" && r.name === "밥님 개인톡"));
      assert.equal((await fetch(`${base}/api/memory/dm-bob/${encodeURIComponent("밥 개인 메모")}`, { method: "DELETE", headers: { cookie: alice } })).status, 403);

      const at = (await (await fetch(`${base}/api/tasks`, { headers: { cookie: alice } })).json()).tasks;
      assert.equal(at[0].id, t.id);
      assert.equal(at[0].canCancel, false);
      assert.equal((await fetch(`${base}/api/tasks/${t.id}`, { method: "DELETE", headers: { cookie: alice } })).status, 403);
      assert.deepEqual(await (await fetch(`${base}/api/tasks/${t.id}`, { method: "DELETE", headers: { cookie: op } })).json(), { ok: true });

      const sk = (await (await fetch(`${base}/api/skills`, { headers: { cookie: alice } })).json()).skills;
      assert.ok(sk.some((x: { name: string }) => x.name === "connect-service"));

      assert.equal((await fetch(`${base}/api/usage/budget`, { method: "POST", headers: { cookie: alice }, body: "{}" })).status, 403);
      assert.match((await (await fetch(`${base}/api/usage/budget`, { method: "POST", headers: { cookie: op }, body: JSON.stringify({ dailyUsd: 50, monthlyUsd: 10, dailyCalls: 100, userHourlyCalls: 10 }) })).json()).error, /하루 예산/);
      const ok = await (await fetch(`${base}/api/usage/budget`, { method: "POST", headers: { cookie: op }, body: JSON.stringify({ dailyUsd: 3, monthlyUsd: 30, dailyCalls: 200, userHourlyCalls: 25 }) })).json();
      assert.equal(ok.budget.monthlyUsd, 30);
      assert.equal(config.budget.dailyUsd, 3, "바로 적용");
    });
  } finally {
    Object.assign(config.budget, prevBudget);
    delete process.env.KAKAO_CHAT_ID;
    for (const d of ["memory.dry", "archive.dry", "tasks.dry.json", "budget.dry.json"]) fs.rmSync(`data/${d}`, { recursive: true, force: true });
  }
  clean();
});

test("메신저 연결: 운영자만, 방 고르기는 단톡방만, Aside 작업은 하나씩", async () => {
  clean();
  fs.rmSync("data/aside.dry", { recursive: true, force: true });
  const messenger = await import("../src/messenger.ts");
  const used: string[] = [];
  messenger.setMessengerHooks({
    listRooms: async () => [
      { id: "g1", title: "주말 모임방", members: 4, kind: "group" },
      { id: "d1", title: "지은", members: 2, kind: "dm" },
    ],
    useRoom: async (id) => void used.push(id),
    currentRoom: () => used.at(-1) ?? null,
  });
  await withBoard(async ({ base, login }) => {
    const op = await login("op1");
    const bob = await login("bob");
    const st = await (await fetch(`${base}/api/messenger`, { headers: { cookie: op } })).json();
    assert.equal(st.aside, true);
    assert.equal(st.rooms.length, 2);
    assert.equal((await (await fetch(`${base}/api/messenger`, { headers: { cookie: bob } })).json()).rooms.length, 0, "멤버는 방 목록 안 봄");
    assert.equal((await fetch(`${base}/api/messenger/room`, { method: "POST", headers: { cookie: bob }, body: JSON.stringify({ id: "g1" }) })).status, 403);
    assert.match((await (await fetch(`${base}/api/messenger/room`, { method: "POST", headers: { cookie: op }, body: JSON.stringify({ id: "d1" }) })).json()).error, /단톡방만/);
    const ok = await (await fetch(`${base}/api/messenger/room`, { method: "POST", headers: { cookie: op }, body: JSON.stringify({ id: "g1" }) })).json();
    assert.deepEqual(ok.room, { id: "g1", title: "주말 모임방" });
    assert.deepEqual(used, ["g1"]);
    assert.match((await (await fetch(`${base}/api/messenger/login`, { method: "POST", headers: { cookie: op }, body: JSON.stringify({ email: "nope" }) })).json()).error, /카카오계정/);

    const job = await (await fetch(`${base}/api/aside`, { method: "POST", headers: { cookie: op }, body: JSON.stringify({ task: "bot-number" }) })).json();
    assert.equal(job.status, "running");
    assert.match((await (await fetch(`${base}/api/aside`, { method: "POST", headers: { cookie: op }, body: JSON.stringify({ task: "bot-number" }) })).json()).error, /다른 일/);
    let j = job;
    for (let i = 0; i < 40 && j.status === "running"; i++) {
      await new Promise((r) => setTimeout(r, 50));
      j = await (await fetch(`${base}/api/aside/${job.id}`, { headers: { cookie: op } })).json();
    }
    assert.equal(j.status, "done");
    assert.match(j.answer, /3,300원/);
    assert.equal((await fetch(`${base}/api/aside`, { method: "POST", headers: { cookie: bob }, body: JSON.stringify({ task: "bot-number" }) })).status, 403);
  });
  fs.rmSync("data/messenger.dry.json", { force: true });
  fs.rmSync("data/aside.dry", { recursive: true, force: true });
  clean();
});

test("Vault 로그인 항목: 맞는 사이트·앱에서만 값이 나오고, OTP 는 6자리만, AI 쪽엔 가린 아이디만", async () => {
  clean();
  // RFC 6238 테스트 벡터 (SHA-1, T=59s → 94287082 의 끝 6자리)
  assert.equal(vault.totpCode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59_000), "287082");
  vault.setLogin("LOGIN_BANA", { username: "alice@example.com", password: "pw-bana-123", totp: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" }, ["www.banapresso.com"], ["com.banapresso.app"], "바나프레소", "t", "alice");
  assert.throws(() => vault.setLogin("LOGIN_X", { username: "a", password: "b" }, [], [], undefined, "t", "alice"), /사이트나 앱/);
  const meta = vault.listLogins("alice")[0];
  assert.equal(meta.usernameHint, "al***@example.com");
  assert.equal(JSON.stringify(vault.listLogins("alice")).includes("pw-bana"), false);
  assert.equal(vault.loginValue("LOGIN_BANA", "password", { app: "com.banapresso.app" }, "t", "alice"), "pw-bana-123");
  assert.equal(vault.loginValue("LOGIN_BANA", "username", { host: "www.banapresso.com" }, "t", "alice"), "alice@example.com");
  assert.match(vault.loginValue("LOGIN_BANA", "otp", { app: "com.banapresso.app" }, "t", "alice"), /^\d{6}$/);
  assert.throws(() => vault.loginValue("LOGIN_BANA", "password", { app: "com.evil.app" }, "t", "alice"), /등록된 사이트·앱이 아니라/);
  assert.throws(() => vault.loginValue("LOGIN_BANA", "password", { app: "com.banapresso.app" }, "t", "bob"), /다른 사람/);
  assert.deepEqual(vault.loginsFor("alice", { app: "com.banapresso.app" }).map((l) => l.name), ["LOGIN_BANA"]);
  assert.equal(vault.loginsFor("bob", { app: "com.banapresso.app" }).length, 0);
  assert.equal(vault.scrub("password is pw-bana-123"), "password is [REDACTED:LOGIN_BANA]");

  await withBoard(async ({ base, login }) => {
    const alice = await login("alice");
    const bob = await login("bob");
    const r = await (await fetch(`${base}/api/logins`, { method: "POST", headers: { cookie: alice }, body: JSON.stringify({ title: "홈택스", sites: "https://www.hometax.go.kr/, *.hometax.go.kr", apps: [], username: "myid", password: "secret-pw-9" }) })).json();
    assert.equal(r.ok, true);
    const mine = (await (await fetch(`${base}/api/logins`, { headers: { cookie: alice } })).json()).logins;
    const ht = mine.find((l: { title: string }) => l.title === "홈택스");
    assert.deepEqual(ht.sites, ["www.hometax.go.kr", "*.hometax.go.kr"]);
    assert.equal(JSON.stringify(mine).includes("secret-pw-9"), false);
    assert.equal((await (await fetch(`${base}/api/logins`, { headers: { cookie: bob } })).json()).logins.length, 0);
    assert.equal((await fetch(`${base}/api/logins/${r.name}`, { method: "DELETE", headers: { cookie: bob } })).status, 404);
    // 로그인 항목은 비밀값 목록엔 따로 안 나옴
    const secrets = (await (await fetch(`${base}/api/secrets`, { headers: { cookie: alice } })).json()).secrets;
    assert.equal(secrets.some((x: { name: string }) => x.name.startsWith("LOGIN_")), false);
  });
  clean();
});

test("이 PC 는 운영자 본인에게만 컴퓨터로 보이고, 명령 실행은 안 됨", async () => {
  const comps = await import("../src/computers.ts");
  assert.equal(comps.computersFor("dm", "op1").some((c) => c.name === comps.LOCAL_PC), true);
  assert.equal(comps.computersFor("dm", "alice").some((c) => c.name === comps.LOCAL_PC), false);
  const pc = comps.computersFor("dm", "op1").find((c) => c.name === comps.LOCAL_PC)!;
  assert.match(await comps.runCommand(pc, "ls"), /명령 실행을 하지 않아요/);
});

test("로그인 카탈로그: 서비스만 고르면 이름·사이트·앱이 채워지고, 화면으로 서비스를 알아봄", async () => {
  clean();
  const lc = await import("../src/login-catalog.ts");
  assert.ok(lc.LOGIN_CATALOG.length >= 60);
  assert.equal(new Set(lc.LOGIN_CATALOG.map((p) => p.id)).size, lc.LOGIN_CATALOG.length, "id 중복 없음");
  assert.equal(lc.presetFor({ app: "com.banaple.foodproapp.banapresso" })?.id, "banapresso");
  assert.equal(lc.presetFor({ host: "nid.naver.com" })?.id, "naver");
  assert.equal(lc.presetFor({ host: "evil-naver.com" }), undefined);
  await withBoard(async ({ base, login }) => {
    const alice = await login("alice");
    const r = await (await fetch(`${base}/api/logins`, { method: "POST", headers: { cookie: alice }, body: JSON.stringify({ service: "google", username: "alice@gmail.com", password: "pw-google-1" }) })).json();
    assert.equal(r.ok, true);
    const l = (await (await fetch(`${base}/api/logins`, { headers: { cookie: alice } })).json()).logins[0];
    assert.equal(l.title, "Google");
    assert.deepEqual(l.apps, ["com.google.android.gms"]);
    assert.deepEqual(l.sites, ["accounts.google.com"]);
    const cat = (await (await fetch(`${base}/api/login-catalog`, { headers: { cookie: alice } })).json()).services;
    assert.equal(cat.find((x: { id: string }) => x.id === "google").saved, true);
    assert.equal(cat.find((x: { id: string }) => x.id === "naver").saved, false);
    assert.equal(vault.loginValue(r.name, "password", { app: "com.google.android.gms" }, "t", "alice"), "pw-google-1");
  });
  clean();
});

test("인증문자 자동 전달: 각자 주소로 받은 문자에서 코드만 뽑아 10분 보관, 쓰면 사라짐", async () => {
  clean();
  const sms = await import("../src/sms.ts");
  sms._resetSms();
  assert.deepEqual(sms.extractCode("[Web발신]\n[바나프레소] 인증번호 [482913]를 입력해주세요."), { code: "482913", from: "바나프레소" });
  assert.equal(sms.extractCode("[토스] 인증번호는 038172 입니다. 타인에게 절대 알려주지 마세요")?.code, "038172");
  assert.deepEqual(sms.extractCode("G-551234 is your Google verification code."), { code: "551234", from: "Google" });
  assert.equal(sms.extractCode("결제 금액 12,500원 승인되었습니다"), null);
  await withBoard(async ({ base, login }) => {
    const alice = await login("alice");
    // 바깥 주소가 없으면 단축어 주소도 없음 (폰에서 못 닿음)
    const st = await (await fetch(`${base}/api/sms`, { headers: { cookie: alice } })).json();
    assert.equal(st.reachable, false);
    assert.equal(st.url, null);
    const token = sms.smsToken("alice");
    assert.equal((await fetch(`${base}/sms/${"x".repeat(32)}`, { method: "POST", body: JSON.stringify({ text: "인증번호 123456" }) })).status, 404);
    assert.equal((await fetch(`${base}/sms/${token}`, { method: "POST", body: JSON.stringify({ text: "[바나프레소] 인증번호 [482913]" }) })).status, 200);
    assert.equal((await (await fetch(`${base}/api/sms`, { headers: { cookie: alice } })).json()).pending, 1);
    // 다른 사람은 못 꺼냄, 주인은 한 번만
    assert.equal(await sms.takeCode("bob", { waitMs: 10 }), null);
    assert.deepEqual(await sms.takeCode("alice", { waitMs: 10 }), { code: "482913", from: "바나프레소" });
    assert.equal(await sms.takeCode("alice", { waitMs: 10 }), null);
    // 주소 새로 만들면 예전 주소는 무효
    await fetch(`${base}/api/sms/rotate`, { method: "POST", headers: { cookie: alice } });
    assert.equal((await fetch(`${base}/sms/${token}`, { method: "POST", body: "인증번호 654321" })).status, 404);
  });
  clean();
});

test("법카 지출: 카드사별 승인 문자 해석, 같은 건 한 번만, 슬랙 전송, 영수증 붙이기", async () => {
  clean();
  const ex = await import("../src/expenses.ts");
  const sms = await import("../src/sms.ts");
  for (const f of ["expenses.dry.jsonl", "expenses-settings.dry.json"]) fs.rmSync(`data/${f}`, { force: true });
  const now = new Date("2026-12-01T10:00:00Z");
  const P = (t: string) => ex.parsePayment(t, now);
  assert.deepEqual(P("[Web발신]\n신한카드(1234)승인 김*우 12,000원(일시불)12/01 13:45 스타벅스강남 누적1,234,560원"), { card: "신한카드", last4: "1234", amount: 12000, kind: "approve", merchant: "스타벅스강남", installment: "일시불", at: "2026-12-01T04:45:00.000Z" });
  assert.equal(P("[Web발신]\nKB국민카드1234승인\n김*우님\n4,500원 일시불\n12/01 08:12\n김밥천국역삼점\n누적345,000원")?.merchant, "김밥천국역삼점");
  assert.equal(P("[Web발신]\nKB국민카드1234승인\n김*우님\n4,500원 일시불\n12/01 08:12\n김밥천국역삼점\n누적345,000원")?.amount, 4500);
  assert.equal(P("[Web발신]\n삼성카드 승인 김*우\n35,000원 일시불\n12/01 19:30 쿠팡\n누적 523,000원")?.card, "삼성카드");
  assert.deepEqual(P("[현대카드] 김*우님 승인 120,000원 3개월 12/01 12:05 롯데호텔 누적 1,000,000원") && { i: P("[현대카드] 김*우님 승인 120,000원 3개월 12/01 12:05 롯데호텔 누적 1,000,000원")!.installment, m: P("[현대카드] 김*우님 승인 120,000원 3개월 12/01 12:05 롯데호텔 누적 1,000,000원")!.merchant }, { i: "3개월", m: "롯데호텔" });
  assert.equal(P("[Web발신]\n신한카드(1234)승인취소 김*우 12,000원(일시불)12/01 14:00 스타벅스강남")?.kind, "cancel");
  assert.equal(P("[바나프레소] 인증번호 [482913]를 입력해주세요."), null, "인증문자는 지출 아님");
  assert.equal(ex.looksLikePayment("[토스] 인증번호는 038172 입니다"), false);

  // 슬랙 웹훅 (가짜)
  const posted: string[] = [];
  const slack = (async (_u: unknown, init?: RequestInit) => (posted.push(JSON.parse(String(init?.body)).text), new Response("ok"))) as typeof fetch;
  assert.throws(() => ex.setSlackWebhook("https://evil.example/hook", "op1"), /hooks\.slack\.com/);
  ex.setSlackWebhook("https://hooks.slack.com/services/T000/B000/XXXX", "op1");

  await withBoard(async ({ base, login }) => {
    const alice = await login("alice", "앨리스");
    const token = sms.smsToken("alice");
    const msg = "[Web발신]\n신한카드(1234)승인 앨*스 12,000원(일시불)12/01 13:45 스타벅스강남 누적1,234,560원";
    // withBoard 는 fake fetch(mcp.test) 를 쓰므로 슬랙은 recordPayment 를 직접 불러 확인
    const e = await ex.recordPayment("alice", "앨리스", msg, slack);
    assert.equal(e?.amount, 12000);
    assert.match(posted[0], /앨리스.*스타벅스강남.*12,000원/);
    assert.equal(await ex.recordPayment("alice", "앨리스", msg, slack).then((x) => x?.id), e?.id, "문자+앱 알림 중복은 한 번만");
    assert.equal(posted.length, 1);
    // 전달 주소로도 들어감 (승인 문자 → 지출, 인증문자 → 코드)
    assert.equal((await fetch(`${base}/sms/${token}`, { method: "POST", body: JSON.stringify({ text: "[Web발신]\nKB국민카드1234승인\n앨*스님\n4,500원 일시불\n12/01 12:12\n김밥천국역삼점\n누적345,000원" }) })).status, 200);
    const list = await (await fetch(`${base}/api/expenses?month=2026-12`, { headers: { cookie: alice } })).json();
    assert.equal(list.expenses.length, 2);
    assert.equal(list.total, 16500);
    const bob = await login("bob");
    assert.equal((await (await fetch(`${base}/api/expenses?month=2026-12`, { headers: { cookie: bob } })).json()).expenses.length, 0, "멤버는 내 것만");
    const op = await login("op1");
    assert.equal((await (await fetch(`${base}/api/expenses?month=2026-12`, { headers: { cookie: op } })).json()).expenses.length, 2, "운영자는 전부");
    const csv = await (await fetch(`${base}/api/expenses.csv?month=2026-12`, { headers: { cookie: op } })).text();
    assert.match(csv, /결제시각,사용자,카드/);
    assert.match(csv, /김밥천국역삼점/);
    // 영수증: 같은 금액 승인 건에 붙고, 없으면 새 건
    const r1 = await ex.attachReceipt("alice", "앨리스", { merchant: "스타벅스", amount: 12000, at: "2026-12-01T04:50:00.000Z" }, "file1", undefined, slack);
    assert.equal(r1.matched, true);
    assert.equal(r1.expense.receiptId, "file1");
    const r2 = await ex.attachReceipt("alice", "앨리스", { merchant: "문구점", amount: 7800 }, "file2", undefined, slack);
    assert.equal(r2.matched, false);
    assert.equal(r2.expense.source, "receipt");
    assert.match(posted.at(-1)!, /🧾.*문구점.*7,800원/);
  });
  for (const f of ["expenses.dry.jsonl", "expenses-settings.dry.json"]) fs.rmSync(`data/${f}`, { force: true });
  clean();
});
