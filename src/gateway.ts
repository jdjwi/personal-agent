import crypto from "node:crypto";
import http from "node:http";
import { handleBoard } from "./board/api.ts";
import { respond } from "./brain.ts";
import { check } from "./budget.ts";
import { boardUrl } from "./commands.ts";
import { viaTunnel } from "./board/tunnel.ts";
import { log } from "./log.ts";

/**
 * 게이트웨이 HTTP API — 다른 인프라가 에이전트에게 말을 걸거나(챗), 방에 알림을 보내게(웹훅) 하는 입구.
 * 기본은 127.0.0.1 에만 열림(OpenClaw 노출 사고 교훈). 외부에서 쓰려면 Tailscale/Cloudflare Tunnel 같은 터널 뒤에 둘 것.
 * 인증: Authorization: Bearer <GATEWAY_TOKEN> (Vault 에 보관 권장: GATEWAY_TOKEN=vault:GATEWAY_TOKEN)
 *
 * 보드(웹 화면, 각자 로그인)도 같은 포트에서: /, /login, /oauth/callback, /api/*  (src/board/api.ts)
 *
 *   GET  /health
 *   POST /v1/chat    {"conversation":"ci-bot","user":"github-actions","message":"오늘 배포 요약해줘"} → {"reply": "..."}
 *   POST /v1/notify  {"text":"배포 완료 ✅", "chat":"<chatId 생략 시 기본 단톡방>"}
 */

export interface GatewayDeps {
  notify: (chatId: string | null, text: string) => Promise<void>;
  version: string;
  /** 테스트용 포트 (기본 GATEWAY_PORT) */
  port?: number;
  fetchFn?: typeof fetch;
}

function json(res: http.ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function readBody(req: http.IncomingMessage, max = 64 * 1024): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  return chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
}

export function startGateway(deps: GatewayDeps): http.Server {
  const token = (process.env.GATEWAY_TOKEN ?? "").trim();
  const port = deps.port ?? Number(process.env.GATEWAY_PORT ?? 18790);
  const host = process.env.GATEWAY_HOST ?? "127.0.0.1";
  if (!token) log("[gateway] GATEWAY_TOKEN 이 없어 /v1 API 는 꺼 둠 (보드는 켜짐)");
  const started = Date.now();
  const handler = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    try {
      if (req.method === "GET" && req.url === "/health") return json(res, 200, { ok: true, version: deps.version, uptimeSec: Math.round((Date.now() - started) / 1000) });
      if (!req.url?.startsWith("/v1/")) {
        const handled = await handleBoard(req, res, { publicUrl: boardUrl(), fetchFn: deps.fetchFn, notify: (chat, text) => deps.notify(chat, text) });
        if (handled) return;
        return json(res, 404, { error: "not found" });
      }
      if (!token) return json(res, 404, { error: "gateway api disabled" });
      // /v1 API 는 이 컴퓨터(또는 직접 정한 내부망)에서만. 보드용 임시 터널로는 열지 않음
      if (viaTunnel(req.headers.host) && /^(127\.0\.0\.1|localhost|::1|)$/.test(process.env.GATEWAY_HOST ?? "")) return json(res, 404, { error: "not found" });
      const auth = req.headers.authorization ?? "";
      const given = Buffer.from(auth.replace(/^Bearer\s+/i, ""));
      const want = Buffer.from(token);
      if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return json(res, 401, { error: "unauthorized" });

      if (req.method === "POST" && req.url === "/v1/chat") {
        const b = await readBody(req);
        const message = String(b.message ?? "").slice(0, 8000);
        const conversation = String(b.conversation ?? "default").replace(/[^a-z0-9_-]/gi, "").slice(0, 40) || "default";
        const user = `api:${String(b.user ?? "api").slice(0, 40)}`;
        if (!message) return json(res, 400, { error: "message required" });
        const g = check(user);
        if (!g.ok) return json(res, 429, { error: g.reason, message: g.message });
        const now = Math.floor(Date.now() / 1000);
        const r = await respond({
          log: [{ author: user, text: message, sentAt: now, isBot: false }],
          caller: user, callText: message, where: "dm", chatId: `api-${conversation}`, userId: user, surface: "api",
        });
        return json(res, 200, { reply: r.text, tools: r.tools, usd: r.usd });
      }

      if (req.method === "POST" && req.url === "/v1/notify") {
        const b = await readBody(req);
        const text = String(b.text ?? "").slice(0, 2000);
        if (!text) return json(res, 400, { error: "text required" });
        await deps.notify(b.chat ? String(b.chat) : null, text);
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: "not found" });
    } catch (err) {
      return json(res, 500, { error: (err as Error).message });
    }
  };
  const server = http.createServer(handler);
  server.listen(port, host, () => log(`[gateway] http://${host}:${port} 대기 중 (보드: ${boardUrl()})`));
  server.on("error", (err) => log("[gateway] 오류:", err.message));
  // macOS 는 localhost 를 ::1 로 먼저 풀기도 해서, 127.0.0.1 로 열었으면 ::1 도 같이 연다 (OAuth 리다이렉트가 localhost)
  if (host === "127.0.0.1") {
    const v6 = http.createServer(handler);
    v6.on("error", () => {});
    v6.listen(port, "::1");
    server.on("close", () => (v6.closeAllConnections(), v6.close()));
  }
  return server;
}
