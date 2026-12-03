import fs from "node:fs";
import path from "node:path";
import { config, DATA_DIR } from "./config.ts";

/**
 * 대화 아카이브 (episodic memory 의 원본).
 * 봇이 듣는 방(단톡방 + 멤버 개인톡)의 모든 메시지를 data/archive/<chatId>.jsonl 에 남긴다.
 * 매번 컨텍스트에 다 넣지 않고, 필요할 때 search_chat_history 도구로 꺼내 본다 (just-in-time retrieval).
 */

export interface ArchivedMessage {
  logId: string;
  at: number; // unix seconds
  author: string;
  authorId: string;
  text: string;
  bot?: boolean;
}

const dir = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "archive.dry" : "archive");
const file = (chatId: string) => path.join(dir(), `${chatId.replace(/[^0-9a-z_-]/gi, "")}.jsonl`);
const seen = new Map<string, Set<string>>();

function seenSet(chatId: string): Set<string> {
  let s = seen.get(chatId);
  if (!s) {
    s = new Set(load(chatId).map((m) => m.logId));
    seen.set(chatId, s);
  }
  return s;
}

export function append(chatId: string, m: ArchivedMessage): void {
  const s = seenSet(chatId);
  if (s.has(m.logId)) return;
  s.add(m.logId);
  fs.mkdirSync(dir(), { recursive: true });
  fs.appendFileSync(file(chatId), JSON.stringify(m) + "\n");
}

export function load(chatId: string): ArchivedMessage[] {
  try {
    return fs
      .readFileSync(file(chatId), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as ArchivedMessage)
      .sort((a, b) => a.at - b.at);
  } catch {
    return [];
  }
}

const fmt = (sec: number) =>
  new Date(sec * 1000).toLocaleString("ko-KR", {
    timeZone: config.timezone,
    year: "2-digit",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

/** 키워드(공백으로 여러 개, 모두 포함) / 기간 / 사람으로 지난 대화 검색. 앞뒤 문맥 1줄씩 같이. */
export function search(
  chatId: string,
  opts: { query?: string; author?: string; from?: string; to?: string; limit?: number },
): string {
  const all = load(chatId);
  const terms = (opts.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const from = opts.from ? new Date(opts.from).getTime() / 1000 : -Infinity;
  const to = opts.to ? new Date(opts.to).getTime() / 1000 : Infinity;
  const hits: number[] = [];
  all.forEach((m, i) => {
    if (m.at < from || m.at > to) return;
    if (opts.author && !m.author.includes(opts.author)) return;
    const t = m.text.toLowerCase();
    if (terms.every((x) => t.includes(x))) hits.push(i);
  });
  const limit = Math.min(opts.limit ?? 15, 30);
  const picked = hits.slice(-limit);
  if (!picked.length) return `(찾은 메시지 없음. 전체 기록: ${all.length}개, ${all.length ? `${fmt(all[0].at)} ~ ${fmt(all[all.length - 1].at)}` : "없음"})`;
  const idx = new Set<number>();
  for (const i of picked) for (const j of [i - 1, i, i + 1]) if (j >= 0 && j < all.length) idx.add(j);
  const lines = [...idx].sort((a, b) => a - b).map((i) => `${picked.includes(i) ? "▶" : " "} [${fmt(all[i].at)}] ${all[i].author}: ${all[i].text.slice(0, 300)}`);
  return `${hits.length}개 중 최근 ${picked.length}개 (▶ 표시가 일치한 메시지):\n${lines.join("\n")}`;
}

/** 특정 날짜(로컬 YYYY-MM-DD)의 메시지 */
export function byDay(chatId: string, day: string): ArchivedMessage[] {
  const start = new Date(`${day}T00:00:00+09:00`).getTime() / 1000;
  return load(chatId).filter((m) => m.at >= start && m.at < start + 86400);
}

export function chatIds(): string[] {
  try {
    return fs.readdirSync(dir()).filter((f) => f.endsWith(".jsonl")).map((f) => f.replace(/\.jsonl$/, ""));
  } catch {
    return [];
  }
}

function rewrite(chatId: string, keep: ArchivedMessage[]): void {
  fs.mkdirSync(dir(), { recursive: true });
  const tmp = `${file(chatId)}.tmp`;
  fs.writeFileSync(tmp, keep.map((m) => JSON.stringify(m)).join("\n") + (keep.length ? "\n" : ""));
  fs.renameSync(tmp, file(chatId));
  seen.set(chatId, new Set(keep.map((m) => m.logId)));
}

/** 보관 기간이 지난 메시지 삭제. 지운 개수 반환 */
export function prune(chatId: string, days: number, now = Date.now()): number {
  const all = load(chatId);
  const cutoff = now / 1000 - days * 86400;
  const keep = all.filter((m) => m.at >= cutoff);
  if (keep.length !== all.length) rewrite(chatId, keep);
  return all.length - keep.length;
}

/** 특정 사람의 메시지를 이 방 기록에서 삭제 (본인 요청 시) */
export function deleteByAuthor(chatId: string, authorId: string, authorName?: string): number {
  const all = load(chatId);
  const keep = all.filter((m) => !(m.authorId === authorId || (authorName && !m.authorId && m.author === authorName)));
  if (keep.length !== all.length) rewrite(chatId, keep);
  return all.length - keep.length;
}
