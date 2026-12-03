import fs from "node:fs";
import path from "node:path";
import { generateDeviceUuid, KakaoCredentialManager, loginFlow } from "agent-messenger/kakaotalk";
import { DATA_DIR, ROOT } from "./config.ts";
import { audit, getSecret, hasSecret, setSecret } from "./vault.ts";

/**
 * 메신저(카카오톡) 연결을 보드에서.
 * 사람이 하는 건 둘뿐: ① 봇 전용 전화번호 받기 ② 그 번호로 본 기기(폰/에뮬레이터)에 카카오톡 가입 + 로그인할 때 뜨는 코드 승인.
 * 나머지(봇 계정 로그인, 인증 코드 표시, 자격증명 저장, 단톡방 고르기, 연결 시작)는 보드 버튼으로.
 *
 * 로그인: 공식 앱이 아닌 agent-messenger 로 봇 계정을 "태블릿"으로 붙임. 기기 UUID 를 고정해 두면
 * 승인 대기 시간이 지나도 같은 기기로 다시 시도할 때 바로 붙는다.
 */

export const authDir = () => path.resolve(ROOT, process.env.AGENT_MESSENGER_CONFIG_DIR ?? "./data/kakao-auth");
export const loggedIn = () => fs.existsSync(path.join(authDir(), "kakaotalk-credentials.json"));

export interface LoginState {
  step: "idle" | "logging_in" | "passcode" | "done" | "error";
  passcode?: string;
  error?: string;
  account?: string;
}
let state: LoginState = { step: "idle" };
export const loginState = (): LoginState => ({ ...state, ...(loggedIn() && state.step === "idle" ? { step: "done" as const } : {}) });

const PW_SECRET = "KAKAO_BOT_PASSWORD";

/** 봇 계정 로그인. 인증 코드가 나오면 onPasscode 로 알리고, 본 기기에서 승인되면 자격증명을 저장 */
export async function kakaoLogin(email: string, password?: string, by = "cli", onPasscode?: (code: string) => void): Promise<{ ok: boolean; userId?: string; error?: string }> {
  if (password) setSecret(PW_SECRET, password, [], "카카오 봇 계정 비밀번호", by);
  if (!hasSecret(PW_SECRET)) return { ok: false, error: "봇 계정 비밀번호가 없어요" };
  process.env.AGENT_MESSENGER_CONFIG_DIR = authDir();
  fs.mkdirSync(authDir(), { recursive: true, mode: 0o700 });
  const uuidFile = path.join(authDir(), "bot-device-uuid");
  if (!fs.existsSync(uuidFile)) fs.writeFileSync(uuidFile, generateDeviceUuid(), { mode: 0o600 });
  state = { step: "logging_in", account: email };
  try {
    const result = await loginFlow({
      email,
      password: getSecret(PW_SECRET, "kakao-login"),
      deviceType: "tablet",
      force: false,
      savedDeviceUuid: fs.readFileSync(uuidFile, "utf8").trim(),
      onPasscodeDisplay: (code: string) => {
        state = { step: "passcode", passcode: code, account: email };
        onPasscode?.(code);
      },
    });
    if (!result.authenticated || !result.credentials) {
      const why = (result as { message?: string; error?: string }).message ?? (result as { error?: string }).error ?? "로그인 실패";
      state = { step: "error", error: String(why), account: email };
      return { ok: false, error: String(why) };
    }
    const c = result.credentials;
    const cm = new KakaoCredentialManager();
    const now = new Date().toISOString();
    await cm.setAccount({
      account_id: c.user_id || "default", oauth_token: c.access_token, user_id: c.user_id, refresh_token: c.refresh_token,
      device_uuid: c.device_uuid, device_type: c.device_type, auth_method: "login", created_at: now, updated_at: now,
    });
    await cm.setCurrentAccount(c.user_id || "default");
    await cm.clearPendingLogin();
    saveSettings({ ...loadSettings(), kakaoAccount: email });
    audit({ op: "kakao_login", by });
    state = { step: "done", account: email };
    return { ok: true, userId: c.user_id };
  } catch (err) {
    state = { step: "error", error: (err as Error).message, account: email };
    return { ok: false, error: (err as Error).message };
  }
}

// ── 설정 (보드에서 고른 단톡방 등). .env 보다 우선 ──

interface Settings {
  kakaoChatId?: string;
  kakaoChatTitle?: string;
  kakaoAccount?: string;
}
const SETTINGS = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "messenger.dry.json" : "messenger.json");
export function loadSettings(): Settings {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS(), "utf8")) as Settings;
  } catch {
    return {};
  }
}
export function saveSettings(s: Settings) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS(), JSON.stringify(s, null, 2));
}

// ── 돌고 있는 메신저 연결과 보드를 잇는 고리 (index.ts 가 연결되면 채움) ──

export interface RoomOption {
  id: string;
  title: string;
  members: number;
  kind: string;
}
export interface MessengerHooks {
  listRooms(): Promise<RoomOption[]>;
  /** 이 방을 에이전트의 단톡방으로 (다시 켜지 않고 바로) */
  useRoom(id: string, title: string): Promise<void>;
  currentRoom(): string | null;
  /** 사진 보내기 (폰 화면 PNG 등). 캡션은 이어서 글로 */
  sendPhoto?(chatId: string, png: Buffer, caption?: string): Promise<void>;
}
let hooks: MessengerHooks | null = null;
export const setMessengerHooks = (h: MessengerHooks) => void (hooks = h);
export const messengerHooks = () => hooks;
