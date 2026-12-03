/**
 * 로그인 카탈로그의 안드로이드 앱이 Google Play 에 실제로 있는지 확인 (이름도 같이 보여줌).
 *   npm run check-login-catalog
 */
import { LOGIN_CATALOG } from "../src/login-catalog.ts";

const UA = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36" };
let bad = 0;
for (const p of LOGIN_CATALOG) {
  for (const app of p.apps) {
    const r = await fetch(`https://play.google.com/store/apps/details?id=${app}&hl=ko`, { headers: UA }).catch(() => null);
    const title = r?.ok ? ((await r.text()).match(/property="og:title" content="([^"]+)"/)?.[1] ?? "").replace(/ - Google Play.*$/, "") : "";
    if (!r?.ok) bad++;
    console.log(`${r?.ok ? "✓" : "✗"} ${p.name.padEnd(14)} ${app}  ${title || `HTTP ${r?.status ?? "ERR"}`}`);
  }
}
process.exit(bad ? 1 : 0);
