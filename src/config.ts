import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "..");
export const DATA_DIR = path.join(ROOT, "data");

function env(name: string, fallback = ""): string {
  return (process.env[name] ?? fallback).trim();
}

export const config = {
  /** 운영자(이 에이전트를 설치·관리하는 사람)를 부르는 이름. 예: "민수님" */
  operatorName: env("OPERATOR_NAME", "운영자"),
  /** 단톡방에서 보이는 봇 이름. "@김비서", "김비서야" 같은 호출을 인식하는 데 씀. */
  botName: env("BOT_NAME", "김비서"),
  /** 추가 호출 이름 (쉼표 구분). 예: "비서,secretary" */
  botAliases: env("BOT_ALIASES")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),

  /** 응답할 방. ID가 있으면 ID 우선, 없으면 방 제목으로 찾음. */
  chatId: env("KAKAO_CHAT_ID"),
  chatTitle: env("KAKAO_CHAT_TITLE"),

  model: env("CLAUDE_MODEL", "claude-sonnet-5-5"),
  effort: env("CLAUDE_EFFORT", "low") as "low" | "medium" | "high" | "xhigh" | "max",
  /** 호출될 때 함께 읽는 최근 메시지 수 */
  historyCount: Number(env("HISTORY_COUNT", "40")),
  timezone: env("BOT_TIMEZONE", "Asia/Seoul"),

  /** 비용 통제 (콘솔 워크스페이스 월 한도가 최종 하드 캡, 이건 그 전에 먼저 멈추는 장치) */
  budget: {
    dailyUsd: Number(env("DAILY_BUDGET_USD", "2")),
    monthlyUsd: Number(env("MONTHLY_BUDGET_USD", "15")),
    dailyCalls: Number(env("DAILY_CALL_LIMIT", "150")),
    userHourlyCalls: Number(env("USER_HOURLY_CALL_LIMIT", "20")),
  },

  smtp: {
    host: env("SMTP_HOST", "smtp.gmail.com"),
    port: Number(env("SMTP_PORT", "465")),
    user: env("SMTP_USER"),
    // getter: bootstrap.ts 가 .env 의 vault:SMTP_PASS 를 실제 값으로 풀기 전에 이 모듈이 먼저 평가되므로(vault.ts → config.ts), 쓰는 시점에 읽어야 함
    get pass() {
      return env("SMTP_PASS");
    },
    fromName: env("SMTP_FROM_NAME") || env("BOT_NAME", "김비서"),
  },
};

export function callNames(): string[] {
  return [config.botName, ...config.botAliases];
}
