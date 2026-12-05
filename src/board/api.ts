import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import path from "node:path";
import { executeAction } from "../actions.ts";
import { respond, type ChatLine, type RawCard } from "../brain.ts";
import { check } from "../budget.ts";
import { appKeyOf, CATALOG, catalogEntry, type CatalogEntry } from "../catalog.ts";
import { attachOwnServer, createCloudComputer, forget as forgetComputer, getFor, listFor, ownServerCommand, providerViews, saveProviderToken } from "../cloud.ts";
import { DATA_DIR, ROOT } from "../config.ts";
import { addConnection, loadConnections, removeConnection, validateConnection, type McpConnection } from "../connections.ts";
import { appInfo, finish, flowTarget, forgetTokens, removeApp, saveApp, secretNames, start } from "../oauth.ts";
import { allPending, discard, take, type PendingAction } from "../pending.ts";
import { audit, deleteSecret, lastLoginUses, listLogins, listSecrets, NAME_RE, setLogin, setSecret } from "../vault.ts";
import { loadComputers } from "../computers.ts";
import { config } from "../config.ts";
import { records as usageRecords, setLimits } from "../budget.ts";
import { load as loadArchive } from "../archive.ts";
import { forget as forgetMemory, load as loadMemory, scopes as memoryScopes } from "../memory.ts";
import { allTasks, cancelTask } from "../tasks.ts";
import { loadSkills } from "../skills.ts";
import { access, setPublic, viaTunnel } from "./tunnel.ts";
import { asideAvailable, getJob, startAside } from "./aside.ts";
import { appIcon, siteIcon } from "./icons.ts";
import { LOGIN_CATALOG, loginPreset } from "../login-catalog.ts";
import { ownerOfToken, receiveSms, smsStatus, smsToken } from "../sms.ts";
import { deleteHealthData, healthStatus, healthToken, ingestHealth, ownerOfHealthToken } from "../health.ts";
import { validWorkHours, workHours } from "../expenses.ts";
import { attachReceipt, deleteExpense, extractReceipt, loadExpenses, loadExpenseSettings, looksLikePayment, monthOf, postSlack, recordPayment, saveExpenseSettings, setSlackWebhook, slackConnected, summarize, toCsv, updateExpense } from "../expenses.ts";
import { saveBoardFile } from "./files.ts";
import { signedShortcut } from "./shortcut.ts";
import { readBoardFile } from "./files.ts";
import { createPhone, loadPhones, phoneByName, phoneStatus, screenshot as phoneScreenshot, startPhone, stopPhone, type Phone } from "../phone.ts";
import { kakaoLogin, loadSettings, loggedIn as kakaoLoggedIn, loginState, messengerHooks } from "../messenger.ts";
import { boardNames, cookieOf, exchange, isOwner, linkValid, logout, sessionUser } from "./auth.ts";
import { saveClaudeKey, setupState } from "./setup.ts";
import { smtpStatus } from "../ops.ts";
import type { AsideTaskKind, MessengerState, OpsHealth, PhoneView, Catalog, CatalogService, ChatCard, ChatMessage, MemoryRoom, PendingView, SecretKind, SecretView, TaskView, UsageDay, UsageView } from "./types.ts";
import { log } from "../log.ts";

/**
 * 보드(웹) 라우트. 게이트웨이가 /, /assets/*, /login, /oauth/callback, /api/* 를 여기로 넘긴다.
 * 사람 구분은 세션 쿠키 → 모든 응답이 "그 사람의" 것 (각자의 보드).
 */

export interface BoardDeps {
  /** 카톡 방에 알림 (보드에서 승인한 결과를 원래 방에 알릴 때) */
  notify?: (chatId: string, text: string) => Promise<void>;
  /** OAuth 리다이렉트 등에 쓰는 보드 바깥 주소 */
  publicUrl: string;
  /** 테스트용 */
  fetchFn?: typeof fetch;
}

type Req = http.IncomingMessage;
type Res = http.ServerResponse;
interface Me {
  userId: string;
  name: string;
}

const WEB_DIST = () => path.join(ROOT, "web", "dist");
const SESSION_COOKIE = "pa_session";

function json(res: Res, code: number, body: unknown) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function body(req: Req, max = 64 * 1024): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  return chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
}

const str = (v: unknown, max = 500) => String(v ?? "").trim().slice(0, max);

// ───────── 화면용 변환 ─────────

function serviceView(e: CatalogEntry, me: string): CatalogService {
  const conns = loadConnections().filter((c) => c.catalogId === e.id && (c.owner === me || !c.owner));
  const c = conns.find((x) => x.owner === me) ?? conns[0];
  return {
    id: e.id, name: e.name, description: e.description, category: e.category, url: e.url, auth: e.auth,
    ...(e.tokenHelpUrl ? { tokenHelpUrl: e.tokenHelpUrl } : {}),
    ...(e.auth === "oauth-app" ? { appConfigured: Boolean(appInfo(appKeyOf(e))), ...(e.appSetupUrl ? { appSetupUrl: e.appSetupUrl } : {}) } : {}),
    ...(c?.needsReconnect ? { needsReconnect: true } : {}),
    connected: Boolean(c && !c.needsReconnect),
    ...(c?.account ? { account: c.account } : {}),
    ...(c ? { scope: c.owner ? ("me" as const) : ("team" as const) } : {}),
  };
}

function visible(p: PendingAction, me: string): boolean {
  return p.chatId === boardChat(me) || p.requestedBy === me || (p.approval === "owner" && isOwner(me));
}
function canApprove(p: PendingAction, me: string): boolean {
  if (p.approval === "owner") return isOwner(me);
  if (p.approval === "self") return p.requestedBy === me;
  return visible(p, me);
}
function pendingView(p: PendingAction, me: string): PendingView {
  return {
    id: p.id, kind: p.kind, summary: p.summary, risks: p.risks ?? [], approval: p.approval ?? "anyone",
    canApprove: canApprove(p, me), where: p.chatId === boardChat(me) ? "보드" : p.chatId.startsWith("board-") ? "다른 사람 보드" : "카카오톡",
    createdAt: p.createdAt,
  };
}

function toCards(raw: RawCard[], me: string): ChatCard[] {
  const out: ChatCard[] = [];
  for (const c of raw) {
    if (c.type === "connect") {
      const e = catalogEntry(c.serviceId);
      if (e) out.push({ type: "connect", service: serviceView(e, me) });
    } else if (c.type === "approval") {
      const p = allPending().find((x) => x.id === c.pendingId);
      if (p) out.push({ type: "approval", pending: pendingView(p, me) });
    } else out.push(c);
  }
  return out;
}

// ───────── 비밀값 목록 ─────────

const SYSTEM_SECRETS = new Set(["ANTHROPIC_API_KEY", "GATEWAY_TOKEN", "SMTP_PASS", "GCAL_TOKEN", "KAKAO_BOT_PASSWORD"]);
function secretKind(name: string): { kind: SecretKind; managed: boolean } {
  if (SYSTEM_SECRETS.has(name)) return { kind: "system", managed: true };
  if (/^MCP_.+_(TOKEN|OAUTH)$/.test(name)) return { kind: "connection", managed: true };
  if (/^OAUTH_APP_/.test(name)) return { kind: "app", managed: true };
  if (/^(HETZNER|DIGITALOCEAN)_TOKEN_/.test(name)) return { kind: "cloud", managed: false };
  if (/^SSH_/.test(name)) return { kind: "ssh", managed: loadComputers().some((c) => c.keySecret === name) };
  return { kind: "manual", managed: false };
}
function secretsFor(me: string, owner: boolean): SecretView[] {
  const loginNames = new Set(listLogins(me).map((l) => l.name));
  return listSecrets(me)
    .filter((s) => !loginNames.has(s.name))
    .filter((s) => s.owner === me || (owner && !s.owner))
    .map((s) => ({ name: s.name, hosts: s.hosts, ...(s.note ? { note: s.note } : {}), mine: s.owner === me, ...secretKind(s.name), updatedAt: s.updatedAt }))
    .sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name));
}

// ───────── 사용량 ─────────

const dayKey = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));

