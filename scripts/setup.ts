/**
 * 설치 직후 한 번:  npm run setup
 *  1) .env 가 없으면 .env.example 로 만듦
 *  2) 보드(웹)를 켜고, 운영자 전용 일회용 로그인 링크를 브라우저로 엶
 *  3) 나머지(Claude 키, 메신저, 내 클라우드 컴퓨터, 서비스 연결, 팀 초대)는 보드의 "설치 마무리" 화면에서 버튼으로
 * 에이전트가 이미 돌고 있으면(포트 사용 중) 링크만 새로 만들어 엶.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env");
if (!fs.existsSync(envFile)) {
  fs.copyFileSync(path.join(root, ".env.example"), envFile);
  console.log("✓ .env 를 만들었어요 (.env.example 복사)");
  process.loadEnvFile(envFile);
}

await import("../src/bootstrap.ts");
const { issueLink, LOCAL_OWNER } = await import("../src/board/auth.ts");
const { owners } = await import("../src/pending.ts");
const { boardUrl } = await import("../src/commands.ts");

if (!fs.existsSync(path.join(root, "web", "dist", "index.html"))) {
  console.log("… 보드 화면을 처음 빌드해요 (1분 정도)");
  const run = (args: string[]) =>
    new Promise<void>((resolve, reject) => execFile("npm", ["--prefix", path.join(root, "web"), ...args], { cwd: root }, (err, _o, e) => (err ? reject(new Error(e || err.message)) : resolve())));
  await run(["ci"])
    .then(() => run(["run", "build"]))
    .catch((err: Error) => console.log(`! 보드 빌드 실패 — 직접 실행: cd web && npm ci && npm run build\n${err.message.slice(0, 400)}`));
}

const port = Number(process.env.GATEWAY_PORT ?? 18790);
const inUse = await new Promise<boolean>((resolve) => {
  const s = net.connect(port, "127.0.0.1", () => (s.end(), resolve(true)));
  s.on("error", () => resolve(false));
});
if (!inUse) {
  const { startGateway } = await import("../src/gateway.ts");
  startGateway({ version: "setup", notify: async () => {} });
}

const owner = owners()[0] ?? LOCAL_OWNER;
const link = `${boardUrl()}/login?t=${issueLink(owner, process.env.OPERATOR_NAME || "운영자")}`;
console.log(`\n보드에서 설치를 마무리하세요 (15분 안에 한 번만 열려요):\n  ${link}\n`);
const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
execFile(opener, [link], () => {});
if (inUse) process.exit(0);
console.log("보드를 켜 두는 중이에요. 다 끝나면 Ctrl+C 로 끄고 npm start 로 에이전트를 시작하세요.");
