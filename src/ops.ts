import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import { config, DATA_DIR } from "./config.ts";
import type { SmtpStatus } from "./board/types.ts";
import { log } from "./log.ts";

/**
 * 운영 알림: 봇이 스스로 못 고치는 문제(카톡 재로그인 필요, 반복 실패 등)를 운영자에게 알림.
 * Mac 알림 + 메일(SMTP 설정이 있으면). 같은 종류는 6시간에 한 번만.
 */

const FILE = path.join(DATA_DIR, "alerts.json");
const COOLDOWN = 6 * 3600_000;

const transport = () =>
  nodemailer.createTransport({ host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465, auth: { user: config.smtp.user, pass: config.smtp.pass } });

/** 마지막 SMTP 확인 결과 (보드 홈이 /api/health 로 읽음). 설정이 없거나 아직 확인 전이면 null */
let smtp: SmtpStatus | null = null;
export const smtpStatus = (): SmtpStatus | null => smtp;
const recordSmtp = (ok: boolean, error?: string) => {
  smtp = { ok, ...(error ? { error: error.slice(0, 300) } : {}), at: new Date().toISOString() };
};

/**
 * 알림 메일 계정으로 SMTP 로그인을 한 번 해 본다 (메일은 안 보냄). 켤 때 부른다.
 * 앱 비밀번호가 폐기되면(535) 문제가 생겨도 알림 메일이 안 가므로, 결과를 보드 홈에 빨간 표시로 띄운다.
 */
export async function checkSmtp(): Promise<SmtpStatus | null> {
  if (!config.smtp.user || !config.smtp.pass) {
    smtp = null;
    return null;
  }
  // 금고 참조(vault:NAME)가 풀리지 않은 채 남아 있으면 Gmail 은 535 를 주지만, 비밀번호 문제가 아님
  if (config.smtp.pass.startsWith("vault:")) {
    recordSmtp(false, `비밀값 참조가 풀리지 않았어요 (${config.smtp.pass}). 금고에 그 이름이 있는지, 봇이 금고를 열 수 있는지 확인해 주세요.`);
    log("[alert] SMTP 비밀번호가 금고 참조 그대로임:", config.smtp.pass);
    return smtp;
  }
  try {
    await transport().verify();
    recordSmtp(true);
  } catch (err) {
    recordSmtp(false, (err as Error).message);
    log("[alert] SMTP 로그인 실패:", (err as Error).message);
  }
  return smtp;
}

export async function alertOwner(kind: string, subject: string, body: string): Promise<void> {
  let sent: Record<string, number> = {};
  try {
    sent = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    /* 처음 */
  }
  if (Date.now() - (sent[kind] ?? 0) < COOLDOWN) return;
  sent[kind] = Date.now();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(sent, null, 2));

  log(`[alert] ${subject}: ${body}`);
  // Mac 알림 (osascript 인자로 넘겨서 따옴표 문제 없게)
  execFile("osascript", ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run", `${config.botName}: ${subject}`, body.slice(0, 200)], () => {});

  const to = (process.env.GCAL_OWNER_EMAIL ?? config.smtp.user).trim();
  if (!config.smtp.user || !config.smtp.pass || !to) return;
  try {
    await transport().sendMail({ from: { name: `${config.botName} 알림`, address: config.smtp.user }, to, subject: `[${config.botName}] ${subject}`, text: `${body}\n\n로그: ${path.join(DATA_DIR, "bot.log")}` });
    recordSmtp(true);
  } catch (err) {
    recordSmtp(false, (err as Error).message);
    log("[alert] 메일 실패:", (err as Error).message);
  }
}
