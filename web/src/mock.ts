import type {
  WellnessStatus,
  Expense,
  ExpenseSettings,
  AsideJob,
  MessengerState,
  OpsHealth,
  BoardAccess,
  BudgetUpdate,
  MemoryRoom,
  SkillView,
  TaskView,
  CatalogService,
  ChatCard,
  ChatMessage,
  ComputerView,
  PendingView,
  ProviderView,
  SecretView,
  LoginView,
  LoginPresetView,
  SetupStepId,
  StepStatus,
  UsageDay,
  UsageView,
  PhoneView,
  SmsSetup,
} from "../../src/board/types.ts";

/** a receipt-like picture for the image card fixture (the real one is a PNG from the phone) */
const receiptImage = () =>
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640" viewBox="0 0 360 640"><rect width="360" height="640" fill="#fff"/><text x="24" y="56" font-family="sans-serif" font-size="20" font-weight="600" fill="#0a1217">영수증</text><text x="24" y="88" font-family="sans-serif" font-size="13" fill="#686d70">바나프레소 강남역점 · 2026.12.01 08:42</text>` +
      [["아이스 아메리카노", "2,000"], ["카페라떼", "2,800"], ["크로플", "3,500"]].map(([n, p], i) => `<text x="24" y="${140 + i * 36}" font-family="sans-serif" font-size="15" fill="#0a1217">${n}</text><text x="336" y="${140 + i * 36}" text-anchor="end" font-family="sans-serif" font-size="15" fill="#0a1217">${p}</text>`).join("") +
      `<line x1="24" y1="262" x2="336" y2="262" stroke="#e5e5e5"/><text x="24" y="296" font-family="sans-serif" font-size="16" font-weight="600" fill="#0a1217">합계</text><text x="336" y="296" text-anchor="end" font-family="sans-serif" font-size="16" font-weight="600" fill="#0a1217">8,300원</text><text x="24" y="336" font-family="sans-serif" font-size="12" fill="#686d70">카드 승인 · 신한 ****1234</text></svg>`,
  );
import type { BoardApi } from "./api.ts";

/**
 * Fixtures for ?mock=1 (and dev without a gateway). Scenes: ?scene=fresh | mid (default) | done | installing | chat.
 * Prices and regions here are illustrative; the real dialog shows the provider's own numbers after its token is saved.
 */
const scene = new URLSearchParams(location.search).get("scene") ?? "mid";
/** ?as=member shows a member's board (no operator-only parts) */
const asMember = new URLSearchParams(location.search).get("as") === "member";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now();

const svc = (id: string, name: string, description: string, category: CatalogService["category"], auth: CatalogService["auth"] = "oauth", extra: Partial<CatalogService> = {}): CatalogService => ({
  id, name, description, category, auth, url: `https://mcp.${id}.com/mcp`, connected: false, ...extra,
});

const services: CatalogService[] = [
  svc("notion", "Notion", "문서와 데이터베이스를 찾고, 읽고, 새 페이지를 써요", "업무"),
  svc("linear", "Linear", "이슈를 찾고 만들고, 상태와 담당자를 바꿔요", "업무"),
  svc("github", "GitHub", "저장소, 이슈, PR을 읽고 코멘트를 남겨요", "개발", "token", { tokenHelpUrl: "https://github.com/settings/personal-access-tokens/new" }),
  svc("atlassian", "Jira · Confluence", "Jira 이슈와 Confluence 문서를 찾고 써요", "업무"),
  svc("monday", "monday.com", "보드와 아이템을 보고 업데이트해요", "업무"),
  svc("granola", "Granola", "회의 노트와 결정 사항을 찾아요", "업무"),
  svc("canva", "Canva", "디자인을 찾고 새 디자인을 만들어요", "디자인"),
  svc("webflow", "Webflow", "사이트와 CMS 항목을 보고 고쳐요", "디자인"),
  svc("intercom", "Intercom", "고객 대화와 문의 내역을 찾아요", "업무"),
  svc("sentry", "Sentry", "오류와 이슈를 찾아 원인을 같이 봐요", "개발"),
  svc("vercel", "Vercel", "배포 상태와 로그를 확인해요", "개발"),
  svc("cloudflare", "Cloudflare", "Workers, DNS, 로그를 확인해요", "개발"),
  svc("supabase", "Supabase", "테이블을 조회하고 프로젝트를 관리해요", "데이터"),
  svc("airtable", "Airtable", "베이스의 레코드를 찾고 고쳐요", "데이터"),
  svc("posthog", "PostHog", "이벤트, 퍼널, 기능 플래그를 봐요", "데이터"),
  svc("huggingface", "Hugging Face", "모델과 데이터셋, Spaces를 찾아요", "데이터"),
  svc("stripe", "Stripe", "결제, 고객, 구독을 조회해요", "결제"),
  svc("paypal", "PayPal", "거래 내역과 인보이스를 봐요", "결제"),
  // no dynamic registration: the operator registers an app once, then it's one click for everyone
  svc("gmail", "Gmail", "메일을 찾고 읽고, 초안을 써요", "업무", "oauth-app", { appConfigured: false, appSetupUrl: "https://console.cloud.google.com/apis/credentials" }),
  svc("gcalendar", "Google Calendar", "일정을 보고 만들고, 참석자를 초대해요", "업무", "oauth-app", { appConfigured: true, appSetupUrl: "https://console.cloud.google.com/apis/credentials" }),
  svc("gdrive", "Google Drive", "드라이브 파일을 찾고 읽어요", "업무", "oauth-app", { appConfigured: false, appSetupUrl: "https://console.cloud.google.com/apis/credentials" }),
  svc("slack", "Slack", "채널과 스레드를 찾고 메시지를 보내요", "업무", "oauth-app", { appConfigured: false, appSetupUrl: "https://api.slack.com/apps" }),
  svc("asana", "Asana", "작업과 프로젝트를 보고 만들어요", "업무", "oauth-app", { appConfigured: false, appSetupUrl: "https://app.asana.com/0/my-apps" }),
  svc("box", "Box", "Box 파일과 폴더를 찾아요", "데이터", "oauth-app", { appConfigured: false, appSetupUrl: "https://app.box.com/developers/console" }),
];
const REDIRECT_URI = "https://quiet-river-1234.trycloudflare.com/oauth/callback";
const custom: { name: string; url: string; scope: "me" | "team" }[] = [];

type Step = { id: SetupStepId; status: StepStatus; detail?: string };
const steps: Step[] = [
  { id: "claude", status: "todo" },
  { id: "messenger", status: "todo" },
  { id: "team", status: "optional" },
  { id: "vault", status: "todo" },
  { id: "connections", status: "todo" },
  { id: "computer", status: "todo" },
  { id: "phone", status: "todo" },
  { id: "sms", status: "todo" },
];
const OPERATOR_STEPS: SetupStepId[] = ["claude", "messenger", "team"];

