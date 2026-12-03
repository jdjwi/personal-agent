import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, ROOT } from "./config.ts";

/**
 * 스킬 (OpenClaw / Claude Agent Skills 방식의 "필요할 때만 불러오기").
 * skills/<이름>/SKILL.md (저장소에 포함) + data/skills/<이름>/SKILL.md (팀이 로컬로 추가).
 * 컨텍스트에는 이름과 한 줄 설명만 넣고, 본문은 load_skill 로 필요할 때 읽는다 → 기능이 늘어도 컨텍스트 비용이 안 늘어남.
 * 인터넷에서 스킬을 자동 설치하는 기능은 일부러 없음 (마켓플레이스 악성 스킬 사고 교훈). 사람이 검토한 파일만 넣을 것.
 */

export interface Skill {
  name: string;
  description: string;
  body: string;
  source: "repo" | "local";
}

function parse(file: string, source: Skill["source"]): Skill | null {
  const text = fs.readFileSync(file, "utf8");
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return null;
  const meta = Object.fromEntries(
    m[1].split("\n").map((l) => l.split(/:\s*/, 2)).filter((kv) => kv.length === 2).map(([k, v]) => [k.trim(), v.trim()]),
  );
  if (!meta.name || !meta.description) return null;
  return { name: meta.name, description: meta.description, body: m[2].trim(), source };
}

export function loadSkills(): Skill[] {
  const out = new Map<string, Skill>();
  for (const [dir, source] of [[path.join(ROOT, "skills"), "repo"], [path.join(DATA_DIR, "skills"), "local"]] as const) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const n of names) {
      const f = path.join(dir, n, "SKILL.md");
      if (!fs.existsSync(f)) continue;
      const s = parse(f, source);
      if (s) out.set(s.name, s); // 로컬이 같은 이름이면 덮어씀
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function skillIndex(): string {
  return loadSkills().map((s) => `- ${s.name}: ${s.description}`).join("\n");
}

export function getSkill(name: string): Skill | undefined {
  return loadSkills().find((s) => s.name === name);
}
