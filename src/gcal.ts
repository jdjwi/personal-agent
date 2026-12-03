/**
 * 구글 캘린더 정식 초대. 운영자 계정의 Apps Script 웹앱(scripts/gcal-bridge.gs.template)을 호출해서
 * 운영자 기본 캘린더에 일정을 만들고, 참석자에게 구글이 직접 초대를 보냄(수락/거절 버튼, 각자 캘린더에 자동 표시).
 */

const URL_ = (process.env.GCAL_URL ?? "").trim();
const TOKEN = (process.env.GCAL_TOKEN ?? "").trim();
/** 일정 주인(운영자). 이 주소는 이미 주최자라 참석자에서 뺌 */
const OWNER = (process.env.GCAL_OWNER_EMAIL ?? process.env.SMTP_USER ?? "").trim().toLowerCase();

export function gcalConfigured(): boolean {
  return Boolean(URL_ && TOKEN);
}

interface CalEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  guests: string[];
}

interface BridgeResult {
  ok: boolean;
  events?: CalEvent[];
  error?: string;
  id?: string;
  guests?: string[];
  start?: string;
  calendar?: string;
}

async function call(body: Record<string, unknown>): Promise<BridgeResult> {
  if (!gcalConfigured()) throw new Error("구글 캘린더 연결(GCAL_URL/GCAL_TOKEN)이 설정되지 않음");
  if (process.env.DRY_RUN === "1") {
    console.log("[DRY_RUN] gcal", JSON.stringify({ ...body, token: undefined }));
    return { ok: true, id: "dry-run-event", guests: (body.guests as string[]) ?? [] };
  }
  const res = await fetch(URL_, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, token: TOKEN }),
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let data: BridgeResult;
  try {
    data = JSON.parse(text) as BridgeResult;
  } catch {
    throw new Error(`캘린더 응답 이상 (HTTP ${res.status})`);
  }
  if (!data.ok) throw new Error(`캘린더 오류: ${data.error}`);
  return data;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function cleanGuests(emails: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const e of emails.map((x) => x.trim().toLowerCase())) {
    if (!EMAIL_RE.test(e)) throw new Error(`이메일 형식이 이상함: ${e}`);
    if (e === OWNER || seen.has(e)) continue;
    seen.add(e);
    out.push(e);
  }
  return out;
}

export async function createEvent(input: {
  title: string;
  start: string;
  end: string;
  location?: string;
  description?: string;
  guests: string[];
}): Promise<{ id: string; guests: string[] }> {
  const start = new Date(input.start);
  const end = new Date(input.end);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new Error("start/end 날짜 형식이 잘못됨");
  if (end <= start) throw new Error("end가 start보다 빠르거나 같음");
  if (start.getTime() < Date.now() - 60 * 60 * 1000) throw new Error("과거 시각으로는 일정을 만들 수 없음");
  const guests = cleanGuests(input.guests);
  if (guests.length > 15) throw new Error("참석자가 너무 많음 (최대 15명)");
  const r = await call({
    action: "create",
    title: input.title,
    start: start.toISOString(),
    end: end.toISOString(),
    location: input.location ?? "",
    description: input.description ?? "",
    guests,
  });
  return { id: r.id!, guests: r.guests ?? guests };
}

export async function addGuests(id: string, emails: string[]): Promise<string[]> {
  return (await call({ action: "add_guests", id, guests: cleanGuests(emails) })).guests ?? [];
}

export async function removeGuests(id: string, emails: string[]): Promise<string[]> {
  return (await call({ action: "remove_guests", id, guests: emails.map((e) => e.trim().toLowerCase()) })).guests ?? [];
}

export async function cancelEvent(id: string): Promise<void> {
  await call({ action: "cancel", id });
}

/** 운영자 캘린더의 일정 목록 (빈 시간 확인용). 최대 50개 */
export async function listEvents(from: string, to: string): Promise<CalEvent[]> {
  const a = new Date(from);
  const b = new Date(to);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b <= a) throw new Error("기간이 잘못됨");
  if (b.getTime() - a.getTime() > 62 * 86400_000) throw new Error("한 번에 최대 2달까지만 볼 수 있음");
  if (process.env.DRY_RUN === "1") return [];
  return (await call({ action: "list", start: a.toISOString(), end: b.toISOString() })).events ?? [];
}

export async function ping(): Promise<string> {
  return (await call({ action: "ping" })).calendar ?? "";
}
