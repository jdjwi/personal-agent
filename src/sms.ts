import crypto from "node:crypto";
import { audit, getSecret, hasSecret, listSecrets, setSecret } from "./vault.ts";

/**
 * 인증문자 자동 전달.
 * 사람 폰(아이폰 단축어 자동화 / 안드로이드 문자 전달 앱)이 "인증" 문자를 받으면 각자 전용 주소로 보낸다.
 * 여기서는 숫자 코드만 뽑아 10분 동안 메모리에만 두고, 폰·브라우저의 인증번호 칸에 코드가 직접 넣는다.
 * 문자 원문은 저장하지 않고, 모델도 코드를 보지 않는다 (다 쓰면 바로 지움).
 */

interface Code {
  owner: string;
  code: string;
  /** 문자 앞머리의 [서비스명] (예: 바나프레소) — 어느 서비스 코드인지 맞춰 보는 용도 */
  from?: string;
  at: number;
  used: boolean;
}

const TTL = 10 * 60_000;
const codes: Code[] = [];
const lastAt = new Map<string, number>();

const tag = (owner: string) => crypto.createHash("sha256").update(owner).digest("hex").slice(0, 8).toUpperCase();
const secretName = (owner: string) => `SMS_TOKEN_${tag(owner)}`;

/** 이 사람의 전달 주소 토큰 (없으면 만듦). Vault 에 주인 전용으로 */
export function smsToken(owner: string, rotate = false): string {
  const name = secretName(owner);
  if (!rotate && hasSecret(name)) return getSecret(name, "sms:token", owner);
  const t = crypto.randomBytes(24).toString("base64url");
  setSecret(name, t, [], "인증문자 전달 주소 토큰", owner, owner);
  return t;
}

/** 토큰 → 주인 (Vault 의 SMS_TOKEN_* 중에서, 상수 시간 비교) */
export function ownerOfToken(token: string): string | null {
  const got = Buffer.from(token);
  for (const s of listSecrets()) {
    if (!s.name.startsWith("SMS_TOKEN_") || !s.owner) continue;
    const want = Buffer.from(getSecret(s.name, "sms:check", s.owner));
    if (want.length === got.length && crypto.timingSafeEqual(want, got)) return s.owner;
  }
  return null;
}

/** 문자에서 인증번호(4~8자리) 뽑기. 전화번호·금액처럼 보이는 건 피함 */
export function extractCode(text: string): { code: string; from?: string } | null {
  const t = text.replace(/\s+/g, " ");
  const from = t.match(/^\s*\[(?:Web발신\]\s*\[)?([^\]]{1,20})\]/)?.[1]?.trim();
  const google = t.match(/\bG-(\d{6})\b/);
  if (google) return { code: google[1], from: "Google" };
  const near = t.match(/(?:인증|확인|승인|verification|code|코드|OTP)[^0-9]{0,20}(\d{4,8})(?!\d)/i) ?? t.match(/(?<![\d-])(\d{4,8})(?![\d-])[^0-9]{0,15}(?:인증|확인|승인|입력)/);
  const any = near ?? t.match(/(?<![\d,.-])(\d{6})(?![\d,.-])/);
  if (!any) return null;
  return { code: any[1], ...(from && from !== "Web발신" ? { from } : {}) };
}

/** POST /sms/:token 처리. 반환: 받았나 */
export function receiveSms(token: string, text: string): { ok: boolean; reason?: string } {
  const owner = ownerOfToken(token);
  if (!owner) return { ok: false, reason: "unknown" };
  const c = extractCode(text.slice(0, 1000));
  if (!c) return { ok: false, reason: "no-code" };
  const now = Date.now();
  for (let i = codes.length - 1; i >= 0; i--) if (now - codes[i].at > TTL) codes.splice(i, 1);
  codes.push({ owner, code: c.code, ...(c.from ? { from: c.from } : {}), at: now, used: false });
  lastAt.set(owner, now);
  audit({ op: "sms_code_received", owner, from: c.from });
  return { ok: true };
}

export function smsStatus(owner: string): { lastReceivedAt?: string; pending: number } {
  const now = Date.now();
  const pending = codes.filter((c) => c.owner === owner && !c.used && now - c.at < TTL).length;
  const at = lastAt.get(owner);
  return { ...(at ? { lastReceivedAt: new Date(at).toISOString() } : {}), pending };
}

/**
 * 새 코드를 기다렸다가 꺼냄 (since 이후 도착한 것, 없으면 10분 안의 안 쓴 것). 꺼내면 바로 '사용됨'.
 * 코드 내부 전용: 값은 입력 도구로만 감.
 */
export async function takeCode(owner: string, opts: { since?: number; waitMs?: number; from?: string } = {}): Promise<{ code: string; from?: string } | null> {
  const deadline = Date.now() + (opts.waitMs ?? 90_000);
  const pick = () => {
    const now = Date.now();
    const fresh = codes.filter((c) => c.owner === owner && !c.used && now - c.at < TTL && (!opts.from || !c.from || c.from.includes(opts.from)));
    return fresh.filter((c) => !opts.since || c.at >= opts.since).at(-1) ?? null;
  };
  for (;;) {
    const c = pick();
    if (c) {
      c.used = true;
      audit({ op: "sms_code_used", owner, from: c.from });
      return { code: c.code, ...(c.from ? { from: c.from } : {}) };
    }
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** 테스트용 */
export function _resetSms() {
  codes.length = 0;
  lastAt.clear();
}
