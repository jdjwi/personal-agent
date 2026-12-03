import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../config.ts";

/**
 * Vault 로그인 항목의 실제 아이콘.
 *  - 사이트: 그 사이트 홈페이지가 알려주는 아이콘(apple-touch-icon → icon → /favicon.ico)
 *  - 앱: Google Play 앱 페이지의 공식 아이콘(og:image)
 * 한 번 받으면 data/icons 에 저장해 두고 다시 받지 않음 (7일). 못 받으면 404 → 화면은 첫 글자.
 */

const DIR = () => path.join(DATA_DIR, "icons");
const TTL = 7 * 24 * 3600_000;
const UA = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36" };

export interface Icon {
  type: string;
  data: Buffer;
}

function cached(key: string): Icon | null | undefined {
  const meta = path.join(DIR(), `${key}.json`);
  try {
    const m = JSON.parse(fs.readFileSync(meta, "utf8")) as { type: string | null; at: number };
    if (Date.now() - m.at > TTL) return undefined;
    if (!m.type) return null;
    return { type: m.type, data: fs.readFileSync(path.join(DIR(), `${key}.bin`)) };
  } catch {
    return undefined;
  }
}
function store(key: string, icon: Icon | null) {
  fs.mkdirSync(DIR(), { recursive: true });
  if (icon) fs.writeFileSync(path.join(DIR(), `${key}.bin`), icon.data);
  fs.writeFileSync(path.join(DIR(), `${key}.json`), JSON.stringify({ type: icon?.type ?? null, at: Date.now() }));
}

async function download(url: string, fetchFn: typeof fetch): Promise<Icon | null> {
  const r = await fetchFn(url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!r?.ok) return null;
  const type = (r.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!/^image\//.test(type) && !url.endsWith(".ico")) return null;
  const data = Buffer.from(await r.arrayBuffer());
  if (data.length < 100 || data.length > 512 * 1024) return null;
  // SVG 는 스크립트가 들어 있을 수 있어 받지 않음 (이미지 태그로만 보여도 안전하게)
  if (type.includes("svg")) return null;
  return { type: type || "image/x-icon", data };
}

export async function siteIcon(host: string, fetchFn: typeof fetch = fetch): Promise<Icon | null> {
  const h = host.toLowerCase().replace(/^\*\./, "");
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)) return null;
  const key = `site-${h}`;
  const c = cached(key);
  if (c !== undefined) return c;
  let icon: Icon | null = null;
  const page = await fetchFn(`https://${h}/`, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (page?.ok) {
    const html = (await page.text()).slice(0, 200_000);
    const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
    const pick = (rel: RegExp) =>
      links
        .filter((l) => rel.test(l.match(/rel=["']([^"']+)["']/i)?.[1] ?? ""))
        .map((l) => ({ href: l.match(/href=["']([^"']+)["']/i)?.[1], size: Number(l.match(/sizes=["'](\d+)/i)?.[1] ?? 0) }))
        .filter((x) => x.href && !/\.svg(\?|$)/i.test(x.href))
        .sort((a, b) => b.size - a.size)[0]?.href;
    for (const href of [pick(/apple-touch-icon/i), pick(/(^|\s)icon(\s|$)|shortcut icon/i)]) {
      if (!href || icon) continue;
      icon = await download(new URL(href.replace(/&amp;/g, "&"), page.url || `https://${h}/`).toString(), fetchFn);
    }
  }
  icon ??= await download(`https://${h}/favicon.ico`, fetchFn);
  store(key, icon);
  return icon;
}

export async function appIcon(pkg: string, fetchFn: typeof fetch = fetch): Promise<Icon | null> {
  if (!/^[a-zA-Z][\w]*(\.[\w]+)+$/.test(pkg)) return null;
  const key = `app-${pkg}`;
  const c = cached(key);
  if (c !== undefined) return c;
  let icon: Icon | null = null;
  const r = await fetchFn(`https://play.google.com/store/apps/details?id=${encodeURIComponent(pkg)}&hl=ko`, { headers: UA, signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (r?.ok) {
    const img = (await r.text()).match(/<meta\s+property="og:image"\s+content="([^"]+)"/i)?.[1];
    if (img && /^https:\/\/play-lh\.googleusercontent\.com\//.test(img)) icon = await download(`${img.replace(/=.*$/, "")}=w128`, fetchFn);
  }
  store(key, icon);
  return icon;
}
