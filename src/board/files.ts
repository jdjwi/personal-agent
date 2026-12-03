import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../config.ts";

/**
 * 보드로 보낸 파일 (지금은 폰 화면 PNG). 받은 사람만 볼 수 있다.
 * data/board-files/<id>.png + index.json {id: {owner, createdAt, mime}}
 */
const DIR = () => path.join(DATA_DIR, process.env.DRY_RUN === "1" ? "board-files.dry" : "board-files");
const INDEX = () => path.join(DIR(), "index.json");

interface Entry {
  owner: string;
  createdAt: string;
  mime: string;
}
function readIndex(): Record<string, Entry> {
  try {
    return JSON.parse(fs.readFileSync(INDEX(), "utf8")) as Record<string, Entry>;
  } catch {
    return {};
  }
}

export function saveBoardFile(owner: string, data: Buffer, mime = "image/png"): string {
  const id = crypto.randomBytes(12).toString("hex");
  fs.mkdirSync(DIR(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(DIR(), `${id}.png`), data, { mode: 0o600 });
  const idx = readIndex();
  idx[id] = { owner, createdAt: new Date().toISOString(), mime };
  fs.writeFileSync(INDEX(), JSON.stringify(idx, null, 1), { mode: 0o600 });
  return id;
}

/** 받은 사람이 아니면 null */
export function readBoardFile(id: string, requester: string): { data: Buffer; mime: string } | null {
  if (!/^[a-f0-9]{24}$/.test(id)) return null;
  const e = readIndex()[id];
  if (!e || e.owner !== requester) return null;
  try {
    return { data: fs.readFileSync(path.join(DIR(), `${id}.png`)), mime: e.mime };
  } catch {
    return null;
  }
}
