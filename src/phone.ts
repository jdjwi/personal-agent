import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { DATA_DIR } from "./config.ts";
import { owners } from "./pending.ts";
import { audit } from "./vault.ts";

/**
 * 각자의 폰 (안드로이드 에뮬레이터, 이 컴퓨터에서 실행).
 * 폰에만 있는 앱(바나프레소 영수증, 은행 앱 알림 등)을 에이전트가 대신 조작한다.
 *
 * - 폰은 사람마다 하나 (주인만 조작, 1:1 대화에서만). 봇 계정의 본 기기 에뮬레이터(kakao-bot)는 절대 건드리지 않음.
 * - 처음 한 번은 사람이: 폰 창에서 구글 Play 로그인, 앱 로그인 문자 인증. 그다음은 에이전트가 화면을 보고 탭·입력.
 * - 조작은 adb 로만 (스크린샷, 탭, 스와이프, 입력, 키). 감사 로그에는 동작 종류만 남기고 화면·입력 내용은 남기지 않는다.
 * - 모델에게 주는 스크린샷은 긴 변 1280px 이하로 줄이고, 모델이 준 좌표는 원래 해상도로 바꿔 탭한다.
 */

const exec = promisify(execFile);
const SDK = () => process.env.ANDROID_HOME ?? path.join(os.homedir(), "Library", "Android", "sdk");
const ADB = () => process.env.PA_ADB ?? path.join(SDK(), "platform-tools", "adb");
const EMULATOR = () => process.env.PA_EMULATOR ?? path.join(SDK(), "emulator", "emulator");
const AVD_HOME = () => process.env.PA_AVD_HOME ?? path.join(os.homedir(), ".android", "avd");
const FILE = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "phones.dry.json" : "phones.json");

/** 이 기능이 절대 건드리면 안 되는 AVD (봇 계정의 본 기기) */
const PROTECTED_AVDS = new Set(["kakao-bot"]);
const FIRST_PORT = 5556;
const LAST_PORT = 5584;
export const MODEL_LONG_EDGE = 1280;

export interface Phone {
  /** AVD 이름이 곧 폰 이름 (pa-phone-…) */
  name: string;
  owner: string;
  avd: string;
  port: number;
  serial: string;
  createdAt: string;
  note?: string;
}

// ───────── 등록부 ─────────

function readAll(): Phone[] {
  try {
    return JSON.parse(fs.readFileSync(FILE(), "utf8")) as Phone[];
  } catch {
    return seed();
  }
}
function writeAll(list: Phone[]) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(list, null, 2));
}

/** 처음: 이미 만들어 둔 운영자 폰(pa-phone-owner)이 있으면 운영자 것으로 등록 */
function seed(): Phone[] {
  const owner = owners()[0];
  if (!owner || !fs.existsSync(path.join(AVD_HOME(), "pa-phone-owner.avd"))) return [];
  const p: Phone = { name: "pa-phone-owner", owner, avd: "pa-phone-owner", port: FIRST_PORT, serial: `emulator-${FIRST_PORT}`, createdAt: new Date().toISOString(), note: "운영자 폰" };
  writeAll([p]);
  return [p];
}

export function loadPhones(): Phone[] {
  return readAll();
}
export function phoneOf(owner: string): Phone | undefined {
  return readAll().find((p) => p.owner === owner);
}
export function phoneByName(name: string): Phone | undefined {
  return readAll().find((p) => p.name === name);
}

/** 주인 확인 (폰은 주인만) */
export function own(p: Phone | undefined, requester: string): Phone {
  if (!p) throw new Error("폰이 없어요. 보드의 컴퓨터 화면에서 '내 폰 만들기'를 눌러 주세요");
  if (p.owner !== requester) {
    audit({ op: "phone_denied", phone: p.name, requester });
    throw new Error("다른 사람의 폰은 쓸 수 없어요");
  }
  if (PROTECTED_AVDS.has(p.avd)) throw new Error("이 에뮬레이터는 봇 계정 전용이라 쓸 수 없어요");
  return p;
}

