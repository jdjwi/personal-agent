import type {
  AsideJob,
  AsideTaskKind,
  MessengerState,
  OpsHealth,
  BoardAccess,
  BudgetUpdate,
  Catalog,
  ChatMessage,
  ChatReply,
  ClaudeKeyResult,
  ComputerView,
  Computers,
  ConnectAuth,
  ConnectStart,
  LoginView,
  LoginPresetView,
  Me,
  MemoryList,
  OwnServerCommand,
  PendingList,
  PhoneList,
  PhoneView,
  SecretList,
  SecretSaved,
  SetupState,
  SkillList,
  TaskList,
  UsageView,
  SmsSetup,
  WellnessStatus,
  Expense,
  ExpenseList,
  ExpenseSettings,
} from "../../src/board/types.ts";
import { mockApi } from "./mock.ts";

/** Every call the board makes. Contract: ../src/board/types.ts */
export interface BoardApi {
  me(): Promise<Me>;
  setup(): Promise<SetupState>;
  claudeKey(key: string): Promise<ClaudeKeyResult>;
  catalog(): Promise<Catalog>;
  connect(id: string, scope?: "me" | "team"): Promise<ConnectStart>;
  connectToken(id: string, token: string): Promise<ConnectStart>;
  addCustom(body: { name: string; url: string; auth: ConnectAuth; token?: string }): Promise<ConnectStart>;
  /** team: a connection the whole team uses (operator only) */
  disconnect(id: string, team?: boolean): Promise<{ ok?: boolean; error?: string }>;
  computers(): Promise<Computers>;
  providerToken(id: string, token: string): Promise<{ ok?: boolean; error?: string }>;
  createComputer(body: { provider: string; region: string; plan: string }): Promise<{ computer?: ComputerView; error?: string }>;
  computer(name: string): Promise<{ computer: ComputerView }>;
  ownCommand(): Promise<OwnServerCommand>;
  addOwn(body: { host: string; user?: string; port?: number }): Promise<{ computer?: ComputerView; error?: string }>;
  removeComputer(name: string): Promise<{ ok?: boolean; error?: string }>;
  pending(): Promise<PendingList>;
  approve(id: string): Promise<{ result?: string; error?: string }>;
  reject(id: string): Promise<{ ok?: boolean; error?: string }>;
  chatHistory(): Promise<{ messages: ChatMessage[] }>;
  chat(message: string): Promise<ChatReply>;
  saveSecret(body: { name: string; value: string; hosts: string[] }): Promise<SecretSaved>;
  secrets(): Promise<SecretList>;
  deleteSecret(name: string): Promise<{ ok?: boolean; error?: string }>;
  /** Vault login items (site/app ID, password, OTP). Values never come back. */
  logins(): Promise<{ logins: LoginView[] }>;
  saveLogin(body: { service?: string; title?: string; sites?: string[]; apps?: string[]; username: string; password: string; totp?: string; team?: boolean }): Promise<{ ok?: boolean; name?: string; error?: string }>;
  loginCatalog(): Promise<{ services: LoginPresetView[] }>;
  /** 인증문자 자동 전달: 내 전용 주소 */
  sms(): Promise<SmsSetup>;
  smsRotate(): Promise<SmsSetup>;
  /** 애플워치 건강 데이터: 내 전용 주소와 최근 기록 */
  wellness(): Promise<WellnessStatus>;
  wellnessRotate(): Promise<WellnessStatus>;
  deleteWellness(): Promise<{ ok?: boolean; error?: string }>;
  /** 법카 지출 */
  expenses(month: string): Promise<ExpenseList>;
  expensesCsvUrl(month: string): string;
  updateExpense(id: string, body: { memo?: string; category?: string }): Promise<{ ok?: boolean; expense?: Expense; error?: string }>;
  deleteExpense(id: string): Promise<{ ok?: boolean; error?: string }>;
  expenseSettings(): Promise<ExpenseSettings>;
  saveExpenseSettings(body: { slackWebhook?: string; dailySummary?: boolean; workHours?: import("../../src/board/types.ts").WorkHours }): Promise<ExpenseSettings & { error?: string }>;
  testExpenseSlack(): Promise<{ ok?: boolean; error?: string }>;
  /** 영수증 사진: AI 가 읽어 같은 금액 결제 건에 붙이거나 새 건으로 */
  uploadReceipt(body: { image: string; mime: string; expenseId?: string }): Promise<{ expense?: Expense; matched?: boolean; error?: string }>;
  deleteLogin(name: string): Promise<{ ok?: boolean; error?: string }>;
  usage(): Promise<UsageView>;
  /** operator: register a service's OAuth app once (services without dynamic registration) */
  saveOAuthApp(id: string, body: { clientId: string; clientSecret?: string }): Promise<{ ok?: boolean; error?: string }>;
  deleteOAuthApp(id: string): Promise<{ ok?: boolean; error?: string }>;
  /** operator: change the spending limits (applies at once) */
  saveBudget(body: BudgetUpdate): Promise<{ ok?: boolean; budget?: BudgetUpdate; error?: string }>;
  memory(): Promise<MemoryList>;
  forget(roomId: string, key: string): Promise<{ ok?: boolean; error?: string }>;
  tasks(): Promise<TaskList>;
  cancelTask(id: string): Promise<{ ok?: boolean; error?: string }>;
  skills(): Promise<SkillList>;
  board(): Promise<BoardAccess>;
  /** operator: problems the board home should warn about (e.g. alert mail can't be sent) */
  health(): Promise<OpsHealth>;
  setBoardPublic(on: boolean): Promise<BoardAccess>;
  /** messenger (KakaoTalk): bot login with a passcode, then pick the group room */
  messenger(): Promise<MessengerState>;
  messengerLogin(body: { email: string; password?: string }): Promise<MessengerState & { error?: string }>;
  messengerRoom(id: string): Promise<MessengerState & { error?: string }>;
  /** hand a web task to Aside (the browser agent on this computer) */
  aside(task: AsideTaskKind): Promise<AsideJob & { error?: string }>;
  asideJob(id: string): Promise<AsideJob>;
  /** per-person Android phones (this computer) */
  phones(): Promise<PhoneList>;
  createPhone(): Promise<{ phone?: PhoneView; error?: string }>;
  startPhone(name: string): Promise<{ phone?: PhoneView; error?: string }>;
  stopPhone(name: string): Promise<{ phone?: PhoneView; error?: string }>;
  /** a small live preview image of the phone screen (owner only) */
  phoneScreenUrl(name: string): string;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    // not logged in (or the session ran out): the app shows how to get a board link
    dispatchEvent(new Event("pa:unauthorized"));
    throw new ApiError(401, "로그인이 필요해요");
  }
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(res.status, `응답을 읽지 못했어요 (${res.status})`);
  }
  // 4xx with a readable { error } goes back to the caller as data, so forms can show it in place.
  if (!res.ok && !(res.status >= 400 && res.status < 500 && res.status !== 401 && typeof (data as { error?: unknown }).error === "string"))
    throw new ApiError(res.status, (data as { error?: string }).error ?? `요청 실패 (${res.status})`);
  return data as T;
}

