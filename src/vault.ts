import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.ts";

/**
 * Vault — 비밀값(API 키, 토큰, SSH 키 등) 보관소.
 *
 * 설계 원칙 (Infisical Agent Vault / IETF CB4A 의 "egress 주입" 패턴):
 *  - 모델은 비밀값을 절대 보지 못한다. 도구 입력에는 `{{vault:NAME}}` 자리표시자만 쓰고,
 *    실제 값은 요청이 나가는 순간 코드가 끼워 넣는다 (resolveFor).
 *  - 비밀마다 허용 호스트(hosts)를 둔다. 허용되지 않은 곳으로는 주입하지 않는다 (유출 방지).
 *  - 도구 결과가 모델로 돌아갈 때 비밀값이 섞여 있으면 [REDACTED:NAME] 으로 가린다 (scrub).
 *  - 저장은 AES-256-GCM 암호화 파일(data/vault.enc). 마스터 키는 macOS 키체인 또는 PA_VAULT_KEY 환경변수.
 *  - 모든 사용 기록(값 제외)은 data/vault-audit.jsonl.
 *  - 소유자(owner): 멤버가 넣은 개인 비밀(홈택스 아이디 등)은 그 사람이 요청한 작업에서만 쓰인다.
 *    소유자가 없는 비밀은 운영자 비밀(API 키 등)로, 운영자 승인 흐름이나 시스템 설정에서만 쓰인다.
 */

export interface Secret {
  name: string;
  value: string;
  /** 이 비밀을 보낼 수 있는 호스트 (예: api.github.com, *.example.com). 비어 있으면 로컬 전용(ssh 키 등) */
  hosts: string[];
  note?: string;
  /** 개인 비밀이면 소유자 userId. 없으면 운영자 비밀 */
  owner?: string;
  /** login: 아이디·비밀번호(·OTP) 묶음. value 는 JSON(LoginFields). hosts = 이 로그인을 쓸 사이트 */
  kind?: "secret" | "login";
  /** login 일 때: 이 로그인을 쓸 안드로이드 앱 패키지 (예: com.banapresso.app) */
  apps?: string[];
  createdAt: string;
  updatedAt: string;
}

const FILE = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "vault.dry.enc" : "vault.enc");
const AUDIT = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "vault-audit.dry.jsonl" : "vault-audit.jsonl");
const KEYCHAIN_SERVICE = "personal-agent-vault";
export const NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;

let cachedKey: Buffer | null = null;

/** 마스터 키: PA_VAULT_KEY(base64, 서버용) → macOS 키체인 → (없으면) 새로 만들어 키체인에 저장 */
function masterKey(): Buffer {
  if (cachedKey) return cachedKey;
  const env = process.env.PA_VAULT_KEY?.trim();
  if (env) {
    const k = Buffer.from(env, "base64");
    if (k.length !== 32) throw new Error("PA_VAULT_KEY 는 32바이트 base64 여야 함 (openssl rand -base64 32)");
    return (cachedKey = k);
  }
  if (process.env.DRY_RUN === "1") return (cachedKey = crypto.createHash("sha256").update("dry-run-vault").digest());
  if (process.platform !== "darwin") throw new Error("macOS 가 아니면 PA_VAULT_KEY 환경변수로 마스터 키를 주세요");
  const account = process.env.USER ?? "default";
  try {
    const b64 = execFileSync("security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return (cachedKey = Buffer.from(b64, "base64"));
  } catch {
    const k = crypto.randomBytes(32);
    execFileSync("security", ["add-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account, "-w", k.toString("base64"), "-U"], { stdio: "ignore" });
    return (cachedKey = k);
  }
}

function readAll(): Secret[] {
  let raw: Buffer;
  try {
    raw = fs.readFileSync(FILE());
  } catch {
    return [];
  }
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey(), iv);
  decipher.setAuthTag(tag);
  const json = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  return JSON.parse(json) as Secret[];
}

function writeAll(list: Secret[]): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", masterKey(), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(list), "utf8"), cipher.final()]);
  const tmp = `${FILE()}.tmp`;
  fs.writeFileSync(tmp, Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600 });
  fs.renameSync(tmp, FILE());
}

export function audit(event: Record<string, unknown>): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(AUDIT(), JSON.stringify({ ts: new Date().toISOString(), ...event }) + "\n", { mode: 0o600 });
  } catch {
    /* 감사 로그 실패가 본 작업을 막지 않게 */
  }
}

export function setSecret(name: string, value: string, hosts: string[] = [], note?: string, by = "cli", owner?: string): void {
  if (!NAME_RE.test(name)) throw new Error("비밀 이름은 대문자/숫자/_ (예: GITHUB_TOKEN)");
  if (!value) throw new Error("값이 비어 있음");
  const list = readAll();
  const now = new Date().toISOString();
  const prev = list.find((s) => s.name === name);
  if (prev?.owner && prev.owner !== owner) throw new Error(`${name} 은 다른 사람의 비밀이라 덮어쓸 수 없음`);
  const next: Secret = { name, value, hosts: hosts.map((h) => h.trim().toLowerCase()).filter(Boolean), note, owner, createdAt: prev?.createdAt ?? now, updatedAt: now };
  writeAll([...list.filter((s) => s.name !== name), next]);
  audit({ op: prev ? "update" : "create", name, hosts: next.hosts, by });
}