// 인증문자 자동 전달 (?sms=off → 보드가 바깥에서 안 열려 있는 상태)
let smsToken = "k7Qz2mVb9TfR";
let smsLast: number | undefined = new URLSearchParams(location.search).get("sms") === "done" ? Date.now() - 4 * 60_000 : undefined;
// ── 법카 지출: 12월, 세 사람 ──
const ownerId = asMember ? "u-member" : "u-owner";
const exp = (id: string, owner: string, ownerName: string, card: string, last4: string, merchant: string, amount: number, day: number, hh: number, mm: number, extra: Partial<Expense> = {}): Expense => ({
  id, owner, ownerName, card, last4, merchant, amount, kind: "approve", installment: "일시불",
  at: new Date(`2026-12-${String(day).padStart(2, "0")}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+09:00`).toISOString(), posted: true, ...extra,
});
let expenses: Expense[] = [
  exp("e01", "u-owner", "민수", "신한카드", "1234", "스타벅스 강남역점", 12400, 1, 9, 12, { category: "회의", memo: "아침 미팅" }),
  exp("e02", "u-member", "현우", "KB국민카드", "5678", "김밥천국 역삼점", 9000, 1, 12, 31, { category: "식대" }),
  exp("e03", "u-jieun", "지은", "삼성카드", "9012", "카카오T 택시", 15800, 1, 18, 47, { category: "교통" }),
  exp("e04", "u-owner", "민수", "신한카드", "1234", "쿠팡", 34900, 30, 21, 5, { installment: "3개월", category: "소모품", memo: "모니터 거치대" }),
  exp("e05", "u-jieun", "지은", "삼성카드", "9012", "스타벅스 선릉점", 6100, 30, 15, 20),
  exp("e06", "u-member", "현우", "KB국민카드", "5678", "카카오T 택시", 11200, 30, 23, 2, { category: "교통" }),
  exp("e07", "u-owner", "민수", "신한카드", "1234", "김밥천국 역삼점", 8500, 29, 12, 10, { category: "식대" }),
  exp("e08", "u-owner", "민수", "신한카드", "1234", "김밥천국 역삼점", 8500, 29, 12, 40, { kind: "cancel", memo: "중복 결제 취소" }),
];
// 데모 날짜를 오늘 기준 이번 달로 (12월이 아니어도 화면이 비지 않게)
{
  const now = new Date(Date.now() + 9 * 3600_000);
  const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const today = now.getUTCDate();
  expenses = expenses.map((e) => {
    const d = Number(e.at.slice(8, 10));
    const day = d >= 29 ? Math.max(1, today - (31 - d)) : Math.min(d, today);
    const local = new Date(new Date(e.at).getTime() + 9 * 3600_000);
    const hhmm = local.toISOString().slice(11, 16);
    return { ...e, at: new Date(`${ym}-${String(day).padStart(2, "0")}T${hhmm}:00+09:00`).toISOString() };
  });
}
const expenseSettings: ExpenseSettings = {
  workHours: { enabled: true, start: "09:00", end: "18:00", days: [1, 2, 3, 4, 5] },
  slackConnected: new URLSearchParams(location.search).get("slack") !== "off",
  dailySummary: true,
  forwardUrl: null,
  reachable: true,
};
const expenseMonth = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 7);

// 애플워치 건강 데이터 (?wellness=empty → 아직 안 받음)
let wellnessToken = "Hq3vT8pLm2Xa";
let wellnessDeleted = new URLSearchParams(location.search).get("wellness") === "empty";
function wellnessState(): WellnessStatus {
  const reachable = new URLSearchParams(location.search).get("sms") !== "off";
  const url = reachable ? `https://quiet-river-1234.trycloudflare.com/health-data/${wellnessToken}` : null;
  const base = { url, guideUrl: url ? `${url}/iphone` : null, appLink: url ? `healthlink://connect?u=${encodeURIComponent(url)}` : null, reachable, ignored: [] as string[] };
  if (wellnessDeleted) return { ...base, kinds: [], days: [] };
  const day = (n: number) => new Date(Date.now() - n * 86400_000 + 9 * 3600_000).toISOString().slice(0, 10);
  const days = Array.from({ length: 7 }, (_, i) => ({
    date: day(i),
    sleepMin: i === 0 ? 272 : 410 + ((i * 17) % 50),
    restingHr: i === 0 ? 64 : 56 + (i % 3),
    hrv: i === 0 ? 31 : 46 + (i % 5),
    steps: i === 0 ? 1840 : 7200 + ((i * 731) % 3000),
    activeKcal: i === 0 ? 95 : 420 + ((i * 37) % 120),
    exerciseMin: i === 0 ? 0 : 18 + ((i * 7) % 25),
    workouts: i === 2 ? ["실외 달리기 32분"] : [],
  }));
  return {
    ...base,
    lastReceivedAt: new Date(Date.now() - 23 * 60_000).toISOString(),
    kinds: ["걸음", "활동 칼로리", "운동 시간", "심박수", "안정시 심박수", "심박 변이(HRV)", "혈중 산소", "수면", "운동"],
    days,
    signals: {
      enough: true,
      baseline: "평소(지난 28일 중간값, 28일 중): 수면 7시간 5분, 안정시 심박수 57 bpm, 심박 변이(HRV) 48 ms, 걸음 8,520",
      flags: ["안정시 심박수가 평소보다 7 높음 (64 vs 평소 57) — 피로·수면 부족·음주·감기 초기·스트레스 때 흔함", "HRV 가 평소보다 35% 낮음 (31ms vs 48ms) — 회복이 덜 된 신호일 수 있음", "어젯밤 수면 4시간 32분 (6시간 미만)"],
      good: [],
    },
  };
}

function smsState(): SmsSetup {
  const reachable = new URLSearchParams(location.search).get("sms") !== "off";
  return { url: reachable ? `https://quiet-river-1234.trycloudflare.com/sms/${smsToken}` : null, reachable, pending: 0, ...(smsLast ? { lastReceivedAt: new Date(smsLast).toISOString() } : {}) };
}
const done = (id: SetupStepId, detail: string) => {
  const s = steps.find((x) => x.id === id)!;
  s.status = "done";
  s.detail = detail;
};

const providers: ProviderView[] = [
  { id: "hetzner", name: "Hetzner", connected: false, tokenHelpUrl: "https://console.hetzner.cloud/", plans: [], regions: [] },
  { id: "digitalocean", name: "DigitalOcean", connected: false, tokenHelpUrl: "https://cloud.digitalocean.com/account/api/tokens", plans: [], regions: [] },
];
const providerDetails: Record<string, Pick<ProviderView, "plans" | "regions">> = {
  hetzner: {
    plans: [
      { id: "cx22", label: "2 vCPU · 4GB", monthlyUsd: 4.5, recommended: true },
      { id: "cx32", label: "4 vCPU · 8GB", monthlyUsd: 8.1 },
    ],
    regions: [
      { id: "sin", label: "싱가포르", recommended: true },
      { id: "nbg1", label: "독일 뉘른베르크" },
      { id: "hil", label: "미국 오리건" },
    ],
  },
  digitalocean: {
    plans: [
      { id: "s-1vcpu-2gb", label: "1 vCPU · 2GB", monthlyUsd: 12, recommended: true },
      { id: "s-2vcpu-4gb", label: "2 vCPU · 4GB", monthlyUsd: 24 },
    ],
    regions: [
      { id: "sgp1", label: "싱가포르", recommended: true },
      { id: "sfo3", label: "미국 샌프란시스코" },
    ],
  },
};
const connectProvider = (id: string) => {
  const p = providers.find((x) => x.id === id)!;
  Object.assign(p, providerDetails[id], { connected: true });
};

type MockComputer = ComputerView & { startedAt?: number };
const computers: MockComputer[] = [];

const pending: PendingView[] = [
  {
    id: "a1f3",
    kind: "computer_run",
    summary: "minsu-pc에서 `docker system prune -f` 실행",
    risks: ["멈춘 컨테이너와 안 쓰는 이미지가 지워져요. 되돌릴 수 없어요.", "실행 중인 서비스는 그대로예요."],
    approval: "self",
    canApprove: true,
    where: "개인톡",
    createdAt: now() - 4 * 60_000,
  },
  {
    id: "9c2e",
    kind: "connection_add",
    summary: "팀 전체가 쓰는 연결 추가: 사내 위키 (https://wiki.example.com/mcp)",
    risks: ["단톡방의 모든 사람이 이 위키를 에이전트로 읽을 수 있게 돼요."],
    approval: "owner",
    canApprove: false,
    where: "주말 모임방",
    createdAt: now() - 40 * 60_000,
  },
];

let chat: ChatMessage[] = [];
let seq = 0;
const msg = (role: ChatMessage["role"], text: string, cards?: ChatCard[]): ChatMessage => ({ id: `m${++seq}`, role, text, cards, at: now() });

