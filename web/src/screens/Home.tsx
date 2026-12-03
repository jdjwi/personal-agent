import { useState } from "react";
import { ArrowRight, Inbox, MailWarning, Plug, Server } from "lucide-react";
import { api } from "../api";
import { PageHeader, Progress } from "../components/bits";
import { BoardAccessCard } from "../components/BoardAccess";
import { MessengerCard } from "../components/Messenger";
import { ApprovalCard } from "../components/Cards";
import { Page } from "../components/Shell";
import { go, STEP_TITLES, useBoard, useLoad, type Route } from "../lib";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Heading, Text } from "../ui/Text";

const HIDE_KEY = "pa:hide-setup";

/** Home: fal / Klaviyo's "getting started" card on top until setup is done, then the essentials. */
export function HomeScreen() {
  const { me, setup } = useBoard();
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDE_KEY) === "1");
  const catalog = useLoad(() => api.catalog());
  const computers = useLoad(() => api.computers());
  const pending = useLoad(() => api.pending());
  const health = useLoad(() => api.health());
  const smtp = health.data?.smtp;
  const next = setup?.steps.find((s) => s.status !== "done");
  const showSetup = setup && setup.done < setup.total && !hidden && next;

  const stat = (route: Route, icon: React.ReactNode, label: string, value: string | number | undefined) => (
    <button
      type="button"
      onClick={() => go(route)}
      className="flex cursor-pointer flex-col gap-3 rounded-2xl border border-foreground-10 bg-background-primary p-3.5 text-left hover:border-foreground-20 sm:p-4"
    >
      <span className="text-foreground-secondary [&_svg]:size-4">{icon}</span>
      <span className="flex flex-col">
        <span className="text-2xl font-medium tabular-nums text-foreground-primary">{value ?? "–"}</span>
        <span className="text-sm text-foreground-secondary">{label}</span>
      </span>
    </button>
  );

  return (
    <Page>
      {smtp && !smtp.ok && (
        <div role="alert" className="mb-6 flex gap-3 rounded-2xl border border-alert/30 bg-alert-background px-4 py-3.5">
          <span aria-hidden className="mt-0.5 text-alert-foreground [&_svg]:size-4">
            <MailWarning />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <Text weight="bold" color="alert">
              문제 알림 메일을 보낼 수 없어요
            </Text>
            <Text color="secondary">
              {/비밀값 참조/.test(smtp.error ?? "")
                ? smtp.error
                : /535|invalid login|auth/i.test(smtp.error ?? "")
                ? "Gmail 앱 비밀번호가 폐기됐거나 바뀌었어요. 새 앱 비밀번호를 받아 금고의 SMTP_PASS 를 바꿔 주세요."
                : "메일 서버에 접속하지 못했어요. 인터넷 연결과 SMTP 설정을 확인해 주세요."}{" "}
              그 전까지는 봇에 문제가 생겨도 메일이 안 가요.
            </Text>
            <Text size="micro" color="muted" className="break-all">
              {new Date(smtp.at).toLocaleString("ko-KR")} 확인{smtp.error ? ` · ${smtp.error}` : ""}
            </Text>
          </div>
        </div>
      )}

      {showSetup && (
        <Card variant="paper" className="mb-8 flex flex-col gap-4 p-5 sm:mb-10 sm:flex-row sm:items-center sm:gap-6 sm:p-6">
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="flex items-baseline gap-2">
              <Text size="regular" weight="bold">
                {me.isOwner ? "설치 마무리" : "내 보드 준비"}
              </Text>
              <Text color="secondary" tabNums>
                {setup.done}/{setup.total}
              </Text>
            </div>
            <Progress value={setup.done} total={setup.total} className="sm:max-w-[280px]" />
            <Text color="secondary">다음: {STEP_TITLES[next.id]}</Text>
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:gap-1">
            <Button variant="transparent" size="small" onClick={() => { localStorage.setItem(HIDE_KEY, "1"); setHidden(true); }}>
              숨기기
            </Button>
            <Button icon={<ArrowRight aria-hidden className="size-4" />} className="max-sm:flex-1" onClick={() => go("setup")}>
              이어서 하기
            </Button>
          </div>
        </Card>
      )}

      <PageHeader title={`안녕하세요, ${me.name}님`} description="내 에이전트가 지금 쓸 수 있는 것과, 내 확인을 기다리는 일이에요." />

      <div className="mb-10 grid grid-cols-3 gap-2 sm:gap-3">
        {stat("connections", <Plug />, "연결된 서비스", catalog.data ? catalog.data.services.filter((s) => s.connected).length + catalog.data.custom.length : undefined)}
        {stat("computers", <Server />, "내 컴퓨터", computers.data?.computers.filter((c) => c.mine).length)}
        {stat("approvals", <Inbox />, "승인 기다리는 일", pending.data?.items.length)}
      </div>

      {me.isOwner && (
        <section className="mb-10 flex flex-col gap-3">
          <Heading level="h2" size="small">
            메신저
          </Heading>
          <MessengerCard />
        </section>
      )}

      {me.isOwner && (
        <section className="mb-10 flex flex-col gap-3">
          <Heading level="h2" size="small">
            보드 열기
          </Heading>
          <BoardAccessCard />
        </section>
      )}

      <div className="mb-3 flex items-center justify-between">
        <Heading level="h2" size="small">
          승인 기다리는 일
        </Heading>
        <Button variant="transparent" size="small" onClick={() => go("approvals")}>
          전부 보기
        </Button>
      </div>
      <div className="flex flex-col gap-2">
        {pending.data?.items.length ? (
          pending.data.items.slice(0, 2).map((p) => <ApprovalCard key={p.id} pending={p} onDone={() => void pending.reload()} />)
        ) : (
          <Text color="muted">기다리는 일이 없어요.</Text>
        )}
      </div>
    </Page>
  );
}

export function ApprovalsScreen() {
  const { data, reload } = useLoad(() => api.pending());
  return (
    <Page width="narrow">
      <PageHeader title="승인함" description="에이전트가 실행 전에 확인을 받는 일이에요. 리스크를 읽고 승인하거나 보류하세요." />
      <div className="flex flex-col gap-2">
        {data?.items.length ? (
          data.items.map((p) => <ApprovalCard key={p.id} pending={p} onDone={() => void reload()} />)
        ) : (
          <div className="rounded-2xl border border-dashed border-foreground-15 px-6 py-10 text-center">
            <Text color="secondary">기다리는 일이 없어요.</Text>
          </div>
        )}
      </div>
    </Page>
  );
}
