import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { ComputerView, OwnServerCommand, ProviderView } from "./board/types.ts";
import { addComputer, loadComputers, removeComputer, runCommand, type Computer } from "./computers.ts";
import { DATA_DIR, ROOT } from "./config.ts";
import { audit, deleteSecret, getSecret, hasSecret, setSecret } from "./vault.ts";
import { log } from "./log.ts";

/**
 * 각자의 클라우드 컴퓨터를 버튼 하나로.
 *  - 클라우드 계정(Hetzner, DigitalOcean) 토큰을 한 번 넣어 두면: [만들기] → VM 생성 + 준비 스크립트(cloud-init) → 접속 확인 → 등록.
 *  - 이미 서버가 있으면: 보드가 주는 한 줄을 서버에서 한 번 실행 → 주소 입력 → 접속 확인 → 등록.
 * SSH 키는 여기서 새로 만들어 개인 비밀(주인 = 요청한 사람)로 Vault 에 넣는다. 사람이 키를 다룰 일이 없음.
 * 준비 스크립트는 scripts/provision-computer.sh 그대로 (전용 계정 agent, Node, 헤드리스 Chromium, 비밀번호 로그인 끔).
 */

const exec = promisify(execFile);
type ProviderId = "hetzner" | "digitalocean";

interface CloudRecord {
  name: string;
  provider: ProviderId | "own";
  providerId?: string;
  owner: string;
  host?: string;
  region?: string;
  plan?: string;
  monthlyUsd?: number;
  keySecret: string;
  status: ComputerView["status"];
  statusText?: string;
  createdAt: string;
}

const FILE = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "cloud.dry.json" : "cloud.json");
function load(): CloudRecord[] {
  try {
    return JSON.parse(fs.readFileSync(FILE(), "utf8")) as CloudRecord[];
  } catch {
    return [];
  }
}
function save(list: CloudRecord[]) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(list, null, 2));
}
function patch(name: string, p: Partial<CloudRecord>) {
  save(load().map((r) => (r.name === name ? { ...r, ...p } : r)));
}

// ───────── 제공자 ─────────

interface Plan {
  id: string;
  label: string;
  monthlyUsd: number;
  memGb: number;
}
interface Region {
  id: string;
  label: string;
}

interface Provider {
  id: ProviderId;
  name: string;
  api: string;
  tokenSecret: string;
  tokenHelpUrl: string;
  preferredRegions: string[];
  plans(token: string): Promise<Plan[]>;
  regions(token: string): Promise<Region[]>;
  create(token: string, x: { name: string; region: string; plan: string; userData: string }): Promise<{ id: string }>;
  /** running 이면 공인 IPv4 */
  status(token: string, id: string): Promise<{ running: boolean; ip?: string }>;
}