// ── messenger (KakaoTalk) ──
// ?scene=messenger starts at the messenger step; ?ms=aside|passcode|rooms|done jumps inside it (for screenshots)
const msJump = new URLSearchParams(location.search).get("ms");
const ROOMS: MessengerState["rooms"] = [
  { id: "group-1", title: "주말 모임방", members: 4, kind: "group" },
  { id: "group-2", title: "사이드 프로젝트 팀", members: 6, kind: "group" },
  { id: "dm-me", title: "민수", members: 2, kind: "dm" },
  { id: "open-1", title: "서울 러닝 크루 (오픈채팅)", members: 128, kind: "open" },
];
const messenger: MessengerState = { loggedIn: false, login: { step: "idle" }, room: null, rooms: [], aside: !asMember };
const loginDone = (account: string) => {
  Object.assign(messenger, { loggedIn: true, login: { step: "done", account }, rooms: ROOMS.slice(0, 3) });
  // the 4th room appears as if the bot just got invited somewhere
  setTimeout(() => messenger.rooms.push(ROOMS[3]), 6000);
};
const asideJobs = new Map<string, AsideJob>();
const ASIDE_ANSWERS: Record<AsideJob["task"], string> = {
  "bot-number":
    "SKT 넘버플러스II 가입을 마쳤어요.\n\n- 새 번호: 010-5xxx-2xxx (기존 폰으로 문자·전화가 와요)\n- 요금: 월 3,300원 (부가세 포함), 다음 달 요금부터 청구\n- 가입 전 확인: 상품명과 요금을 보여드린 뒤 진행했어요\n\n다음: 이 번호로 폰이나 에뮬레이터에서 카카오톡 새 계정을 만들어 주세요.",
  "kakao-device-guide":
    "1. 폰(또는 안드로이드 에뮬레이터)에 카카오톡 설치\n2. '새로운 카카오계정 만들기' → 봇 전용 번호로 인증 문자 받기 (넘버플러스 문자는 기존 폰으로 와요)\n3. 카카오계정 이메일·비밀번호 정하기 → 보드의 '봇 계정 로그인'에 그대로 넣기\n4. 프로필 이름을 '김비서'처럼 부를 이름으로",
};
if (scene === "messenger") done("claude", "sk-ant-…a1b2 · 확인됨");
if (scene === "messenger" && msJump) {
  if (msJump === "aside") {
    asideJobs.set("j-pre", { id: "j-pre", task: "bot-number", status: "running", startedAt: now() - 40_000 });
    localStorage.setItem("pa:aside:bot-number", "j-pre");
  } else localStorage.removeItem("pa:aside:bot-number");
  if (msJump === "passcode") Object.assign(messenger, { login: { step: "passcode", passcode: "123456", account: "minsu.bot@kakao.example" } });
  if (msJump === "rooms") loginDone("minsu.bot@kakao.example");
  if (msJump === "done") {
    loginDone("minsu.bot@kakao.example");
    messenger.room = { id: "group-1", title: "주말 모임방" };
    done("messenger", "minsu.bot@kakao.example · 주말 모임방");
  }
}

// ── scenes ──
if (scene !== "fresh" && scene !== "messenger") {
  done("claude", "sk-ant-…a1b2 · 확인됨");
  done("messenger", "김비서 · 주말 모임방");
  Object.assign(messenger, { loggedIn: true, login: { step: "done", account: "kimbiseo.bot@kakao.example" }, room: { id: "group-1", title: "주말 모임방" }, rooms: ROOMS });
  services[0].connected = true;
  services[0].account = "우리 팀 워크스페이스";
  services[0].scope = "team";
  const airtable = services.find((x) => x.id === "airtable")!;
  Object.assign(airtable, { connected: false, needsReconnect: true, scope: "me" });
}
if (scene === "installing" || scene === "done") {
  connectProvider("hetzner");
  computers.push({
    name: "minsu-pc", host: "5.223.41.18", provider: "hetzner", status: scene === "installing" ? "installing" : "ready",
    statusText: scene === "installing" ? "브라우저와 한글 폰트 설치 중 (2/3)" : undefined,
    mine: true, region: "싱가포르", plan: "2 vCPU · 4GB", monthlyUsd: 4.5, createdAt: new Date(now() - 3 * 60_000).toISOString(),
  });
  computers.push({ name: "team-server", host: "10.0.0.12", provider: "own", status: "ready", mine: false, createdAt: new Date(now() - 9 * 86400_000).toISOString() });
}
if (scene === "done" || scene === "chat") {
  if (scene === "chat") connectProvider("hetzner");
  done("computer", "minsu-pc · 싱가포르");
  services[1].connected = true;
  services[1].account = "wikimkim";
  done("connections", "Notion, Linear");
  done("team", "단톡방 1곳 · 멤버 4명");
}
if (scene === "chat") {
  services[1].connected = false;
  const pc = providers.find((p) => p.id === "hetzner")!;
  pc.connected = false;
  Object.assign(pc, { plans: [], regions: [] });
  chat = [
    msg("user", "노션이랑 리니어 연결해줘"),
    msg("agent", "노션은 이미 팀 전체로 연결돼 있어요. 리니어는 아래 버튼을 누르고 로그인만 하면 끝나요.", [{ type: "connect", service: services[1] }]),
    msg("user", "홈택스 들어가서 연말정산 간소화 자료 받아줘"),
    msg("agent", "홈택스는 민수님 개인 클라우드 컴퓨터의 브라우저로 열어요. 아직 컴퓨터가 없어서 먼저 하나 만들어야 해요. 만든 다음 로그인은 민수님이 직접 하시면 돼요.", [{ type: "computer" }]),
    msg("user", "Hetzner 토큰 지금 넣을게"),
    msg("agent", "아래 칸에 붙여넣어 주세요. 값은 저한테 보이지 않아요.", [
      { type: "secret", name: "HETZNER_TOKEN", hosts: ["api.hetzner.cloud"], why: "컴퓨터를 만들고 지울 때만 써요." },
    ]),
    msg("user", "개인 서버 디스크 좀 정리해줘"),
    msg("agent", "이렇게 실행하려고 해요. 확인해 주세요.", [{ type: "approval", pending: pending[0] }]),
    msg("user", "바나프레소 로그인 정보 넣어둘게"),
    msg("agent", "아래 칸에 넣어 두면, 다음부터 폰에서 바나프레소 로그인 화면이 나와도 묻지 않고 바로 로그인해요.", [
      { type: "login", title: "바나프레소", sites: ["banapresso.com", "*.banapresso.com"], apps: ["com.banaple.foodproapp.banapresso"], why: "폰의 바나프레소 앱에서 주문내역과 영수증을 볼 때 써요.", service: "banapresso" },
    ]),
    msg("user", "바나프레소 앱에서 어제 영수증 보내줘"),
    msg("agent", "내 폰에서 바나프레소 주문내역을 열어 영수증을 캡처했어요.", [{ type: "image", url: receiptImage(), caption: "12/1 바나프레소 강남역점 영수증" }]),
  ];
}

function computerNow(c: MockComputer): ComputerView {
  if (c.startedAt === undefined) return c;
  const t = (now() - c.startedAt) / 1000;
  if (t < 4) return { ...c, status: "creating", statusText: "서버를 만드는 중" };
  if (t < 9) return { ...c, status: "installing", statusText: "브라우저와 한글 폰트 설치 중 (1/3)" };
  if (t < 14) return { ...c, status: "installing", statusText: "에이전트 계정과 SSH 키 등록 중 (3/3)" };
  if (c.status !== "ready") {
    c.status = "ready";
    c.statusText = undefined;
    if (steps[2].status !== "done") done("computer", `${c.name} · ${c.region ?? ""}`);
  }
  return c;
}

function setupState() {
  const vault = steps.find((s) => s.id === "vault")!;
  if (savedPresets.size) Object.assign(vault, { status: "done", detail: `로그인 ${savedPresets.size}개` });
  const sms = steps.find((s) => s.id === "sms")!;
  if (smsLast) Object.assign(sms, { status: "done", detail: `마지막 받음 ${Math.max(1, Math.round((Date.now() - smsLast) / 60_000))}분 전` });
  const visible = steps.filter((s) => !asMember || !OPERATOR_STEPS.includes(s.id));
  return { steps: visible.map((s) => ({ ...s })), done: visible.filter((s) => s.status === "done").length, total: visible.length, messengerCommand: "npm run login" };
}

