import Anthropic from "@anthropic-ai/sdk";

/**
 * Claude API 클라이언트. 60초 제한 + 자동 재시도 2회.
 * API 키가 있으면 바깥 환경의 ANTHROPIC_AUTH_TOKEN(다른 도구가 넣어 둔 것)은 무시 — 둘 다 실리면 401 이 남.
 */
export function newClient(): Anthropic {
  return new Anthropic({ timeout: 60_000, maxRetries: 2, ...(process.env.ANTHROPIC_API_KEY ? { authToken: null } : {}) });
}
