import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.ts";
import { log } from "./log.ts";
import { audit, getSecret, hostAllowed, listSecrets, placeholders, resolveFor, scrub } from "./vault.ts";

/**
 * 외부 연결 (사람들이 쓰는 인프라에 붙기).
 *  1) MCP 서버: GitHub, Linear, Notion, Cloudflare, 사내 MCP 등 원격 MCP 서버를 등록하면
 *     Claude API 의 MCP 커넥터로 그 도구들을 바로 쓸 수 있다. 토큰은 Vault 에서 꺼내 API 요청에만 실림.
 *  2) HTTP 요청: 아무 REST API 나 호출. 헤더/본문에 {{vault:NAME}} 자리표시자를 쓰면 허용 호스트일 때만 실제 값으로 바뀜.
 * 연결은 방(scope) 단위로 켠다. 기본은 추가한 방에서만 — 다른 방으로 권한이 새지 않게.
 */

export interface McpConnection {
  name: string;
  url: string;
  /** Vault 비밀 이름 (Bearer 토큰). 없으면 인증 없이 */
  tokenSecret?: string;
  /** 이 연결을 쓸 수 있는 방 (chatId 목록, "*" = 전체) */
  scopes: string[];
  /** 개인 연결이면 주인 userId — 주인의 개인톡·보드 대화에서만 쓰임 (단톡방에 개인 데이터가 새지 않게) */
  owner?: string;
  /** 연결 방식. oauth 면 토큰 갱신을 oauth.ts 가 맡음 */
  auth?: "oauth" | "token" | "none";
  /** 카탈로그 서비스 id (직접 추가한 연결이면 없음) */
  catalogId?: string;
  /** 미리 등록한 OAuth 앱 묶음 (구글 등) */
  appKey?: string;
  /** 연결된 계정 표시용 */
  account?: string;
  /** OAuth 갱신이 실패해 다시 연결해야 함 */
  needsReconnect?: boolean;
  addedBy: string;
  addedAt: string;
}

const FILE = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "connections.dry.json" : "connections.json");

export function loadConnections(): McpConnection[] {
  try {
    return JSON.parse(fs.readFileSync(FILE(), "utf8")) as McpConnection[];
  } catch {
    return [];
  }
}
function save(list: McpConnection[]) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(list, null, 2));
}

export function validateConnection(c: Pick<McpConnection, "name" | "url" | "tokenSecret">): string | null {
  if (!/^[a-z][a-z0-9_-]{1,30}$/.test(c.name)) return "이름은 영문 소문자/숫자/-/_ (예: github)";
  let u: URL;
  try {
    u = new URL(c.url);
  } catch {
    return "URL 형식이 잘못됨";
  }
  if (u.protocol !== "https:") return "MCP 서버는 https 만 허용";
  if (c.tokenSecret) {
    const s = listSecrets().find((x) => x.name === c.tokenSecret);
    if (!s) return `Vault 에 ${c.tokenSecret} 이 없음. 먼저 Vault 에 넣어야 함`;
    if (!s.hosts.some((p) => hostAllowed(p, u.hostname))) return `${c.tokenSecret} 의 허용 호스트에 ${u.hostname} 이 없음`;
  }
  return null;
}

const sameSlot = (a: Pick<McpConnection, "name" | "owner">, b: Pick<McpConnection, "name" | "owner">) => a.name === b.name && (a.owner ?? "") === (b.owner ?? "");

export function addConnection(c: McpConnection): void {
  const err = validateConnection(c);
  if (err) throw new Error(err);
  save([...loadConnections().filter((x) => !sameSlot(x, c)), c]);
  audit({ op: "connection_add", name: c.name, url: c.url, scopes: c.scopes, by: c.addedBy });
}

export function updateConnection(name: string, owner: string | undefined, patch: Partial<McpConnection>): void {
  save(loadConnections().map((x) => (sameSlot(x, { name, owner }) ? { ...x, ...patch } : x)));
}

