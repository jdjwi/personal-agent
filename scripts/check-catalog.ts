/**
 * 카탈로그의 원격 MCP 서버가 아직 원클릭(OAuth + 동적 클라이언트 등록)을 지원하는지 실제로 확인.
 *   npm run check-catalog
 * 각 서버에 대해 로그인 직전 단계까지(메타데이터 발견 → 클라이언트 등록 → PKCE 인가 주소) 진행해 본다.
 * 서버 쪽에 "Personal Agent" 클라이언트 등록이 하나씩 생긴다 (MCP 클라이언트가 처음 연결할 때와 같음). 로그인·토큰은 없음.
 */
process.env.DRY_RUN = "1";
const { CATALOG } = await import("../src/catalog.ts");
const { start, saveApp, removeApp } = await import("../src/oauth.ts");
const { appKeyOf } = await import("../src/catalog.ts");

let bad = 0;
for (const c of CATALOG) {
  if (c.auth === "oauth-app") {
    // 가짜 client id 로 인가 주소까지만 (서버 메타데이터·PKCE·scope 가 맞는지). 실제 로그인은 앱 등록 후에만 됨
    saveApp(appKeyOf(c), "catalog-check-client", undefined, "check");
    try {
      const r = await start({ name: c.id, url: c.url, owner: "catalog-check", catalogId: c.id, appKey: appKeyOf(c), ...(c.scope ? { scope: c.scope } : {}), by: "check" }, "http://localhost:18790/oauth/callback");
      const u = new URL(r.authorizeUrl!);
      console.log(`✓ ${c.id.padEnd(12)} ${u.origin}${u.pathname} (앱 등록 필요, scope=${u.searchParams.get("scope") ?? "-"})`);
    } catch (err) {
      bad++;
      console.log(`✗ ${c.id.padEnd(12)} ${(err as Error).message.slice(0, 160)}`);
    } finally {
      removeApp(appKeyOf(c), "check");
    }
    continue;
  }
  if (c.auth !== "oauth") {
    console.log(`- ${c.id.padEnd(12)} ${c.auth} (토큰 방식, 건너뜀)`);
    continue;
  }
  try {
    const r = await start({ name: c.id, url: c.url, owner: "catalog-check", catalogId: c.id, by: "check" }, "http://localhost:18790/oauth/callback");
    const u = new URL(r.authorizeUrl!);
    console.log(`✓ ${c.id.padEnd(12)} ${u.origin}${u.pathname} (PKCE ${u.searchParams.get("code_challenge_method")})`);
  } catch (err) {
    bad++;
    console.log(`✗ ${c.id.padEnd(12)} ${(err as Error).message.slice(0, 160)}`);
  }
}
const fs = await import("node:fs");
for (const f of ["data/vault.dry.enc", "data/vault-audit.dry.jsonl"]) fs.rmSync(f, { force: true });
process.exit(bad ? 1 : 0);
