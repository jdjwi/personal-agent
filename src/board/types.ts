/**
 * 보드(웹) ↔ 게이트웨이 API 계약. 백엔드(src/board/*)와 프론트(web/)가 이 파일 하나를 같이 쓴다.
 * 모든 /api/* 는 로그인 세션 쿠키(pa_session)로 사람을 구분한다 → 각자의 보드.
 * 타입만 있는 파일 (런타임 코드 없음) — web 에서 `import type` 으로 가져다 씀.
 */

export interface Me {
  userId: string;
  name: string;
  /** 운영자(OWNER_USER_IDS)면 팀 설정까지 보임 */
  isOwner: boolean;
}

// ───────── 설치 직후 할 일 (온보딩 체크리스트) ─────────

/**
 * 운영자 단계: claude, messenger, team (봇 번호·메신저·단톡방)
 * 모두의 단계(각자 온보딩): vault(로그인 넣기), connections, computer, phone, sms(인증문자 자동 전달)
 */
export type SetupStepId = "claude" | "messenger" | "team" | "vault" | "connections" | "computer" | "phone" | "sms";
export type StepStatus = "done" | "todo" | "optional";

export interface SetupStep {
  id: SetupStepId;
  status: StepStatus;
  /** 완료 상태 설명 (예: "sk-ant-…a1b2 · 확인됨", "김비서 · 카카오톡") */
  detail?: string;
  /** 운영자만 할 수 있는 단계인데 멤버가 보는 경우 */
  ownerOnly?: boolean;
}

export interface SetupState {
  steps: SetupStep[];
  done: number;
  total: number;
  /** 메신저 단계에서 보여줄 명령 (터미널에서 한 번) */
  messengerCommand: string;
}

/** POST /api/setup/claude-key {key} */
export interface ClaudeKeyResult {
  ok: boolean;
  /** 키 끝 4자리 등 표시용 */
  detail?: string;
  error?: string;
}

// ───────── 연결 (서비스 카탈로그 + 원클릭) ─────────

/**
 * oauth: 동적 등록(DCR) 되는 곳 → 바로 원클릭
 * oauth-app: DCR 이 없는 곳(구글·슬랙·아사나·박스). 운영자가 그 서비스에 앱을 한 번 등록해 client id 를 넣으면 이후 모두 원클릭
 */
export type ConnectAuth = "oauth" | "oauth-app" | "token" | "none";
export type ServiceCategory = "업무" | "개발" | "디자인" | "데이터" | "결제";

export interface CatalogService {
  id: string;
  name: string;
  description: string;
  category: ServiceCategory;
  /** 원격 MCP 서버 주소 */
  url: string;
  auth: ConnectAuth;
  /** 토큰 방식일 때 토큰을 만드는 페이지 */
  tokenHelpUrl?: string;
  /** /logos/<id>.svg 가 있으면 그것, 없으면 첫 글자 */
  logo?: string;
  connected: boolean;
  /** 연결된 계정/워크스페이스 이름 (알 수 있으면) */
  account?: string;
  /** 누가 쓸 수 있나: me = 나만, team = 팀 전체 */
  scope?: "me" | "team";
  /** oauth-app 일 때: 운영자가 앱 정보를 넣었나 (안 넣었으면 멤버에게는 '운영자 설정 필요') */
  appConfigured?: boolean;
  /** oauth-app 일 때: 앱을 만드는 곳 (운영자 안내용) */
  appSetupUrl?: string;
  /** OAuth 갱신이 실패해 다시 연결해야 함 */
  needsReconnect?: boolean;
}

export interface Catalog {
  services: CatalogService[];
  /** oauth-app 등록할 때 그 서비스에 적어 넣을 리다이렉트 주소 */
  redirectUri: string;
  /** 카탈로그에 없는 직접 추가 연결 */
  custom: { name: string; url: string; scope: "me" | "team" }[];
}

