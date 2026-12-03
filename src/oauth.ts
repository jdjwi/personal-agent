import crypto from "node:crypto";
import { auth, type OAuthClientProvider, type OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { addConnection, loadConnections, updateConnection, type McpConnection } from "./connections.ts";
import { audit, deleteSecret, getSecret, hasSecret, setSecret } from "./vault.ts";
import { log } from "./log.ts";

/**
 * 원격 MCP 서버 원클릭 연결 (MCP 표준 OAuth 2.1: 보호 자원 메타데이터 → 인가 서버 찾기 → 동적 클라이언트 등록 → PKCE).
 * 실제 프로토콜 처리는 공식 @modelcontextprotocol/sdk 의 auth() 가 하고, 여기서는 저장소(Vault)와 브라우저 왕복만 맡는다.
 *
 *  start()    → 인가 주소를 돌려줌 (보드가 팝업으로 엶)
 *  finish()   → /oauth/callback 에서 code 를 토큰으로 바꿔 Vault 에 저장하고 연결을 등록
 *  freshen()  → 대화 전에 만료가 가까운 토큰을 refresh_token 으로 갱신 (실패하면 "다시 연결 필요" 표시)
 *
 * 저장: 액세스 토큰은 MCP_<ID>[_<주인>]_TOKEN (허용 호스트 = MCP 서버 호스트, Claude API 요청에만 실림),
 *       갱신 정보(클라이언트 등록, refresh_token, 만료)는 MCP_<ID>[_<주인>]_OAUTH (허용 호스트 없음 → 어디로도 주입 안 됨).
 */

interface Stored {
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  obtainedAt?: number;
  discovery?: OAuthDiscoveryState;
}

export interface ConnectTarget {
  /** 연결 이름 (카탈로그 id 또는 직접 정한 이름) */
  name: string;
  url: string;
  /** 개인 연결이면 주인 userId, 팀 연결이면 undefined */
  owner?: string;
  catalogId?: string;
  /** 미리 등록한 OAuth 앱을 쓰는 서비스면 앱 묶음 이름 (OAUTH_APP_<KEY>) */
  appKey?: string;
  /** 요청할 권한 */
  scope?: string;
  by: string;
}

/** 운영자가 등록한 OAuth 앱 (구글·슬랙 등). Vault 의 OAUTH_APP_<KEY> 에 JSON 으로 (주입 불가 비밀) */
export const appSecretName = (appKey: string) => `OAUTH_APP_${appKey.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
export function appInfo(appKey: string): { client_id: string; client_secret?: string } | undefined {
  const n = appSecretName(appKey);
  if (!hasSecret(n)) return undefined;
  try {
    return JSON.parse(getSecret(n, `oauth-app:${appKey}`)) as { client_id: string; client_secret?: string };
  } catch {
    return undefined;
  }
}
export function saveApp(appKey: string, clientId: string, clientSecret: string | undefined, by: string) {
  if (!/^[\w.\-:@]{4,200}$/.test(clientId)) throw new Error("client id 형식이 이상해요");
  setSecret(appSecretName(appKey), JSON.stringify({ client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}) }), [], `${appKey} OAuth 앱`, by);
}
export function removeApp(appKey: string, by: string) {
  if (hasSecret(appSecretName(appKey))) deleteSecret(appSecretName(appKey), by);
}

const ownerTag = (owner?: string) => (owner ? `_${crypto.createHash("sha256").update(owner).digest("hex").slice(0, 8).toUpperCase()}` : "");
export const secretNames = (name: string, owner?: string) => {
  const base = `MCP_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}${ownerTag(owner)}`;
  return { token: `${base}_TOKEN`, oauth: `${base}_OAUTH` };
};

function readStored(name: string, owner?: string): Stored {
  const n = secretNames(name, owner).oauth;
  if (!hasSecret(n)) return {};
  try {
    return JSON.parse(getSecret(n, `oauth:${name}`, owner)) as Stored;
  } catch {
    return {};
  }
}
function writeStored(t: ConnectTarget, s: Stored) {
  setSecret(secretNames(t.name, t.owner).oauth, JSON.stringify(s), [], `${t.name} OAuth 갱신 정보`, t.by, t.owner);
}

class VaultProvider implements OAuthClientProvider {
  authorizeUrl?: URL;
  private verifier?: string;
  readonly target: ConnectTarget;
  private readonly redirect: string;
  private readonly flowState: string;
  /** 갱신만 할 때는 리다이렉트 주소가 바뀌었어도 기존 등록을 그대로 써야 함 (refresh_token 이 그 client 에 묶여 있음) */
  private readonly refreshOnly: boolean;
  constructor(target: ConnectTarget, redirect: string, flowState: string, refreshOnly = false) {
    this.target = target;
    this.redirect = redirect;
    this.flowState = flowState;
    this.refreshOnly = refreshOnly;
  }
  get redirectUrl() {
    return this.redirect;
  }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Personal Agent",
      redirect_uris: [this.redirect],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }
  state() {
    return this.flowState;
  }
  clientInformation() {
    if (this.target.appKey) {
      const app = appInfo(this.target.appKey);
      if (!app) throw new Error("운영자가 아직 이 서비스의 앱 정보를 넣지 않았어요");
      return app;
    }
    const c = readStored(this.target.name, this.target.owner).client as (OAuthClientInformationMixed & { redirect_uris?: string[] }) | undefined;
    // 보드 주소가 바뀌었으면(임시 터널 등) 새 주소로 다시 등록
    if (c && !this.refreshOnly && Array.isArray(c.redirect_uris) && !c.redirect_uris.includes(this.redirect)) return undefined;
    return c;
  }
  saveClientInformation(client: OAuthClientInformationMixed) {
    writeStored(this.target, { ...readStored(this.target.name, this.target.owner), client });
  }
  tokens() {
    return readStored(this.target.name, this.target.owner).tokens;
  }
  saveTokens(tokens: OAuthTokens) {
    writeStored(this.target, { ...readStored(this.target.name, this.target.owner), tokens, obtainedAt: Date.now() });
    const host = new URL(this.target.url).hostname;
    setSecret(secretNames(this.target.name, this.target.owner).token, tokens.access_token, [host], `${this.target.name} 액세스 토큰 (자동 갱신)`, this.target.by, this.target.owner);
  }
  redirectToAuthorization(url: URL) {
    // 구글은 이걸 달아야 refresh_token 을 줌 (없으면 1시간마다 다시 연결)
    if (url.hostname === "accounts.google.com") {
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
    }
    this.authorizeUrl = url;
  }
  saveCodeVerifier(v: string) {
    this.verifier = v;
  }
  codeVerifier() {
    if (!this.verifier) throw new Error("PKCE verifier 없음 (연결을 처음부터 다시 시작해 주세요)");
    return this.verifier;
  }
  saveDiscoveryState(d: OAuthDiscoveryState) {
    writeStored(this.target, { ...readStored(this.target.name, this.target.owner), discovery: d });
  }
  discoveryState() {
    return readStored(this.target.name, this.target.owner).discovery;
  }
  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    const s = readStored(this.target.name, this.target.owner);
    if (scope === "all") return writeStored(this.target, {});
    if (scope === "client") delete s.client;
    if (scope === "tokens") delete s.tokens;
    if (scope === "discovery") delete s.discovery;
    if (scope === "verifier") this.verifier = undefined;
    writeStored(this.target, s);
  }
}

/** 진행 중인 연결 (state → provider). 브라우저 왕복 10분 안에 끝나야 함 */
const flows = new Map<string, { provider: VaultProvider; at: number }>();
const FLOW_TTL = 10 * 60_000;

export interface StartResult {
  authorizeUrl?: string;
  connected?: boolean;
}

export async function start(target: ConnectTarget, redirectUrl: string, fetchFn?: typeof fetch): Promise<StartResult> {
  for (const [k, v] of flows) if (Date.now() - v.at > FLOW_TTL) flows.delete(k);
  const state = crypto.randomBytes(16).toString("base64url");
  const provider = new VaultProvider(target, redirectUrl, state);
  const r = await auth(provider, { serverUrl: target.url, ...(target.scope ? { scope: target.scope } : {}), ...(fetchFn ? { fetchFn } : {}) });
  if (r === "AUTHORIZED") {
    // 이미 갱신 가능한 토큰이 있었음 → 바로 연결
    register(target);
    return { connected: true };
  }
  if (!provider.authorizeUrl) throw new Error("인가 주소를 받지 못했어요");
  flows.set(state, { provider, at: Date.now() });
  return { authorizeUrl: provider.authorizeUrl.toString() };
}

/** /oauth/callback?code&state */
export async function finish(state: string, code: string, fetchFn?: typeof fetch): Promise<ConnectTarget> {
  const f = flows.get(state);
  if (!f || Date.now() - f.at > FLOW_TTL) throw new Error("연결 요청이 만료됐어요. 다시 [연결]을 눌러 주세요");
  flows.delete(state);
  const r = await auth(f.provider, { serverUrl: f.provider.target.url, authorizationCode: code, ...(f.provider.target.scope ? { scope: f.provider.target.scope } : {}), ...(fetchFn ? { fetchFn } : {}) });
  if (r !== "AUTHORIZED") throw new Error("토큰을 받지 못했어요");
  register(f.provider.target);
  return f.provider.target;
}

export function flowTarget(state: string): ConnectTarget | undefined {
  return flows.get(state)?.provider.target;
}

function register(t: ConnectTarget) {
  const prev = loadConnections().find((c) => c.name === t.name && (c.owner ?? "") === (t.owner ?? ""));
  const c: McpConnection = {
    name: t.name,
    url: t.url,
    tokenSecret: secretNames(t.name, t.owner).token,
    scopes: ["*"],
    owner: t.owner,
    auth: "oauth",
    catalogId: t.catalogId,
    ...(t.appKey ? { appKey: t.appKey } : {}),
    addedBy: prev?.addedBy ?? t.by,
    addedAt: prev?.addedAt ?? new Date().toISOString(),
  };
  addConnection(c);
  audit({ op: "oauth_connected", name: t.name, owner: t.owner, by: t.by });
}

/** 만료 2분 전이면 갱신. 대화마다 부르므로 갱신이 필요 없으면 네트워크를 쓰지 않음 */
export async function freshen(conns: McpConnection[], fetchFn?: typeof fetch): Promise<void> {
  await Promise.all(
    conns
      .filter((c) => c.auth === "oauth")
      .map(async (c) => {
        const s = readStored(c.name, c.owner);
        const exp = s.tokens?.expires_in;
        if (!s.tokens || !exp || !s.obtainedAt || Date.now() < s.obtainedAt + (exp - 120) * 1000) return;
        if (!s.tokens.refresh_token) {
          updateConnection(c.name, c.owner, { needsReconnect: true });
          return;
        }
        const target: ConnectTarget = { name: c.name, url: c.url, owner: c.owner, catalogId: c.catalogId, by: "refresh" };
        const p = new VaultProvider({ ...target, appKey: c.appKey }, "http://localhost/oauth/callback", "refresh", true);
        try {
          const r = await auth(p, { serverUrl: c.url, ...(fetchFn ? { fetchFn } : {}) });
          if (r !== "AUTHORIZED") updateConnection(c.name, c.owner, { needsReconnect: true });
        } catch (err) {
          log(`[oauth] ${c.name} 갱신 실패: ${(err as Error).message}`);
          updateConnection(c.name, c.owner, { needsReconnect: true });
        }
      }),
  );
}

/** 연결 해제: 연결 기록과 토큰·갱신 정보를 모두 지움 (서비스 쪽 앱 권한은 그 서비스 설정에서 회수) */
export function forgetTokens(name: string, owner?: string, by = "board") {
  const n = secretNames(name, owner);
  for (const s of [n.token, n.oauth]) if (hasSecret(s)) deleteSecret(s, by, owner);
}
