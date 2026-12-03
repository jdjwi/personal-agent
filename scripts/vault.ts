// Vault 관리 CLI. 값은 화면에 안 보이게 입력받음.
//   node --env-file=.env scripts/vault.ts list
//   node --env-file=.env scripts/vault.ts set GITHUB_TOKEN --hosts api.github.com --note "개인 토큰"
//   node --env-file=.env scripts/vault.ts set SSH_KEY_PROD --file ~/.ssh/id_ed25519      (호스트 없이 = 로컬 전용)
//   node --env-file=.env scripts/vault.ts rm GITHUB_TOKEN
//   node --env-file=.env scripts/vault.ts import-env     (.env 의 비밀값을 Vault 로 옮기고 .env 에는 vault:NAME 만 남김)
import fs from "node:fs";
import os from "node:os";
import readline from "node:readline";
import { deleteSecret, listSecrets, setSecret } from "../src/vault.ts";

const [cmd, name, ...rest] = process.argv.slice(2);
const flag = (f: string) => {
  const i = rest.indexOf(f);
  return i >= 0 ? rest[i + 1] : undefined;
};

async function hidden(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) return fs.readFileSync(0, "utf8").trim();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
  let muted = false;
  out._writeToOutput = (s: string) => {
    if (!muted) out.output.write(s);
  };
  return new Promise((resolve) => {
    rl.question(prompt, (v) => {
      rl.close();
      process.stdout.write("\n");
      resolve(v.trim());
    });
    muted = true;
  });
}

const ENV_SECRETS: Record<string, string[]> = {
  ANTHROPIC_API_KEY: ["api.anthropic.com"],
  SMTP_PASS: ["smtp.gmail.com"],
  GCAL_TOKEN: ["script.google.com"],
  GATEWAY_TOKEN: [],
};

switch (cmd) {
  case "list":
    for (const s of listSecrets()) console.log(`${s.name.padEnd(24)} hosts=[${s.hosts.join(", ") || "로컬 전용"}] ${s.note ?? ""} (${s.updatedAt.slice(0, 10)})`);
    break;
  case "set": {
    if (!name) throw new Error("이름이 필요함");
    const file = flag("--file");
    const value = file ? fs.readFileSync(file.replace(/^~/, os.homedir()), "utf8") : await hidden(`${name} 값 (입력이 화면에 안 보임): `);
    setSecret(name, value, (flag("--hosts") ?? "").split(",").filter(Boolean), flag("--note"));
    console.log(`저장함: ${name}`);
    break;
  }
  case "rm":
    console.log(deleteSecret(name) ? `지움: ${name}` : `없음: ${name}`);
    break;
  case "import-env": {
    const envFile = name ?? ".env";
    let text = fs.readFileSync(envFile, "utf8");
    for (const [key, hosts] of Object.entries(ENV_SECRETS)) {
      const m = text.match(new RegExp(`^${key}=(.*)$`, "m"));
      const v = m?.[1]?.trim();
      if (!v || v.startsWith("vault:")) continue;
      setSecret(key, v, hosts, "imported from .env");
      text = text.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=vault:${key}`);
      console.log(`옮김: ${key} → vault:${key}`);
    }
    fs.writeFileSync(envFile, text, { mode: 0o600 });
    break;
  }
  default:
    console.log("사용법: vault.ts list | set NAME [--hosts a,b] [--note ..] [--file path] | rm NAME | import-env [.env]");
}