/**
 * POST /api/connect/:id  → oauth 면 { authorizeUrl } (팝업으로 열고, 끝나면 /oauth/callback 페이지가
 *   window.opener.postMessage({ type: "pa:connected", id } | { type: "pa:connect-failed", id, error }) 후 닫힘)
 *   none 이면 바로 { connected: true }
 * POST /api/connect/:id/token {token} → { connected: true } | { error }
 * POST /api/connections/custom {name, url, auth, token?} → ConnectStart
 * DELETE /api/connections/:id
 * POST /api/oauth-apps/:id {clientId, clientSecret?} → { ok } | { error }   (운영자만, 비밀은 Vault 로)
 * DELETE /api/oauth-apps/:id
 */
export interface ConnectStart {
  authorizeUrl?: string;
  connected?: boolean;
  error?: string;
}

// ───────── 클라우드 컴퓨터 ─────────

export type ComputerStatus = "creating" | "installing" | "ready" | "error";

export interface ComputerView {
  name: string;
  host?: string;
  provider: "hetzner" | "digitalocean" | "own";
  status: ComputerStatus;
  /** 진행 상황 한 줄 */
  statusText?: string;
  /** 내 개인 컴퓨터인가 (아니면 팀 공용) */
  mine: boolean;
  region?: string;
  plan?: string;
  monthlyUsd?: number;
  createdAt: string;
}

export interface ProviderView {
  id: "hetzner" | "digitalocean";
  name: string;
  /** 계정 토큰이 Vault 에 있나 */
  connected: boolean;
  tokenHelpUrl: string;
  plans: { id: string; label: string; monthlyUsd: number; recommended?: boolean }[];
  regions: { id: string; label: string; recommended?: boolean }[];
}

/**
 * GET  /api/computers                  → Computers
 * POST /api/providers/:id/token {token} → { ok } | { error }
 * POST /api/computers {provider, region, plan} → { computer: ComputerView }   (이름은 서버가 정함: <내이름>-pc)
 * GET  /api/computers/:name            → { computer: ComputerView }   (상태 폴링, 3초 간격)
 * POST /api/computers/own/command      → OwnServerCommand  (내 서버에 붙여넣을 한 줄)
 * POST /api/computers/own {host, user?, port?} → { computer } | { error }   (SSH 접속 확인 후 등록)
 * DELETE /api/computers/:name          → 등록 해제 (VM 삭제는 provider 화면에서; 리스크 안내)
 */
export interface Computers {
  computers: ComputerView[];
  providers: ProviderView[];
}

export interface OwnServerCommand {
  /** 등록될 컴퓨터 이름 */
  name: string;
  /** sudo 로 한 번 실행할 한 줄 (공개키가 들어 있음, 비밀 없음) */
  command: string;
  /** 이 명령이 하는 일 (보여주기용) */
  does: string[];
}

// ───────── 승인함 ─────────

export interface PendingView {
  id: string;
  kind: string;
  summary: string;
  risks: string[];
  approval: "anyone" | "owner" | "self";
  /** 이 사람이 지금 승인할 수 있나 */
  canApprove: boolean;
  where: string;
  createdAt: number;
}

/** GET /api/pending → { items }, POST /api/pending/:id/approve → { result }, POST /api/pending/:id/reject → { ok } */
export interface PendingList {
  items: PendingView[];
}

// ───────── 보드 채팅 (인라인 카드) ─────────

export type ChatCard =
  /** 서비스 연결 버튼 카드 (원클릭) */
  | { type: "connect"; service: CatalogService }
  /** 승인 카드 (리스크 + 승인/보류) */
  | { type: "approval"; pending: PendingView }
  /** 비밀값 입력 카드 — 값이 채팅·모델을 거치지 않고 바로 Vault 로 감 */
  | { type: "secret"; name: string; hosts: string[]; why: string }
  /** 클라우드 컴퓨터 만들기 카드 */
  | { type: "computer" }
  /** 로그인 항목 입력 카드 (아이디·비밀번호·OTP) — POST /api/logins 로 바로 Vault 에 */
  | { type: "login"; title: string; sites: string[]; apps: string[]; why: string; service?: string }
  /** 이미지 (폰 화면 캡처 등). url 은 받은 사람만 열 수 있는 /api/files/:id */
  | { type: "image"; url: string; caption?: string };