async function call<T>(p: Provider, token: string, method: string, pathname: string, body?: unknown): Promise<T> {
  const r = await fetch(`${p.api}${pathname}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text.slice(0, 200);
    try {
      const j = JSON.parse(text) as { error?: { message?: string }; message?: string };
      msg = j.error?.message ?? j.message ?? msg;
    } catch {}
    throw new Error(`${p.name} API ${r.status}: ${msg}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

const EUR_USD = 1.08;

const hetzner: Provider = {
  id: "hetzner",
  name: "Hetzner",
  api: "https://api.hetzner.cloud/v1",
  tokenSecret: "HETZNER_TOKEN",
  tokenHelpUrl: "https://docs.hetzner.com/cloud/api/getting-started/generating-api-token/",
  preferredRegions: ["sin", "hil", "ash", "fsn1", "nbg1", "hel1"],
  async plans(token) {
    const j = await call<{ server_types: { name: string; cores: number; memory: number; deprecated?: boolean; deprecation?: unknown; architecture?: string; prices: { location: string; price_monthly: { gross: string } }[] }[] }>(this, token, "GET", "/server_types?per_page=50");
    return j.server_types
      .filter((t) => !t.deprecated && !t.deprecation && t.architecture !== "arm" && t.memory >= 2 && t.prices.length)
      .map((t) => {
        const eur = Math.min(...t.prices.map((p) => Number(p.price_monthly.gross)));
        return { id: t.name, label: `${t.cores} vCPU · ${t.memory}GB`, monthlyUsd: Math.round(eur * EUR_USD * 10) / 10, memGb: t.memory };
      });
  },
  async regions(token) {
    const j = await call<{ locations: { name: string; city: string; country: string }[] }>(this, token, "GET", "/locations");
    return j.locations.map((l) => ({ id: l.name, label: `${l.city} (${l.country})` }));
  },
  async create(token, x) {
    const j = await call<{ server: { id: number } }>(this, token, "POST", "/servers", {
      name: x.name,
      server_type: x.plan,
      image: "ubuntu-24.04",
      location: x.region,
      user_data: x.userData,
      labels: { "personal-agent": "1" },
      start_after_create: true,
    });
    return { id: String(j.server.id) };
  },
  async status(token, id) {
    const j = await call<{ server: { status: string; public_net: { ipv4?: { ip: string } } } }>(this, token, "GET", `/servers/${id}`);
    return { running: j.server.status === "running", ip: j.server.public_net.ipv4?.ip };
  },
};

const digitalocean: Provider = {
  id: "digitalocean",
  name: "DigitalOcean",
  api: "https://api.digitalocean.com/v2",
  tokenSecret: "DIGITALOCEAN_TOKEN",
  tokenHelpUrl: "https://cloud.digitalocean.com/account/api/tokens",
  preferredRegions: ["sgp1", "sfo3", "nyc3", "fra1", "ams3", "lon1"],
  async plans(token) {
    const j = await call<{ sizes: { slug: string; vcpus: number; memory: number; price_monthly: number; available: boolean; description?: string }[] }>(this, token, "GET", "/sizes?per_page=200");
    return j.sizes
      .filter((s) => s.available && s.memory >= 2048 && s.slug.startsWith("s-"))
      .map((s) => ({ id: s.slug, label: `${s.vcpus} vCPU · ${s.memory / 1024}GB`, monthlyUsd: s.price_monthly, memGb: s.memory / 1024 }));
  },
  async regions(token) {
    const j = await call<{ regions: { slug: string; name: string; available: boolean }[] }>(this, token, "GET", "/regions?per_page=200");
    return j.regions.filter((r) => r.available).map((r) => ({ id: r.slug, label: r.name }));
  },
  async create(token, x) {
    const j = await call<{ droplet: { id: number } }>(this, token, "POST", "/droplets", {
      name: x.name,
      region: x.region,
      size: x.plan,
      image: "ubuntu-24-04-x64",
      user_data: x.userData,
      tags: ["personal-agent"],
    });
    return { id: String(j.droplet.id) };
  },
  async status(token, id) {
    const j = await call<{ droplet: { status: string; networks: { v4: { ip_address: string; type: string }[] } } }>(this, token, "GET", `/droplets/${id}`);
    return { running: j.droplet.status === "active", ip: j.droplet.networks.v4.find((n) => n.type === "public")?.ip_address };
  },
};

export const PROVIDERS: Record<ProviderId, Provider> = { hetzner, digitalocean };

/**
 * 클라우드 계정 토큰은 그 사람의 개인 비밀 (주인 = 요청자). 팀원이 운영자의 클라우드 계정으로 VM 을 만들 수 없게.
 * 이름: HETZNER_TOKEN_<주인해시>
 */
const tag = (owner: string) => crypto.createHash("sha256").update(owner).digest("hex").slice(0, 8).toUpperCase();
const tokenName = (p: Provider, owner: string) => `${p.tokenSecret}_${tag(owner)}`;

export async function saveProviderToken(id: ProviderId, owner: string, token: string): Promise<void> {
  const p = PROVIDERS[id];
  if (!p) throw new Error("모르는 클라우드예요");
  await p.regions(token.trim()); // 토큰이 맞는지 확인 (읽기 전용 호출)
  setSecret(tokenName(p, owner), token.trim(), [new URL(p.api).hostname], `${p.name} API 토큰`, owner, owner);
}

const catalogCache = new Map<string, { at: number; plans: Plan[]; regions: Region[] }>();

export async function providerViews(owner: string): Promise<ProviderView[]> {
  return Promise.all(
    Object.values(PROVIDERS).map(async (p): Promise<ProviderView> => {
      const base = { id: p.id, name: p.name, tokenHelpUrl: p.tokenHelpUrl };
      const name = tokenName(p, owner);
      if (!hasSecret(name)) return { ...base, connected: false, plans: [], regions: [] };
      const key = `${p.id}:${owner}`;
      let c = catalogCache.get(key);
      if (!c || Date.now() - c.at > 3600_000) {
        try {
          const token = getSecret(name, `cloud:${p.id}:catalog`, owner);
          const [plans, regions] = await Promise.all([p.plans(token), p.regions(token)]);
          c = { at: Date.now(), plans, regions };
          catalogCache.set(key, c);
        } catch (err) {
          log(`[cloud] ${p.name} 목록 실패: ${(err as Error).message}`);
          return { ...base, connected: true, plans: [], regions: [] };
        }
      }
      const cheapest = [...c.plans].sort((a, b) => a.monthlyUsd - b.monthlyUsd)[0];
      const region = p.preferredRegions.find((r) => c!.regions.some((x) => x.id === r)) ?? c.regions[0]?.id;
      return {
        ...base,
        connected: true,
        plans: [...c.plans].sort((a, b) => a.monthlyUsd - b.monthlyUsd).map((x) => ({ id: x.id, label: x.label, monthlyUsd: x.monthlyUsd, ...(x === cheapest ? { recommended: true } : {}) })),
        regions: c.regions.map((r) => ({ ...r, ...(r.id === region ? { recommended: true } : {}) })),
      };
    }),
  );
}

// ───────── 키, 준비 스크립트 ─────────

/** ed25519 키 한 쌍 (ssh-keygen 으로 만들고 파일은 바로 지움) */
export async function newKeyPair(comment: string): Promise<{ privateKey: string; publicKey: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pa-kg-"));
  try {
    const f = path.join(dir, "k");
    await exec("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", comment, "-f", f]);
    return { privateKey: fs.readFileSync(f, "utf8"), publicKey: fs.readFileSync(`${f}.pub`, "utf8").trim() };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const provisionScript = () => fs.readFileSync(path.join(ROOT, "scripts", "provision-computer.sh"), "utf8");
const READY = "/var/lib/personal-agent/ready";
const FAILED = "/var/lib/personal-agent/failed";

/** 새 VM 의 cloud-init user-data: 준비 스크립트를 돌리고 끝나면 표식 파일을 남김 */
export function userData(publicKey: string): string {
  return [
    "#!/bin/bash",
    "mkdir -p /var/lib/personal-agent",
    "cat > /root/pa-provision.sh <<'PA_EOF'",
    provisionScript().trimEnd(),
    "PA_EOF",
    `if bash /root/pa-provision.sh '${publicKey.replace(/'/g, "")}' > /var/log/pa-provision.log 2>&1; then touch ${READY}; else touch ${FAILED}; fi`,
    "chmod 755 /var/lib/personal-agent",
    "",
  ].join("\n");
}

/** 이미 있는 서버에 붙여넣을 한 줄 (공개키만 들어 있음) */
export function ownServerLine(publicKey: string): string {
  const b64 = Buffer.from(userData(publicKey)).toString("base64");
  return `echo ${b64} | base64 -d | sudo bash`;
}

// ───────── 만들기 / 상태 ─────────

function nameFor(owner: string, displayName: string): string {
  const base = (displayName.normalize("NFKD").replace(/[^a-z0-9]/gi, "").toLowerCase() || "my").slice(0, 16);
  const taken = new Set([...load().map((r) => r.name), ...loadComputers().map((c) => c.name)]);
  let n = `${/^[a-z]/.test(base) ? base : `u${base}`}-pc`;
  for (let i = 2; taken.has(n); i++) n = `${base}-pc${i}`;
  return n;
}

const asComputer = (r: CloudRecord): Computer => ({
  name: r.name, host: r.host ?? "", user: "agent", port: 22, keySecret: r.keySecret, scopes: ["*"], owner: r.owner,
  addedBy: r.owner, addedAt: r.createdAt,
});

export function view(r: CloudRecord, me: string): ComputerView {
  return {
    name: r.name, host: r.host, provider: r.provider, status: r.status, statusText: r.statusText, mine: r.owner === me,
    region: r.region, plan: r.plan, monthlyUsd: r.monthlyUsd, createdAt: r.createdAt,
  };
}

export function listFor(me: string): ComputerView[] {
  const recs = load().filter((r) => r.owner === me);
  const known = new Set(recs.map((r) => r.name));
  // 채팅으로 등록한 컴퓨터(개인·공용)도 같은 목록에
  const others = loadComputers()
    .filter((c) => !known.has(c.name) && (!c.owner || c.owner === me))
    .map((c): ComputerView => ({ name: c.name, host: c.host, provider: "own", status: "ready", mine: c.owner === me, createdAt: c.addedAt }));
  return [...recs.map((r) => view(r, me)), ...others];
}

export function getFor(name: string, me: string): ComputerView | undefined {
  const r = load().find((x) => x.name === name && x.owner === me);
  return r ? view(r, me) : listFor(me).find((c) => c.name === name);
}

export async function createCloudComputer(x: { provider: ProviderId; region: string; plan: string; owner: string; displayName: string }): Promise<ComputerView> {
  const p = PROVIDERS[x.provider];
  if (!p) throw new Error("모르는 클라우드예요");
  const tn = tokenName(p, x.owner);
  if (!hasSecret(tn)) throw new Error(`${p.name} 계정 토큰을 먼저 넣어 주세요`);
  const views = await providerViews(x.owner);
  const pv = views.find((v) => v.id === p.id)!;
  const plan = pv.plans.find((q) => q.id === x.plan);
  if (!plan) throw new Error("그 사양은 고를 수 없어요");
  if (!pv.regions.some((r) => r.id === x.region)) throw new Error("그 지역은 고를 수 없어요");

  const name = nameFor(x.owner, x.displayName);
  const keySecret = `SSH_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
  const kp = await newKeyPair(`personal-agent:${name}`);
  setSecret(keySecret, kp.privateKey, [], `${name} SSH 키 (자동 생성)`, x.owner, x.owner);

  const rec: CloudRecord = {
    name, provider: p.id, owner: x.owner, region: x.region, plan: x.plan, monthlyUsd: plan.monthlyUsd, keySecret,
    status: "creating", statusText: `${p.name}에 컴퓨터를 만드는 중`, createdAt: new Date().toISOString(),
  };
  save([...load(), rec]);
  try {
    const token = getSecret(tn, `cloud:${p.id}:create`, x.owner);
    const { id } = process.env.DRY_RUN === "1" ? { id: "dry" } : await p.create(token, { name, region: x.region, plan: x.plan, userData: userData(kp.publicKey) });
    patch(name, { providerId: id });
    audit({ op: "cloud_create", provider: p.id, name, plan: x.plan, region: x.region, by: x.owner });
  } catch (err) {
    patch(name, { status: "error", statusText: (err as Error).message });
    deleteSecret(keySecret, "cloud", x.owner);
    throw err;
  }
  void watch(name);
  return view(load().find((r) => r.name === name)!, x.owner);
}

/** 이미 있는 서버: 한 줄 명령 만들기 (키는 지금 만들어 Vault 에, 기록은 '준비 중'으로) */
export async function ownServerCommand(owner: string, displayName: string): Promise<OwnServerCommand> {
  const pending = load().find((r) => r.owner === owner && r.provider === "own" && r.status === "creating" && !r.host);
  let name = pending?.name;
  let publicKey: string;
  if (pending) {
    publicKey = await publicKeyOf(pending.keySecret, owner);
  } else {
    name = nameFor(owner, displayName);
    const keySecret = `SSH_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
    const kp = await newKeyPair(`personal-agent:${name}`);
    setSecret(keySecret, kp.privateKey, [], `${name} SSH 키 (자동 생성)`, owner, owner);
    publicKey = kp.publicKey;
    save([...load(), { name, provider: "own", owner, keySecret, status: "creating", statusText: "서버에서 한 줄을 실행해 주세요", createdAt: new Date().toISOString() }]);
  }
  return {
    name: name!,
    command: ownServerLine(publicKey),
    does: ["권한이 작은 전용 계정 agent 를 만들고 이 에이전트의 공개키만 등록해요", "Node.js 와 헤드리스 Chromium(한글 폰트 포함)을 설치해요", "비밀번호 SSH 로그인을 꺼요. 다른 포트는 열지 않아요"],
  };
}

async function publicKeyOf(keySecret: string, owner: string): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pa-pk-"));
  try {
    const f = path.join(dir, "k");
    fs.writeFileSync(f, getSecret(keySecret, "pubkey", owner).trimEnd() + "\n", { mode: 0o600 });
    const { stdout } = await exec("ssh-keygen", ["-y", "-f", f]);
    return `${stdout.trim()} personal-agent`;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function attachOwnServer(owner: string, host: string, user = "agent", port = 22): Promise<ComputerView> {
  const r = load().find((x) => x.owner === owner && x.provider === "own" && x.status !== "ready");
  if (!r) throw new Error("먼저 한 줄 명령을 받아 서버에서 실행해 주세요");
  if (!/^[a-zA-Z0-9.:-]+$/.test(host)) throw new Error("주소 형식이 이상해요");
  patch(r.name, { host, status: "installing", statusText: "접속 확인 중" });
  const state = await probe({ ...r, host }, user, port);
  if (state === "ready") return finishReady(r.name, user, port);
  if (state === "failed") {
    patch(r.name, { status: "error", statusText: "준비 스크립트가 실패했어요. 서버의 /var/log/pa-provision.log 를 확인해 주세요" });
  } else if (state === "installing") {
    patch(r.name, { statusText: "설치가 아직 진행 중이에요" });
    void watch(r.name, user, port);
  } else {
    patch(r.name, { status: "creating", statusText: "접속이 안 돼요. 주소와 22번 포트, 한 줄 실행 여부를 확인해 주세요" });
  }
  return view(load().find((x) => x.name === r.name)!, owner);
}

async function probe(r: CloudRecord, user = "agent", port = 22): Promise<"ready" | "failed" | "installing" | "unreachable"> {
  if (process.env.DRY_RUN === "1") return "ready";
  const out = await runCommand({ ...asComputer(r), user, port }, `test -f ${READY} && echo PA_READY || (test -f ${FAILED} && echo PA_FAILED || echo PA_WAIT)`, 20);
  if (out.includes("PA_READY")) return "ready";
  if (out.includes("PA_FAILED")) return "failed";
  if (out.includes("PA_WAIT")) return "installing";
  return "unreachable";
}

function finishReady(name: string, user = "agent", port = 22): ComputerView {
  const r = load().find((x) => x.name === name)!;
  removeComputer(name, r.owner);
  addComputer({ ...asComputer(r), user, port, note: r.provider === "own" ? "내 서버" : `${PROVIDERS[r.provider as ProviderId].name} ${r.plan} ${r.region}` });
  patch(name, { status: "ready", statusText: "준비 완료" });
  audit({ op: "cloud_ready", name, by: r.owner });
  return view(load().find((x) => x.name === name)!, r.owner);
}

const watching = new Set<string>();
/** 만들기 → 켜짐 → 설치 끝까지 지켜봄 (최대 25분) */
async function watch(name: string, user = "agent", port = 22): Promise<void> {
  if (watching.has(name)) return;
  watching.add(name);
  const deadline = Date.now() + 25 * 60_000;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  try {
    while (Date.now() < deadline) {
      const r = load().find((x) => x.name === name);
      if (!r || r.status === "ready" || r.status === "error") return;
      try {
        if (r.provider !== "own" && !r.host) {
          const p = PROVIDERS[r.provider as ProviderId];
          const st = process.env.DRY_RUN === "1" ? { running: true, ip: "203.0.113.10" } : await p.status(getSecret(tokenName(p, r.owner), `cloud:${p.id}:status`, r.owner), r.providerId!);
          if (st.running && st.ip) patch(name, { host: st.ip, status: "installing", statusText: "브라우저와 도구를 설치하는 중 (보통 3~6분)" });
        } else if (r.host) {
          const s = await probe(r, user, port);
          if (s === "ready") {
            finishReady(name, user, port);
            return;
          }
          if (s === "failed") {
            patch(name, { status: "error", statusText: "준비 스크립트가 실패했어요 (/var/log/pa-provision.log)" });
            return;
          }
        }
      } catch (err) {
        log(`[cloud] ${name} 확인 실패: ${(err as Error).message}`);
      }
      await sleep(process.env.DRY_RUN === "1" ? 10 : 10_000);
    }
    patch(name, { status: "error", statusText: "25분 안에 준비되지 않았어요. 다시 확인을 눌러 주세요" });
  } finally {
    watching.delete(name);
  }
}

/** 재시작 후 진행 중이던 컴퓨터를 다시 지켜봄 */
/** 너무 오래 '만드는 중'에 멈춘 기록을 실패로 바꿈: 내 서버(한 줄 명령)는 하루, 클라우드 생성은 30분 */
export function expireStale(now = Date.now()): string[] {
  const changed: string[] = [];
  for (const r of load()) {
    if (r.status !== "creating") continue;
    const age = now - new Date(r.createdAt).getTime();
    if (r.provider === "own" && !r.host && age > 24 * 3600_000) {
      patch(r.name, { status: "error", statusText: "한 줄 명령이 하루 동안 실행되지 않아 멈췄어요. 다시 시작하거나 지워 주세요." });
      changed.push(r.name);
    } else if (r.provider !== "own" && age > 30 * 60_000) {
      patch(r.name, { status: "error", statusText: "30분이 지나도 컴퓨터가 준비되지 않았어요. 클라우드 콘솔에서 확인하고 지워 주세요(비용이 나갈 수 있어요)." });
      changed.push(r.name);
    }
  }
  return changed;
}

export function resumeWatches(): void {
  expireStale();
  for (const r of load()) if ((r.status === "creating" && r.provider !== "own") || r.status === "installing") void watch(r.name);
}

/** 등록 해제 (VM 자체는 지우지 않음 — 비용이 계속 나가므로 화면에서 안내) */
export function forget(name: string, owner: string): boolean {
  const r = load().find((x) => x.name === name && x.owner === owner);
  const removed = removeComputer(name, owner);
  if (r) {
    save(load().filter((x) => x !== r && x.name !== name));
    if (hasSecret(r.keySecret)) deleteSecret(r.keySecret, owner, owner);
  }
  return removed || Boolean(r);
}