export function deleteSecret(name: string, by = "cli", requester?: string): boolean {
  const list = readAll();
  const s = list.find((x) => x.name === name);
  if (s?.owner && requester !== undefined && s.owner !== requester) throw new Error("다른 사람의 비밀은 지울 수 없음");
  const next = list.filter((s) => s.name !== name);
  if (next.length === list.length) return false;
  writeAll(next);
  audit({ op: "delete", name, by });
  return true;
}

/** 모델에게 보여줘도 되는 정보만 (값 없음) */
export function listSecrets(requester?: string): { name: string; hosts: string[]; note?: string; owner?: string; updatedAt: string }[] {
  return readAll()
    .filter((s) => !s.owner || requester === undefined || s.owner === requester)
    .map(({ name, hosts, note, owner, updatedAt }) => ({ name, hosts, note, owner, updatedAt }));
}

function checkOwner(s: Secret, requester: string | undefined, purpose: string): void {
  if (s.owner && s.owner !== requester) {
    audit({ op: "denied", name: s.name, requester, purpose });
    throw new Error(`${s.name} 은 다른 사람의 개인 비밀이라 쓸 수 없음`);
  }
}

/** 로그인 항목별 마지막 자동 입력 시각 (감사 기록 끝부분에서) */
export function lastLoginUses(): Map<string, string> {
  const m = new Map<string, string>();
  try {
    for (const line of fs.readFileSync(AUDIT(), "utf8").split("\n").slice(-5000)) {
      if (!line.includes('"login_fill"')) continue;
      const e = JSON.parse(line) as { ts: string; name: string };
      m.set(e.name, e.ts);
    }
  } catch {}
  return m;
}

/** 코드 내부 전용: 값 꺼내기 (모델로 절대 넘기지 말 것) */
export function getSecret(name: string, purpose: string, requester?: string): string {
  const s = readAll().find((x) => x.name === name);
  if (!s) throw new Error(`Vault 에 ${name} 이 없음`);
  if (requester !== undefined) checkOwner(s, requester, purpose);
  audit({ op: "use", name, purpose, requester });
  return s.value;
}

export function hasSecret(name: string): boolean {
  return readAll().some((s) => s.name === name);
}

export function hostAllowed(pattern: string, host: string): boolean {
  const p = pattern.toLowerCase();
  const h = host.toLowerCase();
  if (p.startsWith("*.")) return h.endsWith(p.slice(1)) || h === p.slice(2);
  return h === p;
}

const PLACEHOLDER = /\{\{vault:([A-Z][A-Z0-9_]{1,63})\}\}/g;

/** 문자열 안의 {{vault:NAME}} 을 host 로 보내도 되는 경우에만 실제 값으로 바꿈 */
export function resolveFor(text: string, host: string, purpose: string, requester?: string): string {
  const secrets = readAll();
  return text.replace(PLACEHOLDER, (_, name: string) => {
    const s = secrets.find((x) => x.name === name);
    if (!s) throw new Error(`Vault 에 ${name} 이 없음`);
    checkOwner(s, requester, purpose);
    if (!s.hosts.some((p) => hostAllowed(p, host))) {
      audit({ op: "blocked", name, host, purpose });
      throw new Error(`${name} 은 ${host} 로 보낼 수 없음 (허용: ${s.hosts.join(", ") || "없음"})`);
    }
    audit({ op: "inject", name, host, purpose });
    return s.value;
  });
}

export function placeholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1]);
}

/** 모델로 돌아가는 텍스트에서 비밀값을 가림 (응답에 키가 메아리쳐 돌아오는 경우 대비) */
export function scrub(text: string): string {
  let out = text;
  for (const s of readAll()) {
    if (s.kind === "login") {
      try {
        const f = JSON.parse(s.value) as LoginFields;
        for (const v of [f.password, f.totp]) if (v && v.length >= 4) out = out.split(v).join(`[REDACTED:${s.name}]`);
      } catch {}
      continue;
    }
    if (s.value.length >= 6) out = out.split(s.value).join(`[REDACTED:${s.name}]`);
  }
  return out;
}

// ───────── 로그인 항목 (사이트·앱별 아이디/비밀번호/OTP) ─────────
//  Pickle(credential-enclave)·1Password 의 "로그인 항목" 방식: 값은 AI 에게 절대 안 보이고,
//  지금 화면의 사이트(호스트) 또는 앱(패키지)이 그 항목에 등록된 곳일 때만 코드가 직접 입력한다.
//  OTP 는 시드를 내주지 않고 지금 시각의 6자리만 만든다.

