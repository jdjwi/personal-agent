import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../config.ts";
import { owners } from "../pending.ts";
import { audit } from "../vault.ts";

/**
 * 각자의 보드 로그인. 비밀번호 없음:
 *  - 운영자: 설치 직후 `npm run setup` 이 일회용 링크를 열어 줌.
 *  - 멤버: 봇에게 개인톡으로 "/보드" → 그 사람 전용 일회용 링크가 옴 (15분, 한 번만).
 * 링크를 열고 '보드 열기'를 누르면(POST) 7일짜리 세션 쿠키(HttpOnly, SameSite=Lax)가 생기고, 이후 /api/* 는 그 사람으로 동작.
 * 디스크에는 토큰 원문이 아니라 SHA-256 해시만 저장.
 */

/** 메신저를 아직 연결하지 않은 첫 설치 단계의 운영자 */
export const LOCAL_OWNER = "local-owner";

interface Grant {
  hash: string;
  userId: string;
  name: string;
  expiresAt: number;
  kind: "link" | "session";
}

const FILE = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "board-auth.dry.json" : "board-auth.json");
const LINK_TTL = 15 * 60_000;
const SESSION_TTL = 7 * 24 * 3600_000;

const sha = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

function load(): Grant[] {
  try {
    return (JSON.parse(fs.readFileSync(FILE(), "utf8")) as Grant[]).filter((g) => g.expiresAt > Date.now());
  } catch {
    return [];
  }
}
function save(list: Grant[]) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(list, null, 2), { mode: 0o600 });
}

/** 일회용 로그인 링크의 토큰 */
export function issueLink(userId: string, name: string): string {
  const t = crypto.randomBytes(24).toString("base64url");
  save([...load(), { hash: sha(t), userId, name, expiresAt: Date.now() + LINK_TTL, kind: "link" }]);
  audit({ op: "board_link", userId });
  return t;
}

/**
 * 링크가 아직 쓸 수 있는지만 본다 (폐기하지 않음).
 * GET /login 은 이것만 쓴다: 카톡 미리보기 봇이 링크를 먼저 열어도 토큰이 남아 있게.
 */
export function linkValid(linkToken: string): boolean {
  return load().some((x) => x.kind === "link" && x.hash === sha(linkToken));
}

/** 링크 토큰 → 세션 토큰 (링크는 바로 폐기). POST /login 에서만 부른다. */
export function exchange(linkToken: string): { session: string; userId: string; name: string } | null {
  const list = load();
  const g = list.find((x) => x.kind === "link" && x.hash === sha(linkToken));
  if (!g) return null;
  const session = crypto.randomBytes(32).toString("base64url");
  save([...list.filter((x) => x !== g), { hash: sha(session), userId: g.userId, name: g.name, expiresAt: Date.now() + SESSION_TTL, kind: "session" }]);
  audit({ op: "board_login", userId: g.userId });
  return { session, userId: g.userId, name: g.name };
}

export function sessionUser(session: string | undefined): { userId: string; name: string } | null {
  if (!session) return null;
  const g = load().find((x) => x.kind === "session" && x.hash === sha(session));
  return g ? { userId: g.userId, name: g.name } : null;
}

export function logout(session: string): void {
  save(load().filter((x) => x.hash !== sha(session)));
}

export function isOwner(userId: string): boolean {
  return userId === LOCAL_OWNER || owners().includes(userId);
}

export function cookieOf(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

/** 보드에 로그인한 사람들의 이름 (userId → 이름) */
export function boardNames(): Map<string, string> {
  return new Map(load().map((g) => [g.userId, g.name]));
}