export function freePort(taken: number[]): number {
  for (let port = FIRST_PORT; port <= LAST_PORT; port += 2) if (!taken.includes(port)) return port;
  throw new Error("폰을 더 만들 자리가 없어요 (최대 15대)");
}

/** 새 AVD 설정: 이미 있는 Play 스토어 AVD 의 config.ini 를 복제 (avdmanager/Java 없이) */
function cloneAvd(avd: string, displayName: string) {
  const home = AVD_HOME();
  const template = ["pa-phone-owner", "kakao-bot"].map((n) => path.join(home, `${n}.avd`, "config.ini")).find((f) => fs.existsSync(f));
  if (!template) throw new Error("복제할 안드로이드 기기 설정이 없어요 (Play 스토어 이미지로 AVD 를 하나 먼저 만들어야 해요)");
  const lines = fs
    .readFileSync(template, "utf8")
    .split("\n")
    .filter((l) => l && !/^(AvdId|avd\.id|avd\.name|avd\.ini\.displayname|disk\.dataPartition\.path)=/.test(l));
  const dir = path.join(home, `${avd}.avd`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "config.ini"), [...lines, `AvdId=${avd}`, `avd.ini.displayname=${displayName.replace(/[\r\n]/g, " ")}`, ""].join("\n"));
  const target = lines.find((l) => l.startsWith("image.sysdir.1="))?.match(/android-(\d+)/)?.[0] ?? "android-36";
  fs.writeFileSync(path.join(home, `${avd}.ini`), `avd.ini.encoding=UTF-8\npath=${dir}\npath.rel=avd/${avd}.avd\ntarget=${target}\n`);
}

export function createPhone(owner: string, displayName: string): Phone {
  const list = readAll();
  const mine = list.find((p) => p.owner === owner);
  if (mine) return mine;
  const tag = crypto.createHash("sha256").update(owner).digest("hex").slice(0, 8);
  const avd = `pa-phone-${tag}`;
  if (PROTECTED_AVDS.has(avd)) throw new Error("이름이 겹쳐요");
  if (!fs.existsSync(path.join(AVD_HOME(), `${avd}.avd`))) cloneAvd(avd, `${displayName} 폰`);
  const port = freePort(list.map((p) => p.port));
  const p: Phone = { name: avd, owner, avd, port, serial: `emulator-${port}`, createdAt: new Date().toISOString(), note: `${displayName} 폰` };
  writeAll([...list, p]);
  audit({ op: "phone_create", phone: avd, owner });
  return p;
}

// ───────── 켜기 / 끄기 / 상태 ─────────

async function adb(p: Phone, args: string[], opts: { encoding?: "buffer"; timeout?: number } = {}): Promise<{ stdout: string | Buffer }> {
  return exec(ADB(), ["-s", p.serial, ...args], { encoding: opts.encoding ?? "utf8", maxBuffer: 32 * 1024 * 1024, timeout: opts.timeout ?? 30_000 }) as Promise<{ stdout: string | Buffer }>;
}

const booting = new Map<string, number>();

export async function phoneStatus(p: Phone): Promise<"off" | "booting" | "on"> {
  const { stdout } = await exec(ADB(), ["devices"], { timeout: 10_000 }).catch(() => ({ stdout: "" }));
  const listed = String(stdout).split("\n").some((l) => l.startsWith(`${p.serial}\t`) || l.startsWith(`${p.serial} `));
  if (!listed) return booting.has(p.name) && Date.now() - booting.get(p.name)! < 180_000 ? "booting" : "off";
  const boot = await adb(p, ["shell", "getprop", "sys.boot_completed"], { timeout: 8000 }).catch(() => ({ stdout: "" }));
  if (String(boot.stdout).trim() === "1") {
    booting.delete(p.name);
    return "on";
  }
  return "booting";
}