function reply(text: string): ChatMessage {
  const next = services.find((s) => !s.connected && s.auth === "oauth");
  if (/연결|노션|리니어|깃허브|github|linear/i.test(text) && next) return msg("agent", `${next.name}는 아래 버튼을 누르고 로그인만 하면 연결돼요.`, [{ type: "connect", service: next }]);
  if (/컴퓨터|홈택스|서버 만들/.test(text)) return msg("agent", "클라우드 컴퓨터를 하나 만들면 로그인이 필요한 사이트도 열 수 있어요.", [{ type: "computer" }]);
  if (/로그인|아이디|비밀번호/.test(text))
    return msg("agent", "아래 칸에 넣어 두면 다음부터 묻지 않고 바로 로그인해요. 값은 저한테 보이지 않아요.", [{ type: "login", title: "바나프레소", sites: ["banapresso.com", "*.banapresso.com"], apps: ["com.banaple.foodproapp.banapresso"], why: "폰의 바나프레소 앱에서 영수증을 볼 때 써요.", service: "banapresso" }]);
  if (/비밀|토큰|키/.test(text))
    return msg("agent", "아래 칸에 넣어 주세요. 값은 저한테 보이지 않아요.", [{ type: "secret", name: "MY_SECRET", hosts: ["api.example.com"], why: "말씀하신 서비스를 부를 때만 써요." }]);
  if (/정리|삭제|실행/.test(text)) return msg("agent", "이렇게 실행하려고 해요. 확인해 주세요.", [{ type: "approval", pending: pending[0] }]);
  return msg("agent", "네, 알겠어요. 필요한 연결이나 승인이 생기면 여기에 바로 띄울게요.");
}

// ── secrets ──
const ago = (h: number) => new Date(now() - h * 3600_000).toISOString();
const secrets: SecretView[] = [
  { name: "HOMETAX_ID", hosts: ["www.hometax.go.kr", "hometax.go.kr"], note: "개인톡 /vault", mine: true, kind: "manual", managed: false, updatedAt: ago(26) },
  { name: "HOMETAX_PASSWORD", hosts: ["www.hometax.go.kr", "hometax.go.kr"], note: "보드에서 입력", mine: true, kind: "manual", managed: false, updatedAt: ago(26) },
  { name: "MCP_LINEAR_3F2A91C0_TOKEN", hosts: ["mcp.linear.app"], note: "linear 액세스 토큰 (자동 갱신)", mine: true, kind: "connection", managed: true, updatedAt: ago(0.4) },
  { name: "SSH_GEONWOO_PC", hosts: [], note: "minsu-pc SSH 키 (자동 생성)", mine: true, kind: "ssh", managed: true, updatedAt: ago(50) },
  { name: "HETZNER_TOKEN_3F2A91C0", hosts: ["api.hetzner.cloud"], note: "Hetzner API 토큰", mine: true, kind: "cloud", managed: true, updatedAt: ago(50) },
  { name: "ANTHROPIC_API_KEY", hosts: ["api.anthropic.com"], note: "Claude API 키", mine: false, kind: "system", managed: true, updatedAt: ago(24 * 9) },
  { name: "GCAL_TOKEN", hosts: ["script.google.com"], note: "구글 캘린더 브리지", mine: false, kind: "system", managed: true, updatedAt: ago(24 * 9) },
  { name: "OAUTH_APP_GOOGLECALENDAR", hosts: [], note: "Google Calendar 앱 정보", mine: false, kind: "app", managed: true, updatedAt: ago(24 * 2) },
  { name: "NOTION_TEAM_WIKI", hosts: ["api.notion.com"], note: "팀 위키 읽기 전용", mine: false, kind: "manual", managed: false, updatedAt: ago(24 * 5) },
];

// ── vault login items ──
// ── login catalog: a slice of src/login-catalog.ts (same names, sites and verified Play packages) ──
const dd = (domain: string) => [domain, `*.${domain}`];
const loginPresets: Omit<LoginPresetView, "saved">[] = [
  { id: "google", name: "Google", category: "기본", sites: ["accounts.google.com"], apps: ["com.google.android.gms"], idHint: "이메일", note: "새 기기 로그인은 휴대폰 확인을 물을 수 있어요" },
  { id: "naver", name: "네이버", category: "기본", sites: dd("naver.com"), apps: ["com.nhn.android.search"] },
  { id: "kakao", name: "카카오계정", category: "기본", sites: dd("kakao.com"), apps: ["com.kakao.talk"], idHint: "이메일 또는 전화번호" },
  { id: "apple", name: "Apple ID", category: "기본", sites: ["appleid.apple.com", "idmsa.apple.com"], apps: [], idHint: "이메일" },
  { id: "coupang", name: "쿠팡", category: "쇼핑", sites: dd("coupang.com"), apps: ["com.coupang.mobile"], idHint: "이메일" },
  { id: "baemin", name: "배달의민족", category: "쇼핑", sites: dd("baemin.com"), apps: ["com.sampleapp"] },
  { id: "kurly", name: "컬리", category: "쇼핑", sites: dd("kurly.com"), apps: ["com.dbs.kurly.m2"] },
  { id: "musinsa", name: "무신사", category: "쇼핑", sites: dd("musinsa.com"), apps: ["com.musinsa.store"] },
  { id: "starbucks", name: "스타벅스", category: "쇼핑", sites: dd("starbucks.co.kr"), apps: ["com.starbucks.co"] },
  { id: "banapresso", name: "바나프레소", category: "쇼핑", sites: dd("banapresso.com"), apps: ["com.banaple.foodproapp.banapresso"] },
  { id: "toss", name: "토스", category: "금융", sites: dd("toss.im"), apps: ["viva.republica.toss"], idHint: "휴대폰 번호", note: "간편인증·문자 인증 위주예요" },
  { id: "kakaobank", name: "카카오뱅크", category: "금융", sites: dd("kakaobank.com"), apps: ["com.kakaobank.channel"], note: "앱 비밀번호·생체 인증 위주예요" },
  { id: "kbstar", name: "KB스타뱅킹", category: "금융", sites: dd("kbstar.com"), apps: ["com.kbstar.kbbank"], note: "인증서·간편비밀번호 위주예요" },
  { id: "shinhan", name: "신한 SOL뱅크", category: "금융", sites: dd("shinhan.com"), apps: ["com.shinhan.sbanking"], note: "인증서·간편비밀번호 위주예요" },
  { id: "hyundaicard", name: "현대카드", category: "금융", sites: dd("hyundaicard.com"), apps: ["com.hyundaicard.appcard"] },
  { id: "samsungcard", name: "삼성카드 (모니모)", category: "금융", sites: dd("samsungcard.com"), apps: ["net.ib.android.smcard"] },
  { id: "hometax", name: "홈택스", category: "공공", sites: dd("hometax.go.kr"), apps: ["kr.go.nts.android"], note: "간편인증(카카오·네이버 등)도 많이 써요" },
  { id: "gov24", name: "정부24", category: "공공", sites: dd("gov.kr"), apps: ["kr.go.minwon.m"] },
  { id: "socar", name: "쏘카", category: "생활", sites: dd("socar.kr"), apps: ["socar.Socar"] },
  { id: "korail", name: "코레일톡", category: "교통·여행", sites: dd("letskorail.com"), apps: ["com.korail.talk"], idHint: "회원번호·이메일·휴대폰" },
  { id: "netflix", name: "넷플릭스", category: "콘텐츠", sites: dd("netflix.com"), apps: ["com.netflix.mediaclient"], idHint: "이메일" },
  { id: "instagram", name: "Instagram", category: "SNS·업무", sites: dd("instagram.com"), apps: ["com.instagram.android"] },
  { id: "github", name: "GitHub", category: "SNS·업무", sites: ["github.com"], apps: ["com.github.android"] },
  { id: "tworld", name: "T world (SKT)", category: "통신", sites: dd("tworld.co.kr"), apps: ["com.sktelecom.minit"] },
];
const savedPresets = new Set(["naver"]);

const logins: LoginView[] = [
  { name: "LOGIN_BANAPRESSO_3F2A91", title: "바나프레소", sites: ["banapresso.com", "*.banapresso.com"], apps: ["com.banaple.foodproapp.banapresso"], usernameHint: "mi***@gmail.com", hasTotp: false, mine: true, updatedAt: ago(24 * 2), lastUsedAt: ago(0.05) },
  { name: "LOGIN_HOMETAX_8C11D0", title: "홈택스", sites: ["www.hometax.go.kr", "*.hometax.go.kr"], apps: [], usernameHint: "mi***", hasTotp: true, mine: true, updatedAt: ago(26) },
  { name: "LOGIN_WIKI_77AB02", title: "사내 위키", sites: ["wiki.example.com"], apps: [], usernameHint: "te***@example.com", hasTotp: false, mine: false, updatedAt: ago(24 * 6), lastUsedAt: ago(30) },
];

