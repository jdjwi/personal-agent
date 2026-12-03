import fs from "node:fs";
import path from "node:path";
import { listFor } from "../cloud.ts";
import { ROOT } from "../config.ts";
import { loadConnections } from "../connections.ts";
import { owners } from "../pending.ts";
import { getSecret, hasSecret, listLogins, setSecret } from "../vault.ts";
import { phoneOf } from "../phone.ts";
import { smsStatus } from "../sms.ts";
import { loadSettings } from "../messenger.ts";
import type { ClaudeKeyResult, SetupState, SetupStep } from "./types.ts";
import { isOwner } from "./auth.ts";

/**
 * 설치 직후 할 일. 화면이 체크박스를 따로 저장하지 않고, 매번 실제 상태를 보고 판단한다
 * (키가 Vault 에 있나, 메신저 로그인 파일이 있나, 내 컴퓨터가 준비됐나 …) → 터미널에서 해도 자동으로 체크됨.
 */

const mask = (k: string) => (k.length > 12 ? `${k.slice(0, 7)}…${k.slice(-4)}` : "••••");

function claudeKey(): string | undefined {
  const raw = (process.env.ANTHROPIC_API_KEY ?? "").trim();
  if (raw && !raw.startsWith("vault:")) return raw;
  if (hasSecret("ANTHROPIC_API_KEY")) return getSecret("ANTHROPIC_API_KEY", "setup:status");
  return undefined;
}

function messengerLoggedIn(): boolean {
  const dir = path.resolve(ROOT, process.env.AGENT_MESSENGER_CONFIG_DIR ?? "./data/kakao-auth");
  return fs.existsSync(path.join(dir, "kakaotalk-credentials.json"));
}

export function setupState(me: string): SetupState {
  const owner = isOwner(me);
  const key = claudeKey();
  const mine = listFor(me).filter((c) => c.mine);
  const conns = loadConnections().filter((c) => !c.needsReconnect && (c.owner === me || !c.owner));
  const logins = listLogins(me).filter((l) => l.owner === me);
  const phone = phoneOf(me);
  const sms = smsStatus(me);
  // 운영자 단계 (한 번): Claude 키, 메신저(봇 번호·로그인·단톡방), 팀
  const ops: SetupStep[] = [
    { id: "claude", status: key ? "done" : "todo", ...(key ? { detail: `${mask(key)} · 확인됨` } : {}) },
    (() => {
      const st = loadSettings();
      const room = st.kakaoChatId || process.env.KAKAO_CHAT_ID;
      const done = messengerLoggedIn() && Boolean(room);
      const detail = messengerLoggedIn() ? `${st.kakaoAccount || process.env.BOT_NAME || "봇"} · ${st.kakaoChatTitle || process.env.KAKAO_CHAT_TITLE || (room ? "단톡방 연결됨" : "단톡방 고르기 남음")}` : undefined;
      return { id: "messenger" as const, status: done ? ("done" as const) : ("todo" as const), ...(detail ? { detail } : {}) };
    })(),
    { id: "team", status: owners().length && (process.env.KAKAO_CHAT_ID || loadSettings().kakaoChatId) ? "done" : "optional" },
  ];
  // 각자 단계: 로그인 넣기, 서비스 연결, 내 컴퓨터, 내 폰, 인증문자 자동 전달
  const mineSteps: SetupStep[] = [
    { id: "vault", status: logins.length ? "done" : "todo", ...(logins.length ? { detail: logins.map((l) => l.title ?? l.name).slice(0, 4).join(", ") } : {}) },
    { id: "connections", status: conns.length ? "done" : "todo", ...(conns.length ? { detail: conns.map((c) => c.catalogId ?? c.name).slice(0, 4).join(", ") } : {}) },
    {
      id: "computer",
      status: mine.some((c) => c.status === "ready") ? "done" : "optional",
      ...(mine[0] ? { detail: `${mine[0].name} · ${mine[0].status === "ready" ? "준비됨" : (mine[0].statusText ?? "준비 중")}` } : {}),
    },
    { id: "phone", status: phone ? "done" : "optional", ...(phone ? { detail: `${phone.name}` } : {}) },
    { id: "sms", status: sms.lastReceivedAt ? "done" : "optional", ...(sms.lastReceivedAt ? { detail: "인증문자 받는 중" } : {}) },
  ];
  const steps = owner ? [...ops, ...mineSteps] : mineSteps;
  return {
    steps,
    done: steps.filter((s) => s.status === "done").length,
    total: steps.length,
    messengerCommand: "보드에서 연결 (터미널: node --env-file=.env scripts/login-bot.ts <봇계정>)",
  };
}

/** Claude 키: 모델 목록을 한 번 불러 확인하고 Vault 에 (허용 호스트 api.anthropic.com) */
export async function saveClaudeKey(key: string, by: string, fetchFn: typeof fetch = fetch): Promise<ClaudeKeyResult> {
  const k = key.trim();
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k)) return { ok: false, error: "Claude API 키 형식이 아니에요 (sk-ant- 로 시작)" };
  const r = await fetchFn("https://api.anthropic.com/v1/models?limit=1", {
    headers: { "x-api-key": k, "anthropic-version": "2023-06-01" },
    signal: AbortSignal.timeout(15_000),
  }).catch((err: Error) => ({ ok: false, status: 0, statusText: err.message }) as Response);
  if (!r.ok) return { ok: false, error: r.status === 401 ? "키가 맞지 않아요" : `확인 실패 (${r.status || r.statusText})` };
  setSecret("ANTHROPIC_API_KEY", k, ["api.anthropic.com"], "Claude API 키 (보드에서 입력)", by);
  process.env.ANTHROPIC_API_KEY = k;
  return { ok: true, detail: `${mask(k)} · 확인됨` };
}
