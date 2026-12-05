import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Me, SetupState } from "../../src/board/types.ts";
import { api, ApiError, isMock, switchToMock } from "./api";
import { Shell } from "./components/Shell";
import { BoardContext, useRoute } from "./lib";
import { ChatScreen } from "./screens/Chat";
import { ComputersScreen } from "./screens/Computers";
import { ConnectionsScreen } from "./screens/Connections";
import { ApprovalsScreen, HomeScreen } from "./screens/Home";
import { MemoryScreen } from "./screens/Memory";
import { SecretsScreen } from "./screens/Secrets";
import { SkillsScreen } from "./screens/Skills";
import { TasksScreen } from "./screens/Tasks";
import { SetupScreen } from "./screens/Setup";
import { UsageScreen } from "./screens/Usage";
import { ExpensesScreen } from "./screens/Expenses";
import { WellnessScreen } from "./screens/Wellness";
import { Heading, Text } from "./ui/Text";
import "./styles/theme.css";
import "./styles/base.css";


function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<"loading" | "login" | "down" | "ok">("loading");
  const [setup, setSetup] = useState<SetupState>();
  const reloadSetup = useCallback(async () => {
    try {
      setSetup(await api.setup());
    } catch {
      /* keep the last state */
    }
  }, []);

  useEffect(() => {
    const out = () => setState("login");
    addEventListener("pa:unauthorized", out);
    return () => removeEventListener("pa:unauthorized", out);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        setMe(await api.me());
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return setState("login");
        if (!import.meta.env.DEV) return setState("down");
        switchToMock(); // dev without a gateway: fixtures
        setMe(await api.me());
      }
      await reloadSetup();
      setState("ok");
    })();
  }, [reloadSetup]);

  const firstRun = setup ? setup.done < 2 : false;
  const route = useRoute(firstRun ? "setup" : "home");

  if (state === "login") return <Notice title="내 보드 링크로 들어와 주세요" body="봇에게 개인톡으로 '/보드' 를 보내면 내 보드 링크가 와요. 처음 설치했다면 터미널에 나온 링크로 들어오세요." />;
  if (state === "down") return <Notice title="에이전트에 닿지 않아요" body="에이전트가 실행 중인지 확인해 주세요 (npm start)." />;
  if (state !== "ok" || !me) return null;

  return (
    <BoardContext.Provider value={{ me, setup, reloadSetup, mock: isMock() }}>
      <Shell route={route}>
        {route === "setup" && <SetupScreen />}
        {route === "home" && <HomeScreen />}
        {route === "chat" && <ChatScreen />}
        {route === "approvals" && <ApprovalsScreen />}
        {route === "connections" && <ConnectionsScreen />}
        {route === "computers" && <ComputersScreen />}
        {route === "memory" && <MemoryScreen />}
        {route === "tasks" && <TasksScreen />}
        {route === "skills" && <SkillsScreen />}
        {route === "secrets" && <SecretsScreen />}
        {route === "usage" && <UsageScreen />}
        {route === "expenses" && <ExpensesScreen />}
        {route === "wellness" && <WellnessScreen />}
      </Shell>
    </BoardContext.Provider>
  );
}

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <div className="grid min-h-svh place-items-center bg-background-primary px-6 font-sans text-foreground-primary">
      <div className="flex max-w-[420px] flex-col items-center gap-3 text-center">
        <img src="./flana-symbol.svg" alt="" className="mb-2 size-9" />
        <Heading level="h1" size="small">
          {title}
        </Heading>
        <Text color="secondary">{body}</Text>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

/**
 * 새 버전이 배포되면 알아서 새로고침: 30초마다(또는 창으로 돌아올 때) index.html 의 스크립트 이름을 비교.
 * 입력 중이면(포커스가 입력칸) 기다렸다가 새로고침.
 */
const currentScript = [...document.scripts].map((s) => s.getAttribute("src") ?? "").find((src) => /assets\/index-.*\.js$/.test(src));
async function checkForUpdate() {
  if (!currentScript || new URLSearchParams(location.search).get("mock") === "1") return;
  try {
    const html = await (await fetch("./", { cache: "no-store" })).text();
    const latest = html.match(/assets\/index-[^"']+\.js/)?.[0];
    if (!latest || currentScript.endsWith(latest)) return;
    const typing = () => /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? "");
    if (!typing()) location.reload();
    else document.addEventListener("focusout", () => setTimeout(() => !typing() && location.reload(), 300), { once: true });
  } catch {
    /* 오프라인 등: 다음에 다시 */
  }
}
setInterval(checkForUpdate, 30_000);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void checkForUpdate());