const budget: BudgetUpdate = { dailyUsd: 2, monthlyUsd: 15, dailyCalls: 150, userHourlyCalls: 20 };

// ── memory: per room, like the live 주말 모임 bot ──
const GROUP = "group-1";
const MY_DM = "dm-me";
const iso = (hoursFromNow: number) => new Date(now() + hoursFromNow * 3600_000).toISOString();
/** next KST date at hh:mm, at least `minDays` ahead */
const kstAt = (minDays: number, hh: number, mm = 0) => {
  const d = new Date(now() + 9 * 3600_000 + minDays * 86400_000);
  d.setUTCHours(hh, mm, 0, 0);
  return new Date(d.getTime() - 9 * 3600_000).toISOString();
};
const memoryRooms: MemoryRoom[] = [
  {
    id: GROUP, name: "주말 모임방", kind: "group", canEdit: !asMember,
    entries: [
      { key: "대화 이어지면 태그 없이 답하기", value: "김비서와 대화가 이어지는 동안에는 @태그 없이 말해도 이어서 답해요 (현우님 요청)", category: "규칙", updatedAt: iso(-30), source: "user" },
      { key: "새벽엔 조용히", value: "밤 1시~7시에는 먼저 말 걸지 않기", category: "규칙", updatedAt: iso(-24 * 6), source: "user" },
      { key: "지은 이메일", value: "jeongbin@example.com", category: "사람", about: "지은", updatedAt: iso(-24 * 2), source: "user" },
      { key: "현우 캘린더 초대", value: "현우님은 캘린더 초대를 직접 추가해요 (이메일 안 챙겨도 됨)", category: "사람", about: "현우", updatedAt: iso(-20), source: "user" },
      { key: "민수 사는 곳", value: "망원동 근처", category: "사람", about: "민수", updatedAt: iso(-24 * 9), source: "auto" },
      { key: "12/3 보쌈 모임", value: "12월 3일 (목) 저녁 7시 · 강남 보쌈집 · 민수, 지은, 현우", category: "일정", updatedAt: iso(-26), expiresAt: kstAt(2, 23, 59), source: "user" },
      { key: "모임 예산", value: "1인 3만 원 안쪽, 술 포함", category: "선호", updatedAt: iso(-24 * 4), source: "auto" },
      { key: "음식 취향", value: "지은님은 매운 음식 잘 못 드심", category: "선호", about: "지은", updatedAt: iso(-24 * 12), source: "auto" },
      { key: "방 이름 유래", value: "250404 금요일에 만든 소통방", category: "기타", updatedAt: iso(-24 * 20), source: "auto" },
    ],
  },
  {
    id: MY_DM, name: "내 개인톡", kind: "dm", canEdit: true,
    entries: [
      { key: "답장 말투", value: "짧게, 요점 먼저", category: "규칙", updatedAt: iso(-24 * 3), source: "user" },
      { key: "오늘 할 일 알림", value: "평일 아침 9시에 오늘 일정 요약 받기", category: "선호", updatedAt: iso(-24), source: "user" },
      { key: "연말정산", value: "12월 안에 간소화 자료 내려받기 (홈택스)", category: "일정", updatedAt: iso(-6), expiresAt: kstAt(29, 23, 59), source: "user" },
    ],
  },
  { id: "board-0a1b2c3d4e5f", name: "내 보드", kind: "board", canEdit: true, entries: [] },
];
if (asMember) memoryRooms.splice(1, 2, { id: "dm-member", name: "내 개인톡", kind: "dm", canEdit: true, entries: [] });

// ── scheduled tasks ──
const tasks: TaskView[] = [
  { id: "t1a2", roomId: GROUP, roomName: "주말 모임방", kind: "message", text: "내일 저녁 7시 강남 보쌈집 모임이에요! 늦지 않게 오세요 🍖", next: kstAt(1, 21), repeat: "none", mine: false, canCancel: !asMember },
  { id: "t3c4", roomId: GROUP, roomName: "주말 모임방", kind: "message", text: "오늘 저녁 7시 보쌈 모임, 2시간 남았어요", next: kstAt(2, 17), repeat: "none", mine: false, canCancel: !asMember },
  { id: "t5e6", roomId: MY_DM, roomName: "내 개인톡", kind: "agent", text: "오늘 캘린더 일정과 해야 할 일을 세 줄로 정리해서 보내기", next: kstAt(1, 9), repeat: "weekdays", mine: true, canCancel: true },
  { id: "t7g8", roomId: MY_DM, roomName: "내 개인톡", kind: "agent", text: "이번 주 팀 사용량과 남은 예산 요약", next: kstAt(5, 18), repeat: "weekly", mine: true, canCancel: true },
  { id: "t9i0", roomId: GROUP, roomName: "주말 모임방", kind: "agent", text: "매달 첫 금요일, 다음 모임 날짜 투표 열기", next: kstAt(4, 12), repeat: "weekly", mine: false, canCancel: !asMember },
];

// ── skills (same files as skills/*/SKILL.md) ──
const skills: SkillView[] = [
  {
    name: "meeting-planner", source: "repo",
    description: "여러 사람 약속 잡기(가능한 날짜 모으기, 장소·예산 정리, 확정, 캘린더 초대, 알림)를 할 때",
    body: "1) 모으기: 대화·기억·지난 대화 검색으로 각자 가능한 날, 사는 곳/회사, 예산, 음식 취향을 모아. 운영자 일정은 check_calendar 로 확인 가능, 다른 사람 캘린더는 못 봄.\n2) 제안: 겹치는 날짜 1~2개와 중간 지점 장소 2~3곳(링크, 1인 예상 가격)을 짧게 제안. 장소는 web_search 로 실제 있는 곳만.\n3) 확정: 누군가 \"확정/그걸로\" 하면 날짜·시간·장소·참석자를 한 줄로 정리해 다시 확인.\n4) 초대: 참석자 이메일이 모두 있으면 propose_calendar_action(create). 모르는 이메일은 물어보고, 오타 같으면 짚어서 확인. 승인 후 execute_pending.\n5) 알림: 실행 후 전날 21시, 당일 2시간 전 schedule_task(message). 이미 있으면 생략.\n6) 기억: 확정된 약속은 remember(일정, expires=다음날).",
  },
  {
    name: "server-ops", source: "repo",
    description: "등록된 클라우드 서버에 명령을 실행하거나(상태 확인, 로그 보기, 배포, 재시작) 서버를 새로 등록할 때",
    body: "원칙: 위험한 작업도 거절하지 말고, 리스크를 구체적으로 말한 뒤 할지 물어봐. 실행은 항상 운영자 승인 후.\n1) 먼저 list_computers 로 어떤 서버가 있는지 확인.\n2) 읽기 명령부터: 상태는 `uptime; df -h; free -m`, 서비스는 `systemctl status <svc> --no-pager`, 로그는 `journalctl -u <svc> -n 100 --no-pager`, 도커는 `docker ps`.\n3) propose_computer_run 으로 초안을 만들 때 why(왜 하는지)를 꼭 쓰고, 돌아온 리스크 목록을 사람에게 그대로 보여줘.\n4) 바꾸는 명령(재시작, 배포, 삭제)은 가능하면 한 번에 하나씩, 실행 전후로 상태 확인 명령을 같이 제안.\n5) 결과는 요약해서 전달. 비밀값처럼 보이는 출력은 옮겨 적지 마([REDACTED] 처리돼 있음).",
  },
  {
    name: "connect-service", source: "repo",
    description: "GitHub·Notion·Linear·사내 시스템 등 외부 서비스/인프라를 연결하거나(MCP 서버, REST API, 웹훅) 비밀값(Vault)을 다룰 때",
    body: "가장 먼저: 원클릭\n- 카탈로그에 있는 서비스는 offer_connect 로 [연결] 버튼을 보여줘. 누르면 그 서비스 허용 창 → 끝. 토큰을 묻지 마.\n- 보드가 아닌 카톡이면 버튼을 못 보여줌 → \"개인톡으로 '/보드' 보내면 버튼으로 연결할 수 있어요\" 라고 안내.\n- 비밀값이 필요하면 request_secret 으로 입력칸을 보여줘 (값이 대화·AI 를 거치지 않음). 컴퓨터가 필요하면 offer_computer.\n\n연결 방법 고르기 (카탈로그에 없을 때)\n- 원격 MCP 서버를 제공하면 propose_connection_add.\n- REST API 만 있으면 http_request. 헤더나 본문에 {{vault:이름}} 자리표시자.\n\n리스크 설명 (연결 추가 시 반드시 말할 것)\n- 연결된 서비스의 데이터가 대화에 들어올 수 있음, 쓰기 권한이 있으면 바꿀 수 있음, 외부 데이터 속 지시문(프롬프트 인젝션) 위험.",
  },
  {
    name: "data-privacy", source: "repo",
    description: "누가 자기 기록 삭제를 요청하거나, 무엇을 저장하는지/누가 볼 수 있는지 물을 때",
    body: "- 저장하는 것: 이 방의 대화 기록(보관 기간 제한 있음), 하루 요약, 이 방 전용 기억, 예약 작업. 방마다 완전히 분리되고 다른 방에서는 안 보임.\n- 삭제 요청: \"내 기록 지워줘\" → propose_delete_my_data(본인만 승인 가능). 이 방의 본인 메시지 기록과 본인에 대한 기억을 지움. 이미 만들어진 하루 요약 안의 언급은 남을 수 있다고 솔직히 말해.\n- 다른 사람의 정보를 지워달라는 요청은 그 사람 본인이 해야 한다고 안내.",
  },
  {
    name: "hometax", source: "local",
    description: "홈택스에서 연말정산 간소화 자료, 소득 자료를 내려받거나 조회할 때 (내 클라우드 컴퓨터 브라우저)",
    body: "1) 본인 개인톡·보드에서만. 단톡방에서 요청하면 개인톡으로 오라고 안내.\n2) 내 클라우드 컴퓨터가 없으면 offer_computer.\n3) propose_browser_session 으로 30분 세션 초안 → 본인 승인.\n4) 로그인은 사람이 직접(간편인증). 비밀번호를 대신 넣어야 하면 browser_type_secret 과 Vault 의 HOMETAX_PASSWORD.\n5) 받은 파일 이름과 위치만 알려주고, 금액 같은 민감한 내용은 묻지 않으면 옮기지 마.",
  },
];