export interface ChatMessage {
  id: string;
  role: "user" | "agent";
  text: string;
  cards?: ChatCard[];
  at: number;
}

/** POST /api/chat {message} → ChatReply,  GET /api/chat → { messages } (최근 50개) */
export interface ChatReply {
  message: ChatMessage;
}

/** POST /api/secrets {name, value, hosts} → { ok } | { error }  (내 비밀로 저장) */
export interface SecretSaved {
  ok?: boolean;
  error?: string;
}

// ───────── 비밀값 ─────────

export type SecretKind = "manual" | "connection" | "ssh" | "cloud" | "app" | "system";

export interface SecretView {
  name: string;
  hosts: string[];
  note?: string;
  /** 내 개인 비밀인가 (아니면 팀/운영자 비밀 — 운영자에게만 보임, 값은 운영자도 못 봄) */
  mine: boolean;
  kind: SecretKind;
  /** 연결·컴퓨터가 관리하는 비밀이라 여기서 지우면 안 됨 (그 화면에서 해제) */
  managed: boolean;
  updatedAt: string;
}

/** GET /api/secrets → { secrets }, POST /api/secrets {name, value, hosts}, DELETE /api/secrets/:name */
export interface SecretList {
  secrets: SecretView[];
}

// ───────── 사용량 ─────────

export interface UsageDay {
  /** YYYY-MM-DD (에이전트 시간대) */
  date: string;
  usd: number;
  calls: number;
}

export interface UsageView {
  me: { todayUsd: number; monthUsd: number; todayCalls: number; monthCalls: number; days: UsageDay[] };
  /** 운영자만 */
  team?: {
    todayUsd: number;
    monthUsd: number;
    todayCalls: number;
    monthCalls: number;
    days: UsageDay[];
    budget: { dailyUsd: number; monthlyUsd: number; dailyCalls: number; userHourlyCalls: number };
    byPerson: { name: string; monthUsd: number; monthCalls: number }[];
    byPlace: { name: string; monthUsd: number; monthCalls: number }[];
  };
}

// ───────── 보드 바깥에서 열기 ─────────

/**
 * GET /api/board → BoardAccess
 * POST /api/board/public {on: boolean} → BoardAccess   (운영자만. 켜면 Cloudflare 임시 터널로 https 주소가 생김)
 */
export interface BoardAccess {
  /** 지금 보드 주소 */
  url: string;
  /** 바깥(폰 등)에서도 열리나 */
  public: boolean;
  /** 터널 상태 */
  tunnel: "off" | "starting" | "on" | "error";
  /** BOARD_URL 을 직접 정했으면 고정 주소 (터널 버튼 대신 그 주소 사용) */
  fixed: boolean;
  error?: string;
}

// ───────── 운영 상태 (보드 홈의 경고) ─────────

/** 문제 알림 메일(SMTP) 로그인 결과 */
export interface SmtpStatus {
  ok: boolean;
  /** 실패했을 때 서버가 준 오류 (예: 535 Username and Password not accepted) */
  error?: string;
  /** 확인한 시각 (ISO) */
  at: string;
}

/**
 * GET /api/health → OpsHealth   (운영자만 값이 채워짐. 멤버는 {})
 * smtp: 켤 때(checkSmtp)와 알림 메일을 보낼 때마다 갱신. 메일 설정이 없으면 없음.
 */
export interface OpsHealth {
  smtp?: SmtpStatus;
}

// ───────── 기억 · 예약 작업 · 스킬 ─────────

/** 기억이 있는 곳 (방). 멤버는 자기 개인톡·보드와 자기가 들어간 단톡방만, 운영자는 전부 */
export interface MemoryRoom {
  id: string;
  /** "주말 모임방", "내 개인톡", "내 보드", "지은님 개인톡"(운영자만) … */
  name: string;
  kind: "group" | "dm" | "board" | "other";
  /** 이 방 기억을 지울 수 있나 (내 1:1 방이거나 운영자) */
  canEdit: boolean;
  entries: MemoryItem[];
}

