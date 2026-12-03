import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mcpTools } from "@anthropic-ai/sdk/helpers/beta/mcp";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { type Computer } from "./computers.ts";
import { DATA_DIR } from "./config.ts";
import { audit, getSecret, hostAllowed, listSecrets, loginsFor, loginValue, scrub } from "./vault.ts";
import { presetFor } from "./login-catalog.ts";
import { takeCode } from "./sms.ts";

/**
 * 개인 클라우드 컴퓨터의 브라우저 조작 (홈택스, 은행, 사내 시스템 등 웹사이트 작업).
 *
 * - 각자의 클라우드 컴퓨터에서 Playwright MCP(@playwright/mcp, Apache-2.0)를 SSH 안으로 띄운다.
 *   MCP 통신은 SSH 표준입출력으로만 오가므로 인터넷에 포트를 열지 않는다.
 * - 세션은 주인이 승인한 시간 동안만 열리고, 그 주인의 개인톡에서만 쓸 수 있다.
 * - 로그인 비밀번호 같은 값은 browser_type_secret 으로 넣는다: 모델은 비밀 이름만 알고,
 *   현재 페이지 호스트가 그 비밀의 허용 호스트일 때만 코드가 실제 값을 입력한다.
 * - 브라우저가 돌려주는 모든 결과는 비밀값을 가린 뒤 모델에게 간다.
 * - 브라우저 프로필은 클라우드 컴퓨터의 ~/.pa-browser 에 남아 다음 세션에도 로그인이 유지될 수 있다(리스크로 고지).
 */

export const PLAYWRIGHT_MCP = process.env.PLAYWRIGHT_MCP_PKG ?? "@playwright/mcp@0.0.86";

interface Session {
  chatId: string;
  owner: string;
  computer: string;
  client: Client;
  tools: Awaited<ReturnType<Client["listTools"]>>["tools"];
  keyPath: string;
  expiresAt: number;
  timer: NodeJS.Timeout;
}

const sessions = new Map<string, Session>();

export function activeSession(chatId: string, userId: string): Session | undefined {
  const s = sessions.get(chatId);
  if (!s) return undefined;
  if (Date.now() > s.expiresAt) {
    void endSession(chatId);
    return undefined;
  }
  return s.owner === userId ? s : undefined;
}

export function sessionInfo(chatId: string): string {
  const s = sessions.get(chatId);
  if (!s) return "";
  const left = Math.max(0, Math.round((s.expiresAt - Date.now()) / 60000));
  return `브라우저 세션 열림: ${s.computer} (남은 시간 약 ${left}분)`;
}

export async function startSession(chatId: string, owner: string, computer: Computer, minutes: number): Promise<string> {
  await endSession(chatId);
  if (process.env.DRY_RUN === "1") return `[DRY_RUN] ${computer.name} 브라우저 세션 시작`;
  const local = computer.host === "local";
  const keyPath = path.join(os.tmpdir(), `pa-bkey-${crypto.randomBytes(6).toString("hex")}`);
  if (!local) fs.writeFileSync(keyPath, getSecret(computer.keySecret, `browser:${computer.name}`, computer.owner ?? owner).trimEnd() + "\n", { mode: 0o600 });
  // 이 PC: 에이전트가 도는 컴퓨터에서 직접 (창을 띄워서 사람이 볼 수 있게). 프로필은 사람마다 따로
  const transport = local
    ? new StdioClientTransport({
        command: "npx",
        args: ["-y", PLAYWRIGHT_MCP, "--browser", "chromium", "--user-data-dir", path.join(DATA_DIR, "browser-profiles", crypto.createHash("sha256").update(owner).digest("hex").slice(0, 12))],
        stderr: "ignore",
      })
    : new StdioClientTransport({
    command: "ssh",
    args: [
      "-i", keyPath, "-p", String(computer.port), "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "ConnectTimeout=15",
      "-o", "StrictHostKeyChecking=accept-new", "-o", `UserKnownHostsFile=${path.join(DATA_DIR, "known_hosts")}`,
      `${computer.user}@${computer.host}`, "--",
      `npx -y ${PLAYWRIGHT_MCP} --headless --browser chromium --user-data-dir ~/.pa-browser`,
    ],
    stderr: "ignore",
  });
  const client = new Client({ name: "personal-agent", version: "1.0.0" });
  try {
    await client.connect(transport);
  } catch (err) {
    fs.rmSync(keyPath, { force: true });
    throw new Error(`브라우저 연결 실패: ${(err as Error).message}`);
  }
  const { tools } = await client.listTools();
  const ms = Math.min(Math.max(minutes, 5), 120) * 60_000;
  const timer = setTimeout(() => void endSession(chatId), ms);
  sessions.set(chatId, { chatId, owner, computer: computer.name, client, tools, keyPath, expiresAt: Date.now() + ms, timer });
  audit({ op: "browser_start", computer: computer.name, owner, minutes });
  return `${computer.name} 브라우저 세션 시작 (${Math.round(ms / 60000)}분, 도구 ${tools.length}개)`;
}

