import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DATA_DIR } from "./config.ts";
import { audit, getSecret, hasSecret, listSecrets, scrub } from "./vault.ts";

/**
 * 클라우드 컴퓨터 조작 (SSH).
 * 등록된 서버에 명령을 실행한다. SSH 개인키는 Vault 에 두고, 실행할 때만 임시 파일(600)로 꺼냈다가 바로 지운다.
 * 모든 실행은 승인(초안 → 승인)을 거치고, 결과는 비밀값을 가린 뒤 모델에게 돌아간다.
 *
 * 두 종류:
 *  - 개인 컴퓨터(owner 있음): 각자의 클라우드 컴퓨터. 주인이 자기 개인톡에서 요청·승인할 때만 쓸 수 있음.
 *    SSH 키도 주인의 개인 비밀이어야 함. 다른 사람(운영자 포함)은 목록에서도 안 보임.
 *  - 공용 서버(owner 없음): 팀 서버. 지정된 방에서 보이고, 실행은 운영자 승인.
 */

export interface Computer {
  name: string;
  host: string;
  user: string;
  port: number;
  /** Vault 에 있는 SSH 개인키 이름 */
  keySecret: string;
  scopes: string[];
  /** 개인 컴퓨터면 주인 userId */
  owner?: string;
  note?: string;
  addedBy: string;
  addedAt: string;
}

const FILE = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "computers.dry.json" : "computers.json");
const KNOWN_HOSTS = () => path.join(DATA_DIR, "known_hosts");

export function loadComputers(): Computer[] {
  try {
    return JSON.parse(fs.readFileSync(FILE(), "utf8")) as Computer[];
  } catch {
    return [];
  }
}
function save(list: Computer[]) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(list, null, 2));
}

/** 에이전트가 도는 이 컴퓨터(PC). 운영자 본인만, 브라우저 세션만 (명령 실행은 안 됨) */
export const LOCAL_PC = "this-pc";
function localPc(userId?: string): Computer[] {
  const op = (process.env.OWNER_USER_IDS ?? "").split(",").map((x) => x.trim()).filter(Boolean)[0];
  if (!userId || userId !== op || process.env.LOCAL_PC === "0") return [];
  return [{ name: LOCAL_PC, host: "local", user: "", port: 0, keySecret: "", scopes: ["*"], owner: userId, note: "에이전트가 도는 이 PC (브라우저 창이 이 화면에 떠요)", addedBy: "system", addedAt: "" }];
}

export function computersFor(chatId: string, userId?: string): Computer[] {
  return [...localPc(userId), ...loadComputers()].filter((c) => {
    const inScope = c.scopes.includes("*") || c.scopes.includes(chatId);
    if (!c.owner) return inScope;
    return inScope && userId === c.owner; // 개인 컴퓨터는 주인에게만
  });
}

export function validateComputer(c: Pick<Computer, "name" | "host" | "user" | "port" | "keySecret" | "owner">): string | null {
  if (!/^[a-z][a-z0-9_-]{1,30}$/.test(c.name)) return "이름은 영문 소문자/숫자/-/_";
  if (!/^[a-zA-Z0-9.-]+$/.test(c.host)) return "호스트 형식이 이상함";
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(c.user)) return "사용자 이름 형식이 이상함";
  if (!(c.port > 0 && c.port < 65536)) return "포트가 이상함";
  if (!hasSecret(c.keySecret)) return `Vault 에 SSH 키 ${c.keySecret} 이 없음. 먼저 Vault 에 넣어야 함`;
  if (c.owner && !listSecrets(c.owner).some((s) => s.name === c.keySecret && s.owner === c.owner))
    return `${c.keySecret} 은 본인 소유 비밀이 아님. 개인 컴퓨터의 키는 본인이 개인톡에서 /vault 명령으로 넣어야 함`;
  if (loadComputers().some((x) => x.name === c.name && x.owner !== c.owner)) return "같은 이름의 컴퓨터가 이미 있음 (다른 이름을 써줘)";
  return null;
}

export function addComputer(c: Computer): void {
  const err = validateComputer(c);
  if (err) throw new Error(err);
  save([...loadComputers().filter((x) => x.name !== c.name), c]);
  audit({ op: "computer_add", name: c.name, host: c.host, user: c.user, scopes: c.scopes, by: c.addedBy });
}

export function removeComputer(name: string, by: string): boolean {
  const list = loadComputers();
  const c = list.find((x) => x.name === name);
  if (c?.owner && c.owner !== by) return false;
  const next = list.filter((x) => x.name !== name);
  if (next.length === list.length) return false;
  save(next);
  audit({ op: "computer_remove", name, by });
  return true;
}

const DESTRUCTIVE = /\b(rm\s+-[a-z]*r|mkfs|dd\s+if=|shutdown|reboot|halt|poweroff|systemctl\s+(stop|disable|restart)|kill(all)?\b|docker\s+(rm|rmi|system\s+prune)|drop\s+(table|database)|truncate|chmod\s+-R|chown\s+-R|>\s*\/)/i;
const PRIVILEGE = /\bsudo\b|\bsu\s/;

/** 명령의 리스크 (막지 않고 승인 화면에 보여주기 위함) */
export function commandRisks(c: Computer, command: string): string[] {
  const risks = [`${c.name}(${c.user}@${c.host}) 서버에서 명령이 실제로 실행됨`];
  if (DESTRUCTIVE.test(command)) risks.push("삭제·중지·재시작 등 되돌리기 어려운 명령이 포함됨");
  if (PRIVILEGE.test(command)) risks.push("관리자(sudo) 권한으로 실행됨");
  if (/curl|wget/.test(command) && /\|\s*(ba)?sh/.test(command)) risks.push("인터넷에서 받은 스크립트를 바로 실행함");
  if (/(env|printenv|cat\s+.*(\.env|id_rsa|\.pem|credentials))/i.test(command)) risks.push("서버의 비밀값이 출력돼 대화에 남을 수 있음");
  return risks;
}

export async function runCommand(c: Computer, command: string, timeoutSec = 60): Promise<string> {
  if (c.host === "local") return "이 PC 에서는 명령 실행을 하지 않아요 (브라우저 세션만 돼요)";
  if (process.env.DRY_RUN === "1") return `[DRY_RUN] ${c.user}@${c.host}$ ${command}`;
  const keyPath = path.join(os.tmpdir(), `pa-key-${crypto.randomBytes(6).toString("hex")}`);
  fs.writeFileSync(keyPath, getSecret(c.keySecret, `ssh:${c.name}`, c.owner).trimEnd() + "\n", { mode: 0o600 });
  try {
    const args = [
      "-i", keyPath, "-p", String(c.port),
      "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "ConnectTimeout=10",
      "-o", "StrictHostKeyChecking=accept-new", "-o", `UserKnownHostsFile=${KNOWN_HOSTS()}`,
      `${c.user}@${c.host}`, "--", command,
    ];
    const out = await new Promise<string>((resolve) => {
      execFile("ssh", args, { timeout: Math.min(timeoutSec, 600) * 1000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
        const code = err ? ((err as NodeJS.ErrnoException & { code?: number | string }).code ?? "error") : 0;
        resolve(`exit=${code}\n${stdout}${stderr ? `\n[stderr]\n${stderr}` : ""}`);
      });
    });
    audit({ op: "ssh", computer: c.name, command: command.slice(0, 200) });
    return scrub(out.length > 8000 ? `${out.slice(0, 4000)}\n…(중략)…\n${out.slice(-3500)}` : out);
  } finally {
    fs.rmSync(keyPath, { force: true });
  }
}
