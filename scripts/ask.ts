// 카톡 연결 없이 봇 답변을 시험해 보는 스크립트.
//   DRY_RUN=1 npm run ask -- <csv경로> <부른사람> "<메시지>"
import { respond, type ChatLine } from "../src/brain.ts";
import { config } from "../src/config.ts";
import { toBubbles } from "../src/trigger.ts";
import { readKakaoCsv } from "./csv.ts";

const [csvPath, caller = "이민수", ...rest] = process.argv.slice(2);
const question = rest.join(" ") || `@${config.botName} 이번 주 저녁 약속 정리해줘`;
if (!csvPath) {
  console.error('사용법: DRY_RUN=1 npm run ask -- <csv> <부른사람> "<메시지>"');
  process.exit(1);
}
const lines: ChatLine[] = readKakaoCsv(csvPath)
  .map((m) => ({ author: m.author, text: m.text, sentAt: m.at, isBot: false }))
  .slice(-config.historyCount);
lines.push({ author: caller, text: question, sentAt: Math.floor(Date.now() / 1000), isBot: false });

const { text, tools, usd } = await respond({
  log: lines, caller, callText: question, chatId: process.env.ASK_CHAT_ID ?? "dry-run", members: ["이민수", "박지은", "최현우"],
});
for (const b of toBubbles(text)) console.log(`\n[${config.botName}] ${b}`);
console.log(`\n(tools: ${tools.join(", ") || "-"} | $${usd.toFixed(4)})`);