export async function endSession(chatId: string): Promise<boolean> {
  const s = sessions.get(chatId);
  if (!s) return false;
  sessions.delete(chatId);
  clearTimeout(s.timer);
  try {
    await s.client.close();
  } catch {
    /* 이미 닫힘 */
  }
  fs.rmSync(s.keyPath, { force: true });
  audit({ op: "browser_end", computer: s.computer, owner: s.owner });
  return true;
}

/** 세션의 브라우저 도구들 (결과의 비밀값은 가림) + 비밀값 입력 도구 */
export function sessionTools(s: Session) {
  const scrubbing = {
    callTool: async (params: { name: string; arguments?: Record<string, unknown> }) => {
      const r = (await s.client.callTool(params)) as { content: { type: string; text?: string }[]; isError?: boolean };
      return { ...r, content: r.content.map((c) => (c.type === "text" && c.text ? { ...c, text: scrub(c.text) } : c)) };
    },
  };
  const tools = mcpTools(
    s.tools as Parameters<typeof mcpTools>[0],
    scrubbing as unknown as Parameters<typeof mcpTools>[1],
  );

  const typeSecret = betaZodTool({
    name: "browser_type_secret",
    description:
      "브라우저 입력칸에 Vault 비밀값(아이디·비밀번호 등)을 입력한다. 너는 값을 보지 못하고 비밀 이름만 지정. 현재 페이지가 그 비밀의 허용 호스트일 때만 입력됨. element/target 은 browser_snapshot 결과의 것.",
    inputSchema: z.object({
      element: z.string().describe("사람이 읽을 수 있는 입력칸 설명, 예: 아이디 입력칸"),
      target: z.string().describe("browser_snapshot 의 ref/target"),
      secret: z.string().describe("Vault 비밀 이름, 예: HOMETAX_ID"),
      submit: z.boolean().optional(),
    }),
    run: async ({ element, target, secret, submit }) => {
      const meta = listSecrets(s.owner).find((x) => x.name === secret);
      if (!meta) return `${secret} 이 없거나 당신의 비밀이 아님`;
      const hostRes = (await s.client.callTool({ name: "browser_evaluate", arguments: { function: "() => location.hostname" } })) as { content: { type: string; text?: string }[] };
      const hostText = hostRes.content.map((c) => c.text ?? "").join(" ");
      const host = (hostText.match(/"([a-z0-9.-]+\.[a-z]{2,})"/i)?.[1] ?? hostText.match(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b/i)?.[1] ?? "").toLowerCase();
      if (!host || !meta.hosts.some((p) => hostAllowed(p, host))) {
        audit({ op: "blocked", name: secret, host, purpose: "browser_type_secret" });
        return `지금 페이지(${host || "알 수 없음"})는 ${secret} 의 허용 호스트(${meta.hosts.join(", ") || "없음"})가 아니라 입력하지 않음`;
      }
      const value = getSecret(secret, `browser:${host}`, s.owner);
      const r = (await s.client.callTool({ name: "browser_type", arguments: { element, target, text: value, submit: submit ?? false } })) as {
        content: { type: string; text?: string }[];
      };
      audit({ op: "browser_type_secret", name: secret, host });
      return scrub(r.content.map((c) => c.text ?? "").join("\n")).slice(0, 4000) || "입력함";
    },
  });

  const pageHost = async (): Promise<string> => {
    const hostRes = (await s.client.callTool({ name: "browser_evaluate", arguments: { function: "() => location.hostname" } })) as { content: { type: string; text?: string }[] };
    const hostText = hostRes.content.map((c) => c.text ?? "").join(" ");
    return (hostText.match(/"([a-z0-9.-]+\.[a-z]{2,})"/i)?.[1] ?? hostText.match(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b/i)?.[1] ?? "").toLowerCase();
  };

  const fillLogin = betaZodTool({
    name: "browser_fill_login",
    description:
      "Vault 로그인 항목(사이트별 아이디/비밀번호/OTP)으로 입력칸을 채운다. 너는 값을 못 봄. login 을 비우면 지금 사이트에 맞는 항목을 자동으로 고름. 로그인 화면이 보이면 사람에게 묻지 말고 이걸로 바로 로그인해 (항목이 없을 때만 사람에게 요청). element/target 은 browser_snapshot 결과의 것.",
    inputSchema: z.object({
      field: z.enum(["username", "password", "otp"]),
      element: z.string().describe("입력칸 설명, 예: 비밀번호 입력칸"),
      target: z.string().describe("browser_snapshot 의 ref/target"),
      login: z.string().optional().describe("Vault 로그인 항목 이름 (모르면 비워)"),
      submit: z.boolean().optional(),
    }),
    run: async ({ field, element, target, login, submit }) => {
      const host = await pageHost();
      if (!host) return "지금 페이지 주소를 알 수 없어 입력하지 않았어요";
      const matches = loginsFor(s.owner, { host });
      const name = login ?? (matches.length === 1 ? matches[0].name : undefined);
      if (!name) return matches.length ? `이 사이트(${host})에 맞는 로그인이 여러 개예요: ${matches.map((m) => `${m.name}(${m.usernameHint})`).join(", ")} — login 을 지정해` : `이 사이트(${host})에 맞는 Vault 로그인이 없어요. 보드면 request_login${presetFor({ host }) ? `(service="${presetFor({ host })!.id}")` : ""} 으로 입력칸을 보여주고, 카톡이면 보드에서 넣어 달라고 안내해`;
      let value: string;
      try {
        value = loginValue(name, field, { host }, `browser:${s.computer}`, s.owner);
      } catch (err) {
        return (err as Error).message;
      }
      const r = (await s.client.callTool({ name: "browser_type", arguments: { element, target, text: value, submit: submit ?? false } })) as { content: { type: string; text?: string }[] };
      return scrub(r.content.map((c) => c.text ?? "").join("\n")).slice(0, 4000) || `${name} 입력함`;
    },
  });

  const fillSms = betaZodTool({
    name: "browser_fill_sms_code",
    description: "인증문자로 온 번호를 입력칸에 넣는다 ('인증문자 자동 전달'로 받은 것). 인증요청 직후 불러. 너는 번호를 못 봄. 90초 안에 안 오면 사람에게 물어봐.",
    inputSchema: z.object({ element: z.string(), target: z.string(), from: z.string().max(20).optional(), submit: z.boolean().optional() }),
    run: async ({ element, target, from, submit }) => {
      const c = await takeCode(s.owner, { since: Date.now() - 120_000, waitMs: 90_000, ...(from ? { from } : {}) });
      if (!c) return "인증문자가 아직 안 왔어요. 사람에게 번호를 물어보거나 '인증문자 자동 전달'을 켜 달라고 해";
      const r = (await s.client.callTool({ name: "browser_type", arguments: { element, target, text: c.code, submit: submit ?? false } })) as { content: { type: string; text?: string }[] };
      return r.content.map((x) => (x.text ?? "").split(c.code).join("[인증번호]")).join("\n").slice(0, 2000) || "인증번호 입력함";
    },
  });

  return [...tools, typeSecret, fillLogin, fillSms];
}