/** 아카이브에서 userId → 이름 */
function knownNames(): Map<string, string> {
  const m = new Map<string, string>();
  const dir = path.join(DATA_DIR, "archive");
  try {
    for (const f of fs.readdirSync(dir)) {
      for (const line of fs.readFileSync(path.join(dir, f), "utf8").split("\n").slice(-3000)) {
        try {
          const r = JSON.parse(line) as { authorId?: string; author?: string };
          if (r.authorId && r.author) m.set(r.authorId, r.author);
        } catch {}
      }
    }
  } catch {}
  return m;
}

/** 사람 이름 (아카이브의 닉네임, 없으면 보드 로그인 이름, 없으면 id) */
function displayName(userId: string): string {
  return knownNames().get(userId) ?? boardNames().get(userId) ?? userId;
}

function usageView(me: string, owner: boolean, now = Date.now()): UsageView {
  const recs = usageRecords();
  const today = dayKey(now);
  const month = today.slice(0, 7);
  const days30 = Array.from({ length: 30 }, (_, i) => dayKey(now - (29 - i) * 86400_000));
  const summarize = (rs: typeof recs) => {
    const byDay = new Map<string, UsageDay>(days30.map((d) => [d, { date: d, usd: 0, calls: 0 }]));
    let todayUsd = 0, monthUsd = 0, todayCalls = 0, monthCalls = 0;
    for (const r of rs) {
      const d = dayKey(new Date(r.ts).getTime());
      const slot = byDay.get(d);
      if (slot) (slot.usd += r.usd), slot.calls++;
      if (d === today) (todayUsd += r.usd), todayCalls++;
      if (d.startsWith(month)) (monthUsd += r.usd), monthCalls++;
    }
    return { todayUsd, monthUsd, todayCalls, monthCalls, days: [...byDay.values()] };
  };
  const view: UsageView = { me: summarize(recs.filter((r) => r.user === me)) };
  if (owner) {
    const names = knownNames();
    const inMonth = recs.filter((r) => dayKey(new Date(r.ts).getTime()).startsWith(month));
    const group = (key: (r: (typeof recs)[number]) => string) => {
      const m = new Map<string, { name: string; monthUsd: number; monthCalls: number }>();
      for (const r of inMonth) {
        const k = key(r);
        const g = m.get(k) ?? { name: k, monthUsd: 0, monthCalls: 0 };
        g.monthUsd += r.usd;
        g.monthCalls++;
        m.set(k, g);
      }
      return [...m.values()].sort((a, b) => b.monthUsd - a.monthUsd);
    };
    const place = (chat: string) =>
      chat === process.env.KAKAO_CHAT_ID ? "단톡방" : chat.startsWith("board-") ? "보드" : chat.startsWith("api-") ? "API" : chat.startsWith("digest") || chat.startsWith("dream") ? "자동 정리" : "개인톡";
    view.team = {
      ...summarize(recs),
      budget: { ...config.budget },
      byPerson: group((r) => names.get(r.user) ?? (r.user.startsWith("api:") ? r.user : r.user === "system" ? "자동 작업" : r.user)),
      byPlace: group((r) => place(r.chat)),
    };
  }
  return view;
}

// ───────── 방 (기억·예약 작업 화면에서 누가 어떤 방을 보나) ─────────

interface RoomInfo {
  id: string;
  name: string;
  kind: MemoryRoom["kind"];
  /** 이 사람이 볼 수 있나 / 고칠 수 있나 */
  visible: boolean;
  canEdit: boolean;
}

function roomInfo(id: string, me: string, owner: boolean, cache: Map<string, RoomInfo>): RoomInfo {
  const hit = cache.get(id);
  if (hit) return hit;
  let r: RoomInfo;
  if (id === boardChat(me)) r = { id, name: "내 보드", kind: "board", visible: true, canEdit: true };
  else if (id.startsWith("board-")) r = { id, name: "다른 사람 보드", kind: "board", visible: owner, canEdit: owner };
  else if (id === process.env.KAKAO_CHAT_ID) {
    const member = loadArchive(id).some((m) => m.authorId === me);
    r = { id, name: process.env.KAKAO_CHAT_TITLE ? `${process.env.KAKAO_CHAT_TITLE}` : "단톡방", kind: "group", visible: owner || member, canEdit: owner };
  } else {
    const msgs = loadArchive(id);
    const people = msgs.filter((m) => !(m as { bot?: boolean }).bot);
    const mine = people.some((m) => m.authorId === me);
    const who = people.find((m) => m.authorId)?.author;
    if (msgs.length) r = { id, name: mine ? "내 개인톡" : `${who ?? "누군가"}님 개인톡`, kind: "dm", visible: owner || mine, canEdit: owner || mine };
    else r = { id, name: id.startsWith("api-") ? `API (${id.slice(4)})` : id, kind: "other", visible: owner, canEdit: owner };
  }
  cache.set(id, r);
  return r;
}

const fmtRepeat = (x: string) => (["none", "daily", "weekdays", "weekly"].includes(x) ? x : "none") as TaskView["repeat"];

// ───────── 보드 채팅 기록 ─────────

export const boardChat = (userId: string) => `board-${crypto.createHash("sha256").update(userId).digest("hex").slice(0, 12)}`;
const chatFile = (userId: string) => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "board-chat.dry" : "board-chat", `${boardChat(userId)}.json`);
function readChat(userId: string): ChatMessage[] {
  try {
    return JSON.parse(fs.readFileSync(chatFile(userId), "utf8")) as ChatMessage[];
  } catch {
    return [];
  }
}
function appendChat(userId: string, ...m: ChatMessage[]) {
  fs.mkdirSync(path.dirname(chatFile(userId)), { recursive: true });
  fs.writeFileSync(chatFile(userId), JSON.stringify([...readChat(userId), ...m].slice(-100), null, 1), { mode: 0o600 });
}
const msg = (role: ChatMessage["role"], text: string, cards?: ChatCard[]): ChatMessage => ({
  id: crypto.randomBytes(6).toString("hex"), role, text, ...(cards?.length ? { cards } : {}), at: Date.now(),
});

// ───────── 연결 공통 ─────────

/** 토큰 방식: MCP initialize 를 그 토큰으로 한 번 보내 맞는지 확인 */
async function verifyToken(url: string, token: string, fetchFn: typeof fetch): Promise<boolean> {
  const r = await fetchFn(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "personal-agent", version: "0.5" } } }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  return Boolean(r && r.status < 400);
}

function saveTokenConnection(x: { name: string; url: string; token?: string; owner?: string; catalogId?: string; auth: "token" | "none"; by: string }) {
  const c: McpConnection = {
    name: x.name, url: x.url, scopes: ["*"], owner: x.owner, auth: x.auth, catalogId: x.catalogId,
    addedBy: x.by, addedAt: new Date().toISOString(),
  };
  if (x.token) {
    c.tokenSecret = secretNames(x.name, x.owner).token;
    setSecret(c.tokenSecret, x.token, [new URL(x.url).hostname], `${x.name} 토큰`, x.by, x.owner);
  }
  addConnection(c);
}

const callbackPage = (ok: boolean, id: string, error?: string) => `<!doctype html><html lang="ko"><meta charset="utf-8"><title>${ok ? "연결됐어요" : "연결 실패"}</title>
<body style="font-family:Geist,Pretendard,system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;color:#0a1217">
<p>${ok ? "연결됐어요. 이 창은 닫혀요." : `연결하지 못했어요: ${(error ?? "").replace(/[<>&]/g, "")}`}</p>
<script>
const m = ${JSON.stringify(ok ? { type: "pa:connected", id } : { type: "pa:connect-failed", id, error })};
try { new BroadcastChannel("pa").postMessage(m); } catch {}
try { window.opener && window.opener.postMessage(m, location.origin); } catch {}
${ok ? "setTimeout(() => window.close(), 600);" : ""}
</script></body></html>`;

// ───────── 정적 파일 ─────────

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".json": "application/json", ".ico": "image/x-icon", ".webp": "image/webp",
};

function serveStatic(pathname: string, res: Res): boolean {
  const root = WEB_DIST();
  const rel = pathname === "/" ? "/index.html" : decodeURIComponent(pathname);
  const file = path.normalize(path.join(root, rel));
  if (!file.startsWith(root + path.sep)) return false;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    if (pathname !== "/") return false;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<p>보드 화면이 아직 빌드되지 않았어요. <code>cd web && npm ci && npm run build</code></p>");
    return true;
  }
  res.writeHead(200, {
    "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
    "cache-control": rel.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
    ...(rel === "/index.html" ? { "x-frame-options": "DENY", "referrer-policy": "no-referrer" } : {}),
  });
  fs.createReadStream(file).pipe(res);
  return true;
}

