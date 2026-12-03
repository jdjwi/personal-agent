import crypto from "node:crypto";
import nodemailer from "nodemailer";
import { config } from "./config.ts";
import { log } from "./log.ts";

export interface InviteInput {
  title: string;
  /** ISO 8601 with offset, e.g. 2026-12-03T19:00:00+09:00 */
  start: string;
  end: string;
  location?: string;
  description?: string;
  attendees: { name: string; email: string }[];
}

export function smtpConfigured(): boolean {
  return Boolean(config.smtp.user && config.smtp.pass);
}

function icsDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** RFC 5545 text escaping + 75-octet line folding. */
function esc(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

function fold(line: string): string {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let cur = "";
  for (const ch of line) {
    const limit = parts.length === 0 ? 75 : 74; // continuation lines start with a space
    if (Buffer.byteLength(cur + ch, "utf8") > limit) {
      parts.push(cur);
      cur = ch;
    } else {
      cur += ch;
    }
  }
  parts.push(cur);
  return parts.join("\r\n ");
}

export function buildIcs(input: InviteInput, organizerEmail: string, uid: string): string {
  const start = new Date(input.start);
  const end = new Date(input.end);
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//kakao-agent//KR",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    "METHOD:REQUEST",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${esc(input.title)}`,
    input.location ? `LOCATION:${esc(input.location)}` : "",
    input.description ? `DESCRIPTION:${esc(input.description)}` : "",
    `ORGANIZER;CN=${esc(config.smtp.fromName)}:mailto:${organizerEmail}`,
    ...input.attendees.map(
      (a) =>
        `ATTENDEE;CN=${esc(a.name)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${a.email}`,
    ),
    "SEQUENCE:0",
    "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean);
  return lines.map(fold).join("\r\n") + "\r\n";
}

export function validateInvite(input: InviteInput): string | null {
  const start = new Date(input.start);
  const end = new Date(input.end);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "start/end 날짜 형식이 잘못됨";
  if (end <= start) return "end가 start보다 빠르거나 같음";
  if (start.getTime() < Date.now() - 60 * 60 * 1000) return "과거 시각으로는 초대를 보낼 수 없음";
  if (input.attendees.length === 0) return "참석자가 없음";
  if (input.attendees.length > 15) return "참석자가 너무 많음 (최대 15명)";
  const bad = input.attendees.filter((a) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email));
  if (bad.length) return `이메일 형식이 이상함: ${bad.map((a) => a.email).join(", ")}`;
  return null;
}

/** 각 참석자 메일함으로 캘린더 초대(.ics, METHOD:REQUEST)를 보냄. Gmail/Outlook/iCloud 모두 '수락/거절' 버튼으로 뜸. */
export async function sendInvite(input: InviteInput): Promise<string> {
  const problem = validateInvite(input);
  if (problem) throw new Error(problem);
  if (process.env.DRY_RUN === "1") {
    log("[DRY_RUN] 초대 메일 (실제로 보내지 않음):\n" + buildIcs(input, config.smtp.user || "bot@example.com", "dry-run"));
    return "dry-run";
  }
  if (!smtpConfigured()) throw new Error("SMTP_USER / SMTP_PASS 가 설정되지 않아 메일을 보낼 수 없음");

  const uid = `${crypto.randomUUID()}@kakao-agent`;
  const ics = buildIcs(input, config.smtp.user, uid);
  const transport = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.port === 465,
    auth: { user: config.smtp.user, pass: config.smtp.pass },
  });

  const when = new Date(input.start).toLocaleString("ko-KR", { timeZone: config.timezone });
  await transport.sendMail({
    from: { name: config.smtp.fromName, address: config.smtp.user },
    to: input.attendees.map((a) => ({ name: a.name, address: a.email })),
    subject: `[초대] ${input.title} (${when})`,
    text: [
      `${input.title}`,
      `일시: ${when}`,
      input.location ? `장소: ${input.location}` : "",
      input.description ?? "",
      "",
      "카톡방에서 정한 약속이에요. 캘린더에 추가해 주세요!",
    ]
      .filter((l) => l !== "")
      .join("\n"),
    icalEvent: { method: "REQUEST", filename: "invite.ics", content: ics },
  });
  return uid;
}
