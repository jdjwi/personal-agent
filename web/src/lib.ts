import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Me, SetupState } from "../../src/board/types.ts";

export type Route = "home" | "setup" | "chat" | "approvals" | "connections" | "computers" | "memory" | "tasks" | "skills" | "secrets" | "usage" | "expenses" | "wellness";
const ROUTES: Route[] = ["home", "setup", "chat", "approvals", "connections", "computers", "memory", "tasks", "skills", "secrets", "usage", "expenses", "wellness"];

/** Hash routing (#/setup …), no router dependency. */
export function useRoute(fallback: Route): Route {
  const read = () => {
    const r = location.hash.replace(/^#\/?/, "").split(/[?/]/)[0] as Route;
    return ROUTES.includes(r) ? r : fallback;
  };
  const [route, setRoute] = useState<Route>(read);
  useEffect(() => {
    const on = () => setRoute(read());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  });
  return route;
}
export const go = (r: Route) => {
  location.hash = `#/${r}`;
};

/** A query flag for screenshots and deep links, e.g. ?dialog=create */
export const param = (name: string) => new URLSearchParams(location.search).get(name);

/** Load once, reload on demand; optionally poll while `pollMs` is set. */
export function useLoad<T>(load: () => Promise<T>, pollMs?: number | false) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<string | undefined>();
  const loader = useRef(load);
  loader.current = load;
  const reload = useCallback(async () => {
    try {
      setData(await loader.current());
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  useEffect(() => {
    if (!pollMs) return;
    const t = setInterval(() => void reload(), pollMs);
    return () => clearInterval(t);
  }, [pollMs, reload]);
  return { data, error, reload, setData };
}

export interface Board {
  me: Me;
  setup: SetupState | undefined;
  reloadSetup: () => Promise<void>;
  mock: boolean;
}
export const BoardContext = createContext<Board | null>(null);
export function useBoard(): Board {
  const b = useContext(BoardContext);
  if (!b) throw new Error("BoardContext missing");
  return b;
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export const STEP_TITLES = {
  claude: "Claude API 키 넣기",
  messenger: "메신저 연결",
  computer: "내 클라우드 컴퓨터",
  connections: "쓰는 서비스 연결",
  team: "팀과 같이 쓰기",
  vault: "자주 쓰는 로그인 넣기",
  phone: "내 폰",
  sms: "인증문자 자동 전달",
} as const;

/** $1.23 under a dollar shows cents to 2 places, above shows 2 places too; tiny amounts keep 3 so they don't read as $0.00. */
export function usd(n: number): string {
  if (n > 0 && n < 0.01) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
}

const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];
/** "12월 2일 (화) 오후 9:00", in the agent's timezone (Asia/Seoul) */
export function koDateTime(iso: string): string {
  const t = new Date(new Date(iso).getTime() + 9 * 3600_000);
  const h = t.getUTCHours();
  const m = String(t.getUTCMinutes()).padStart(2, "0");
  return `${t.getUTCMonth() + 1}월 ${t.getUTCDate()}일 (${WEEKDAY[t.getUTCDay()]}) ${h < 12 ? "오전" : "오후"} ${h % 12 === 0 ? 12 : h % 12}:${m}`;
}
/** "12월 3일" */
export function koDate(iso: string): string {
  const t = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return `${t.getUTCMonth() + 1}월 ${t.getUTCDate()}일`;
}