export interface MemoryItem {
  key: string;
  value: string;
  category: "규칙" | "사람" | "일정" | "선호" | "기타";
  about?: string;
  updatedAt: string;
  expiresAt?: string;
  /** user: 대화 중 저장, auto: 야간 정리가 추가 */
  source?: "user" | "auto";
}

/** GET /api/memory → { rooms },  DELETE /api/memory/:roomId/:key (key 는 encodeURIComponent) */
export interface MemoryList {
  rooms: MemoryRoom[];
}

export interface TaskView {
  id: string;
  roomId: string;
  roomName: string;
  /** message: 정해진 말 보내기, agent: 그 시간에 에이전트가 일을 함 */
  kind: "message" | "agent";
  text: string;
  /** 다음 실행 ISO */
  next: string;
  repeat: "none" | "daily" | "weekdays" | "weekly";
  /** 내가 만든 건가 */
  mine: boolean;
  canCancel: boolean;
}

/** GET /api/tasks → { tasks },  DELETE /api/tasks/:id */
export interface TaskList {
  tasks: TaskView[];
}

export interface SkillView {
  name: string;
  description: string;
  /** repo: 저장소에 들어 있는 기본 스킬, local: 이 설치에만 있는 스킬 */
  source: "repo" | "local";
  /** 본문 (마크다운, 읽기 전용) */
  body: string;
}

/** GET /api/skills → { skills } */
export interface SkillList {
  skills: SkillView[];
}

/** POST /api/usage/budget {dailyUsd, monthlyUsd, dailyCalls, userHourlyCalls} → { ok, budget } | { error }  (운영자만, 바로 적용·저장) */
export interface BudgetUpdate {
  dailyUsd: number;
  monthlyUsd: number;
  dailyCalls: number;
  userHourlyCalls: number;
}

// ───────── 메신저(카카오톡) 연결 · Aside ─────────

/**
 * 사람이 하는 건 ① 봇 전용 전화번호 ② 그 번호로 본 기기(폰/에뮬레이터)에 카카오톡 가입 + 로그인 코드 승인 뿐.
 * Aside(브라우저 에이전트)가 있으면 ①의 웹 부분(통신사 부가서비스 가입 등)도 버튼 하나로 맡길 수 있음.
 *
 * GET  /api/messenger                       → MessengerState
 * POST /api/messenger/login {email, password?} → MessengerState   (운영자. 비밀번호는 Vault 로. 진행은 GET 폴링 2초)
 * POST /api/messenger/room {id}             → MessengerState   (운영자. 이 방을 에이전트 단톡방으로, 다시 켜지 않고 바로)
 * POST /api/aside {task: AsideTaskKind, note?} → AsideJob      (운영자. Aside 가 있을 때만)
 * GET  /api/aside/:id                       → AsideJob
 */
export interface MessengerState {
  /** 봇 계정이 로그인돼 있나 */
  loggedIn: boolean;
  login: { step: "idle" | "logging_in" | "passcode" | "done" | "error"; passcode?: string; error?: string; account?: string };
  /** 에이전트가 듣는 단톡방 */
  room: { id: string; title?: string } | null;
  /** 봇이 들어가 있는 방 (메신저가 연결돼 돌고 있을 때만) */
  rooms: { id: string; title: string; members: number; kind: string }[];
  /** 이 컴퓨터에 Aside 가 있나 */
  aside: boolean;
}

export type AsideTaskKind = "bot-number" | "kakao-device-guide";

export interface AsideJob {
  id: string;
  task: AsideTaskKind;
  status: "running" | "done" | "error";
  /** Aside 의 답 (마크다운) */
  answer?: string;
  error?: string;
  startedAt: number;
}

// ───────── 각자의 폰 (안드로이드) ─────────

/**
 * GET  /api/phones                 → PhoneList   (멤버: 내 폰만, 운영자: 전부 — 화면은 주인만)
 * POST /api/phones                 → { phone: PhoneView }   (내 폰 만들기, 이미 있으면 그것)
 * POST /api/phones/:name/start     → { phone }   (창을 띄워 켬: 처음 구글 로그인·문자 인증은 사람이 폰 창에서)
 * POST /api/phones/:name/stop      → { phone }
 * GET  /api/phones/:name/screen    → image/png   (주인만, 미리보기용으로 작게)
 * GET  /api/files/:id              → image/png   (보드로 받은 이미지, 받은 사람만)
 */
