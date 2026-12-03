// 카톡 "대화 내보내기" CSV(Date,User,Message) 파서
import fs from "node:fs";

export interface CsvMessage {
  at: number; // unix seconds
  author: string;
  text: string;
}

function parse(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export function readKakaoCsv(file: string): CsvMessage[] {
  return parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""))
    .slice(1)
    .filter((r) => r.length >= 3 && r[0])
    .map(([date, user, message]) => ({
      at: Math.floor(new Date(date.replace(" ", "T") + "+09:00").getTime() / 1000),
      author: user.replace(/님$/, ""),
      text: message,
    }));
}
