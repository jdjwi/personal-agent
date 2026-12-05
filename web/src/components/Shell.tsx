import { useEffect, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { BookOpen, Brain, CalendarClock, CreditCard, HeartPulse, House, Inbox, KeyRound, ChartColumn, Menu, MessageCircle, Plug, Server, X } from "lucide-react";
import { go, useBoard, type Route } from "../lib";
import { Text } from "../ui/Text";
import { cn } from "../ui/cn";
import { Badge, Progress } from "./bits";

const NAV: { route?: Route; label: string; icon: ReactNode; soon?: boolean }[] = [
  { route: "home", label: "홈", icon: <House /> },
  { route: "chat", label: "채팅", icon: <MessageCircle /> },
  { route: "approvals", label: "승인함", icon: <Inbox /> },
  { route: "connections", label: "연결", icon: <Plug /> },
  { route: "computers", label: "컴퓨터", icon: <Server /> },
  { route: "memory", label: "기억", icon: <Brain /> },
  { route: "tasks", label: "예약 작업", icon: <CalendarClock /> },
  { route: "skills", label: "스킬", icon: <BookOpen /> },
  { route: "secrets", label: "Vault", icon: <KeyRound /> },
  { route: "usage", label: "사용량", icon: <ChartColumn /> },
  { route: "expenses", label: "법카 지출", icon: <CreditCard /> },
  { route: "wellness", label: "건강 데이터", icon: <HeartPulse /> },
];

const item = "flex h-9 w-full items-center gap-2.5 rounded-xl border-0 bg-transparent px-3 text-left text-sm text-foreground-primary [&_svg]:size-4 [&_svg]:text-foreground-secondary";

/** 메뉴 내용 (넓은 화면에선 왼쪽 고정, 휴대폰에선 왼쪽에서 밀려 나오는 창 안) */
function SideNav({ route }: { route: Route }) {
  const { me, setup, mock } = useBoard();
  const unfinished = setup && setup.done < setup.total;
  return (
    <>
      <a href="#/home" className="mb-6 flex items-center gap-2 px-3" aria-label="Flana Agent 홈">
        <img src="./flana-lockup.svg" alt="Flana" width={66} height={24} />
        <Badge className="h-5 px-2">Agent</Badge>
      </a>

      {unfinished && (
        <button
          type="button"
          onClick={() => go("setup")}
          className={cn(
            "mb-3 flex w-full cursor-pointer flex-col gap-2 rounded-2xl border border-foreground-8 bg-background-primary px-3.5 py-3 text-left",
            route === "setup" && "border-foreground-20"
          )}
        >
          <span className="flex items-center justify-between text-sm font-medium text-foreground-primary">
            {me.isOwner ? "설치 마무리" : "내 보드 준비"}
            <span className="text-xs font-normal text-foreground-secondary tabular-nums">
              {setup.done}/{setup.total}
            </span>
          </span>
          <Progress value={setup.done} total={setup.total} />
        </button>
      )}

      <nav className="flex flex-col gap-0.5" aria-label="보드">
        {NAV.map((n) =>
          n.route ? (
            <a key={n.label} href={`#/${n.route}`} aria-current={route === n.route ? "page" : undefined} className={cn(item, "max-md:h-11 max-md:text-base hover:bg-foreground-4", route === n.route && "bg-foreground-6 font-medium")}>
              {n.icon}
              {n.label}
            </a>
          ) : (
            <span key={n.label} className={cn(item, "text-foreground-muted")} aria-disabled>
              {n.icon}
              {n.label}
              <span className="ml-auto text-xs">준비 중</span>
            </span>
          )
        )}
      </nav>

      <div className="mt-auto flex flex-col gap-2 pt-4">
        {mock && (
          <Text size="micro" color="muted" className="px-3">
            목업 데이터로 보는 중
          </Text>
        )}
        <div className="flex items-center gap-2.5 rounded-xl px-3 py-2">
          <span aria-hidden className="grid size-7 place-items-center rounded-full bg-foreground-primary text-xs font-medium text-background-primary">
            {me.name.slice(0, 1)}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-medium">{me.name}</span>
            <span className="text-xs text-foreground-secondary">{me.isOwner ? "운영자 · 내 보드" : "멤버 · 내 보드"}</span>
          </span>
        </div>
      </div>
    </>
  );
}

export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  const { setup } = useBoard();
  const [open, setOpen] = useState(false);
  // 메뉴에서 화면을 고르면(주소가 바뀌면) 창을 닫음
  useEffect(() => setOpen(false), [route]);
  const current = route === "setup" ? "설치 마무리" : (NAV.find((n) => n.route === route)?.label ?? "");
  const unfinished = setup && setup.done < setup.total;
  return (
    <div className="flex min-h-svh bg-background-primary font-sans text-sm font-book text-foreground-primary">
      <aside className="sticky top-0 hidden h-svh w-[240px] shrink-0 flex-col overflow-y-auto border-r border-foreground-6 bg-paper px-3 pt-5 pb-3 md:flex">
        <SideNav route={route} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* 휴대폰: 위쪽 막대 (메뉴 버튼 + 지금 화면 이름) */}
        <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
          <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-foreground-6 bg-background-primary/90 px-2 backdrop-blur md:hidden" style={{ paddingTop: "env(safe-area-inset-top)" }}>
            <DialogPrimitive.Trigger asChild>
              <button type="button" aria-label="메뉴 열기" className="relative grid size-11 cursor-pointer place-items-center rounded-xl border-0 bg-transparent text-foreground-primary active:bg-foreground-6">
                <Menu aria-hidden className="size-5" />
                {unfinished && route !== "setup" && <span aria-hidden className="absolute top-2.5 right-2.5 size-2 rounded-full bg-background-accent" />}
              </button>
            </DialogPrimitive.Trigger>
            <a href="#/home" aria-label="홈" className="flex shrink-0 items-center">
              <img src="./flana-lockup.svg" alt="Flana" width={58} height={21} />
            </a>
            <span className="ml-1 min-w-0 truncate text-base font-medium">{current}</span>
          </header>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/25 motion-safe:animate-fade-in md:hidden" />
            <DialogPrimitive.Content
              aria-describedby={undefined}
              className="fixed inset-y-0 left-0 z-50 flex w-[min(300px,85vw)] flex-col overflow-y-auto bg-paper px-3 pt-5 pb-[max(12px,env(safe-area-inset-bottom))] font-sans text-sm font-book text-foreground-primary shadow-dialog outline-none md:hidden"
            >
              <DialogPrimitive.Title className="sr-only">메뉴</DialogPrimitive.Title>
              <DialogPrimitive.Close asChild>
                <button type="button" aria-label="메뉴 닫기" className="absolute top-3.5 right-3 grid size-10 cursor-pointer place-items-center rounded-xl border-0 bg-transparent text-foreground-secondary active:bg-foreground-6">
                  <X aria-hidden className="size-5" />
                </button>
              </DialogPrimitive.Close>
              <SideNav route={route} />
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>

        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}

export function Page({ children, width = "default" }: { children: ReactNode; width?: "default" | "narrow" }) {
  return <div className={cn("mx-auto w-full px-4 pt-6 pb-16 sm:px-6 md:px-10 md:pt-12 md:pb-20", width === "narrow" ? "max-w-[720px]" : "max-w-[880px]")}>{children}</div>;
}