export interface PhoneView {
  name: string;
  status: "off" | "booting" | "on";
  mine: boolean;
  port: number;
  note?: string;
}

export interface PhoneList {
  phones: PhoneView[];
}

// ───────── 로그인 항목 (Vault) ─────────

/**
 * 사이트·앱별 아이디/비밀번호(+OTP). 값은 화면·AI 어디에도 다시 나오지 않음.
 * 에이전트는 클라우드 컴퓨터·이 PC 의 브라우저, 개인 폰 앱에서 화면이 맞는 사이트/앱일 때만 직접 입력.
 *
 * GET    /api/logins → { logins: LoginView[] }          (내 것, 운영자는 팀 것도)
 * POST   /api/logins {service?, title, sites, apps, username, password, totp?, team?} → { ok, name } | { error }
 *        service 를 주면 그 카탈로그 서비스의 이름·사이트·앱을 기본으로 씀 (사람은 아이디·비밀번호만)
 * GET    /api/login-catalog → { services: LoginPresetView[] }
 * DELETE /api/logins/:name
 */
export interface LoginView {
  name: string;
  title?: string;
  sites: string[];
  apps: string[];
  usernameHint: string;
  hasTotp: boolean;
  mine: boolean;
  updatedAt: string;
  /** 최근에 에이전트가 자동 입력한 때 (감사 기록 기준) */
  lastUsedAt?: string;
}

/** 로그인 카탈로그 (사람마다 같은 부분: 이름·사이트·앱). 아이콘은 /api/icon/app/:pkg 또는 /api/icon/site/:host */
export interface LoginPresetView {
  id: string;
  name: string;
  category: string;
  sites: string[];
  apps: string[];
  idHint?: string;
  note?: string;
  /** 내가 이미 금고에 넣었나 */
  saved: boolean;
}

// ───────── 인증문자 자동 전달 ─────────

/**
 * 사람 폰에 온 인증문자를 에이전트에게 자동으로 넘김 (아이폰 '단축어' 자동화 / 안드로이드 문자 전달 앱).
 * 각자 전용 주소(토큰 포함)로 POST {text} 하면, 에이전트가 숫자 코드만 뽑아 10분 동안 보관하고
 * 폰·브라우저의 인증번호 칸에 직접 넣는다 (모델은 코드도 안 봄). 문자 원문은 저장하지 않음.
 *
 * GET  /api/sms → SmsSetup
 * POST /api/sms/rotate → SmsSetup     (주소 새로 만들기: 예전 주소는 바로 무효)
 * POST /sms/:token {text}              (단축어가 부르는 곳, 로그인 없음 · 토큰으로 사람 구분)
 */
export interface SmsSetup {
  /** 단축어에 넣을 주소 (보드가 바깥에서 열릴 때만 폰에서 닿음) */
  url: string | null;
  /** 보드가 바깥에서 안 열려 있으면 false → 먼저 '폰·다른 컴퓨터에서도 열기' 를 켜야 함 */
  reachable: boolean;
  /** 마지막으로 받은 때 (코드 값은 안 보여줌) */
  lastReceivedAt?: string;
  /** 받은 코드 중 아직 안 쓴 것 개수 */
  pending: number;
}

// ───────── 법카 지출 모으기 ─────────

