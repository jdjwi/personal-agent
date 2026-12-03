import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { DATA_DIR } from "../config.ts";
import { audit } from "../vault.ts";
import type { BoardAccess } from "./types.ts";
import { log } from "../log.ts";

/**
 * 보드를 폰·다른 컴퓨터에서도 열기 (운영자 스위치 하나).
 * Cloudflare 임시 터널(cloudflared, 계정 필요 없음)로 https://<무작위>.trycloudflare.com 주소를 만든다.
 *  - 켜면 인터넷 어디서든 그 주소로 들어올 수 있음. 로그인은 개인톡 '/보드' 일회용 링크로만 되고, /v1 API 는 터널로 안 열림.
 *  - 임시 주소라 에이전트를 다시 켜면 주소가 바뀜 → 멤버는 '/보드' 로 새 링크를 받으면 됨.
 *  - 고정 주소는 `npm run fixed-address` (Tailscale Funnel, 무료) 또는 BOARD_URL 에 직접. 그러면 이 스위치는 안 씀.
 * cloudflared 는 처음 켤 때 GitHub 공식 릴리스에서 받아 data/bin 에 둔다.
 */

const exec = promisify(execFile);
/** 설정 파일로 정한 고정 주소 (터널이 바꾸는 값과 구분하려고 시작할 때 잡아 둠) */
const FIXED_URL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test((process.env.BOARD_URL ?? "").trim()) ? "" : (process.env.BOARD_URL ?? "").trim();
const SETTINGS = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "board-settings.dry.json" : "board-settings.json");
const BIN_DIR = () => path.join(DATA_DIR, "bin");

let child: ChildProcess | null = null;
let state: BoardAccess["tunnel"] = "off";
let lastError: string | undefined;

const localUrl = () => `http://localhost:${process.env.GATEWAY_PORT ?? 18790}`;

function readSettings(): { public?: boolean } {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS(), "utf8")) as { public?: boolean };
  } catch {
    return {};
  }
}
function writeSettings(s: { public?: boolean }) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS(), JSON.stringify(s));
}

export function access(): BoardAccess {
  if (FIXED_URL) return { url: FIXED_URL, public: true, tunnel: "off", fixed: true };
  const url = process.env.BOARD_URL || localUrl();
  return { url, public: state === "on", tunnel: state, fixed: false, ...(lastError ? { error: lastError } : {}) };
}

/** 이 요청이 바깥(터널)으로 들어온 건가 */
export function viaTunnel(host: string | undefined): boolean {
  const h = (host ?? "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  return !["localhost", "127.0.0.1", "::1"].includes(h);
}

async function cloudflaredPath(): Promise<string> {
  const onPath = await exec("which", ["cloudflared"]).then((r) => r.stdout.trim()).catch(() => "");
  if (onPath) return onPath;
  const bin = path.join(BIN_DIR(), "cloudflared");
  if (fs.existsSync(bin)) return bin;
  const arch = os.arch() === "arm64" ? "arm64" : "amd64";
  const plat = process.platform === "darwin" ? "darwin" : "linux";
  const asset = plat === "darwin" ? `cloudflared-darwin-${arch}.tgz` : `cloudflared-linux-${arch}`;
  const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`cloudflared 받기 실패 (${r.status})`);
  fs.mkdirSync(BIN_DIR(), { recursive: true });
  const buf = Buffer.from(await r.arrayBuffer());
  if (plat === "darwin") {
    const tgz = path.join(BIN_DIR(), asset);
    fs.writeFileSync(tgz, buf);
    await exec("tar", ["-xzf", tgz, "-C", BIN_DIR()]);
    fs.rmSync(tgz);
  } else fs.writeFileSync(bin, buf);
  fs.chmodSync(bin, 0o755);
  audit({ op: "cloudflared_download", url });
  return bin;
}

async function startTunnel(): Promise<void> {
  if (child) return;
  state = "starting";
  lastError = undefined;
  try {
    const bin = await cloudflaredPath();
    const port = process.env.GATEWAY_PORT ?? "18790";
    const p = spawn(bin, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { stdio: ["ignore", "pipe", "pipe"] });
    child = p;
    // 주소가 나오고(1) Cloudflare 에 연결이 등록돼야(2) 실제로 열림
    let tail = "";
    const url = await new Promise<string>((resolve, reject) => {
      let found = "";
      const timer = setTimeout(() => reject(new Error("터널을 45초 안에 열지 못했어요")), 45_000);
      const onData = (b: Buffer) => {
        const t = b.toString();
        tail = (tail + t).slice(-600);
        found ||= t.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0] ?? "";
        if (found && /Registered tunnel connection/i.test(t)) {
          clearTimeout(timer);
          resolve(found);
        }
      };
      p.stdout!.on("data", onData);
      p.stderr!.on("data", onData);
      p.once("exit", (code) => {
        clearTimeout(timer);
        const why = tail.split("\n").filter((l) => /ERR|error|failed/i.test(l)).slice(-2).join(" / ").replace(/^\S+Z /, "");
        if (!why) log(`[board] cloudflared 출력: ${tail.slice(-400) || "(없음)"}`);
        reject(new Error(`cloudflared 가 멈췄어요 (code ${code})${why ? `: ${why.slice(0, 200)}` : ""}`));
      });
    });
    // 새 주소는 DNS 가 퍼지는 데 몇 초 걸림 → 바깥에서 실제로 열릴 때까지 확인 (최대 60초, 실패해도 켜 둠)
    for (let i = 0; i < 20; i++) {
      const ok = await fetch(`${url}/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok).catch(() => false);
      if (ok) break;
      await new Promise((r) => setTimeout(r, 3000));
    }
    process.env.BOARD_URL = url;
    state = "on";
    retries = 0;
    log(`[board] 바깥 주소: ${url}`);
    audit({ op: "board_public_on", url });
    p.once("exit", () => {
      if (child !== p) return;
      child = null;
      delete process.env.BOARD_URL;
      if (readSettings().public) {
        state = "error";
        lastError = "터널이 끊겼어요. 10초 뒤 다시 연결해요";
        setTimeout(() => void ensureTunnel(), 10_000);
      } else state = "off";
    });
  } catch (err) {
    child?.kill();
    child = null;
    delete process.env.BOARD_URL;
    state = "error";
    lastError = (err as Error).message;
    log(`[board] 터널 실패: ${lastError}`);
    // 켜 둔 상태면 잠시 뒤 다시 (1분, 2분, 4분 … 최대 15분)
    if (readSettings().public) {
      retries++;
      const wait = Math.min(15, 2 ** (retries - 1)) * 60_000;
      lastError += ` · ${Math.round(wait / 60_000)}분 뒤 다시 시도`;
      setTimeout(() => void ensureTunnel(), wait);
    }
  }
}
let retries = 0;

function stopTunnel() {
  const p = child;
  child = null;
  p?.kill();
  delete process.env.BOARD_URL;
  state = "off";
  lastError = undefined;
}

/** 설정이 켜져 있으면 터널을 띄움 (에이전트 시작할 때) */
export async function ensureTunnel(): Promise<void> {
  if (FIXED_URL || !readSettings().public || child) return;
  await startTunnel();
}

export async function setPublic(on: boolean, by: string): Promise<BoardAccess> {
  if (FIXED_URL) return access();
  writeSettings({ ...readSettings(), public: on });
  if (on) await startTunnel();
  else {
    stopTunnel();
    audit({ op: "board_public_off", by });
  }
  return access();
}

process.on("exit", () => child?.kill());
