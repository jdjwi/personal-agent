import "./bootstrap.ts"; // Vault 참조(.env 의 vault:NAME)를 가장 먼저 풀어둠
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import {
  KakaoTalkClient,
  KakaoTalkListener,
  KAKAO_MESSAGE_TYPE,
  classifyKakaoChat,
  type KakaoMessage,
  type KakaoTalkPushMessageEvent,
} from "agent-messenger/kakaotalk";
import { respond, type ChatAttachment, type ChatLine } from "./brain.ts";
import { dream } from "./dream.ts";
import { alertOwner } from "./ops.ts";
import { append as archive, chatIds, prune as pruneArchive } from "./archive.ts";
import { handleCommand, isCommand } from "./commands.ts";
import { startGateway } from "./gateway.ts";
import { resumeWatches } from "./cloud.ts";
import { ensureTunnel } from "./board/tunnel.ts";
import { loadSettings, loggedIn, saveSettings, setMessengerHooks } from "./messenger.ts";
import { backfill, hasDigest, localDay, makeDigest } from "./digest.ts";
import { takeDue } from "./tasks.ts";
import { check, stats } from "./budget.ts";
import { callNames, config, DATA_DIR } from "./config.ts";
import { addressesOther, isCalled, toBubbles } from "./trigger.ts";
import { owners } from "./pending.ts";
import { boardUrl } from "./commands.ts";
import { checkSmtp } from "./ops.ts";
import { log } from "./log.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const STATE_FILE = path.join(DATA_DIR, "state.json");
interface State {
  introduced: string[];
  /** 마지막으로 살아 있던 시각(epoch ms). 다시 켜졌을 때 꺼져 있던 동안 놓친 호출을 찾는 데 씀 */
  lastAlive?: number;
  /** 예산 초과 안내를 이미 보낸 (방|사유|날짜) */
  notified?: string[];
  /** 마지막 야간 기억 정리 날짜 */
  lastDream?: string;
  /** 최근 시작 시각들 (크래시 루프 감지) */
  starts?: number[];
  /** 방마다 이미 받은(처리한) 메시지: 가장 최근 시각(초)과 최근 log_id 들. 꺼져 있거나 끊긴 사이 놓친 메시지를 찾는 기준 */
  seen?: Record<string, { at: number; ids: string[] }>;
}
function loadState(): State {
  try {
    return { introduced: [], ...JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) };
  } catch {
    return { introduced: [] };
  }
}
function saveState(s: State) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

async function findChatId(client: KakaoTalkClient): Promise<string | null> {
  if (config.chatId) return config.chatId;
  // 보드에서 고른 방
  const picked = loadSettings().kakaoChatId;
  if (picked) return picked;
  const chats = await client.getChats({ all: true, resolveTitles: true });
  if (config.chatTitle) {
    const hit =
      chats.find((c) => c.title === config.chatTitle) ??
      chats.find((c) => (c.title ?? c.display_name ?? "").includes(config.chatTitle));
    if (hit) return hit.chat_id;
  }
  // 카톡 방 이름은 사람마다 따로라 제목이 안 맞을 수 있음 → 봇이 들어간 일반 단톡방이 하나뿐이면 그 방을 씀
  const groups = chats.filter((c) => classifyKakaoChat(c) === "group");
  if (groups.length === 1) return groups[0].chat_id;
  if (groups.length > 1) {
    log("단톡방이 여러 개라 자동 선택 불가. KAKAO_CHAT_ID 를 지정하세요:");
    for (const g of groups) log(`  ${g.chat_id}  ${g.title ?? g.display_name}`);
  }
  return null;
}

async function resolveChatId(client: KakaoTalkClient): Promise<string> {
  for (let i = 0; ; i++) {
    const id = await findChatId(client);
    if (id) {
      log(`대상 방: ${id} (.env 의 KAKAO_CHAT_ID 에 넣으면 시작이 빨라짐)`);
      return id;
    }
    if (i % 10 === 0) log("아직 초대된 단톡방이 없음. 초대될 때까지 30초마다 확인합니다…");
    await sleep(30_000);
  }
}

function describe(m: { message: string; type: number; attachment?: Record<string, unknown> | null }): string {
  if (m.message && (m.type === KAKAO_MESSAGE_TYPE.TEXT || m.type === KAKAO_MESSAGE_TYPE.REPLY)) return m.message;
  switch (m.type) {
    case KAKAO_MESSAGE_TYPE.PHOTO:
    case KAKAO_MESSAGE_TYPE.MULTIPHOTO:
      return "(사진)";
    case KAKAO_MESSAGE_TYPE.VIDEO:
      return "(동영상)";
    case KAKAO_MESSAGE_TYPE.FILE:
      return `(파일${m.attachment && typeof m.attachment.name === "string" ? `: ${m.attachment.name}` : ""})`;
    default:
      return m.message || "(이모티콘/기타)";
  }
}

const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 4_500_000;

