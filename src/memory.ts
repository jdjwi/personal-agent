import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.ts";

/**
 * 장기 기억 (semantic + procedural).
 * - 규칙: 방 사람들이 "앞으로 이렇게 해줘/하지 마" 라고 한 것. 매번 맨 위에 넣고 반드시 따름 (procedural memory)
 * - 사람: 멤버별 사실 (이메일, 사는 곳, 선호 등)
 * - 일정: 확정된 약속, 만든 캘린더 일정 id
 * - 선호/기타: 방 전체의 선호, 그 밖의 사실
 * 방(단톡방·개인톡)마다 완전히 분리: data/memory/<chatId>.json. 한 방의 기억은 다른 방에서 절대 보이지 않음.
 * 사람이 직접 열어 고쳐도 됨.
 */

export const CATEGORIES = ["규칙", "사람", "일정", "선호", "기타"] as const;
export type Category = (typeof CATEGORIES)[number];

export interface MemoryEntry {
  value: string;
  category: Category;
  /** 누구에 대한 기억인지 (사람 카테고리) */
  about?: string;
  updated_at: string;
  /** 이 시각이 지나면 자동 정리 (지난 일정 등) */
  expires_at?: string;
  /** user(대화 중 저장) / auto(야간 정리가 추가) */
  source?: "user" | "auto";
}

type Memory = Record<string, MemoryEntry>;

const DIR = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "memory.dry" : "memory");
const safe = (scope: string) => {
  const s = scope.replace(/[^0-9a-z_-]/gi, "");
  if (!s) throw new Error("memory scope(chatId) 가 비어 있음");
  return s;
};
const FILE = (scope: string) => path.join(DIR(), `${safe(scope)}.json`);

function infer(key: string): Category {
  if (/이메일|email|사무실|집|생일/i.test(key)) return "사람";
  if (/일정|약속|캘린더/.test(key)) return "일정";
  if (/규칙|앞으로|항상|하지 ?마/.test(key)) return "규칙";
  if (/선호|예산|좋아|싫어/.test(key)) return "선호";
  return "기타";
}

export function load(scope: string): Memory {
  let raw: Record<string, Partial<MemoryEntry> & { value: string }> = {};
  try {
    raw = JSON.parse(fs.readFileSync(FILE(scope), "utf8"));
  } catch {
    return {};
  }
  // 예전 형식(카테고리 없음) 호환
  const out: Memory = {};
  for (const [k, v] of Object.entries(raw)) {
    out[k] = {
      value: v.value,
      category: (CATEGORIES as readonly string[]).includes(v.category ?? "") ? (v.category as Category) : infer(k),
      about: v.about ?? (infer(k) === "사람" ? k.split(" ")[0] : undefined),
      updated_at: v.updated_at ?? new Date().toISOString(),
      expires_at: v.expires_at,
      source: v.source,
    };
  }
  return out;
}

function save(scope: string, mem: Memory): void {
  fs.mkdirSync(DIR(), { recursive: true });
  const tmp = `${FILE(scope)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(mem, null, 2));
  fs.renameSync(tmp, FILE(scope));
}

/** 기억이 있는 방 목록 */
export function scopes(): string[] {
  try {
    return fs.readdirSync(DIR()).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
  } catch {
    return [];
  }
}

export const MAX_ENTRIES = 150;

export function remember(
  scope: string,
  key: string,
  value: string,
  category?: Category,
  about?: string,
  opts: { expiresAt?: string; source?: "user" | "auto" } = {},
): void {
  const mem = load(scope);
  if (Object.keys(mem).length >= MAX_ENTRIES && !(key in mem))
    throw new Error(`기억이 너무 많음 (${MAX_ENTRIES}개). 안 쓰는 걸 forget 으로 정리해줘`);
  const exp = opts.expiresAt ? new Date(opts.expiresAt) : null;
  mem[key] = {
    value,
    category: category ?? infer(key),
    about,
    updated_at: new Date().toISOString(),
    expires_at: exp && !Number.isNaN(exp.getTime()) ? exp.toISOString() : undefined,
    source: opts.source ?? "user",
  };
  save(scope, mem);
}

/** 만료된 기억 삭제. 지운 key 목록 반환 */
export function pruneExpired(scope: string, now = Date.now()): string[] {
  const mem = load(scope);
  const gone = Object.keys(mem).filter((k) => mem[k].expires_at && new Date(mem[k].expires_at!).getTime() < now);
  if (gone.length) {
    for (const k of gone) delete mem[k];
    save(scope, mem);
  }
  return gone;
}

export function forget(scope: string, key: string): boolean {
  const mem = load(scope);
  if (!(key in mem)) return false;
  delete mem[key];
  save(scope, mem);
  return true;
}

export function renderMemory(scope: string): string {
  const mem = load(scope);
  const now = Date.now();
  const keys = Object.keys(mem).filter((k) => !mem[k].expires_at || new Date(mem[k].expires_at!).getTime() >= now);
  if (keys.length === 0) return "(아직 기억해 둔 게 없음)";
  const date = (iso: string) => iso.slice(0, 10);
  const line = (k: string) => `- ${k}: ${mem[k].value} (${date(mem[k].updated_at)}${mem[k].source === "auto" ? ", 자동정리" : ""})`;
  const sections: string[] = [];
  const rules = keys.filter((k) => mem[k].category === "규칙");
  if (rules.length) sections.push(`[방 규칙 — 반드시 지켜]\n${rules.map(line).join("\n")}`);
  const people = new Map<string, string[]>();
  for (const k of keys.filter((k) => mem[k].category === "사람")) {
    const who = mem[k].about ?? "기타";
    people.set(who, [...(people.get(who) ?? []), k]);
  }
  for (const [who, ks] of [...people.entries()].sort()) sections.push(`[사람: ${who}]\n${ks.map(line).join("\n")}`);
  for (const cat of ["일정", "선호", "기타"] as const) {
    const ks = keys.filter((k) => mem[k].category === cat).sort();
    if (ks.length) sections.push(`[${cat}]\n${ks.map(line).join("\n")}`);
  }
  return sections.join("\n\n");
}

/** data/group-notes.md: 사람이 직접 쓰는 멤버/방 소개. 없으면 빈 문자열. */
export function groupNotes(): string {
  try {
    return fs.readFileSync(path.join(DATA_DIR, "group-notes.md"), "utf8").trim();
  } catch {
    return "";
  }
}