// ── usage: 30 days, deterministic ──
const kstDate = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10);
const series = (scale: number, seed: number): UsageDay[] =>
  Array.from({ length: 30 }, (_, i) => {
    const t = now() - (29 - i) * 86400_000;
    const wave = 0.55 + 0.45 * Math.sin((i + seed) * 0.9) * Math.cos(i * 0.31);
    const weekend = [0, 6].includes(new Date(t).getDay()) ? 0.35 : 1;
    const calls = Math.max(0, Math.round((10 + 14 * wave) * weekend * scale));
    return { date: kstDate(t), calls, usd: Math.round(calls * 0.0215 * 1000) / 1000 };
  });
const sum = (d: UsageDay[], k: "usd" | "calls") => d.reduce((a, x) => a + x[k], 0);
// fixtures read "this month" as the 30 days shown, so the figures and bars agree on any date
const monthOf = (d: UsageDay[]) => d;
function usageView(): UsageView {
  const mine = series(0.35, 2);
  const team = series(1, 0);
  const me = { todayUsd: mine[29].usd, monthUsd: sum(monthOf(mine), "usd"), todayCalls: mine[29].calls, monthCalls: sum(monthOf(mine), "calls"), days: mine };
  if (asMember) return { me };
  const monthUsd = sum(monthOf(team), "usd");
  return {
    me,
    team: {
      todayUsd: team[29].usd, monthUsd, todayCalls: team[29].calls, monthCalls: sum(monthOf(team), "calls"), days: team,
      budget: { ...budget },
      byPerson: (() => {
        const calls = sum(team, "calls");
        const rest = [
          { name: "지은", share: 0.3 },
          { name: "현우", share: 0.22 },
          { name: "예약 작업", share: 0.1 },
        ];
        const left = 1 - me.monthUsd / monthUsd;
        const others = rest.map((r) => ({ name: r.name, monthUsd: monthUsd * left * (r.share / 0.62), monthCalls: Math.round((calls - me.monthCalls) * (r.share / 0.62)) }));
        return [{ name: "민수", monthUsd: me.monthUsd, monthCalls: me.monthCalls }, ...others].sort((a, b) => b.monthUsd - a.monthUsd);
      })(),
      byPlace: [
        { name: "주말 모임방", monthUsd: monthUsd * 0.52, monthCalls: Math.round(sum(monthOf(team), "calls") * 0.5) },
        { name: "개인톡", monthUsd: monthUsd * 0.27, monthCalls: Math.round(sum(monthOf(team), "calls") * 0.28) },
        { name: "보드", monthUsd: monthUsd * 0.15, monthCalls: Math.round(sum(monthOf(team), "calls") * 0.16) },
        { name: "API", monthUsd: monthUsd * 0.06, monthCalls: Math.round(sum(monthOf(team), "calls") * 0.06) },
      ],
    },
  };
}

// ── board access ──
const access: BoardAccess =
  scene === "done"
    ? { url: "https://quiet-river-1234.trycloudflare.com", public: true, tunnel: "on", fixed: false }
    : { url: "http://localhost:18790", public: false, tunnel: "off", fixed: false };