// ───────── 로그인 시도 제한 (바깥에 열었을 때 대비) ─────────

const failures = new Map<string, number[]>();
function loginAllowed(ip: string): boolean {
  const now = Date.now();
  const recent = (failures.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
  failures.set(ip, recent);
  return recent.length < 10;
}
function loginFailed(ip: string) {
  failures.set(ip, [...(failures.get(ip) ?? []), Date.now()]);
}

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;

/**
 * 요청한 사람의 IP (로그인·문자 요청 제한용).
 * 보드는 127.0.0.1 에 열려 있고 바깥 요청은 같은 컴퓨터의 프록시(Tailscale Funnel, cloudflared)를 거쳐 들어온다.
 * 그래서 소켓 주소는 늘 127.0.0.1 → 그대로 쓰면 바깥 사람 전부가 한 사람으로 묶인다.
 *  - 소켓이 이 컴퓨터(프록시)일 때만 머리글을 믿는다. 다른 곳에서 바로 붙었으면 소켓 주소.
 *  - Tailscale Funnel: X-Forwarded-For 를 원래 IP 하나로 *덮어써서* 넘긴다 (ipn/ipnlocal/serve.go addProxyForwardedHeaders).
 *    대신 cf-connecting-ip 같은 다른 머리글은 손대지 않고 넘기므로, Funnel 요청(Tailscale-Funnel-Request, Tailscale 이 직접 붙임)에선 그걸 안 믿는다.
 *  - Cloudflare 임시 터널: cf-connecting-ip 를 Cloudflare 가 넣는다.
 *  - X-Forwarded-For 는 맨 오른쪽 값 = 가장 가까운 프록시가 붙인 값. 왼쪽 값은 바깥 사람이 마음대로 넣을 수 있다
 *    (Tailscale 은 값이 하나뿐이라 왼쪽·오른쪽이 같다).
 */
export function clientIp(req: Pick<Req, "headers" | "socket">): string {
  const peer = req.socket.remoteAddress ?? "";
  if (!LOOPBACK.test(peer)) return peer;
  const h = (name: string) => {
    const v = req.headers[name];
    return (Array.isArray(v) ? v.join(",") : (v ?? "")).trim();
  };
  const funnel = h("tailscale-funnel-request") !== "";
  const cf = h("cf-connecting-ip");
  if (cf && !funnel) return cf;
  const xff = h("x-forwarded-for").split(",").map((x) => x.trim()).filter(Boolean);
  return xff.at(-1) ?? peer;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** 아이폰에서 여는 건강 데이터 연결 안내 (토큰 주소 + /iphone) */
export function healthGuidePage(url: string): string {
  const li = (x: string) => `<li style="margin:0 0 6px">${x}</li>`;
  const link = `healthlink://connect?u=${encodeURIComponent(url)}`;
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>애플워치 건강 데이터 연결</title>
<body style="font-family:-apple-system,system-ui,sans-serif;max-width:520px;margin:0 auto;padding:28px 20px;color:#0a1217;line-height:1.55;word-break:keep-all">
<h2 style="margin:0 0 6px">애플워치 건강 데이터 연결</h2>
<p style="color:#0a121799;margin:0 0 22px">아이폰 '건강' 앱에 모이는 애플워치 기록(수면·심박·HRV·걸음·운동)을 에이전트에게 보내요. 에이전트는 이걸 보고 컨디션을 판단해요. 본인과의 대화에서만 꺼내 써요.</p>
<a href="${esc(link)}" style="display:block;text-align:center;background:#0a1217;color:#fff;text-decoration:none;padding:14px;border-radius:999px;font-weight:600">'건강 연결' 앱에 연결</a>
<p style="font-size:14px;color:#0a121799;margin:8px 0 0">누르면 앱이 열리고 주소가 자동으로 들어가요. 앱에서 '허용하고 시작'만 누르면 끝이에요. 그다음부터는 알아서 보내요.</p>
<p style="font-size:14px;color:#0a121799">앱이 아직 없으면 운영자에게 설치를 부탁하세요 (맥에서 한 번 설치).</p>
<p style="margin:22px 0 6px;font-size:14px;color:#0a121799">내 전용 주소 (앱에 직접 붙여넣을 때)</p>
<p style="background:#0a121708;padding:12px 14px;border-radius:12px;font-size:13px;word-break:break-all;user-select:all;margin:0 0 22px">${esc(url)}</p>
<details style="margin-top:8px"><summary style="cursor:pointer;font-weight:600">다른 방법: Health Auto Export 앱 (유료)</summary>
<ol style="padding-left:20px;margin:12px 0 0">
${li("App Store 에서 <b>Health Auto Export</b> 설치 → 건강 데이터 읽기 모두 허용 (자동 보내기는 유료)")}
${li("<b>Automations</b> → <b>+</b> → <b>REST API</b> → <b>URL</b> 에 위 주소")}
${li("<b>Data Type</b>: Health Metrics (걸음, 활동 에너지, 운동 시간, 심박수, 안정시 심박수, 심박 변이, 수면 분석, 혈중 산소, 호흡수, 손목 온도)")}
${li("<b>Export Format</b>: JSON, <b>Export Version</b>: 2, <b>Summarize Data</b> 켜고 묶는 단위 <b>Hours</b>")}
${li("<b>Date Range</b>: Since Last Sync, <b>Sync Frequency</b>: 1 Hours, <b>Batch Requests</b> 켜기")}
${li("운동 기록도 보내려면 Data Type 을 <b>Workouts</b> 로 하나 더")}
</ol></details>
<p style="font-size:13px;color:#0a121799;margin-top:22px">주의: 받은 기록은 에이전트가 도는 컴퓨터에 저장되고, 질문에 답할 때 AI(Anthropic)로 전달돼요. 보드에서 언제든 전부 지울 수 있어요. 의학적 진단이 아니에요.</p>
</body></html>`;
}

/** 로그인 링크 화면 (휴대폰용, 버튼 하나). 링크를 열기만 해서는 아무 일도 안 생긴다 — 카톡 미리보기 봇 대비. */
const loginPage = (body: string) => `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta property="og:title" content="보드 로그인"><meta property="og:description" content="링크를 열고 '보드 열기'를 누르면 내 보드가 열려요">
<title>보드 로그인</title>
<body style="font-family:-apple-system,Pretendard,system-ui,sans-serif;max-width:420px;margin:0 auto;padding:22vh 24px 40px;color:#0a1217;line-height:1.55;word-break:keep-all;text-align:center">
${body}
</body></html>`;

const loginButton = (t: string) =>
  loginPage(`<h2 style="margin:0 0 8px">보드 로그인</h2>
<p style="color:#0a121799;margin:0 0 28px">아래 버튼을 누르면 내 보드가 열려요. 링크는 한 번만 쓸 수 있어요.</p>
<form method="post" action="/login">
<input type="hidden" name="t" value="${esc(t)}">
<button type="submit" style="width:100%;border:0;background:#0a1217;color:#fff;padding:16px;border-radius:999px;font-size:17px;font-weight:600;cursor:pointer">보드 열기</button>
</form>`);

const LOGIN_EXPIRED = "<p>링크가 만료됐거나 이미 쓰였어요. 봇에게 개인톡으로 '/보드' 를 다시 보내 주세요.</p>";
const LOGIN_TOO_MANY = "<p>로그인 시도가 너무 많아요. 10분 뒤에 다시 해 주세요.</p>";
const LOGIN_HEADERS = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-frame-options": "DENY" };

/** POST /login 본문의 토큰 (폼 전송 또는 JSON) */
async function loginToken(req: Req): Promise<string> {
  let raw = "";
  for await (const c of req) {
    raw += (c as Buffer).toString("utf8");
    if (raw.length > 4096) return "";
  }
  if (String(req.headers["content-type"] ?? "").includes("application/json")) {
    try {
      return String((JSON.parse(raw) as { t?: unknown }).t ?? "");
    } catch {
      return "";
    }
  }
  return new URLSearchParams(raw).get("t") ?? "";
}

// ───────── 라우터 ─────────

/** 처리했으면 true */
export async function handleBoard(req: Req, res: Res, deps: BoardDeps): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const p = url.pathname;
  const fetchFn = deps.fetchFn ?? fetch;
  // OAuth 콜백 주소: 이 컴퓨터에서 열었으면 그 주소, 바깥(터널)에서 열었으면 보드 공개 주소
  const host = req.headers.host;
  const base = host && !viaTunnel(host) ? `http://${host}` : deps.publicUrl;
  const secureCookie = viaTunnel(host) || deps.publicUrl.startsWith("https://") ? "; Secure" : "";

  // 로그인 링크. GET 은 토큰을 쓰지 않고 "보드 열기" 버튼 화면만 (카톡이 미리보기를 만들려고 링크를 먼저 열어도 안전).
  // 버튼 → POST /login 에서 링크를 세션으로 바꾼다 (한 번만).
  if ((req.method === "GET" || req.method === "POST") && p === "/login") {
    const ip = clientIp(req);
    if (!loginAllowed(ip)) {
      res.writeHead(429, LOGIN_HEADERS);
      res.end(loginPage(LOGIN_TOO_MANY));
      return true;
    }
    if (req.method === "GET") {
      const t = url.searchParams.get("t") ?? "";
      if (!linkValid(t)) {
        loginFailed(ip);
        res.writeHead(400, LOGIN_HEADERS);
        res.end(loginPage(LOGIN_EXPIRED));
        return true;
      }
      res.writeHead(200, LOGIN_HEADERS);
      res.end(loginButton(t));
      return true;
    }
    // 다른 사이트가 내 브라우저로 자기 링크를 눌러 넣는 것 막기
    const origin = req.headers.origin;
    if (origin && origin !== "null" && (() => { try { return new URL(origin).host !== host; } catch { return true; } })()) {
      res.writeHead(403, LOGIN_HEADERS);
      res.end(loginPage("<p>다른 사이트에서 온 요청이에요.</p>"));
      return true;
    }
    const r = exchange(await loginToken(req));
    if (!r) {
      loginFailed(ip);
      res.writeHead(400, LOGIN_HEADERS);
      res.end(loginPage(LOGIN_EXPIRED));
      return true;
    }
    const setup = setupState(r.userId);
    const next = isOwner(r.userId) && setup.done < setup.total ? "/#/setup" : "/#/home";
    // 303: 폼 POST 뒤에 GET 으로 보드를 연다
    res.writeHead(303, {
      "set-cookie": `${SESSION_COOKIE}=${r.session}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}${secureCookie}`,
      location: next,
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    });
    res.end();
    return true;
  }

  if (req.method === "GET" && p === "/oauth/callback") {
    const state = url.searchParams.get("state") ?? "";
    const target = flowTarget(state);
    const id = target?.catalogId ?? target?.name ?? "";
    const err = url.searchParams.get("error");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "referrer-policy": "no-referrer" });
    if (err) return res.end(callbackPage(false, id, url.searchParams.get("error_description") ?? err)), true;
    try {
      const t = await finish(state, url.searchParams.get("code") ?? "", deps.fetchFn);
      res.end(callbackPage(true, t.catalogId ?? t.name));
    } catch (e) {
      res.end(callbackPage(false, id, (e as Error).message));
    }
    return true;
  }

  // 아이폰용 안내 페이지 (토큰 주소 + /iphone): 단축어 추가 버튼 + 자동화 만드는 순서
  if (req.method === "GET" && /^\/sms\/[\w-]{20,64}\/iphone$/.test(p)) {
    const token = p.split("/")[2];
    if (!ownerOfToken(token)) return json(res, 404, { error: "not found" }), true;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
    res.end(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>에이전트로 문자 전달</title>
<body style="font-family:-apple-system,system-ui,sans-serif;max-width:520px;margin:0 auto;padding:28px 20px;color:#0a1217;line-height:1.55;word-break:keep-all">
<h2 style="margin:0 0 6px">문자 자동 전달 (아이폰)</h2>
<p style="color:#0a121799;margin:0 0 22px">카드 승인·취소(금액 포함)와 인증번호 문자만 폰에서 골라 에이전트에게 넘겨요. 다른 문자는 '승인'이 들어 있어도 폰 밖으로 안 나가요. 받은 문자 원문은 저장하지 않아요.</p>
<a href="./shortcut" style="display:block;text-align:center;background:#0a1217;color:#fff;text-decoration:none;padding:14px;border-radius:999px;font-weight:600">① 단축어 추가</a>
<p style="font-size:14px;color:#0a121799">누르면 단축어 앱이 열려요. '단축어 추가'를 누르세요.</p>
<h3 style="margin:26px 0 8px">② 자동화 만들기</h3>
<ol style="padding-left:20px;margin:0">
<li>단축어 앱 → 아래 <b>자동화</b> → <b>+</b> → <b>메시지</b></li>
<li><b>메시지 내용</b>에 <b>승인</b> 입력 → <b>즉시 실행</b> 선택 → 다음</li>
<li><b>단축어 실행</b> → <b>에이전트로 문자 전달</b> 고르기 → 입력은 <b>메시지</b></li>
<li>완료. 인증문자도 받으려면 '인증'으로 하나 더</li>
</ol>
<h3 style="margin:26px 0 8px">③ 시험</h3>
<p style="margin:0 0 8px">아래 가짜 승인 문자를 길게 눌러 <b>복사</b>한 뒤, 단축어 앱에서 <b>에이전트로 문자 전달</b>을 눌러 실행하세요 (복사한 글이 넘어가요).</p>
<p style="background:#0a121708;padding:12px 14px;border-radius:12px;font-size:14px;user-select:all">신한카드(1234)승인 김*우 1,000원(일시불) 12/01 18:40 테스트가맹점 누적1,000원</p>
<p style="font-size:14px;color:#0a121799">보드 '법카 지출'에 바로 뜨면 성공이에요.</p>
</body></html>`);
    return true;
  }

  // 아이폰 단축어 파일 (토큰 주소 + /shortcut). 아이폰에서 열면 바로 추가됨
  if (req.method === "GET" && /^\/sms\/[\w-]{20,64}\/shortcut$/.test(p)) {
    const token = p.split("/")[2];
    if (!ownerOfToken(token)) return json(res, 404, { error: "not found" }), true;
    const acc = access();
    if (!acc.public) return json(res, 409, { error: "보드 바깥 열기가 꺼져 있어요" }), true;
    try {
      const file = await signedShortcut(`${acc.url}/sms/${token}`);
      res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent("에이전트로 문자 전달.shortcut")}` });
      return res.end(file), true;
    } catch (err) {
      return json(res, 500, { error: (err as Error).message }), true;
    }
  }

  // 인증문자 자동 전달: 단축어·문자 전달 앱이 부르는 곳 (로그인 없음, 주소 안의 토큰으로 사람 구분)
  if (req.method === "POST" && /^\/sms\/[\w-]{20,64}$/.test(p)) {
    const ip = clientIp(req);
    if (!loginAllowed(`sms:${ip}`)) return json(res, 429, { ok: false }), true;
    let text = "";
    try {
      const raw = Buffer.concat(await (async () => { const a: Buffer[] = []; for await (const c of req) a.push(c as Buffer); return a; })()).toString("utf8").slice(0, 4000);
      try {
        const j = JSON.parse(raw) as Record<string, unknown>;
        text = String(j.text ?? j.message ?? j.body ?? j.msg ?? "");
      } catch {
        text = raw;
      }
    } catch {}
    // 카드 승인 문자·알림이면 법카 지출로, 아니면 인증번호로
    if (looksLikePayment(text)) {
      const owner = ownerOfToken(p.slice(5));
      if (!owner) {
        loginFailed(`sms:${ip}`);
        return json(res, 404, { ok: false }), true;
      }
      const e = await recordPayment(owner, displayName(owner), text, deps.fetchFn);
      return json(res, 200, { ok: Boolean(e) }), true;
    }
    const r = receiveSms(p.slice(5), text);
    if (!r.ok && r.reason === "unknown") loginFailed(`sms:${ip}`);
    return json(res, r.ok ? 200 : r.reason === "unknown" ? 404 : 200, { ok: r.ok }), true;
  }

  // 애플워치 건강 데이터: 아이폰 앱(Health Auto Export)·단축어가 부르는 곳 (로그인 없음, 주소 안의 토큰으로 사람 구분)
  if (req.method === "GET" && /^\/health-data\/[\w-]{20,64}\/iphone$/.test(p)) {
    const token = p.split("/")[2];
    if (!ownerOfHealthToken(token)) return json(res, 404, { error: "not found" }), true;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
    res.end(healthGuidePage(`${access().url}/health-data/${token}`));
    return true;
  }
  if (req.method === "POST" && /^\/health-data\/[\w-]{20,64}$/.test(p)) {
    const ip = clientIp(req);
    if (!loginAllowed(`health:${ip}`)) return json(res, 429, { ok: false }), true;
    const owner = ownerOfHealthToken(p.split("/")[2]);
    if (!owner) {
      loginFailed(`health:${ip}`);
      return json(res, 404, { ok: false }), true;
    }
    // 처음 몇 달치를 한 번에 보내면 커서 넉넉히 (Health Auto Export 는 '요청 나누기'도 됨)
    const MAX = 40 * 1024 * 1024;
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX) return json(res, 413, { ok: false, error: "너무 커요. 앱에서 '요청 나누기(Batch Requests)'를 켜 주세요" }), true;
      chunks.push(c as Buffer);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return json(res, 400, { ok: false, error: "JSON 형식이 아니에요. 앱에서 내보내기 형식을 JSON 으로 골라 주세요" }), true;
    }
    const r = ingestHealth(owner, parsed);
    if (!r.ok) return json(res, 400, { ok: false, error: "알아볼 수 있는 건강 데이터가 없어요", ignored: r.ignored }), true;
    return json(res, 200, r), true;
  }

  if (!p.startsWith("/api/")) {
    if (req.method === "GET" && !p.startsWith("/v1/")) return serveStatic(p, res);
    return false;
  }

  // ── 여기부터 로그인 필요 ──
  // 다른 사이트에서 보내는 요청 막기 (쿠키 SameSite=Lax + Origin 확인)
  const origin = req.headers.origin;
  if (req.method !== "GET" && origin && new URL(origin).host !== req.headers.host) {
    json(res, 403, { error: "다른 사이트에서 온 요청이에요" });
    return true;
  }
  const session = cookieOf(req.headers.cookie, SESSION_COOKIE);
  const who = sessionUser(session);
  if (!who) {
    json(res, 401, { error: "로그인이 필요해요. 봇에게 개인톡으로 '/보드' 를 보내 링크를 받아 주세요." });
    return true;
  }
  const me: Me = who;
  const owner = isOwner(me.userId);
  const parts = p.split("/").filter(Boolean).slice(1); // ["setup", ...]
  const M = req.method ?? "GET";

  try {
    // 나
    if (M === "GET" && p === "/api/me") return json(res, 200, { userId: me.userId, name: me.name, isOwner: owner }), true;
    if (M === "POST" && p === "/api/logout") {
      if (session) logout(session);
      res.writeHead(200, { "set-cookie": `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`, "content-type": "application/json" });
      return res.end("{}"), true;
    }

    // 설치 직후 할 일
    if (M === "GET" && p === "/api/setup") return json(res, 200, setupState(me.userId)), true;
    if (M === "POST" && p === "/api/setup/claude-key") {
      if (!owner) return json(res, 403, { ok: false, error: "운영자만 할 수 있어요" }), true;
      return json(res, 200, await saveClaudeKey(str((await body(req)).key), me.userId, fetchFn)), true;
    }

    // 연결
    if (M === "GET" && p === "/api/catalog") {
      const custom = loadConnections()
        .filter((c) => !c.catalogId && (c.owner === me.userId || !c.owner))
        .map((c) => ({ name: c.name, url: c.url, scope: c.owner ? ("me" as const) : ("team" as const) }));
      const out: Catalog = { services: CATALOG.map((e) => serviceView(e, me.userId)), custom, redirectUri: `${base}/oauth/callback` };
      return json(res, 200, out), true;
    }
    if (M === "POST" && parts[0] === "connect" && parts[1]) {
      const e = catalogEntry(parts[1]);
      if (!e) return json(res, 404, { error: "모르는 서비스예요" }), true;
      const b = await body(req);
      const scope = b.scope === "team" && owner ? "team" : "me";
      const ownerId = scope === "me" ? me.userId : undefined;
      if (parts[2] === "token") {
        const token = str(b.token, 4000);
        if (!token) return json(res, 400, { error: "토큰을 넣어 주세요" }), true;
        if (!(await verifyToken(e.url, token, fetchFn))) return json(res, 200, { error: `${e.name}에서 이 토큰을 받아주지 않아요` }), true;
        saveTokenConnection({ name: e.id, url: e.url, token, owner: ownerId, catalogId: e.id, auth: "token", by: me.userId });
        return json(res, 200, { connected: true }), true;
      }
      if (e.auth === "none") {
        saveTokenConnection({ name: e.id, url: e.url, owner: ownerId, catalogId: e.id, auth: "none", by: me.userId });
        return json(res, 200, { connected: true }), true;
      }
      if (e.auth === "token") return json(res, 200, { error: "이 서비스는 토큰을 넣어야 해요" }), true;
      if (e.auth === "oauth-app" && !appInfo(appKeyOf(e))) return json(res, 200, { error: owner ? "먼저 앱 정보를 넣어 주세요" : "운영자가 이 서비스의 앱을 아직 등록하지 않았어요" }), true;
      const r = await start({ name: e.id, url: e.url, owner: ownerId, catalogId: e.id, ...(e.auth === "oauth-app" ? { appKey: appKeyOf(e) } : {}), ...(e.scope ? { scope: e.scope } : {}), by: me.userId }, `${base}/oauth/callback`, deps.fetchFn);
      return json(res, 200, r), true;
    }
    if (M === "POST" && p === "/api/connections/custom") {
      const b = await body(req);
      const name = str(b.name, 31).toLowerCase();
      const url0 = str(b.url, 300);
      const auth = b.auth === "oauth" || b.auth === "token" ? b.auth : "none";
      const scope = b.scope === "team" && owner ? "team" : "me";
      const err = validateConnection({ name, url: url0 });
      if (err) return json(res, 200, { error: err }), true;
      if (CATALOG.some((c) => c.id === name)) return json(res, 200, { error: "카탈로그에 있는 이름이에요. 목록에서 연결해 주세요" }), true;
      const ownerId = scope === "me" ? me.userId : undefined;
      if (auth === "oauth") return json(res, 200, await start({ name, url: url0, owner: ownerId, by: me.userId }, `${base}/oauth/callback`, deps.fetchFn)), true;
      const token = str(b.token, 4000);
      if (auth === "token" && !(await verifyToken(url0, token, fetchFn))) return json(res, 200, { error: "이 토큰으로 접속되지 않아요" }), true;
      saveTokenConnection({ name, url: url0, token: auth === "token" ? token : undefined, owner: ownerId, auth, by: me.userId });
      return json(res, 200, { connected: true }), true;
    }
    if (M === "DELETE" && parts[0] === "connections" && parts[1]) {
      const name = parts[1];
      const team = url.searchParams.get("scope") === "team";
      if (team && !owner) return json(res, 403, { error: "팀 연결은 운영자만 해제할 수 있어요" }), true;
      const ownerId = team ? undefined : me.userId;
      const ok = removeConnection(name, me.userId, ownerId);
      forgetTokens(name, ownerId, me.userId);
      return json(res, 200, { ok }), true;
    }

    // 앱 등록 (구글·슬랙 등, 운영자)
    if (parts[0] === "oauth-apps" && parts[1]) {
      const e = catalogEntry(parts[1]);
      if (!e || e.auth !== "oauth-app") return json(res, 404, { error: "앱 등록이 필요 없는 서비스예요" }), true;
      if (!owner) return json(res, 403, { error: "운영자만 할 수 있어요" }), true;
      if (M === "POST") {
        const b = await body(req);
        try {
          saveApp(appKeyOf(e), str(b.clientId, 200), str(b.clientSecret, 500) || undefined, me.userId);
          return json(res, 200, { ok: true }), true;
        } catch (err) {
          return json(res, 200, { error: (err as Error).message }), true;
        }
      }
      if (M === "DELETE") return removeApp(appKeyOf(e), me.userId), json(res, 200, { ok: true }), true;
    }

    // 보드로 받은 파일 (받은 사람만)
    if (M === "GET" && parts[0] === "files" && parts[1]) {
      const f = readBoardFile(parts[1], me.userId);
      if (!f) return json(res, 404, { error: "없어요" }), true;
      res.writeHead(200, { "content-type": f.mime, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" });
      res.end(f.data);
      return true;
    }

    // 각자의 폰
    if (parts[0] === "phones") {
      const view = async (ph: Phone): Promise<PhoneView> => ({
        name: ph.name, status: await phoneStatus(ph), mine: ph.owner === me.userId, port: ph.port, ...(ph.note ? { note: ph.note } : {}),
      });
      if (M === "GET" && parts.length === 1) {
        const list = loadPhones().filter((ph) => ph.owner === me.userId || owner);
        return json(res, 200, { phones: await Promise.all(list.map(view)) }), true;
      }
      if (M === "POST" && parts.length === 1) {
        try {
          return json(res, 200, { phone: await view(createPhone(me.userId, me.name)) }), true;
        } catch (err) {
          return json(res, 200, { error: (err as Error).message }), true;
        }
      }
      const ph = parts[1] ? phoneByName(parts[1]) : undefined;
      if (!ph) return json(res, 404, { error: "그런 폰이 없어요" }), true;
      if (ph.owner !== me.userId) return json(res, 403, { error: "다른 사람의 폰이에요" }), true;
      try {
        if (M === "POST" && parts[2] === "start") {
          await startPhone(ph, me.userId, { window: true });
          return json(res, 200, { phone: await view(ph) }), true;
        }
        if (M === "POST" && parts[2] === "stop") {
          await stopPhone(ph, me.userId);
          return json(res, 200, { phone: await view(ph) }), true;
        }
        if (M === "GET" && parts[2] === "screen") {
          if ((await phoneStatus(ph)) !== "on") return json(res, 409, { error: "폰이 꺼져 있어요" }), true;
          const shot = await phoneScreenshot(ph, me.userId, 720);
          res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store", "x-content-type-options": "nosniff" });
          res.end(shot.png);
          return true;
        }
      } catch (err) {
        return json(res, 200, { error: (err as Error).message }), true;
      }
    }

    // 메신저(카카오톡) 연결
    if (parts[0] === "messenger") {
      const state = async (): Promise<MessengerState> => {
        const h = messengerHooks();
        const settings = loadSettings();
        const current = h?.currentRoom() ?? settings.kakaoChatId ?? process.env.KAKAO_CHAT_ID ?? null;
        let rooms: MessengerState["rooms"] = [];
        if (h && owner) rooms = await h.listRooms().catch(() => []);
        const title = rooms.find((r) => r.id === current)?.title ?? settings.kakaoChatTitle ?? process.env.KAKAO_CHAT_TITLE;
        return {
          loggedIn: kakaoLoggedIn(),
          login: loginState(),
          room: current ? { id: current, ...(title ? { title } : {}) } : null,
          rooms,
          aside: owner && asideAvailable(),
        };
      };
      if (M === "GET" && parts.length === 1) return json(res, 200, await state()), true;
      if (!owner) return json(res, 403, { error: "운영자만 할 수 있어요" }), true;
      if (M === "POST" && parts[1] === "login") {
        const b = await body(req);
        const email = str(b.email, 200);
        if (!/^[^\s@]+@[^\s@]+$|^\+?\d{8,15}$/.test(email)) return json(res, 200, { ...(await state()), error: "카카오계정(이메일 또는 전화번호)을 넣어 주세요" }), true;
        if (loginState().step === "logging_in" || loginState().step === "passcode") return json(res, 200, await state()), true;
        void kakaoLogin(email, str(b.password, 200) || undefined, me.userId);
        await new Promise((r) => setTimeout(r, 300));
        return json(res, 200, await state()), true;
      }
      if (M === "POST" && parts[1] === "room") {
        const h = messengerHooks();
        if (!h) return json(res, 200, { ...(await state()), error: "메신저가 아직 시작되지 않았어요. 로그인 후 몇 초 기다려 주세요" }), true;
        const id = str((await body(req)).id, 40);
        const room = (await h.listRooms()).find((r) => r.id === id);
        if (!room) return json(res, 200, { ...(await state()), error: "봇이 그 방에 없어요" }), true;
        if (room.kind !== "group") return json(res, 200, { ...(await state()), error: "단톡방만 고를 수 있어요" }), true;
        await h.useRoom(room.id, room.title);
        audit({ op: "messenger_room", room: room.id, by: me.userId });
        return json(res, 200, await state()), true;
      }
    }

    // Aside (브라우저 에이전트)에게 맡기기
    if (parts[0] === "aside") {
      if (!owner) return json(res, 403, { error: "운영자만 할 수 있어요" }), true;
      if (M === "POST" && parts.length === 1) {
        const b = await body(req);
        try {
          return json(res, 200, startAside(String(b.task) as AsideTaskKind, me.userId, str(b.note, 300) || undefined)), true;
        } catch (err) {
          return json(res, 200, { error: (err as Error).message }), true;
        }
      }
      if (M === "GET" && parts[1]) {
        const j = getJob(parts[1]);
        return j ? json(res, 200, j) : json(res, 404, { error: "없어요" }), true;
      }
    }

    // 운영 상태 (보드 홈 경고)
    if (M === "GET" && p === "/api/health") {
      const smtp = owner ? smtpStatus() : null;
      const out: OpsHealth = smtp ? { smtp } : {};
      return json(res, 200, out), true;
    }

    // 보드를 바깥에서 열기
    if (M === "GET" && p === "/api/board") return json(res, 200, access()), true;
    if (M === "POST" && p === "/api/board/public") {
      if (!owner) return json(res, 403, { error: "운영자만 할 수 있어요" }), true;
      return json(res, 200, await setPublic(Boolean((await body(req)).on), me.userId)), true;
    }

    // 법카 지출
    if (p === "/api/expenses" || p === "/api/expenses.csv") {
      if (M !== "GET") return json(res, 405, {}), true;
      const month = /^\d{4}-\d{2}$/.test(url.searchParams.get("month") ?? "") ? url.searchParams.get("month")! : monthOf(new Date().toISOString());
      const list = loadExpenses().filter((e) => monthOf(e.at) === month && (owner || e.owner === me.userId)).sort((a, b) => b.at.localeCompare(a.at));
      if (p.endsWith(".csv")) {
        res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="expenses-${month}.csv"` });
        return res.end(toCsv([...list].reverse())), true;
      }
      return json(res, 200, { month, expenses: list, ...summarize(list) }), true;
    }
    if (parts[0] === "expenses" && parts[1] === "settings") {
      if (M === "POST") {
        if (!owner) return json(res, 403, { error: "운영자만 할 수 있어요" }), true;
        const b = await body(req);
        try {
          if (typeof b.slackWebhook === "string" && b.slackWebhook.trim()) setSlackWebhook(b.slackWebhook, me.userId);
          if (typeof b.dailySummary === "boolean") saveExpenseSettings({ ...loadExpenseSettings(), dailySummary: b.dailySummary });
          if (b.workHours !== undefined) saveExpenseSettings({ ...loadExpenseSettings(), workHours: validWorkHours(b.workHours) });
        } catch (err) {
          return json(res, 200, { error: (err as Error).message }), true;
        }
      }
      const acc = access();
      const reachable = acc.public && acc.url.startsWith("https://");
      return json(res, 200, { workHours: workHours(), slackConnected: slackConnected(), dailySummary: Boolean(loadExpenseSettings().dailySummary), forwardUrl: reachable ? `${acc.url}/sms/${smsToken(me.userId)}` : null, reachable }), true;
    }
    if (M === "POST" && p === "/api/expenses/test") {
      if (!owner) return json(res, 403, { error: "운영자만 할 수 있어요" }), true;
      const ok = await postSlack(`✅ 법카 지출 알림이 이 채널로 와요. (${me.name}님이 보드에서 시험)`, deps.fetchFn);
      return json(res, 200, ok ? { ok } : { error: "슬랙에 보내지 못했어요. 웹훅 주소를 확인해 주세요" }), true;
    }
    if (M === "POST" && p === "/api/expenses/receipt") {
      const b = await body(req, 12 * 1024 * 1024);
      const mime = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(String(b.mime)) ? (String(b.mime) as "image/jpeg") : "image/jpeg";
      const img = Buffer.from(String(b.image ?? ""), "base64");
      if (img.length < 1000) return json(res, 200, { error: "사진을 읽지 못했어요" }), true;
      const fields = await extractReceipt(img, mime).catch((err: Error) => (log("[receipt]", err.message), null));
      if (!fields) return json(res, 200, { error: "영수증으로 보이지 않거나 금액을 못 읽었어요" }), true;
      const fileId = saveBoardFile(me.userId, img, mime);
      return json(res, 200, await attachReceipt(me.userId, displayName(me.userId), fields, fileId, str(b.expenseId, 20) || undefined, deps.fetchFn)), true;
    }
    if (parts[0] === "expenses" && parts[1] && parts.length === 2) {
      if (M === "PATCH") {
        const b = await body(req);
        return json(res, 200, { ok: updateExpense(parts[1], me.userId, { ...(b.memo !== undefined ? { memo: str(b.memo, 200) } : {}), ...(b.category !== undefined ? { category: str(b.category, 20) } : {}) }) }), true;
      }
      if (M === "DELETE") return json(res, 200, { ok: deleteExpense(parts[1], me.userId) }), true;
    }

    // 사용량
    if (M === "GET" && p === "/api/usage") return json(res, 200, usageView(me.userId, owner)), true;
    if (M === "POST" && p === "/api/usage/budget") {
      if (!owner) return json(res, 403, { error: "운영자만 할 수 있어요" }), true;
      const b = await body(req);
      try {
        const budget = setLimits({ dailyUsd: Number(b.dailyUsd), monthlyUsd: Number(b.monthlyUsd), dailyCalls: Number(b.dailyCalls), userHourlyCalls: Number(b.userHourlyCalls) });
        audit({ op: "budget_update", by: me.userId, ...budget });
        return json(res, 200, { ok: true, budget }), true;
      } catch (err) {
        return json(res, 200, { error: (err as Error).message }), true;
      }
    }

    // 기억
    if (M === "GET" && p === "/api/memory") {
      const cache = new Map<string, RoomInfo>();
      const ids = new Set([...memoryScopes(), boardChat(me.userId)]);
      const rooms: MemoryRoom[] = [...ids]
        .map((id) => roomInfo(id, me.userId, owner, cache))
        .filter((r) => r.visible)
        .map((r) => ({
          id: r.id, name: r.name, kind: r.kind, canEdit: r.canEdit,
          entries: Object.entries(loadMemory(r.id)).map(([key, v]) => ({
            key, value: v.value, category: v.category, ...(v.about ? { about: v.about } : {}), updatedAt: v.updated_at,
            ...(v.expires_at ? { expiresAt: v.expires_at } : {}), ...(v.source ? { source: v.source } : {}),
          })),
        }))
        .sort((a, b) => ["group", "board", "dm", "other"].indexOf(a.kind) - ["group", "board", "dm", "other"].indexOf(b.kind) || b.entries.length - a.entries.length);
      return json(res, 200, { rooms }), true;
    }
    if (M === "DELETE" && parts[0] === "memory" && parts[1] && parts[2]) {
      const r = roomInfo(parts[1], me.userId, owner, new Map());
      if (!r.canEdit) return json(res, 403, { error: "이 방 기억은 지울 수 없어요" }), true;
      const ok = forgetMemory(r.id, decodeURIComponent(parts.slice(2).join("/")));
      audit({ op: "memory_forget_board", room: r.id, by: me.userId });
      return json(res, 200, { ok }), true;
    }

    // 예약 작업
    if (M === "GET" && p === "/api/tasks") {
      const cache = new Map<string, RoomInfo>();
      const tasks: TaskView[] = allTasks()
        .map((t) => ({ t, r: roomInfo(t.chatId, me.userId, owner, cache) }))
        .filter(({ r }) => r.visible)
        .map(({ t, r }) => ({
          id: t.id, roomId: r.id, roomName: r.name, kind: t.kind, text: t.text, next: t.next, repeat: fmtRepeat(t.repeat),
          mine: t.createdBy === me.userId, canCancel: owner || t.createdBy === me.userId || r.canEdit,
        }))
        .sort((a, b) => a.next.localeCompare(b.next));
      return json(res, 200, { tasks }), true;
    }
    if (M === "DELETE" && parts[0] === "tasks" && parts[1]) {
      const t = allTasks().find((x) => x.id === parts[1]);
      if (!t) return json(res, 404, { error: "없어요" }), true;
      const r = roomInfo(t.chatId, me.userId, owner, new Map());
      if (!(owner || t.createdBy === me.userId || r.canEdit)) return json(res, 403, { error: "이 작업은 취소할 수 없어요" }), true;
      return json(res, 200, { ok: cancelTask(t.chatId, t.id) }), true;
    }

    // 스킬
    if (M === "GET" && p === "/api/skills") return json(res, 200, { skills: loadSkills().map(({ name, description, source, body }) => ({ name, description, source, body })) }), true;

    // 컴퓨터
    if (M === "GET" && p === "/api/computers") return json(res, 200, { computers: listFor(me.userId), providers: await providerViews(me.userId) }), true;
    if (M === "POST" && parts[0] === "providers" && parts[2] === "token") {
      const id = parts[1] as "hetzner" | "digitalocean";
      try {
        await saveProviderToken(id, me.userId, str((await body(req)).token, 400));
        return json(res, 200, { ok: true }), true;
      } catch (err) {
        return json(res, 200, { error: (err as Error).message }), true;
      }
    }
    if (M === "POST" && p === "/api/computers") {
      const b = await body(req);
      const provider = b.provider === "digitalocean" ? "digitalocean" : "hetzner";
      try {
        const computer = await createCloudComputer({ provider, region: str(b.region, 40), plan: str(b.plan, 40), owner: me.userId, displayName: me.name });
        return json(res, 200, { computer }), true;
      } catch (err) {
        return json(res, 200, { error: (err as Error).message }), true;
      }
    }
    if (M === "POST" && p === "/api/computers/own/command") return json(res, 200, await ownServerCommand(me.userId, me.name)), true;
    if (M === "POST" && p === "/api/computers/own") {
      const b = await body(req);
      try {
        const computer = await attachOwnServer(me.userId, str(b.host, 100), str(b.user, 32) || "agent", Number(b.port ?? 22) || 22);
        return json(res, 200, { computer }), true;
      } catch (err) {
        return json(res, 200, { error: (err as Error).message }), true;
      }
    }
    if (parts[0] === "computers" && parts[1] && parts.length === 2) {
      if (M === "GET") {
        const c = getFor(parts[1], me.userId);
        return c ? json(res, 200, { computer: c }) : json(res, 404, { error: "없어요" }), true;
      }
      if (M === "DELETE") return json(res, 200, { ok: forgetComputer(parts[1], me.userId) }), true;
    }

    // 로그인 항목 아이콘 (실제 사이트 파비콘 / Play 스토어 앱 아이콘)
    if (M === "GET" && parts[0] === "icon" && (parts[1] === "site" || parts[1] === "app") && parts[2]) {
      const icon = parts[1] === "site" ? await siteIcon(decodeURIComponent(parts[2]), deps.fetchFn) : await appIcon(decodeURIComponent(parts[2]), deps.fetchFn);
      if (!icon) return json(res, 404, { error: "아이콘 없음" }), true;
      res.writeHead(200, { "content-type": icon.type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" });
      res.end(icon.data);
      return true;
    }

    // 인증문자 자동 전달 설정
    if (parts[0] === "sms" && (M === "GET" || (M === "POST" && parts[1] === "rotate"))) {
      const token = smsToken(me.userId, M === "POST");
      const acc = access();
      const reachable = acc.public && acc.url.startsWith("https://");
      return json(res, 200, { url: reachable ? `${acc.url}/sms/${token}` : null, reachable, ...smsStatus(me.userId) }), true;
    }

    // 애플워치 건강 데이터 (내 것만)
    if (parts[0] === "wellness") {
      if (M === "DELETE" && parts.length === 1) {
        deleteHealthData(me.userId);
        return json(res, 200, { ok: true }), true;
      }
      if (M === "GET" || (M === "POST" && parts[1] === "rotate")) {
        const token = healthToken(me.userId, M === "POST");
        const acc = access();
        const reachable = acc.public && acc.url.startsWith("https://");
        const url = reachable ? `${acc.url}/health-data/${token}` : null;
        return json(res, 200, { url, guideUrl: url ? `${url}/iphone` : null, appLink: url ? `healthlink://connect?u=${encodeURIComponent(url)}` : null, reachable, ...healthStatus(me.userId) }), true;
      }
    }

    // 로그인 카탈로그 (서비스 이름·사이트·앱을 미리 넣어 둔 목록)
    if (M === "GET" && p === "/api/login-catalog") {
      const mine = listLogins(me.userId).filter((l) => l.owner === me.userId || (owner && !l.owner));
      const services = LOGIN_CATALOG.map((x) => ({
        ...x,
        saved: mine.some((l) => x.apps.some((a) => l.apps.includes(a)) || x.sites.some((h) => l.sites.includes(h))),
      }));
      return json(res, 200, { services }), true;
    }

    // 로그인 항목 (사이트·앱별 아이디/비밀번호/OTP)
    if (parts[0] === "logins") {
      if (M === "GET" && parts.length === 1) {
        const used = lastLoginUses();
        const logins = listLogins(me.userId)
          .filter((l) => l.owner === me.userId || (owner && !l.owner))
          .map((l) => ({ name: l.name, ...(l.title ? { title: l.title } : {}), sites: l.sites, apps: l.apps, usernameHint: l.usernameHint, hasTotp: l.hasTotp, mine: l.owner === me.userId, updatedAt: l.updatedAt, ...(used.get(l.name) ? { lastUsedAt: used.get(l.name) } : {}) }));
        return json(res, 200, { logins }), true;
      }
      if (M === "POST" && parts.length === 1) {
        const b = await body(req);
        const preset = b.service ? loginPreset(str(b.service, 40)) : undefined;
        const title = str(b.title, 40) || preset?.name || "";
        if (!title) return json(res, 200, { error: "이름(예: 바나프레소)을 넣어 주세요" }), true;
        const list = (v: unknown) => (Array.isArray(v) ? v : String(v ?? "").split(/[,\s]+/)).map((x) => str(x, 120).toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter(Boolean).slice(0, 8);
        const sites = [...new Set([...(preset?.sites ?? []), ...list(b.sites)])].slice(0, 8);
        const apps = [...new Set([...(preset?.apps ?? []), ...(Array.isArray(b.apps) ? b.apps : String(b.apps ?? "").split(/[,\s]+/)).map((x) => str(x, 120)).filter(Boolean)])].slice(0, 8);
        const team = b.team === true && owner;
        const slug = title.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").toUpperCase().slice(0, 24);
        const tag = crypto.createHash("sha256").update(`${team ? "team" : me.userId}:${title}`).digest("hex").slice(0, 6).toUpperCase();
        const name = `LOGIN_${slug ? `${slug}_` : ""}${tag}`;
        try {
          setLogin(name, { username: str(b.username, 200), password: str(b.password, 500), ...(str(b.totp, 200) ? { totp: str(b.totp, 200) } : {}) }, sites, apps, title, me.userId, team ? undefined : me.userId);
          return json(res, 200, { ok: true, name }), true;
        } catch (err) {
          return json(res, 200, { error: (err as Error).message }), true;
        }
      }
      if (M === "DELETE" && parts[1]) {
        const l = listLogins(me.userId).find((x) => x.name === parts[1] && (x.owner === me.userId || (owner && !x.owner)));
        if (!l) return json(res, 404, { error: "없어요" }), true;
        deleteSecret(l.name, me.userId, l.owner);
        return json(res, 200, { ok: true }), true;
      }
    }

    // 비밀값 (값은 여기서 바로 Vault 로. 대화·모델을 거치지 않음)
    if (M === "GET" && p === "/api/secrets") return json(res, 200, { secrets: secretsFor(me.userId, owner) }), true;
    if (M === "DELETE" && parts[0] === "secrets" && parts[1]) {
      const v = secretsFor(me.userId, owner).find((x) => x.name === parts[1]);
      if (!v) return json(res, 404, { error: "없어요" }), true;
      if (v.managed) return json(res, 200, { error: "연결·컴퓨터 화면에서 해제해 주세요" }), true;
      deleteSecret(v.name, me.userId, v.mine ? me.userId : undefined);
      return json(res, 200, { ok: true }), true;
    }
    if (M === "POST" && p === "/api/secrets") {
      const b = await body(req);
      const name = str(b.name, 64).toUpperCase();
      if (!NAME_RE.test(name)) return json(res, 200, { error: "이름은 영문 대문자/숫자/_" }), true;
      const hosts = Array.isArray(b.hosts) ? (b.hosts as unknown[]).map((h) => str(h, 100)).filter(Boolean).slice(0, 5) : [];
      try {
        setSecret(name, str(b.value, 8000), hosts, "보드에서 입력", me.userId, me.userId);
        return json(res, 200, { ok: true }), true;
      } catch (err) {
        return json(res, 200, { error: (err as Error).message }), true;
      }
    }

    // 승인함
    if (M === "GET" && p === "/api/pending") {
      const items = allPending().filter((x) => visible(x, me.userId)).sort((a, b) => b.createdAt - a.createdAt).map((x) => pendingView(x, me.userId));
      return json(res, 200, { items }), true;
    }
    if (M === "POST" && parts[0] === "pending" && parts[1] && (parts[2] === "approve" || parts[2] === "reject")) {
      const pa = allPending().find((x) => x.id === parts[1] && visible(x, me.userId));
      if (!pa) return json(res, 404, { error: "초안이 없어요 (만료됐거나 이미 처리됨)" }), true;
      if (parts[2] === "reject") {
        discard(pa.chatId, pa.id);
        audit({ op: "board_reject", id: pa.id, by: me.userId });
        return json(res, 200, { ok: true }), true;
      }
      let taken: PendingAction;
      try {
        taken = take(pa.chatId, `board:${crypto.randomUUID()}`, pa.id, me.userId);
      } catch (err) {
        return json(res, 200, { error: (err as Error).message }), true;
      }
      const result = await executeAction(taken, taken.chatId, me.userId);
      audit({ op: "board_approve", id: pa.id, kind: pa.kind, by: me.userId });
      if (taken.chatId === boardChat(me.userId)) appendChat(me.userId, msg("agent", `승인됨 · ${taken.summary}\n${result}`));
      else if (!taken.chatId.startsWith("board-")) await deps.notify?.(taken.chatId, `✅ ${me.name}님이 보드에서 승인했어요: ${taken.summary}\n${result}`).catch(() => {});
      return json(res, 200, { result }), true;
    }

    // 보드 채팅
    if (M === "GET" && p === "/api/chat") return json(res, 200, { messages: readChat(me.userId).slice(-50) }), true;
    if (M === "POST" && p === "/api/chat") {
      const text = str((await body(req)).message, 8000);
      if (!text) return json(res, 400, { error: "메시지를 써 주세요" }), true;
      const g = check(me.userId);
      if (!g.ok) return json(res, 429, { error: g.message }), true;
      const history = readChat(me.userId).slice(-20);
      const user = msg("user", text);
      appendChat(me.userId, user);
      const log: ChatLine[] = [...history, user].map((m) => ({ author: m.role === "user" ? me.name : "agent", text: m.text, sentAt: Math.floor(m.at / 1000), isBot: m.role === "agent" }));
      const r = await respond({ log, caller: me.name, callText: text, where: "dm", chatId: boardChat(me.userId), userId: me.userId, surface: "board" });
      const reply = msg("agent", r.text || "(답이 비었어요)", toCards(r.cards, me.userId));
      appendChat(me.userId, reply);
      return json(res, 200, { message: reply }), true;
    }

    json(res, 404, { error: "not found" });
    return true;
  } catch (err) {
    log("[board]", (err as Error).message);
    json(res, 500, { error: (err as Error).message });
    return true;
  }
}
