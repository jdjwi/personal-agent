import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config, DATA_DIR } from "./config.ts";

/**
 * 예약 작업 (ambient / proactive).
 * - message: 정해진 시각에 정해진 문구를 보냄 (약속 알림)
 * - agent:   정해진 시각에 김비서가 직접 일을 하고(검색, 정리 등) 결과를 보냄 ("매일 아침 8시에 날씨 알려줘")
 * 반복: none / daily / weekdays / weekly. data/tasks.json 에 저장, index.ts 스케줄러가 30초마다 확인.
 */

export type Repeat = "none" | "daily" | "weekdays" | "weekly";
export interface Task {
  id: string;
  chatId: string;
  kind: "message" | "agent";
  text: string;
  next: string; // ISO
  repeat: Repeat;
  createdBy: string;
  createdAt: string;
}

const FILE = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "tasks.dry.json" : "tasks.json");
const LEGACY = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "reminders.dry.json" : "reminders.json");

function load(): Task[] {
  let tasks: Task[] = [];
  try {
    tasks = JSON.parse(fs.readFileSync(FILE(), "utf8")) as Task[];
  } catch {
    tasks = [];
  }
  // 예전 reminders.json 이 있으면 한 번 옮김
  if (fs.existsSync(LEGACY())) {
    try {
      const old = JSON.parse(fs.readFileSync(LEGACY(), "utf8")) as { id: string; chatId: string; at: string; message: string; createdAt: string }[];
      for (const r of old) {
        if (!tasks.some((t) => t.id === r.id))
          tasks.push({ id: r.id, chatId: r.chatId, kind: "message", text: r.message, next: r.at, repeat: "none", createdBy: "migrated", createdAt: r.createdAt });
      }
      save(tasks);
      fs.renameSync(LEGACY(), `${LEGACY()}.migrated`);
    } catch {
      /* 무시 */
    }
  }
  return tasks;
}

function save(list: Task[]): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
  fs.renameSync(tmp, FILE());
}

/** 다음 실행 시각 (반복 규칙). 서울은 DST 가 없어 24h 더하기로 충분. */
export function advance(iso: string, repeat: Repeat, now = Date.now()): string | null {
  if (repeat === "none") return null;
  let t = new Date(iso).getTime();
  const day = 86400_000;
  do {
    t += repeat === "weekly" ? 7 * day : day;
    if (repeat === "weekdays") {
      const wd = new Date(t + 9 * 3600_000).getUTCDay(); // KST 요일
      if (wd === 6) t += 2 * day;
      else if (wd === 0) t += day;
    }
  } while (t <= now);
  return new Date(t).toISOString();
}

export function addTask(chatId: string, input: { at: string; kind: "message" | "agent"; text: string; repeat?: Repeat; createdBy: string }): Task {
  const when = new Date(input.at);
  if (Number.isNaN(when.getTime())) throw new Error("at 날짜 형식이 잘못됨");
  if (when.getTime() < Date.now() + 30_000) throw new Error("이미 지난 시각(또는 30초 이내)이라 예약할 수 없음");
  const list = load();
  if (list.filter((t) => t.chatId === chatId).length >= 30) throw new Error("이 방에 예약된 작업이 너무 많음 (최대 30개)");
  const repeat = input.repeat ?? "none";
  if (input.kind === "agent" && repeat !== "none" && list.filter((t) => t.kind === "agent" && t.repeat !== "none").length >= 5)
    throw new Error("반복 AI 작업은 비용 때문에 최대 5개까지만 둘 수 있음");
  const t: Task = {
    id: crypto.randomBytes(3).toString("hex"),
    chatId,
    kind: input.kind,
    text: input.text,
    next: when.toISOString(),
    repeat,
    createdBy: input.createdBy,
    createdAt: new Date().toISOString(),
  };
  list.push(t);
  save(list);
  return t;
}

/** 보드 예약 작업 화면용: 모든 방의 작업 */
export function allTasks(): Task[] {
  return load();
}

export function listTasks(chatId: string): Task[] {
  return load()
    .filter((t) => t.chatId === chatId)
    .sort((a, b) => a.next.localeCompare(b.next));
}

export function cancelTask(chatId: string, id: string): boolean {
  const list = load();
  const next = list.filter((t) => !(t.chatId === chatId && t.id === id));
  if (next.length === list.length) return false;
  save(next);
  return true;
}

/** 시간이 된 작업을 꺼냄. 반복 작업은 다음 시각으로 옮기고, 1회성은 지움. 6시간 넘게 늦은 1회성은 버림. */
export function takeDue(now = Date.now()): { due: Task[]; stale: Task[] } {
  const list = load();
  const due: Task[] = [];
  const stale: Task[] = [];
  const keep: Task[] = [];
  for (const t of list) {
    const at = new Date(t.next).getTime();
    if (at > now) {
      keep.push(t);
      continue;
    }
    if (now - at > 6 * 3600_000) stale.push(t);
    else due.push(t);
    const nxt = advance(t.next, t.repeat, now);
    if (nxt) keep.push({ ...t, next: nxt });
  }
  if (due.length || stale.length) save(keep);
  return { due, stale };
}

export function describeTask(t: Task): string {
  const when = new Date(t.next).toLocaleString("ko-KR", { timeZone: config.timezone });
  const rep = { none: "1회", daily: "매일", weekdays: "평일마다", weekly: "매주" }[t.repeat];
  return `- ${t.id} | ${when} | ${rep} | ${t.kind === "agent" ? "AI 작업" : "메시지"}: ${t.text.slice(0, 120)}`;
}
