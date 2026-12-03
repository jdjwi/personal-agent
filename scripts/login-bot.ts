// 터미널에서 봇 로그인 (보드의 '메신저 연결'과 같은 코드). 인증 코드를 바로 출력하고, 본 기기에서 승인되면 자격증명 저장.
//   node --env-file=.env scripts/login-bot.ts <카카오계정>
// 비밀번호: Vault 의 KAKAO_BOT_PASSWORD (없으면 KAKAO_PW_FILE 파일)
import fs from "node:fs";
import "../src/bootstrap.ts";
import { kakaoLogin } from "../src/messenger.ts";

const email = process.argv[2];
if (!email) {
  console.error("사용법: node --env-file=.env scripts/login-bot.ts <카카오계정>");
  process.exit(2);
}
const pw = process.env.KAKAO_PW_FILE ? fs.readFileSync(process.env.KAKAO_PW_FILE, "utf8").trim() : undefined;
const r = await kakaoLogin(email, pw, "cli", (code) => console.log(`PASSCODE ${code}`));
if (r.ok) console.log(`LOGIN_OK user_id=${r.userId}`);
else {
  console.log(`LOGIN_FAIL ${r.error}`);
  process.exit(1);
}
