import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DATA_DIR } from "../config.ts";
import { audit } from "../vault.ts";
import type { AsideJob, AsideTaskKind } from "./types.ts";

/**
 * Aside(브라우저 에이전트)가 이 컴퓨터에 있으면, 사람이 웹에서 하던 일을 버튼 하나로 맡긴다.
 * Aside 는 사용자의 로그인된 브라우저 프로필로 움직인다. 그래서 프롬프트마다 금지선(요금 한도, 다른 설정 변경 금지,
 * 비밀번호·패스키는 입력하지 않고 멈춤)을 박아 두고, 결과는 보드에 그대로 보여준다.
 */

const CANDIDATES = [process.env.ASIDE_BIN, path.join(os.homedir(), ".local", "bin", "aside")].filter(Boolean) as string[];

export function asideBin(): string | null {
  for (const c of CANDIDATES) if (fs.existsSync(c)) return c;
  return null;
}
export const asideAvailable = () => asideBin() !== null;

const PROMPTS: Record<AsideTaskKind, (note?: string) => string> = {
  "bot-number": (note) =>
    [
      "카카오톡 봇 전용으로 쓸 '두 번째 전화번호'를 지금 로그인된 내 통신사 계정에서 부가서비스로 받아줘.",
      "통신사를 먼저 확인해 (SKT T world, KT, LG U+ 등 브라우저에 로그인된 곳). 상품 예: SKT 넘버플러스II, KT 투넘버, LG U+ 듀얼넘버.",
      "지켜야 할 것: 월 요금 3,300원(부가세 포함) 이하인 상품만. 그보다 비싸거나 약정·위약금·단말 구매가 붙으면 가입하지 말고 멈춰.",
      "가입 직전에 상품명과 월 요금을 확인하고 진행해. 번호는 자동/임의 배정 중 기본값.",
      "비밀번호·패스키·본인인증(PASS 등)을 새로 요구하면 입력하지 말고 멈추고 어디서 멈췄는지 알려줘. 다른 부가서비스·요금제·설정은 절대 바꾸지 마.",
      "끝나면 받은 번호, 상품명, 월 요금, 해지 방법을 짧게 알려줘.",
      note ? `참고: ${note}` : "",
    ].join("\n"),
  "kakao-device-guide": () =>
    [
      "카카오톡 새 계정을 '두 번째 번호'로 만들어 봇 계정으로 쓰려고 해. 실제로 가입하지는 말고, 공식 카카오 고객센터/도움말에서 확인한",
      "최신 절차를 짧게 정리해줘: (1) 안드로이드 폰 또는 PC의 안드로이드 에뮬레이터에 카카오톡 설치, (2) 그 번호로 새 계정 가입(문자 인증),",
      "(3) 카카오계정 이메일·비밀번호 만들기, (4) 다른 기기(태블릿/PC) 로그인을 허용하는 설정. 각 단계에 막히기 쉬운 점 하나씩.",
      "출처 링크를 붙여줘. 어떤 계정 설정도 바꾸지 마.",
    ].join("\n"),
};

/** 작업은 파일로: 에이전트가 다시 켜져도 Aside 는 계속 돌고, 결과도 남음 */
const JOB_DIR = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "aside.dry" : "aside");
const metaFile = (id: string) => path.join(JOB_DIR(), `${id}.json`);
const outFile = (id: string) => path.join(JOB_DIR(), `${id}.out`);

/** Aside 답에 섞여 오는 인용 표시(<citation refs="…">본문</citation>, 이스케이프된 것 포함)를 지우고 본문만 남김 */
export function stripCitations(text: string): string {
  return text
    .replace(/<citation\b[^>]*>([\s\S]*?)<\/citation>/g, "$1")
    .replace(/&lt;citation\b[\s\S]*?&gt;([\s\S]*?)&lt;\/citation&gt;/g, "$1")
    .replace(/<\/?citation\b[^>]*>|&lt;\/?citation\b[\s\S]*?&gt;/g, "");
}

