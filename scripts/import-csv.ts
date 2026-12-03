// 카톡 "대화 내보내기" CSV 를 대화 아카이브에 넣음 (지난 대화 검색 + 하루 요약용). 여러 번 돌려도 중복 안 됨.
//   node --env-file=.env scripts/import-csv.ts <csv> <chatId>
import { append } from "../src/archive.ts";
import { readKakaoCsv } from "./csv.ts";

const [file, chatId] = process.argv.slice(2);
if (!file || !chatId) {
  console.error("사용법: node --env-file=.env scripts/import-csv.ts <csv> <chatId>");
  process.exit(1);
}
const msgs = readKakaoCsv(file);
msgs.forEach((m, i) => append(chatId, { logId: `csv-${m.at}-${i}`, at: m.at, author: m.author, authorId: "", text: m.text, bot: m.author === "김비서" }));
console.log(`가져옴: ${msgs.length}개 → ${chatId}`);