/** 켜기. window=true 면 화면 창을 띄움 (사람이 구글 로그인·문자 인증할 때). wait=true 면 부팅 끝까지 기다림 */
export async function startPhone(p: Phone, requester: string, opts: { window?: boolean; wait?: boolean; timeoutMs?: number } = {}): Promise<"booting" | "on"> {
  own(p, requester);
  const now = await phoneStatus(p);
  if (now === "on") return "on";
  if (now === "off") {
    const args = ["-avd", p.avd, "-port", String(p.port), "-no-boot-anim", "-no-snapshot-save", ...(opts.window === false ? ["-no-window"] : [])];
    const child = spawn(EMULATOR(), args, { detached: true, stdio: "ignore" });
    child.unref();
    booting.set(p.name, Date.now());
    audit({ op: "phone_start", phone: p.name, owner: p.owner });
  }
  if (!opts.wait) return "booting";
  const deadline = Date.now() + (opts.timeoutMs ?? 150_000);
  while (Date.now() < deadline) {
    if ((await phoneStatus(p)) === "on") return "on";
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("폰이 제시간에 켜지지 않았어요");
}

export async function stopPhone(p: Phone, requester: string): Promise<void> {
  own(p, requester);
  await adb(p, ["emu", "kill"], { timeout: 10_000 }).catch(() => {});
  booting.delete(p.name);
  audit({ op: "phone_stop", phone: p.name, owner: p.owner });
}

// ───────── 화면 ─────────

/** PNG 헤더에서 크기 */
export function pngSize(buf: Buffer): { width: number; height: number } {
  if (buf.length < 24 || buf.readUInt32BE(12) !== 0x49484452) throw new Error("PNG 가 아니에요");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** 모델 좌표 → 실제 화면 좌표 배율 (마지막 스크린샷 기준) */
const scales = new Map<string, { scale: number; width: number; height: number }>();

async function downscale(png: Buffer, longEdge: number): Promise<Buffer> {
  const { width, height } = pngSize(png);
  if (Math.max(width, height) <= longEdge) return png;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pa-shot-"));
  try {
    const src = path.join(dir, "in.png");
    const out = path.join(dir, "out.png");
    fs.writeFileSync(src, png);
    await exec("sips", ["-Z", String(longEdge), src, "--out", out], { timeout: 15_000 });
    return fs.readFileSync(out);
  } catch {
    return png; // sips 가 없는 환경(리눅스 등)은 원본 그대로 (배율 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export interface Shot {
  /** 모델에게 보낼 (줄인) 화면 */
  png: Buffer;
  width: number;
  height: number;
  /** 원래 해상도 */
  original: Buffer;
  scale: number;
}

export async function screenshot(p: Phone, requester: string, longEdge = MODEL_LONG_EDGE): Promise<Shot> {
  own(p, requester);
  const { stdout } = await adb(p, ["exec-out", "screencap", "-p"], { encoding: "buffer", timeout: 20_000 });
  const original = Buffer.from(stdout as Buffer);
  const orig = pngSize(original);
  const png = await downscale(original, longEdge);
  const small = pngSize(png);
  const scale = orig.width / small.width;
  if (longEdge === MODEL_LONG_EDGE) scales.set(p.name, { scale, width: small.width, height: small.height });
  audit({ op: "phone_screenshot", phone: p.name });
  return { png, width: small.width, height: small.height, original, scale };
}

/** 모델이 본 화면 좌표를 실제 좌표로 */
export function toDevice(p: Phone, x: number, y: number): { x: number; y: number } {
  const s = scales.get(p.name);
  if (!s) throw new Error("먼저 phone_screenshot 으로 화면을 봐야 해요");
  if (x < 0 || y < 0 || x > s.width || y > s.height) throw new Error(`좌표가 화면(${s.width}x${s.height}) 밖이에요`);
  return { x: Math.round(x * s.scale), y: Math.round(y * s.scale) };
}

// ───────── 조작 ─────────

export async function tap(p: Phone, requester: string, x: number, y: number): Promise<void> {
  own(p, requester);
  const d = toDevice(p, x, y);
  await adb(p, ["shell", "input", "tap", String(d.x), String(d.y)]);
  audit({ op: "phone_tap", phone: p.name });
}

export async function swipe(p: Phone, requester: string, x1: number, y1: number, x2: number, y2: number, ms = 300): Promise<void> {
  own(p, requester);
  const a = toDevice(p, x1, y1);
  const b = toDevice(p, x2, y2);
  await adb(p, ["shell", "input", "swipe", String(a.x), String(a.y), String(b.x), String(b.y), String(Math.min(Math.max(ms, 50), 3000))]);
  audit({ op: "phone_swipe", phone: p.name });
}

/** adb shell input text 용 이스케이프 (원격 sh 가 한 번 더 해석함) */
/**
 * `adb shell input text` 용 인자: 기기 셸이 한 번 더 해석하므로 작은따옴표로 통째로 감싼다 (특수문자 그대로).
 * input 은 "%s" 를 띄어쓰기로 바꾸므로 띄어쓰기는 %s 로.
 */
export function escapeAsciiInput(text: string): string {
  return `'${text.replace(/ /g, "%s").replace(/'/g, `'\\''`)}'`;
}

const KOREAN_IME = "com.android.adbkeyboard/.AdbIME";

/** 지금 화면 맨 앞 앱의 패키지 (로그인 항목을 앱에 맞출 때) */
export async function foregroundApp(p: Phone, requester: string): Promise<string | null> {
  own(p, requester);
  const out = String((await adb(p, ["shell", "dumpsys", "activity", "activities"]).catch(() => ({ stdout: "" }))).stdout);
  const m = out.match(/(?:topResumedActivity|mResumedActivity|ResumedActivity)[^\n]*?\s([a-zA-Z][\w.]+)\/[\w.$]+/);
  if (m) return m[1];
  const w = String((await adb(p, ["shell", "dumpsys", "window"]).catch(() => ({ stdout: "" }))).stdout).match(/mCurrentFocus=Window\{[^}]*\s([a-zA-Z][\w.]+)\/[\w.$]+/);
  return w?.[1] ?? null;
}

/** 비밀값 입력 (값을 기록·반환하지 않음). 영문·숫자·특수문자는 셸 인용으로 정확히 입력 (Android 16 검증) */
export async function typeSecret(p: Phone, requester: string, value: string): Promise<void> {
  own(p, requester);
  if (!/^[\x20-\x7e]*$/.test(value)) throw new Error("한글 등 영문 밖의 글자가 든 비밀번호는 아직 폰에 자동 입력할 수 없어요");
  if (value.includes("%s")) throw new Error("비밀번호에 '%s' 가 들어 있어 폰 입력 도구로는 정확히 넣을 수 없어요");
  await adb(p, ["shell", "input", "text", escapeAsciiInput(value)]);
}

export async function typeText(p: Phone, requester: string, text: string): Promise<"ascii" | "adbkeyboard"> {
  own(p, requester);
  if (!text) return "ascii";
  if (text.length > 500) throw new Error("한 번에 500자까지만 입력할 수 있어요");
  if (/^[\x20-\x7e]*$/.test(text)) {
    await adb(p, ["shell", "input", "text", escapeAsciiInput(text)]);
    audit({ op: "phone_type", phone: p.name, kind: "ascii", length: text.length });
    return "ascii";
  }
  // 한글 등: ADBKeyBoard(오픈소스 IME)가 있어야 함
  const pk = await adb(p, ["shell", "pm", "list", "packages", "com.android.adbkeyboard"]).catch(() => ({ stdout: "" }));
  if (!String(pk.stdout).includes("com.android.adbkeyboard"))
    throw new Error("한글 입력기(ADBKeyBoard)가 이 폰에 없어요. 운영자가 한 번 설치해야 해요 (skills/phone-apps 참고). 영문·숫자는 지금도 입력돼요");
  await adb(p, ["shell", "ime", "enable", KOREAN_IME]).catch(() => {});
  await adb(p, ["shell", "ime", "set", KOREAN_IME]);
  await adb(p, ["shell", "am", "broadcast", "-a", "ADB_INPUT_B64", "--es", "msg", Buffer.from(text, "utf8").toString("base64")]);
  audit({ op: "phone_type", phone: p.name, kind: "adbkeyboard", length: text.length });
  return "adbkeyboard";
}

export const KEYS = { back: 4, home: 3, enter: 66, app_switch: 187, delete: 67, tab: 61 } as const;
export type KeyName = keyof typeof KEYS;

export async function key(p: Phone, requester: string, name: KeyName): Promise<void> {
  own(p, requester);
  const code = KEYS[name];
  if (code === undefined) throw new Error("모르는 키예요");
  await adb(p, ["shell", "input", "keyevent", String(code)]);
  audit({ op: "phone_key", phone: p.name, key: name });
}

const PKG = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/;

export async function openApp(p: Phone, requester: string, pkg: string): Promise<void> {
  own(p, requester);
  if (!PKG.test(pkg)) throw new Error("앱 패키지 이름 형식이 이상해요 (예: com.android.vending)");
  await adb(p, ["shell", "monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1"]);
  audit({ op: "phone_open_app", phone: p.name, pkg });
}

/** Play 스토어에서 앱 페이지(패키지) 또는 검색 결과(검색어)를 엶 */
export async function openPlayStore(p: Phone, requester: string, x: { package?: string; query?: string }): Promise<void> {
  own(p, requester);
  let uri: string;
  if (x.package) {
    if (!PKG.test(x.package)) throw new Error("앱 패키지 이름 형식이 이상해요");
    uri = `market://details?id=${x.package}`;
  } else if (x.query) uri = `market://search?q=${encodeURIComponent(x.query.slice(0, 80))}`;
  else throw new Error("패키지나 검색어 중 하나를 주세요");
  await adb(p, ["shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${uri}'`]);
  audit({ op: "phone_play_store", phone: p.name });
}

/** 설치된 앱 (직접 설치한 앱만) */
export async function listPackages(p: Phone, requester: string, filter = ""): Promise<string[]> {
  own(p, requester);
  const { stdout } = await adb(p, ["shell", "pm", "list", "packages", "-3"]);
  return String(stdout)
    .split("\n")
    .map((l) => l.replace(/^package:/, "").trim())
    .filter((l) => l && l.toLowerCase().includes(filter.toLowerCase()))
    .sort();
}

// ───────── 세션 (승인한 시간 동안만 에이전트가 조작) ─────────

interface PhoneSession {
  chatId: string;
  owner: string;
  phone: string;
  surface: "kakao" | "board" | "api";
  expiresAt: number;
  timer: NodeJS.Timeout;
}
const sessions = new Map<string, PhoneSession>();

export function activePhoneSession(chatId: string, userId: string): PhoneSession | undefined {
  const s = sessions.get(chatId);
  if (!s) return undefined;
  if (Date.now() > s.expiresAt) {
    endPhoneSession(chatId);
    return undefined;
  }
  return s.owner === userId ? s : undefined;
}

export function phoneSessionInfo(chatId: string): string {
  const s = sessions.get(chatId);
  if (!s) return "";
  return `폰 세션 열림: ${s.phone} (남은 시간 약 ${Math.max(0, Math.round((s.expiresAt - Date.now()) / 60000))}분)`;
}

export async function startPhoneSession(chatId: string, owner: string, minutes: number, surface: PhoneSession["surface"] = "kakao"): Promise<string> {
  const p = own(phoneOf(owner), owner);
  endPhoneSession(chatId);
  if (process.env.DRY_RUN !== "1") await startPhone(p, owner, { window: true, wait: true });
  const ms = Math.min(Math.max(minutes, 5), 60) * 60_000;
  const timer = setTimeout(() => endPhoneSession(chatId), ms);
  sessions.set(chatId, { chatId, owner, phone: p.name, surface, expiresAt: Date.now() + ms, timer });
  audit({ op: "phone_session_start", phone: p.name, owner, minutes: Math.round(ms / 60000) });
  return `${p.name} 폰 세션 시작 (${Math.round(ms / 60000)}분). 이제 phone_* 도구로 조작해. 먼저 phone_screenshot.`;
}

export function endPhoneSession(chatId: string): boolean {
  const s = sessions.get(chatId);
  if (!s) return false;
  sessions.delete(chatId);
  clearTimeout(s.timer);
  scales.delete(s.phone);
  audit({ op: "phone_session_end", phone: s.phone, owner: s.owner });
  return true;
}
