import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.ts";

/**
 * 되돌리기 어려운 행동의 "초안 → 사람 승인 → 실행" (human-in-the-loop, review 패턴).
 * propose 로 초안을 만들면 방에 내용을 보여주고 확인을 받는다.
 * execute 는 초안을 만든 그 호출(callId)이 아닌 "다음 호출"에서만 허용된다
 * → 사람이 한 번은 답해야 실행되므로, 모델이 혼자 초안·실행을 연달아 할 수 없음(코드로 강제).
 *
 * 위험한 작업은 거절하지 않는다. 대신 초안에 리스크를 적고, 사람에게 그대로 보여준 뒤 승인받는다.
 * 승인 권한(approval):
 *  - anyone: 방에 있는 누구나 (캘린더 일정 등)
 *  - owner:  운영자만 (OWNER_USER_IDS) — 서버 명령, 외부 연결 추가, 비밀값을 쓰는 쓰기 요청
 *  - self:   초안을 요청한 본인만 — 내 데이터 삭제
 */

export type Approval = "anyone" | "owner" | "self";

export function owners(): string[] {
  return (process.env.OWNER_USER_IDS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
}

export interface PendingAction {
  id: string;
  chatId: string;
  callId: string;
  kind: string;
  payload: Record<string, unknown>;
  summary: string;
  risks: string[];
  approval: Approval;
  requestedBy: string;
  createdAt: number;
}

const FILE = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "pending.dry.json" : "pending.json");
const TTL = 24 * 3600_000;

function load(): PendingAction[] {
  try {
    return (JSON.parse(fs.readFileSync(FILE(), "utf8")) as PendingAction[]).filter((p) => Date.now() - p.createdAt < TTL);
  } catch {
    return [];
  }
}
function save(list: PendingAction[]) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(list, null, 2));
}

export function propose(
  chatId: string,
  callId: string,
  kind: string,
  payload: Record<string, unknown>,
  summary: string,
  opts: { risks?: string[]; approval?: Approval; requestedBy?: string } = {},
): PendingAction {
  const p: PendingAction = {
    id: crypto.randomBytes(2).toString("hex"), chatId, callId, kind, payload, summary,
    risks: opts.risks ?? [], approval: opts.approval ?? "anyone", requestedBy: opts.requestedBy ?? "", createdAt: Date.now(),
  };
  save([...load().filter((x) => !(x.chatId === chatId && x.kind === kind && x.summary === summary)), p]);
  return p;
}

export function listPending(chatId: string): PendingAction[] {
  return load().filter((p) => p.chatId === chatId);
}

/** 승인된 초안을 꺼냄. 같은 호출에서 만든 초안이거나, 승인 권한이 없는 사람이면 거부. */
export function take(chatId: string, callId: string, id: string, approverId = ""): PendingAction {
  const list = load();
  const p = list.find((x) => x.id === id && x.chatId === chatId);
  if (!p) throw new Error(`초안 ${id} 이 없음 (만료됐거나 이미 실행됨)`);
  if (p.callId === callId)
    throw new Error("방금 만든 초안은 바로 실행할 수 없음. 방 사람들에게 내용과 리스크를 보여주고 확인 답을 받은 뒤 다음 대화에서 실행해");
  if ((p.approval ?? "anyone") === "owner" && !owners().includes(approverId))
    throw new Error("이 작업은 운영자만 승인할 수 있음. 운영자에게 확인을 요청해");
  if (p.approval === "self" && p.requestedBy && p.requestedBy !== approverId)
    throw new Error("이 작업은 요청한 본인만 승인할 수 있음");
  save(list.filter((x) => x !== p));
  return p;
}

export function discard(chatId: string, id: string): boolean {
  const list = load();
  const next = list.filter((x) => !(x.id === id && x.chatId === chatId));
  save(next);
  return next.length !== list.length;
}

export function renderPending(chatId: string): string {
  const ps = listPending(chatId);
  return ps.length
    ? ps
        .map((p) => `- 초안 ${p.id} (${p.kind}, 승인: ${{ anyone: "누구나", owner: "운영자만", self: "요청자 본인만" }[p.approval ?? "anyone"]}): ${p.summary}${p.risks?.length ? ` / 리스크: ${p.risks.join("; ")}` : ""}`)
        .join("\n")
    : "";
}

/** 보드 승인함용: 모든 방의 초안 (호출하는 쪽에서 볼 수 있는 것만 거름) */
export function allPending(): PendingAction[] {
  return load();
}