/** owner 를 주면 그 사람의 개인 연결만, 안 주면 팀 연결만 지움 */
export function removeConnection(name: string, by: string, owner?: string): boolean {
  const list = loadConnections();
  const next = list.filter((x) => !sameSlot(x, { name, owner }));
  if (next.length === list.length) return false;
  save(next);
  audit({ op: "connection_remove", name, by });
  return true;
}

/**
 * 이 대화에서 쓸 수 있는 연결. 팀 연결은 scope 로, 개인 연결은 주인이 자기 1:1 대화(개인톡·보드)에서 부를 때만.
 * 같은 이름이면 개인 연결이 팀 연결보다 우선.
 */
export function connectionsFor(chatId: string, userId?: string, where: "dm" | "group" = "group"): McpConnection[] {
  const all = loadConnections().filter((c) => !c.needsReconnect);
  const mine = all.filter((c) => c.owner && c.owner === userId && where === "dm");
  const team = all.filter((c) => !c.owner && (c.scopes.includes("*") || c.scopes.includes(chatId)) && !mine.some((m) => m.name === c.name));
  return [...mine, ...team];
}

/** Claude API 요청에 붙일 MCP 서버 정의 (토큰은 여기서만 꺼냄 — 모델 컨텍스트에는 안 들어감) */
export function mcpParams(chatId: string, userId?: string, where: "dm" | "group" = "group"): {
  servers: { type: "url"; name: string; url: string; authorization_token?: string }[];
  toolsets: { type: "mcp_toolset"; mcp_server_name: string; default_config: { defer_loading: boolean } }[];
} {
  const servers: { type: "url"; name: string; url: string; authorization_token?: string }[] = [];
  for (const c of connectionsFor(chatId, userId, where)) {
    try {
      const token = c.tokenSecret ? getSecret(c.tokenSecret, `mcp:${c.name}`, c.owner) : undefined;
      servers.push({ type: "url", name: c.name, url: c.url, ...(token ? { authorization_token: token } : {}) });
    } catch (err) {
      log(`[mcp] ${c.name} 건너뜀: ${(err as Error).message}`);
    }
  }
  // 도구 설명 전체를 매 대화에 싣지 않음: 도구 검색(tool_search)으로 필요한 것만 불러옴
  return { servers, toolsets: servers.map((s) => ({ type: "mcp_toolset" as const, mcp_server_name: s.name, default_config: { defer_loading: true } })) };
}

// ───────────────────────── HTTP 요청 ─────────────────────────

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1\]?|0\.0\.0\.0)/i;

export interface HttpInput {
  method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

/** 읽기(GET/HEAD) 이외, 비밀값 사용, 내부망 주소는 리스크로 표시 */
export function httpRisks(x: HttpInput): string[] {
  const risks: string[] = [];
  const host = new URL(x.url).hostname;
  if (!["GET", "HEAD"].includes(x.method)) risks.push(`${x.method} 요청은 외부 서비스의 데이터를 바꿀 수 있음 (되돌리기 어려울 수 있음)`);
  const used = placeholders(JSON.stringify(x));
  if (used.length) risks.push(`비밀값 ${used.join(", ")} 을 ${host} 로 보냄`);
  if (PRIVATE_HOST.test(host)) risks.push(`내부망/로컬 주소(${host})로 요청함`);
  return risks;
}

export async function httpRequest(x: HttpInput, purpose: string, requester?: string): Promise<string> {
  const u = new URL(x.url);
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("http/https 만 가능");
  if (placeholders(x.url).length) throw new Error("URL 에는 비밀값을 넣을 수 없음 (헤더나 본문에)");
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(x.headers ?? {})) headers[k] = resolveFor(v, u.hostname, purpose, requester);
  const body = x.body ? resolveFor(x.body, u.hostname, purpose, requester) : undefined;
  if (process.env.DRY_RUN === "1") return `[DRY_RUN] ${x.method} ${x.url}`;
  const res = await fetch(x.url, { method: x.method, headers, body, redirect: "manual", signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  audit({ op: "http", method: x.method, host: u.hostname, status: res.status, purpose });
  return scrub(`HTTP ${res.status}\n${text.slice(0, 8000)}${text.length > 8000 ? "\n…(잘림)" : ""}`);
}