export interface LoginFields {
  username: string;
  password: string;
  /** TOTP 시드 (base32). 있으면 6자리 코드를 자동으로 */
  totp?: string;
}

export interface LoginMeta {
  name: string;
  title?: string;
  sites: string[];
  apps: string[];
  /** 모델에게 보여줄 가린 아이디 (예: gu***@gmail.com) */
  usernameHint: string;
  hasTotp: boolean;
  owner?: string;
  updatedAt: string;
}

export function maskUsername(u: string): string {
  const [local, domain] = u.split("@");
  const head = local.slice(0, Math.min(2, Math.max(1, local.length - 2)));
  return `${head}***${domain ? `@${domain}` : ""}`;
}

export function setLogin(name: string, fields: LoginFields, sites: string[], apps: string[], note: string | undefined, by: string, owner?: string): void {
  if (!fields.username || !fields.password) throw new Error("아이디와 비밀번호를 넣어 주세요");
  if (fields.totp) {
    fields.totp = fields.totp.replace(/\s+/g, "").toUpperCase();
    if (!/^[A-Z2-7]+=*$/.test(fields.totp)) throw new Error("OTP 시드는 base32 (A-Z, 2-7) 여야 해요");
  }
  if (!sites.length && !apps.length) throw new Error("이 로그인을 쓸 사이트나 앱을 하나 이상 넣어 주세요");
  if (apps.some((a) => !/^[a-zA-Z][\w]*(\.[\w]+)+$/.test(a))) throw new Error("앱은 패키지 이름으로 (예: com.example.app)");
  setSecret(name, JSON.stringify(fields), sites, note, by, owner);
  const list = readAll();
  writeAll(list.map((s) => (s.name === name ? { ...s, kind: "login" as const, apps } : s)));
}

export function listLogins(requester?: string): LoginMeta[] {
  return readAll()
    .filter((s) => s.kind === "login" && (!s.owner || requester === undefined || s.owner === requester))
    .map((s) => {
      let f: Partial<LoginFields> = {};
      try {
        f = JSON.parse(s.value) as LoginFields;
      } catch {}
      return { name: s.name, ...(s.note ? { title: s.note } : {}), sites: s.hosts, apps: s.apps ?? [], usernameHint: maskUsername(f.username ?? ""), hasTotp: Boolean(f.totp), ...(s.owner ? { owner: s.owner } : {}), updatedAt: s.updatedAt };
    });
}

/** 지금 화면(사이트 호스트 또는 앱 패키지)에 맞는 로그인 항목들 */
export function loginsFor(requester: string, where: { host?: string; app?: string }): LoginMeta[] {
  return listLogins(requester).filter((l) => (l.owner ? l.owner === requester : true) && ((where.host && l.sites.some((p) => hostAllowed(p, where.host!))) || (where.app && l.apps.includes(where.app))));
}

/** RFC 6238 TOTP (SHA-1, 30초, 6자리) */
export function totpCode(seed: string, now = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of seed.replace(/=+$/, "")) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / 30)));
  const h = crypto.createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, "0");
}

/**
 * 코드 내부 전용: 로그인 항목의 한 칸을 꺼냄. 지금 화면이 그 항목의 사이트/앱이 아니면 거부.
 * 꺼낸 값은 입력 도구(브라우저·폰)로만 가고 모델에게는 절대 안 감.
 */
export function loginValue(name: string, field: "username" | "password" | "otp", where: { host?: string; app?: string }, purpose: string, requester: string): string {
  const s = readAll().find((x) => x.name === name && x.kind === "login");
  if (!s) throw new Error(`로그인 항목 ${name} 이 없어요`);
  checkOwner(s, requester, purpose);
  const okHost = where.host ? s.hosts.some((p) => hostAllowed(p, where.host!)) : false;
  const okApp = where.app ? (s.apps ?? []).includes(where.app) : false;
  if (!okHost && !okApp) {
    audit({ op: "blocked", name, host: where.host, app: where.app, purpose });
    throw new Error(`지금 화면(${where.host ?? where.app ?? "알 수 없음"})은 ${name} 에 등록된 사이트·앱이 아니라 입력하지 않았어요`);
  }
  const f = JSON.parse(s.value) as LoginFields;
  audit({ op: "login_fill", name, field, host: where.host, app: where.app, purpose, requester });
  if (field === "otp") {
    if (!f.totp) throw new Error(`${name} 에는 OTP 가 없어요`);
    return totpCode(f.totp);
  }
  return f[field];
}

/** .env 등에서 쓰는 값 참조: "vault:NAME" 이면 Vault 에서, 아니면 그대로 */
export function deref(value: string | undefined, purpose: string): string {
  const v = (value ?? "").trim();
  if (v.startsWith("vault:")) {
    try {
      return getSecret(v.slice(6), purpose);
    } catch {
      return "";
    }
  }
  return v;
}