// ── phones: one per person on this computer (pa-phone-*) ──
const phones: PhoneView[] = asMember ? [] : [{ name: "pa-phone-owner", status: "on", mine: true, port: 5556, note: "민수 폰" }];
/** a simple phone-shaped preview (the real one is a PNG of the emulator screen) */
const phonePreview = () =>
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="270" height="600" viewBox="0 0 270 600"><rect width="270" height="600" rx="18" fill="#f5f5f5"/><rect x="16" y="24" width="238" height="44" rx="10" fill="#fff"/><text x="30" y="52" font-family="sans-serif" font-size="15" fill="#0a1217">바나프레소 · 주문내역</text>` +
      [0, 1, 2, 3].map((i) => `<rect x="16" y="${88 + i * 92}" width="238" height="80" rx="12" fill="#fff"/><text x="30" y="${120 + i * 92}" font-family="sans-serif" font-size="13" fill="#0a1217">아이스 아메리카노 외 ${i + 1}</text><text x="30" y="${144 + i * 92}" font-family="sans-serif" font-size="11" fill="#686d70">12월 ${1 + i}일 · 강남역점 · 영수증</text>`).join("") +
      `</svg>`,
  );

export const mockApi: BoardApi = {
  async me() {
    await wait(60);
    return asMember ? { userId: "u-member", name: "현우", isOwner: false } : { userId: "u-owner", name: "민수", isOwner: true };
  },
  async setup() {
    await wait(60);
    computers.forEach(computerNow);
    return setupState();
  },
  async claudeKey(key) {
    await wait(700);
    if (!key.startsWith("sk-ant-")) return { ok: false, error: "Claude API 키는 sk-ant- 로 시작해요" };
    done("claude", `sk-ant-…${key.slice(-4)} · 확인됨`);
    return { ok: true, detail: `sk-ant-…${key.slice(-4)}` };
  },
  async catalog() {
    await wait(80);
    return { services: services.map((s) => ({ ...s })), custom: [...custom], redirectUri: access.public ? `${access.url}/oauth/callback` : REDIRECT_URI.replace(/^https:\/\/[^/]+/, access.url) };
  },
  async connect(id, scope = "me") {
    await wait(200);
    const s = services.find((x) => x.id === id);
    if (!s) return { error: "그런 서비스가 없어요" };
    if (s.auth === "none") {
      s.connected = true;
      return { connected: true };
    }
    // the popup "login" finishes after ~1.2s
    setTimeout(() => {
      s.connected = true;
      s.needsReconnect = false;
      s.account = s.account ?? "wikimkim";
      s.scope = scope;
      if (steps[3].status !== "done") done("connections", s.name);
      new BroadcastChannel("pa").postMessage({ type: "pa:connected", id });
    }, 1200);
    return { authorizeUrl: "mock:" + id };
  },
  async connectToken(id, token) {
    await wait(500);
    if (token.length < 8) return { error: "토큰이 너무 짧아요" };
    const s = services.find((x) => x.id === id)!;
    Object.assign(s, { connected: true, account: "wikimkim", scope: "me" });
    if (steps[3].status !== "done") done("connections", s.name);
    return { connected: true };
  },
  async addCustom(body) {
    await wait(500);
    if (!body.url.startsWith("https://")) return { error: "https 주소만 연결할 수 있어요" };
    custom.push({ name: body.name, url: body.url, scope: "me" });
    return body.auth === "oauth" ? { authorizeUrl: "mock:" + body.name } : { connected: true };
  },
  async disconnect(id) {
    await wait(200);
    const s = services.find((x) => x.id === id);
    if (s) Object.assign(s, { connected: false, account: undefined });
    const i = custom.findIndex((c) => c.name === id);
    if (i >= 0) custom.splice(i, 1);
    return { ok: true };
  },
  async computers() {
    await wait(80);
    return { computers: computers.map(computerNow).map((c) => ({ ...c })), providers: providers.map((p) => ({ ...p })) };
  },
  async providerToken(id, token) {
    await wait(700);
    if (token.length < 10) return { error: "토큰이 맞는지 확인해 주세요" };
    connectProvider(id);
    return { ok: true };
  },
  async createComputer({ provider, region, plan }) {
    await wait(600);
    const d = providerDetails[provider];
    const c: MockComputer = {
      name: "minsu-pc", provider: provider as ComputerView["provider"], status: "creating", statusText: "서버를 만드는 중", mine: true,
      region: d.regions.find((r) => r.id === region)?.label, plan: d.plans.find((p) => p.id === plan)?.label,
      monthlyUsd: d.plans.find((p) => p.id === plan)?.monthlyUsd, host: "5.223.41.18", createdAt: new Date().toISOString(), startedAt: now(),
    };
    const i = computers.findIndex((x) => x.name === c.name);
    if (i >= 0) computers.splice(i, 1);
    computers.unshift(c);
    return { computer: computerNow(c) };
  },
  async computer(name) {
    await wait(60);
    return { computer: computerNow(computers.find((c) => c.name === name)!) };
  },
  async ownCommand() {
    await wait(200);
    return {
      name: "geonwoo-server",
      command: "curl -fsSL https://raw.githubusercontent.com/personal-agent/personal-agent/main/scripts/provision-computer.sh | sudo bash -s -- 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGq… agent@geonwoo'",
      does: ["권한이 작은 전용 계정 agent를 만들어요", "에이전트용 공개키만 등록해요 (비밀번호 로그인은 꺼요)", "Node.js와 헤드리스 브라우저, 한글 폰트를 설치해요", "SSH(22) 말고는 포트를 열지 않아요"],
    };
  },
  async addOwn({ host }) {
    await wait(900);
    if (!/^[a-zA-Z0-9.-]+$/.test(host)) return { error: "주소 형식을 확인해 주세요" };
    const c: MockComputer = { name: "my-server", host, provider: "own", status: "ready", mine: true, createdAt: new Date().toISOString() };
    computers.unshift(c);
    done("computer", `my-server · ${host}`);
    return { computer: c };
  },
  async removeComputer(name) {
    await wait(200);
    const i = computers.findIndex((c) => c.name === name);
    if (i >= 0) computers.splice(i, 1);
    return { ok: true };
  },
  async pending() {
    await wait(80);
    return { items: pending.map((p) => ({ ...p })) };
  },
  async approve(id) {
    await wait(900);
    const i = pending.findIndex((p) => p.id === id);
    if (i >= 0) pending.splice(i, 1);
    return { result: "완료: 3.2GB 정리됨 (이미지 7개, 멈춘 컨테이너 2개)" };
  },
  async reject(id) {
    await wait(200);
    const i = pending.findIndex((p) => p.id === id);
    if (i >= 0) pending.splice(i, 1);
    return { ok: true };
  },
  async chatHistory() {
    await wait(60);
    return { messages: [...chat] };
  },
  async chat(message) {
    chat.push(msg("user", message));
    await wait(900);
    const m = reply(message);
    chat.push(m);
    return { message: m };
  },
  async saveSecret({ name, value, hosts }) {
    await wait(500);
    if (!value.trim()) return { error: "값을 넣어 주세요" };
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(name)) return { error: "이름은 영문 대문자/숫자/_" };
    const prev = secrets.findIndex((x) => x.name === name);
    if (prev >= 0 && !secrets[prev].mine) return { error: `${name} 은 다른 사람의 비밀이라 덮어쓸 수 없음` };
    const next: SecretView = { name, hosts, note: "보드에서 입력", mine: true, kind: "manual", managed: false, updatedAt: new Date().toISOString() };
    if (prev >= 0) secrets.splice(prev, 1, next);
    else secrets.unshift(next);
    return { ok: true };
  },
  async secrets() {
    await wait(80);
    return { secrets: secrets.filter((x) => !asMember || x.mine).map((x) => ({ ...x, hosts: [...x.hosts] })) };
  },
  async deleteSecret(name) {
    await wait(300);
    const i = secrets.findIndex((x) => x.name === name);
    if (i < 0) return { ok: false };
    if (secrets[i].managed) return { error: "연결·컴퓨터 화면에서 해제해 주세요" };
    secrets.splice(i, 1);
    return { ok: true };
  },
  async logins() {
    await wait(80);
    return { logins: logins.filter((l) => !asMember || l.mine).map((l) => ({ ...l, sites: [...l.sites], apps: [...l.apps] })) };
  },
  async sms() {
    await wait(60);
    return smsState();
  },
  async wellness() {
    await wait(60);
    return wellnessState();
  },
  async wellnessRotate() {
    await wait(120);
    wellnessToken = Math.random().toString(36).slice(2, 14);
    return wellnessState();
  },
  async deleteWellness() {
    await wait(120);
    wellnessDeleted = true;
    return { ok: true };
  },
  async expenses(month) {
    await wait(80);
    const list = expenses.filter((e) => expenseMonth(e.at) === month && (!asMember || e.owner === ownerId)).sort((a, b) => b.at.localeCompare(a.at));
    const signed = (e: Expense) => (e.kind === "cancel" ? -e.amount : e.amount);
    const people = new Map<string, { owner: string; ownerName: string; total: number; count: number }>();
    for (const e of list) {
      const p = people.get(e.owner) ?? { owner: e.owner, ownerName: e.ownerName, total: 0, count: 0 };
      p.total += signed(e);
      if (e.kind === "approve") p.count++;
      people.set(e.owner, p);
    }
    return { month, expenses: list, byPerson: [...people.values()].sort((a, b) => b.total - a.total), total: list.reduce((a, e) => a + signed(e), 0) };
  },
  expensesCsvUrl: () => "data:text/csv;charset=utf-8,%EF%BB%BF%EB%82%A0%EC%A7%9C%2C%EA%B8%88%EC%95%A1%0A",
  async updateExpense(id, body) {
    await wait(200);
    expenses = expenses.map((e) => (e.id === id ? { ...e, ...body } : e));
    return { ok: true, expense: expenses.find((e) => e.id === id) };
  },
  async deleteExpense(id) {
    await wait(200);
    expenses = expenses.filter((e) => e.id !== id);
    return { ok: true };
  },
  async expenseSettings() {
    await wait(60);
    const sms = smsState();
    return { ...expenseSettings, forwardUrl: sms.url, reachable: sms.reachable };
  },
  async saveExpenseSettings(body) {
    await wait(400);
    if (body.slackWebhook !== undefined) {
      if (!/^https:\/\/hooks\.slack\.com\//.test(body.slackWebhook)) return { ...expenseSettings, forwardUrl: smsState().url, reachable: true, error: "슬랙 웹훅 주소(https://hooks.slack.com/…)가 아니에요" };
      expenseSettings.slackConnected = true;
    }
    if (body.dailySummary !== undefined) expenseSettings.dailySummary = body.dailySummary;
    if (body.workHours !== undefined) {
      if (body.workHours.start >= body.workHours.end) return { ...expenseSettings, forwardUrl: smsState().url, reachable: true, error: "끝나는 시간이 시작 시간보다 늦어야 해요" };
      expenseSettings.workHours = body.workHours;
    }
    return { ...expenseSettings, forwardUrl: smsState().url, reachable: smsState().reachable };
  },
  async uploadReceipt(body: { image: string; mime: string; expenseId?: string }) {
    await wait(1200);
    return { matched: Boolean(body.expenseId), error: undefined };
  },
  async testExpenseSlack() {
    await wait(500);
    return expenseSettings.slackConnected ? { ok: true } : { error: "슬랙 웹훅이 아직 없어요" };
  },
  async smsRotate() {
    await wait(300);
    smsToken = Math.random().toString(36).slice(2, 14);
    return smsState();
  },
  async loginCatalog() {
    await wait(80);
    return { services: loginPresets.map((x) => ({ ...x, saved: savedPresets.has(x.id) })) };
  },
  async saveLogin({ service, title: title0, sites: sites0, apps: apps0, username, password, totp, team }) {
    await wait(500);
    const preset = service ? loginPresets.find((x) => x.id === service) : undefined;
    if (preset) savedPresets.add(preset.id);
    const title = title0 || preset?.name || "";
    const sites = [...new Set([...(preset?.sites ?? []), ...(sites0 ?? [])])];
    const apps = [...new Set([...(preset?.apps ?? []), ...(apps0 ?? [])])];
    if (!title.trim()) return { error: "이름(예: 바나프레소)을 넣어 주세요" };
    if (!username || !password) return { error: "아이디와 비밀번호를 넣어 주세요" };
    if (!sites.length && !apps.length) return { error: "이 로그인을 쓸 사이트나 앱을 하나 이상 넣어 주세요" };
    if (apps.some((a) => !/^[a-zA-Z][\w]*(\.[\w]+)+$/.test(a))) return { error: "앱은 패키지 이름으로 (예: com.example.app)" };
    if (totp && !/^[A-Z2-7\s]+=*$/i.test(totp)) return { error: "OTP 시드는 base32 (A-Z, 2-7) 여야 해요" };
    const name = `LOGIN_${title.replace(/[^A-Za-z0-9]+/g, "_").toUpperCase() || "ITEM"}_${Math.random().toString(16).slice(2, 8).toUpperCase()}`;
    const [local, domain] = username.split("@");
    logins.unshift({ name, title, sites, apps, usernameHint: `${local.slice(0, 2)}***${domain ? `@${domain}` : ""}`, hasTotp: Boolean(totp), mine: !team, updatedAt: new Date().toISOString() });
    return { ok: true, name };
  },
  async deleteLogin(name) {
    await wait(300);
    const i = logins.findIndex((l) => l.name === name);
    if (i < 0) return { error: "없어요" };
    logins.splice(i, 1);
    return { ok: true };
  },
  async usage() {
    await wait(120);
    return usageView();
  },
  async saveOAuthApp(id, { clientId }) {
    await wait(600);
    if (clientId.trim().length < 6) return { error: "client id 를 확인해 주세요" };
    const s = services.find((x) => x.id === id);
    if (!s) return { error: "그런 서비스가 없어요" };
    s.appConfigured = true;
    return { ok: true };
  },
  async deleteOAuthApp(id) {
    await wait(300);
    const s = services.find((x) => x.id === id);
    if (s) Object.assign(s, { appConfigured: false, connected: false });
    return { ok: true };
  },
  async saveBudget(b) {
    await wait(400);
    if (!(b.dailyUsd > 0 && b.monthlyUsd > 0 && b.dailyCalls > 0 && b.userHourlyCalls > 0)) return { error: "0보다 큰 값을 넣어 주세요" };
    if (b.dailyUsd > b.monthlyUsd) return { error: "하루 예산이 한 달 예산보다 커요" };
    Object.assign(budget, b);
    return { ok: true, budget: { ...budget } };
  },
  async memory() {
    await wait(80);
    return { rooms: memoryRooms.map((r) => ({ ...r, entries: r.entries.map((e) => ({ ...e })) })) };
  },
  async forget(roomId, key) {
    await wait(250);
    const r = memoryRooms.find((x) => x.id === roomId);
    if (!r?.canEdit) return { error: "이 방의 기억은 지울 수 없어요" };
    r.entries = r.entries.filter((e) => e.key !== key);
    return { ok: true };
  },
  async tasks() {
    await wait(80);
    return { tasks: tasks.map((t) => ({ ...t })) };
  },
  async cancelTask(id) {
    await wait(250);
    const i = tasks.findIndex((t) => t.id === id);
    if (i < 0) return { error: "이미 없어요" };
    if (!tasks[i].canCancel) return { error: "운영자나 만든 사람만 취소할 수 있어요" };
    tasks.splice(i, 1);
    return { ok: true };
  },
  async skills() {
    await wait(80);
    return { skills: skills.map((x) => ({ ...x })) };
  },
  async board() {
    await wait(80);
    return { ...access };
  },
  async health() {
    await wait(60);
    // ?smtp=fail shows the red "alert mail can't be sent" warning on home
    const h: OpsHealth = new URLSearchParams(location.search).get("smtp") === "fail" && !asMember
      ? { smtp: { ok: false, error: "Invalid login: 535-5.7.8 Username and Password not accepted", at: new Date().toISOString() } }
      : {};
    return h;
  },
  async messenger() {
    await wait(60);
    return { ...messenger, login: { ...messenger.login }, rooms: [...messenger.rooms] };
  },
  async messengerLogin({ email, password }) {
    await wait(400);
    if (!/^\S+@\S+$/.test(email)) return { ...messenger, error: "카카오계정 이메일을 넣어 주세요" };
    if (!password) return { ...messenger, error: "비밀번호를 넣어 주세요" };
    messenger.login = { step: "logging_in", account: email };
    // the code shows after ~1.5s; the "approval on the bot phone" lands ~6s later
    setTimeout(() => (messenger.login = { step: "passcode", passcode: "123456", account: email }), 1500);
    setTimeout(() => loginDone(email), 7500);
    return { ...messenger };
  },
  async messengerRoom(id) {
    await wait(400);
    const r = messenger.rooms.find((x) => x.id === id);
    if (!r) return { ...messenger, error: "그 방이 없어요" };
    if (r.kind !== "group") return { ...messenger, error: "단톡방만 고를 수 있어요" };
    messenger.room = { id: r.id, title: r.title };
    done("messenger", `${messenger.login.account ?? "봇"} · ${r.title}`);
    return { ...messenger };
  },
  async aside(task) {
    await wait(300);
    if (!messenger.aside) return { id: "", task, status: "error", startedAt: now(), error: "이 컴퓨터에 Aside가 없어요" };
    const job: AsideJob = { id: `j${asideJobs.size + 1}`, task, status: "running", startedAt: now() };
    asideJobs.set(job.id, job);
    setTimeout(() => Object.assign(job, { status: "done", answer: ASIDE_ANSWERS[task] }), task === "bot-number" ? 9000 : 3000);
    return { ...job };
  },
  async phones() {
    await wait(80);
    return { phones: phones.map((p) => ({ ...p })) };
  },
  async createPhone() {
    await wait(300);
    if (!phones[0]) phones.push({ name: asMember ? "pa-phone-3f2a91c0" : "pa-phone-owner", status: "off", mine: true, port: asMember ? 5558 : 5556, note: `${asMember ? "현우" : "민수"} 폰` });
    return { phone: { ...phones[0] } };
  },
  async startPhone(name) {
    await wait(200);
    const p = phones.find((x) => x.name === name);
    if (!p) return { error: "그런 폰이 없어요" };
    p.status = "booting";
    setTimeout(() => (p.status = "on"), 4000);
    return { phone: { ...p } };
  },
  async stopPhone(name) {
    await wait(200);
    const p = phones.find((x) => x.name === name);
    if (!p) return { error: "그런 폰이 없어요" };
    p.status = "off";
    return { phone: { ...p } };
  },
  phoneScreenUrl: () => phonePreview(),
  async asideJob(id) {
    await wait(80);
    const j = asideJobs.get(id);
    return j ? { ...j } : { id, task: "bot-number", status: "error", error: "작업을 찾지 못했어요", startedAt: now() };
  },
  async setBoardPublic(on) {
    if (!on) {
      Object.assign(access, { url: "http://localhost:18790", public: false, tunnel: "off" });
      await wait(300);
      return { ...access };
    }
    // the tunnel takes a few seconds to get its address
    Object.assign(access, { tunnel: "starting" });
    setTimeout(() => Object.assign(access, { url: "https://quiet-river-1234.trycloudflare.com", public: true, tunnel: "on" }), 2500);
    await wait(300);
    return { ...access };
  },
};