/** 메시지 첨부에서 이미지 URL 들을 꺼냄 (사진 1장 / 여러 장 묶음). 큰 원본 대신 쓸 썸네일도 같이. */
function imageUrls(m: { type: number; attachment: Record<string, unknown> | null }): { full: string; thumb?: string }[] {
  const a = m.attachment;
  if (!a) return [];
  if (m.type === KAKAO_MESSAGE_TYPE.PHOTO && typeof a.url === "string") {
    return [{ full: a.url, thumb: typeof a.thumbnailUrl === "string" ? a.thumbnailUrl : undefined }];
  }
  if (m.type === KAKAO_MESSAGE_TYPE.MULTIPHOTO && Array.isArray(a.imageUrls)) {
    const thumbs = Array.isArray(a.thumbnailUrls) ? (a.thumbnailUrls as string[]) : [];
    return (a.imageUrls as string[]).map((full, i) => ({ full, thumb: thumbs[i] }));
  }
  return [];
}

type ImageMedia = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

async function fetchBytes(url: string, max: number): Promise<{ type: string; buf: Buffer } | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return null;
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len && len > max) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > max) return null;
    return { type: (res.headers.get("content-type") ?? "").split(";")[0].trim(), buf };
  } catch {
    return null;
  }
}

async function download(url: string): Promise<{ mediaType: ImageMedia; data: string } | null> {
  const r = await fetchBytes(url, MAX_IMAGE_BYTES);
  if (!r) return null;
  const mediaType = (["image/jpeg", "image/png", "image/gif", "image/webp"].includes(r.type) ? r.type : "image/jpeg") as ImageMedia;
  return { mediaType, data: r.buf.toString("base64") };
}

const MAX_FILE_BYTES = 15_000_000;
const TEXT_EXT = /\.(txt|md|csv|json|tsv|log|html?)$/i;

/** 카톡 파일 메시지(PDF·텍스트)를 첨부로 변환. 그 외 형식은 이름만. */
async function fileAttachment(m: { type: number; attachment: Record<string, unknown> | null }, label: string): Promise<ChatAttachment | null> {
  const a = m.attachment;
  if (m.type !== KAKAO_MESSAGE_TYPE.FILE || !a || typeof a.url !== "string") return null;
  const name = String(a.name ?? "파일");
  const mt = String(a.mt ?? "");
  const isPdf = mt === "application/pdf" || /\.pdf$/i.test(name);
  const isText = mt.startsWith("text/") || TEXT_EXT.test(name);
  if (!isPdf && !isText) return null;
  const r = await fetchBytes(a.url, MAX_FILE_BYTES);
  if (!r) return null;
  if (isPdf) return { kind: "pdf", label: `${label} (${name})`, data: r.buf.toString("base64") };
  return { kind: "text", label: `${label} (${name})`, data: r.buf.toString("utf8").slice(0, 200_000) };
}

export const VERSION = `personal-agent ${(JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version}`;

/** 시작할 때: 로그가 크면 돌리고, 짧은 시간에 여러 번 재시작되면(크래시 루프) 운영자에게 알림 */
function startupHousekeeping() {
  const logFile = path.join(DATA_DIR, "bot.log");
  try {
    if (fs.statSync(logFile).size > 5 * 1024 * 1024) fs.renameSync(logFile, `${logFile}.1`);
  } catch {
    /* 없음 */
  }
  const st = loadState();
  const now = Date.now();
  // 배포(scripts/deploy.sh) 뒤 10분 동안의 재시작은 세지 않음 (배포를 여러 번 하거나 배포 직후 한두 번 다시 켜지는 건 정상)
  let deploying = false;
  try {
    deploying = now - fs.statSync(path.join(DATA_DIR, ".deploying")).mtimeMs < 10 * 60_000;
  } catch {}
  st.starts = [...(st.starts ?? []).filter((t) => now - t < 10 * 60_000), ...(deploying ? [] : [now])];
  saveState(st);
  if (st.starts.length >= 4)
    void alertOwner("crashloop", `${config.botName}이(가) 계속 재시작되고 있어요`, `최근 10분 동안 ${st.starts.length}번 시작됨. ${path.join(DATA_DIR, "bot.log")} 를 확인해 주세요.`);
}