/**
 * 각자 폰(갤럭시)에 온 카드 승인 문자·알림을 '인증문자 자동 전달'과 같은 주소로 넘기면,
 * 에이전트가 금액·가맹점·시간·카드를 뽑아 장부에 적고 슬랙 채널에 바로 올린다. 문자 원문은 저장하지 않음.
 *
 * GET    /api/expenses?month=YYYY-MM → ExpenseList   (멤버: 내 것, 운영자: 전부)
 * GET    /api/expenses.csv?month=YYYY-MM              (같은 범위, 엑셀로 열리는 표)
 * PATCH  /api/expenses/:id {memo?, category?}         (내 것만: 용도 메모)
 * DELETE /api/expenses/:id                            (내 것만, 잘못 잡힌 건)
 * GET    /api/expenses/settings → ExpenseSettings
 * POST   /api/expenses/settings {slackWebhook?, dailySummary?, workHours?} (운영자만, 웹훅은 Vault 로)
 * POST   /api/expenses/test                           (운영자: 슬랙에 시험 메시지)
 * POST   /api/expenses/receipt {image(base64), mime, expenseId?} → { expense, matched } | { error }
 *        영수증 사진: AI 가 가맹점·금액·시각을 읽어 같은 금액의 승인 건(±2일)에 붙이고, 없으면 새 건으로. expenseId 를 주면 그 건에 바로 붙임
 *        카톡: 봇에게 영수증 사진을 보내며 "영수증"/"법카" 라고 하면 같은 처리
 */
export interface Expense {
  id: string;
  /** 쓴 사람 (보드 사용자) */
  owner: string;
  ownerName: string;
  /** 신한카드, KB국민카드 … */
  card: string;
  last4?: string;
  amount: number;
  kind: "approve" | "cancel";
  merchant: string;
  /** 일시불, 3개월 … */
  installment?: string;
  /** 결제 시각 ISO */
  at: string;
  memo?: string;
  category?: string;
  /** 슬랙에 올렸나 */
  posted: boolean;
  /** sms: 승인 문자·알림, receipt: 영수증 사진만 있는 건 */
  source?: "sms" | "receipt";
  /** 붙은 영수증 사진 (/api/files/:id) */
  receiptId?: string;
}

export interface ExpenseList {
  month: string;
  expenses: Expense[];
  /** 사람별 합계 (취소 반영) */
  byPerson: { owner: string; ownerName: string; total: number; count: number }[];
  total: number;
}

/** 법카 지출로 기록할 시간 (이 밖에 결제된 건 기록하지 않음) */
export interface WorkHours {
  enabled: boolean;
  /** "09:00" (한국 시간) */
  start: string;
  /** "18:00" — 이 시각 전까지 */
  end: string;
  /** 0=일 … 6=토 */
  days: number[];
}

export interface ExpenseSettings {
  /** 근무시간에 결제된 것만 기록 */
  workHours: WorkHours;
  /** 슬랙 웹훅이 Vault 에 있나 (값은 안 보여줌) */
  slackConnected: boolean;
  /** 매일 저녁 9시 합계 보내기 */
  dailySummary: boolean;
  /** 내 전달 주소 (인증문자와 같은 주소) */
  forwardUrl: string | null;
  reachable: boolean;
}

/**
 * 애플워치 건강 데이터 (내 것만)
 * GET    /api/wellness → WellnessStatus
 * POST   /api/wellness/rotate → WellnessStatus   (주소 새로 만들기: 예전 주소는 바로 무효)
 * DELETE /api/wellness                             (받은 건강 데이터 전부 지우기)
 * POST   /health-data/:token  (Health Auto Export 앱·단축어가 부르는 곳, 로그인 없음 · 토큰으로 사람 구분)
 * GET    /health-data/:token/iphone  (아이폰에서 여는 연결 안내)
 */
export interface WellnessDay {
  date: string;
  sleepMin?: number;
  restingHr?: number;
  hrv?: number;
  steps?: number;
  activeKcal?: number;
  exerciseMin?: number;
  workouts: string[];
}
export interface WellnessStatus {
  url: string | null;
  guideUrl: string | null;
  /** 아이폰에 '건강 연결' 앱이 있으면 누르기만 하면 연결되는 링크 (healthlink://connect?u=…) */
  appLink: string | null;
  reachable: boolean;
  lastReceivedAt?: string;
  /** 받은 항목 이름 (최근 7일) */
  kinds: string[];
  /** 받았지만 쓰지 않는 항목 이름 */
  ignored: string[];
  /** 최근 7일, 최신이 먼저 */
  days: WellnessDay[];
  signals?: { flags: string[]; good: string[]; baseline: string; enough: boolean };
}