/** 프로세스가 아직 살아 있는지 (pid 가 없으면 알 수 없음 → 살아 있다고 봄) */
function alive(pid?: number): boolean {
  if (!pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

type JobMeta = AsideJob & { pid?: number };

function readJob(id: string): AsideJob | undefined {
  if (!/^[a-f0-9]{10}$/.test(id)) return undefined;
  let job: JobMeta;
  try {
    job = JSON.parse(fs.readFileSync(metaFile(id), "utf8")) as JobMeta;
  } catch {
    return undefined;
  }
  if (job.status !== "running") return job.answer ? { ...job, answer: stripCitations(job.answer) } : job;
  const out = fs.existsSync(outFile(id)) ? fs.readFileSync(outFile(id), "utf8") : "";
  const brace = out.indexOf("{");
  if (brace >= 0) {
    try {
      const j = JSON.parse(out.slice(brace)) as { answer?: string; error?: string | null };
      job = { ...job, status: j.error ? "error" : "done", ...(j.answer ? { answer: stripCitations(j.answer) } : {}), ...(j.error ? { error: String(j.error) } : {}) };
      fs.writeFileSync(metaFile(id), JSON.stringify(job));
      audit({ op: "aside_end", task: job.task, status: job.status });
      return job;
    } catch {
      /* 아직 쓰는 중 */
    }
  }
  // 에이전트가 다시 켜지면서 Aside 가 같이 꺼졌으면(결과 없이 프로세스가 사라짐) "중단됨"으로 정리 — 버튼을 다시 누를 수 있게
  if (!alive(job.pid)) {
    job = { ...job, status: "error", error: `중단됨: 작업 도중 Aside 가 꺼졌어요${out.trim() ? ` (${out.trim().slice(-200)})` : ""}. 다시 눌러 주세요.` };
    fs.writeFileSync(metaFile(id), JSON.stringify(job));
    audit({ op: "aside_end", task: job.task, status: "aborted" });
    return job;
  }
  if (Date.now() - job.startedAt > 25 * 60_000) {
    job = { ...job, status: "error", error: out.trim().slice(-300) || "25분 안에 끝나지 않았어요" };
    fs.writeFileSync(metaFile(id), JSON.stringify(job));
  }
  return job;
}

function allJobs(): AsideJob[] {
  try {
    return fs.readdirSync(JOB_DIR()).filter((f) => f.endsWith(".json")).map((f) => readJob(f.slice(0, -5))).filter((j): j is AsideJob => Boolean(j));
  } catch {
    return [];
  }
}

export function startAside(task: AsideTaskKind, by: string, note?: string): AsideJob {
  const bin = asideBin();
  if (!bin) throw new Error("이 컴퓨터에 Aside 가 없어요");
  if (!PROMPTS[task]) throw new Error("모르는 작업이에요");
  if (allJobs().some((j) => j.status === "running")) throw new Error("Aside 가 다른 일을 하는 중이에요. 끝나면 다시 눌러 주세요");
  const job: AsideJob = { id: crypto.randomBytes(5).toString("hex"), task, status: "running", startedAt: Date.now() };
  fs.mkdirSync(JOB_DIR(), { recursive: true });
  fs.writeFileSync(metaFile(job.id), JSON.stringify(job));
  const fd = fs.openSync(outFile(job.id), "w", 0o600);
  const p = spawn(bin, ["exec", "--json", "--timeout", "20m", PROMPTS[task](note)], { stdio: ["ignore", fd, fd], detached: true });
  p.unref();
  fs.closeSync(fd);
  if (p.pid) fs.writeFileSync(metaFile(job.id), JSON.stringify({ ...job, pid: p.pid }));
  audit({ op: "aside_start", task, by });
  return job;
}

/** 켤 때: 끝나지 않은 작업을 확인해서 끝났으면 결과를 반영하고, 프로세스가 사라졌으면 "중단됨"으로 표시 */
export function reconcileAsideJobs(): void {
  allJobs();
}

export function getJob(id: string): AsideJob | undefined {
  return readJob(id);
}