async function main() {
  startupHousekeeping();
  void checkSmtp();
  // 보드는 메신저보다 먼저 켬: 새로 설치한 사람이 보드에서 카카오톡을 연결할 수 있게
  let notifyRoom: ((chat: string | null, text: string) => Promise<void>) | null = null;
  resumeWatches();
  setInterval(() => void import("./cloud.ts").then((m) => m.expireStale()).catch(() => {}), 60 * 60_000);
  void import("./board/aside.ts").then((m) => m.reconcileAsideJobs()).catch(() => {});
  void ensureTunnel();
  // 법카 지출: 매일 저녁 9시 합계 (설정한 경우)
  setInterval(() => void import("./expenses.ts").then((m) => m.dailySummaryTick()).catch(() => {}), 5 * 60_000);
  startGateway({
    version: VERSION,
    notify: async (chat, text) => {
      if (!notifyRoom) throw new Error("메신저가 아직 연결되지 않았어요");
      await notifyRoom(chat, text);
    },
  });
  if (!loggedIn()) {
    log("카카오톡이 아직 연결되지 않았어요. 보드(설치 마무리 → 메신저 연결)에서 연결하면 바로 이어서 시작해요.");
    while (!loggedIn()) await sleep(3000);
    log("카카오톡 연결됨 — 시작합니다");
  }
  const client = await new KakaoTalkClient().login();
  const botId = client.getCredentials().userId;
  const names = callNames();

  // 단톡방은 초대될 때까지 백그라운드에서 찾음. 개인톡(1:1)은 바로 응답.
  let groupId: string | null = config.chatId || loadSettings().kakaoChatId || null;

  // 방 종류 캐시 (dm / group / open)
  const kinds = new Map<string, string>();
  const kindOf = async (chatId: string): Promise<string> => {
    if (!kinds.has(chatId)) {
      try {
        kinds.set(chatId, classifyKakaoChat(await client.getChat(chatId)));
      } catch {
        return "unknown";
      }
    }
    return kinds.get(chatId)!;
  };

  // 닉네임 캐시 (author_name 이 null 로 오는 경우 대비)
  const nick = new Map<string, string>();
  // 개인톡은 단톡방 멤버만 허용 (번호를 아는 낯선 사람이 비용을 쓰지 못하게)
  const groupMembers = new Set<string>(
    (process.env.DM_ALLOW_USER_IDS ?? "").split(",").map((x) => x.trim()).filter(Boolean),
  );
  const refreshMembers = async (chatId: string) => {
    try {
      for (const m of await client.getMembers(chatId)) {
        nick.set(m.user_id, m.nickname);
        if (chatId === groupId) groupMembers.add(m.user_id);
      }
    } catch (err) {
      log("멤버 목록 갱신 실패(무시):", (err as Error).message);
    }
  };
  const nameOf = (id: number | string, fallback: string | null) => fallback ?? nick.get(String(id)) ?? "누군가";

  // 방마다 한 번에 하나씩 처리 (동시에 여러 명이 불러도 순서대로)
  const queues = new Map<string, Promise<void>>();
  const enqueue = (chatId: string, job: () => Promise<void>) => {
    const next = (queues.get(chatId) ?? Promise.resolve()).then(job).catch((err) => log("작업 실패:", err));
    queues.set(chatId, next);
  };

  /** 말풍선 안에 "@닉네임" 이 있으면 실제 카톡 멘션(알림 가는 태그)으로 붙임 */
  const mentionsFor = (text: string) => {
    const out: { user_id: string; name: string }[] = [];
    const used = new Set<string>();
    for (const [uid, name] of nick) {
      if (uid === botId || !name || used.has(name)) continue;
      if (text.includes(`@${name}`)) {
        out.push({ user_id: uid, name });
        used.add(name);
      }
    }
    return out;
  };

  const send = async (chatId: string, text: string) => {
    const bubbles = toBubbles(text);
    for (const [i, b] of bubbles.entries()) {
      if (i > 0) await sleep(700 + Math.min(b.length * 15, 1500));
      const mentions = mentionsFor(b);
      let res;
      try {
        res = await client.sendMessage(chatId, b, mentions.length ? { mentions } : undefined);
      } catch (err) {
        log("멘션 포함 전송 실패, 멘션 없이 재시도:", (err as Error).message);
        res = await client.sendMessage(chatId, b);
      }
      if (!res.success) log("전송 실패:", res);
      else claim(chatId, res.log_id, Math.floor(Date.now() / 1000));
      if (res.success) archive(chatId, { logId: res.log_id, at: Math.floor(Date.now() / 1000), author: config.botName, authorId: botId, text: b, bot: true });
    }
  };

  // 사람처럼 읽음 처리 (카톡의 숫자 1 이 사라짐). 메시지가 몰려도 3초에 한 번만.
  const readTimers = new Map<string, NodeJS.Timeout>();
  const markReadSoon = (chatId: string, logId: string) => {
    clearTimeout(readTimers.get(chatId));
    readTimers.set(chatId, setTimeout(() => void client.markRead(chatId, logId).catch(() => {}), 3000));
  };

  const memberNames = () => [...groupMembers].map((id) => nick.get(id)).filter((n): n is string => !!n);

  // ── 이미 받은 메시지 기록 (실시간으로 받은 것과 따라잡기로 찾은 것이 두 번 처리되지 않게) ──
  const seen = new Map<string, { at: number; ids: Set<string> }>(
    Object.entries(loadState().seen ?? {}).map(([c, v]) => [c, { at: v.at, ids: new Set(v.ids) }]),
  );
  /** 켜질 때의 기준점 (켜진 뒤 실시간 메시지가 들어와도 꺼져 있던 동안의 메시지를 찾을 수 있게) */
  const bootSeen = new Map([...seen].map(([c, v]) => [c, v.at]));
  let seenDirty: NodeJS.Timeout | null = null;
  const persistSeen = () => {
    if (seenDirty) return;
    seenDirty = setTimeout(() => {
      seenDirty = null;
      const st = loadState();
      st.seen = Object.fromEntries([...seen].map(([c, v]) => [c, { at: v.at, ids: [...v.ids].slice(-300) }]));
      saveState(st);
    }, 1000);
  };
  /** 처음 보는 메시지면 true (그리고 본 것으로 표시). 이미 본 거면 false. */
  function claim(chatId: string, logId: string, sentAt: number): boolean {
    let r = seen.get(chatId);
    if (!r) seen.set(chatId, (r = { at: 0, ids: new Set() }));
    if (r.ids.has(String(logId))) return false;
    r.ids.add(String(logId));
    if (r.ids.size > 400) r.ids = new Set([...r.ids].slice(-300));
    r.at = Math.max(r.at, sentAt);
    persistSeen();
    return true;
  }

  /** 사진/파일 메시지 설명 (봇이 이미 답한 뒤의 예전 사진이면 표시) */
  const PHOTO_TYPES: number[] = [KAKAO_MESSAGE_TYPE.PHOTO, KAKAO_MESSAGE_TYPE.MULTIPHOTO];

  const handle = async (events: KakaoTalkPushMessageEvent[], route: "dm" | "group" | "followup") => {
    const where: "dm" | "group" = route === "dm" ? "dm" : "group";
    const ev = events[events.length - 1];
    const chatId = ev.chat_id;
    if (!nick.has(String(ev.author_id)) && !ev.author_name) await refreshMembers(chatId);
    const caller = nameOf(ev.author_id, ev.author_name);
    const said = events.map((e) => describe({ message: e.message, type: e.message_type, attachment: e.attachment }));
    log(`[${where}] ${caller}: ${said.join(" / ").slice(0, 120)}${events.length > 1 ? ` (메시지 ${events.length}개 묶음)` : ""}`);
    client.sendTyping(chatId).catch(() => {});

    const history: KakaoMessage[] = (await client.getMessages(chatId, { count: config.historyCount })).sort((a, b) => a.sent_at - b.sent_at);
    for (const e of events) {
      if (!history.some((m) => m.log_id === e.log_id))
        history.push({ ...e, type: e.message_type } as unknown as KakaoMessage);
    }
    history.sort((a, b) => a.sent_at - b.sent_at);
    // 봇의 마지막 답 이후에 온 사진만 새로 보여줌. 그 전 사진은 이미 본 것이라 "(앞서 받은 사진)"으로만.
    const lastBotAt = Math.max(0, ...history.filter((m) => String(m.author_id) === botId && m.sent_at < events[0].sent_at).map((m) => m.sent_at));
    const lines: ChatLine[] = history.map((m) => ({
      author: nameOf(m.author_id, m.author_name),
      text: PHOTO_TYPES.includes(m.type) && m.sent_at <= lastBotAt ? "(앞서 받은 사진)" : describe(m),
      sentAt: m.sent_at,
      isBot: String(m.author_id) === botId,
    }));

    // 새 사진(최대 4장)·파일(최대 2개)을 같이 보여줌. 최신 것부터, 봇의 마지막 답 이후 + 15분 안 것만.
    const images: ChatAttachment[] = [];
    let files = 0;
    const fmt = (t: number) => new Date(t * 1000).toLocaleString("ko-KR", { timeZone: config.timezone, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
    outer: for (const m of [...history].reverse()) {
      if (m.sent_at <= lastBotAt || ev.sent_at - m.sent_at > 15 * 60) break;
      if (String(m.author_id) === botId) continue;
      if (m.type === KAKAO_MESSAGE_TYPE.FILE && files < 2) {
        const f = await fileAttachment(m, `[${fmt(m.sent_at)}] ${nameOf(m.author_id, m.author_name)}이(가) 보낸 파일`);
        if (f) {
          images.push(f);
          files++;
        }
      }
      for (const u of imageUrls(m)) {
        if (images.length >= MAX_IMAGES) break outer;
        const img = (await download(u.full)) ?? (u.thumb ? await download(u.thumb) : null);
        if (img) images.push({ kind: "image", label: `[${fmt(m.sent_at)}] ${nameOf(m.author_id, m.author_name)}이(가) 보낸 사진`, ...img });
      }
    }
    if (images.length) log(`첨부 ${images.length}개 (사진 ${images.length - files}, 파일 ${files})`);

    try {
      const late = Date.now() / 1000 - events[0].sent_at > 90;
      const body = said.join("\n");
      const notes = [
        events.length > 1 ? "(참고: 같은 사람이 이어서 보낸 메시지 여러 개야. 하나씩 따로 답하지 말고 한 번에 묶어서 답해.)" : "",
        late ? `(참고: 이 메시지는 ${Math.round((Date.now() / 1000 - events[0].sent_at) / 60)}분 전에 왔는데, 그동안 너는 꺼져 있거나 연결이 끊겨 있었어. 늦어서 미안하다고 아주 짧게 말하고 답해. 그 사이 대화에서 이미 해결된 얘기면 답하지 말고 정확히 [PASS] 만 출력해.)` : "",
        route === "followup"
          ? "(참고: 태그 없이 온 메시지야. 방금 너와 하던 대화에 이어서 너한테 하는 말일 때만 답해. 다른 사람을 부르거나, 사람들끼리 하는 말이거나, 맞장구·감탄(ㅋㅋ, 오, 그렇구나)처럼 답할 필요가 없으면 정확히 [PASS] 만 출력해. 애매하면 [PASS].)"
          : "",
      ].filter(Boolean);
      const callText = [body, ...notes].join("\n\n");
      const { text: reply } = await respond({
        log: lines, caller, callText, where, chatId, attachments: images, userId: String(ev.author_id), members: memberNames(),
      });
      if (reply && !reply.trim().startsWith("[PASS]")) {
        await send(chatId, reply);
        lastReply.set(chatId, { userId: String(ev.author_id), at: Date.now() });
      } else {
        log("답할 필요 없음 → 답 안 함");
        if (route === "followup") lastReply.delete(chatId);
      }
    } catch (err) {
      if (err instanceof Anthropic.APIError) log(`Claude API 오류 ${err.status}:`, err.message);
      else log("응답 생성 실패:", err);
      await send(chatId, "앗 잠깐 오류가 났어요. 조금 있다가 다시 불러주세요!");
    }
  };

  const introduce = async (chatId: string) => {
    const state = loadState();
    if (state.introduced.includes(chatId)) return;
    await send(
      chatId,
      `안녕하세요! 이 방에 새로 들어온 AI 에이전트 ${config.botName}입니다 ㅎㅎ\n\n@${config.botName} 또는 "${config.botName}야"로 불러주시면 일정 잡기, 구글 캘린더 초대, 알림, 검색, 지난 대화 찾기, 정리 같은 거 도와드릴게요.\n\n캘린더 초대 받으실 이메일은 저한테 한 번 알려주시면 기억해 둘게요!`,
    );
    state.introduced.push(chatId);
    saveState(state);
  };

  const listener = new KakaoTalkListener(client);

  listener.on("connected", (info) =>
    log(`연결됨 (bot userId ${info.userId}). 개인톡 + ${groupId ? `단톡방 ${groupId}` : "초대 대기 중인 단톡방"} 듣는 중. 호출어: ${names.join(", ")}`),
  );

  // 예산/호출 한도 확인. 막히면 매번 짧은 정해진 답(AI 안 부름, 비용 0)을 보냄 — 같은 사람에게는 10분에 한 번.
  const blockedNotice = new Map<string, number>();
  const gate = async (ev: KakaoTalkPushMessageEvent): Promise<boolean> => {
    const g = check(String(ev.author_id));
    if (g.ok) {
      const s = stats();
      if (s.monthUsd >= config.budget.monthlyUsd * 0.8) {
        const key = `${groupId}|month80|${new Date().toISOString().slice(0, 7)}`;
        const st = loadState();
        if (groupId && !(st.notified ?? []).includes(key)) {
          st.notified = [...(st.notified ?? []), key];
          saveState(st);
          enqueue(groupId, () => send(groupId!, `참고로 이번 달 ${config.botName} 예산의 80%를 썼어요 ($${s.monthUsd.toFixed(2)} / $${config.budget.monthlyUsd}).`));
        }
      }
      return true;
    }
    log(`차단(${g.reason}) by ${ev.author_id}`);
    const key = `${ev.chat_id}|${ev.author_id}`;
    if (Date.now() - (blockedNotice.get(key) ?? 0) < 10 * 60_000) return false;
    blockedNotice.set(key, Date.now());
    const isOwner = owners().includes(String(ev.author_id));
    const budgetish = g.reason !== "user_rate";
    const extra = isOwner && budgetish ? `\n\n한도는 보드 '사용량'에서 바로 올릴 수 있어요: ${boardUrl()}\n(로그인은 저한테 개인톡으로 /보드)` : "";
    enqueue(ev.chat_id, () => send(ev.chat_id, g.message + extra));
    return false;
  };

  const lastReply = new Map<string, { userId: string; at: number }>();
  const route = async (ev: KakaoTalkPushMessageEvent): Promise<"dm" | "group" | "followup" | null> => {
    if (String(ev.author_id) === botId) return null;
    if (isCommand(ev.message ?? "")) return null;
    const kind = await kindOf(ev.chat_id);
    if (kind === "dm") {
      if (!groupMembers.has(String(ev.author_id))) {
        log(`단톡방 멤버가 아닌 사람의 개인톡 무시: ${ev.author_id}`);
        return null;
      }
      return "dm";
    }
    if (ev.chat_id === groupId && isCalled(ev, botId, names)) return "group";
    // 이어지는 대화: 봇이 방금(3분 안) 답했거나 지금 답하는 중인 그 사람이 태그 없이 이어 말하면, 봇에게 하는 말인지 모델이 판단.
    // 다른 멤버를 부르는 말("지은아 ~")은 사람끼리 하는 말이라 아예 안 봄.
    if (ev.chat_id !== groupId) return null;
    const last = lastReply.get(ev.chat_id);
    const recent = last && last.userId === String(ev.author_id) && Date.now() - last.at < 3 * 60 * 1000;
    const busy = active.has(`${ev.chat_id}|${ev.author_id}`);
    if (!recent && !busy) return null;
    const others = [...groupMembers].filter((id) => id !== String(ev.author_id) && id !== botId).map((id) => nick.get(id) ?? "");
    if (addressesOther(ev.message ?? "", others)) return null;
    return "followup";
  };

  const shouldArchive = async (ev: KakaoTalkPushMessageEvent) =>
    ev.chat_id === groupId || ((await kindOf(ev.chat_id)) === "dm" && groupMembers.has(String(ev.author_id)));

  // ── 같은 사람이 연달아 보낸 메시지는 잠깐 기다렸다가 한 번에 처리 (사진 + 글 여러 줄에 답이 여러 개 가지 않게) ──
  const BATCH_WAIT = 4500;
  const BATCH_MAX = 10_000;
  const batches = new Map<string, { events: KakaoTalkPushMessageEvent[]; first: number; timer?: NodeJS.Timeout }>();
  /** 지금 처리 중이거나 차례를 기다리는 (방|사람) — 그 사이 온 말은 이어지는 대화로 봄 */
  const active = new Map<string, number>();
  const addToBatch = (ev: KakaoTalkPushMessageEvent) => {
    const key = `${ev.chat_id}|${ev.author_id}`;
    let b = batches.get(key);
    if (!b) batches.set(key, (b = { events: [], first: Date.now() }));
    b.events.push(ev);
    clearTimeout(b.timer);
    b.timer = setTimeout(() => void flush(key).catch((err) => log("묶음 처리 실패:", err)), Math.max(0, Math.min(BATCH_WAIT, b.first + BATCH_MAX - Date.now())));
  };
  const flush = async (key: string) => {
    const b = batches.get(key);
    batches.delete(key);
    if (!b) return;
    let where: "dm" | "group" | "followup" | null = null;
    for (const e of b.events) {
      const r = await route(e);
      if (r === "dm" || r === "group") where = r;
      else if (r === "followup" && !where) where = r;
    }
    if (!where) return;
    const last = b.events[b.events.length - 1];
    if (!(await gate(last))) return;
    const w = where;
    active.set(key, (active.get(key) ?? 0) + 1);
    enqueue(last.chat_id, async () => {
      try {
        await handle(b.events, w);
      } finally {
        const n = (active.get(key) ?? 1) - 1;
        if (n <= 0) active.delete(key);
        else active.set(key, n);
      }
    });
  };

  /** 실시간으로 받았든 따라잡기로 찾았든 메시지 하나를 처리하는 곳 */
  const onMessage = async (ev: KakaoTalkPushMessageEvent) => {
    if (!claim(ev.chat_id, ev.log_id, ev.sent_at)) return; // 이미 처리함
    if (String(ev.author_id) === botId) return;
    // /vault 같은 명령은 AI 를 거치지 않고 코드가 처리, 원문은 아카이브에 남기지 않음
    if (isCommand(ev.message ?? "")) {
      const kind = await kindOf(ev.chat_id);
      const listened = ev.chat_id === groupId || (kind === "dm" && groupMembers.has(String(ev.author_id)));
      if (!listened) return;
      archive(ev.chat_id, { logId: ev.log_id, at: ev.sent_at, author: nameOf(ev.author_id, ev.author_name), authorId: String(ev.author_id), text: "[명령 — 내용 가림]" });
      markReadSoon(ev.chat_id, ev.log_id);
      const reply = handleCommand(ev.message, { userId: String(ev.author_id), where: kind === "dm" ? "dm" : "group", name: nameOf(ev.author_id, ev.author_name) });
      enqueue(ev.chat_id, () => send(ev.chat_id, reply));
      return;
    }
    if (await shouldArchive(ev)) {
      archive(ev.chat_id, {
        logId: ev.log_id, at: ev.sent_at, author: nameOf(ev.author_id, ev.author_name), authorId: String(ev.author_id),
        text: describe({ message: ev.message, type: ev.message_type, attachment: ev.attachment }),
      });
      markReadSoon(ev.chat_id, ev.log_id);
      addToBatch(ev);
    }
  };
  listener.on("message", (ev) => void onMessage(ev).catch((err) => log("메시지 처리 실패:", err)));

  listener.on("member_joined", (ev) => {
    if (ev.chat_id === groupId) void refreshMembers(ev.chat_id);
  });

  // 끊기면 지수 백오프로 재연결. KICKOUT(다른 기기가 태블릿 슬롯을 가져감)은 error 로 오고 종료 → launchd 가 재시작.
  let reconnecting = false;
  listener.on("disconnected", async () => {
    if (reconnecting) return;
    reconnecting = true;
    log("연결 끊김, 재연결 시도");
    const cutAt = Math.floor(Date.now() / 1000) - 60;
    const snap = new Map([...seen].map(([c, v]) => [c, v.at]));
    for (let attempt = 0; ; attempt++) {
      try {
        await sleep(Math.min(1000 * 2 ** attempt, 60_000));
        await client.acquireSession();
        log("재연결 성공");
        // 끊겨 있던 사이 온 메시지 다시 확인
        setTimeout(() => void catchUp("재연결", (c) => Math.min(snap.get(c) ?? cutAt, cutAt)).catch((err) => log("놓친 메시지 확인 실패:", err)), 3000);
        break;
      } catch (err) {
        log(`재연결 실패 (${attempt + 1}회):`, (err as Error).message);
        if (attempt === 5) void alertOwner("reconnect", "카톡 재연결이 계속 실패해요", `재연결 6회 실패: ${(err as Error).message}\n인터넷 연결을 확인하거나, 오래 계속되면 재로그인이 필요할 수 있어요.`);
      }
    }
    reconnecting = false;
  });

  listener.on("error", async (err) => {
    log("리스너 오류, 종료:", err.message);
    await alertOwner("listener", "카톡 연결이 끊겼어요", `${err.message}\n다른 기기가 봇 계정의 태블릿 슬롯에 로그인했거나 세션이 만료됐을 수 있어요. 자동 재시작을 시도합니다. 계속되면 scripts/emulator.sh 로 에뮬레이터를 켜고 재로그인하세요.`);
    process.exit(1);
  });

  const shutdown = () => {
    listener.stop();
    client.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await listener.start();

  // 예약 작업 스케줄러 (30초마다). message 는 그대로 보내고, agent 는 김비서가 직접 일한 결과를 보냄.
  const runAgentTask = async (chatId: string, prompt: string, createdBy?: string) => {
    const g = check("scheduler");
    if (!g.ok) {
      log(`예약 AI 작업 건너뜀(${g.reason})`);
      return;
    }
    const history = (await client.getMessages(chatId, { count: 20 })).sort((a, b) => a.sent_at - b.sent_at);
    const lines: ChatLine[] = history.map((m) => ({
      author: nameOf(m.author_id, m.author_name), text: describe(m), sentAt: m.sent_at, isBot: String(m.author_id) === botId,
    }));
    const kind = await kindOf(chatId);
    const { text } = await respond({
      log: lines, caller: "예약 작업", callText: prompt, where: kind === "dm" ? "dm" : "group", chatId,
      userId: "scheduler", members: memberNames(), scheduled: true,
      // 개인톡 예약 작업은 만든 사람을 대신해서 (예: "매일 아침 내 컨디션 알려줘" → 그 사람 건강 데이터)
      ...(kind === "dm" && createdBy && createdBy !== "migrated" ? { actingFor: createdBy } : {}),
    });
    if (text && !text.startsWith("[PASS]")) await send(chatId, text);
  };
  setInterval(() => {
    const { due, stale } = takeDue();
    for (const t of stale) log(`너무 늦어서 버린 작업: ${t.id} ${t.next} ${t.text.slice(0, 40)}`);
    for (const t of due) {
      log(`예약 작업 실행: ${t.id} (${t.kind}) → ${t.chatId}`);
      enqueue(t.chatId, () => (t.kind === "agent" ? runAgentTask(t.chatId, t.text, t.createdBy) : send(t.chatId, t.text)));
    }
  }, 30_000);

  // 하루 요약: 새벽 4시 이후 전날 요약이 없으면 만듦 (30분마다 확인)
  const digestTick = async () => {
    const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: config.timezone, hour: "numeric", hour12: false }).format(new Date()));
    if (hour < 4) return;
    const yesterday = localDay(new Date(Date.now() - 86400_000));
    for (const chatId of [groupId, ...[...kinds.entries()].filter(([, k]) => k === "dm").map(([c]) => c)]) {
      if (!chatId || hasDigest(chatId, yesterday)) continue;
      try {
        if (await makeDigest(chatId, yesterday)) log(`하루 요약 생성: ${chatId} ${yesterday}`);
      } catch (err) {
        log("하루 요약 실패:", (err as Error).message);
      }
    }
    // 야간 기억 정리 (하루 한 번, 방마다 따로 — 각 방의 요약으로 그 방의 기억만 정리)
    const st = loadState();
    if (groupId && st.lastDream !== yesterday) {
      st.lastDream = yesterday;
      saveState(st);
      const rooms = [groupId, ...[...kinds.entries()].filter(([, k]) => k === "dm").map(([c]) => c)];
      for (const chatId of rooms) {
        try {
          const changes = await dream(chatId);
          log(`기억 정리(${chatId}): ${changes.length ? changes.join(" / ") : "변경 없음"}`);
        } catch (err) {
          log("기억 정리 실패:", (err as Error).message);
        }
      }
    }
  };
  // 보관 기간 정리 (하루 한 번): 대화 기록·실행 기록·사용량 기록
  const retentionTick = () => {
    const days = Number(process.env.RETENTION_DAYS ?? 90);
    const st = loadState() as State & { lastRetention?: string };
    const today = localDay();
    if (st.lastRetention === today) return;
    st.lastRetention = today;
    saveState(st);
    let n = 0;
    for (const c of chatIds()) n += pruneArchive(c, days);
    for (const f of ["traces.jsonl", "usage.jsonl", "memory-changes.jsonl", "vault-audit.jsonl"]) {
      const p = path.join(DATA_DIR, f);
      try {
        const cutoff = new Date(Date.now() - (f === "usage.jsonl" ? 400 : days) * 86400_000).toISOString();
        const lines = fs.readFileSync(p, "utf8").split("\n").filter(Boolean);
        const keep = lines.filter((l) => (JSON.parse(l) as { ts?: string }).ts! >= cutoff);
        if (keep.length !== lines.length) fs.writeFileSync(p, keep.join("\n") + (keep.length ? "\n" : ""));
      } catch {
        /* 없음 */
      }
    }
    if (n) log(`보관 기간(${days}일) 지난 메시지 ${n}개 삭제`);
  };
  setInterval(() => void digestTick(), 30 * 60_000);
  setInterval(retentionTick, 60 * 60_000);
  retentionTick();

  // 보드의 "단톡방 고르기"와 연결
  setMessengerHooks({
    listRooms: async () =>
      (await client.getChats({ all: true, resolveTitles: true })).map((c) => ({
        id: c.chat_id, title: c.title ?? c.display_name ?? "(이름 없음)", members: c.active_members ?? 0, kind: classifyKakaoChat(c),
      })),
    useRoom: async (id, title) => {
      saveSettings({ ...loadSettings(), kakaoChatId: id, kakaoChatTitle: title });
      if (groupId === id) return;
      const first = groupId === null;
      groupId = id;
      log(`단톡방 변경 (보드): ${id} ${title}`);
      if (!first) {
        // 이미 시작했으면 바로 바꿔 듣고 인사
        await refreshMembers(id);
        await introduce(id);
      }
    },
    currentRoom: () => groupId,
    // 대화 처리 자체가 그 방 큐 안에서 돌고 있어서, 여기서 큐에 다시 넣으면 서로 기다림 → 바로 보냄
    sendPhoto: async (chatId, png, caption) => {
      const r = await client.sendPhoto(chatId, png, `screen-${Date.now()}.png`);
      if (!r.success) throw new Error("사진 전송 실패");
      if (caption) await send(chatId, caption);
    },
  });
  notifyRoom = async (chat, text) => {
    const target = chat ?? groupId;
    if (!target) throw new Error("아직 단톡방이 정해지지 않았어요");
    if (target !== groupId && (await kindOf(target)) !== "dm") throw new Error("알 수 없는 방");
    enqueue(target, () => send(target, text));
  };

  if (!groupId) groupId = await resolveChatId(client);
  log(`단톡방 연결: ${groupId}`);
  // 보드에 보일 방 이름을 기억 (처음 한 번)
  if (!loadSettings().kakaoChatTitle) {
    try {
      const c = await client.getChat(groupId);
      saveSettings({ ...loadSettings(), kakaoChatId: groupId, kakaoChatTitle: c.title ?? c.display_name ?? undefined });
    } catch {}
  }
  await refreshMembers(groupId);
  await introduce(groupId);
  // 최근 카톡 메시지를 아카이브에 채움 (꺼져 있던 동안 / CSV 이후 공백 메우기)
  try {
    for (const m of await client.getMessages(groupId, { count: 150 })) {
      archive(groupId, {
        logId: m.log_id, at: m.sent_at, author: String(m.author_id) === botId ? config.botName : nameOf(m.author_id, m.author_name),
        authorId: String(m.author_id), text: describe(m), bot: String(m.author_id) === botId,
      });
    }
  } catch (err) {
    log("아카이브 채우기 실패:", (err as Error).message);
  }
  backfill(groupId, 10)
    .then((n) => n && log(`지난 대화 요약 ${n}일치 생성`))
    .catch((err) => log("요약 백필 실패:", (err as Error).message));

  // ── 놓친 메시지 따라잡기 ──
  // 방마다 마지막으로 받은 메시지(seen) 이후의 메시지를 다시 봐서, 아직 처리 안 한 건 실시간으로 온 것처럼 처리한다.
  // 켤 때, 다시 연결됐을 때, 잠자기에서 깼을 때, 그리고 연결이 조용히 죽는 경우를 대비해 2분마다.
  const prevAliveSec = Math.floor((loadState().lastAlive ?? Date.now() - 10 * 60_000) / 1000);
  let catching = false;
  /** sinceFor: 방마다 어디서부터 다시 볼지(초). 없으면 정기 확인 — 마지막으로 본 메시지 이후만 가볍게. */
  async function catchUp(reason: string, sinceFor?: (chatId: string) => number) {
    if (catching) return;
    catching = true;
    try {
      const nowSec = Date.now() / 1000;
      let found = 0;
      for (const c of await client.getChats()) {
        if (c.chat_id !== groupId && classifyKakaoChat(c) !== "dm") continue;
        if (!c.last_message) continue;
        const since = sinceFor ? sinceFor(c.chat_id) : (seen.get(c.chat_id)?.at ?? prevAliveSec);
        // 정기 확인은 마지막 메시지가 이미 본 것보다 새로울 때만 (가볍게)
        if (sinceFor ? c.last_message.sent_at < since : c.last_message.sent_at <= since) continue;
        const msgs = (await client.getMessages(c.chat_id, { count: 50 }))
          .filter((m) => m.sent_at >= since && nowSec - m.sent_at < 12 * 3600 && !seen.get(c.chat_id)?.ids.has(String(m.log_id)))
          .sort((a, b) => a.sent_at - b.sent_at);
        for (const m of msgs) {
          if (String(m.author_id) !== botId) found++;
          await onMessage({
            type: "MSG", chat_id: c.chat_id, log_id: m.log_id, author_id: m.author_id, author_name: m.author_name,
            message: m.message, message_type: m.type, attachment: m.attachment, sent_at: m.sent_at, mentions: m.mentions,
          } as KakaoTalkPushMessageEvent);
        }
      }
      if (found) log(`놓친 메시지 ${found}개 찾음 (${reason})`);
    } finally {
      catching = false;
    }
  }

  let lastBeat = Date.now();
  const beat = () => {
    const now = Date.now();
    // 30초마다 도는데 3분 넘게 비었으면 Mac 이 잠들어 있었던 것 → 재연결 기다렸다가 놓친 메시지 처리
    if (now - lastBeat > 3 * 60 * 1000) {
      log("잠자기에서 깨어남");
      const slept = Math.floor(lastBeat / 1000) - 60;
      setTimeout(() => void catchUp("잠자기에서 깸", (c) => Math.min(seen.get(c)?.at ?? slept, slept)).catch((err) => log("놓친 메시지 확인 실패:", err)), 20_000);
    }
    lastBeat = now;
    const st = loadState();
    st.lastAlive = now;
    saveState(st);
  };
  beat();
  setInterval(beat, 30_000);
  await catchUp("시작", (c) => Math.min(bootSeen.get(c) ?? prevAliveSec, prevAliveSec)).catch((err) => log("놓친 메시지 확인 실패:", err));
  setInterval(() => void catchUp("정기 확인").catch((err) => log("놓친 메시지 확인 실패:", err)), 2 * 60_000);
}

main().catch(async (err) => {
  log("시작 실패:", err);
  const msg = (err as Error)?.message ?? String(err);
  if (/token|login|auth|-950/i.test(msg))
    await alertOwner("login", "카톡 재로그인이 필요해요", `${msg}\nscripts/emulator.sh 로 에뮬레이터를 켠 뒤, 터미널에서 봇 로그인(scripts/login-bot.ts)을 다시 해주세요.`);
  process.exit(1);
});