const enc = encodeURIComponent;

export const realApi: BoardApi = {
  me: () => call("GET", "/api/me"),
  setup: () => call("GET", "/api/setup"),
  claudeKey: (key) => call("POST", "/api/setup/claude-key", { key }),
  catalog: () => call("GET", "/api/catalog"),
  connect: (id, scope = "me") => call("POST", `/api/connect/${enc(id)}`, { scope }),
  connectToken: (id, token) => call("POST", `/api/connect/${enc(id)}/token`, { token }),
  addCustom: (body) => call("POST", "/api/connections/custom", body),
  disconnect: (id, team = false) => call("DELETE", `/api/connections/${enc(id)}${team ? "?scope=team" : ""}`),
  computers: () => call("GET", "/api/computers"),
  providerToken: (id, token) => call("POST", `/api/providers/${enc(id)}/token`, { token }),
  createComputer: (body) => call("POST", "/api/computers", body),
  computer: (name) => call("GET", `/api/computers/${enc(name)}`),
  ownCommand: () => call("POST", "/api/computers/own/command"),
  addOwn: (body) => call("POST", "/api/computers/own", body),
  removeComputer: (name) => call("DELETE", `/api/computers/${enc(name)}`),
  pending: () => call("GET", "/api/pending"),
  approve: (id) => call("POST", `/api/pending/${enc(id)}/approve`),
  reject: (id) => call("POST", `/api/pending/${enc(id)}/reject`),
  chatHistory: () => call("GET", "/api/chat"),
  chat: (message) => call("POST", "/api/chat", { message }),
  saveSecret: (body) => call("POST", "/api/secrets", body),
  secrets: () => call("GET", "/api/secrets"),
  deleteSecret: (name) => call("DELETE", `/api/secrets/${enc(name)}`),
  logins: () => call("GET", "/api/logins"),
  saveLogin: (body) => call("POST", "/api/logins", body),
  loginCatalog: () => call("GET", "/api/login-catalog"),
  sms: () => call("GET", "/api/sms"),
  smsRotate: () => call("POST", "/api/sms/rotate"),
  wellness: () => call("GET", "/api/wellness"),
  wellnessRotate: () => call("POST", "/api/wellness/rotate"),
  deleteWellness: () => call("DELETE", "/api/wellness"),
  expenses: (month) => call("GET", `/api/expenses?month=${enc(month)}`),
  expensesCsvUrl: (month) => `./api/expenses.csv?month=${enc(month)}`,
  updateExpense: (id, body) => call("PATCH", `/api/expenses/${enc(id)}`, body),
  deleteExpense: (id) => call("DELETE", `/api/expenses/${enc(id)}`),
  expenseSettings: () => call("GET", "/api/expenses/settings"),
  saveExpenseSettings: (body) => call("POST", "/api/expenses/settings", body),
  testExpenseSlack: () => call("POST", "/api/expenses/test"),
  uploadReceipt: (body) => call("POST", "/api/expenses/receipt", body),
  deleteLogin: (name) => call("DELETE", `/api/logins/${enc(name)}`),
  usage: () => call("GET", "/api/usage"),
  saveOAuthApp: (id, body) => call("POST", `/api/oauth-apps/${enc(id)}`, body),
  deleteOAuthApp: (id) => call("DELETE", `/api/oauth-apps/${enc(id)}`),
  saveBudget: (body) => call("POST", "/api/usage/budget", body),
  memory: () => call("GET", "/api/memory"),
  forget: (roomId, key) => call("DELETE", `/api/memory/${enc(roomId)}/${enc(key)}`),
  tasks: () => call("GET", "/api/tasks"),
  cancelTask: (id) => call("DELETE", `/api/tasks/${enc(id)}`),
  skills: () => call("GET", "/api/skills"),
  board: () => call("GET", "/api/board"),
  health: () => call("GET", "/api/health"),
  setBoardPublic: (on) => call("POST", "/api/board/public", { on }),
  messenger: () => call("GET", "/api/messenger"),
  messengerLogin: (body) => call("POST", "/api/messenger/login", body),
  messengerRoom: (id) => call("POST", "/api/messenger/room", { id }),
  aside: (task) => call("POST", "/api/aside", { task }),
  asideJob: (id) => call("GET", `/api/aside/${enc(id)}`),
  phones: () => call("GET", "/api/phones"),
  createPhone: () => call("POST", "/api/phones"),
  startPhone: (name) => call("POST", `/api/phones/${enc(name)}/start`),
  stopPhone: (name) => call("POST", `/api/phones/${enc(name)}/stop`),
  phoneScreenUrl: (name) => `/api/phones/${enc(name)}/screen?t=${Date.now()}`,
};

const params = new URLSearchParams(location.search);
let impl: BoardApi = params.get("mock") === "1" ? mockApi : realApi;
export const isMock = () => impl === mockApi;
/** In dev, when the gateway isn't running, the board falls back to fixtures so the screens stay workable. */
export function switchToMock() {
  impl = mockApi;
}

export const api: BoardApi = new Proxy({} as BoardApi, {
  get: (_, key) => (impl as unknown as Record<string | symbol, unknown>)[key],
});
