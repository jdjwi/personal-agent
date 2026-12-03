import { useState } from "react";
import { ArrowUpRight, Ellipsis, LoaderCircle, Plus, SquareTerminal, Trash2 } from "lucide-react";
import type { ComputerView, ProviderView } from "../../../src/board/types.ts";
import { api } from "../api";
import { Badge, Dot, LogoTile, PageHeader } from "../components/bits";
import { ComputerDialog, type ComputerTab } from "../components/ComputerDialog";
import { MyPhone } from "../components/MyPhone";
import { Page } from "../components/Shell";
import { param, useBoard, useLoad } from "../lib";
import { Button } from "../ui/Button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/Menu";
import { Text } from "../ui/Text";

const PROVIDER_NAME: Record<ComputerView["provider"], string> = { hetzner: "Hetzner", digitalocean: "DigitalOcean", own: "내 서버" };

/** Tailscale's Machines list (name, address, status dot) and its "add devices" panel of provider tiles. */
export function ComputersScreen() {
  const { reloadSetup } = useBoard();
  const [poll, setPoll] = useState<number | false>(false);
  const { data, reload } = useLoad(async () => {
    const d = await api.computers();
    setPoll(d.computers.some((c) => c.status === "creating" || c.status === "installing") ? 3000 : false);
    return d;
  }, poll);
  const initial = param("dialog") === "create" ? { tab: "cloud" as ComputerTab } : null;
  const [dialog, setDialog] = useState<{ tab: ComputerTab; provider?: ProviderView["id"] } | null>(initial);
  const computers = data?.computers ?? [];

  return (
    <Page>
      <PageHeader
        title="컴퓨터"
        description="에이전트가 쓰는 클라우드 컴퓨터예요. 내 컴퓨터는 나만 쓸 수 있고, 로그인이 필요한 사이트도 여기서 열어요."
        actions={
          <Button icon={<Plus aria-hidden className="size-4" />} onClick={() => setDialog({ tab: "cloud" })}>
            컴퓨터 만들기
          </Button>
        }
      />

      {computers.length > 0 ? (
        <div className="overflow-hidden rounded-2xl border border-foreground-10">
          <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1.4fr)_36px] items-center gap-4 border-b border-foreground-6 bg-foreground-2 px-5 py-2.5 text-xs font-medium text-foreground-secondary max-md:hidden">
            <span>이름</span>
            <span>주소</span>
            <span>위치 · 사양</span>
            <span>상태</span>
            <span />
          </div>
          {computers.map((c) => (
            <ComputerRow key={c.name} c={c} onChanged={reload} />
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-foreground-15 px-6 py-10 text-center">
          <Text size="regular" weight="bold">
            아직 컴퓨터가 없어요
          </Text>
          <Text color="secondary" className="mt-1">
            하나 만들면 홈택스처럼 로그인이 필요한 일도 맡길 수 있어요.
          </Text>
        </div>
      )}

      <MyPhone />

      <section className="mt-8 rounded-3xl bg-paper p-5 md:p-6">
        <Text size="regular" weight="bold">
          컴퓨터 추가하기
        </Text>
        <Text color="secondary" className="mt-1 mb-4">
          클라우드 계정을 한 번 이으면 다음부터는 버튼 하나로 만들어요.
        </Text>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(
            [
              { label: "Hetzner", icon: <LogoTile name="Hetzner" host="hetzner.com" size="small" />, open: { tab: "cloud", provider: "hetzner" } },
              { label: "DigitalOcean", icon: <LogoTile name="DigitalOcean" host="digitalocean.com" size="small" />, open: { tab: "cloud", provider: "digitalocean" } },
              { label: "내 서버 (Ubuntu)", icon: <SquareTerminal aria-hidden className="size-4 text-foreground-secondary" />, open: { tab: "own" } },
            ] as const
          ).map((t) => (
            <button
              key={t.label}
              type="button"
              onClick={() => setDialog({ ...t.open })}
              className="flex h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-foreground-8 bg-background-primary px-3.5 text-left text-sm text-foreground-primary hover:border-foreground-20"
            >
              {t.icon}
              <span className="flex-1">{t.label}</span>
              <ArrowUpRight aria-hidden className="size-3.5 text-foreground-muted" />
            </button>
          ))}
        </div>
      </section>

      <ComputerDialog
        open={dialog !== null}
        onOpenChange={(o) => !o && setDialog(null)}
        initialTab={dialog?.tab}
        initialProvider={dialog?.provider}
        onCreated={() => {
          setDialog(null);
          void reload();
          void reloadSetup();
        }}
      />
    </Page>
  );
}

function ComputerRow({ c, onChanged }: { c: ComputerView; onChanged: () => Promise<void> }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_30px] items-center gap-x-3 gap-y-2 border-b border-foreground-6 px-4 py-3.5 last:border-b-0 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1.4fr)_36px] md:gap-4 md:px-5">
      <div className="flex min-w-0 flex-col gap-1 max-md:col-start-1 max-md:row-start-1">
        <Text weight="bold" truncate>
          {c.name}
        </Text>
        <div className="flex gap-1">
          <Badge className="h-5 px-2">{c.mine ? "내 컴퓨터" : "팀 공용"}</Badge>
        </div>
      </div>
      <Text color="secondary" truncate className="font-mono text-[13px] max-md:col-start-1 max-md:row-start-2">
        {c.host ?? "—"}
      </Text>
      <div className="flex min-w-0 items-center gap-2.5 max-md:col-start-1 max-md:row-start-3">
        {c.provider === "own" ? (
          <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-[10px] border border-foreground-8 text-foreground-secondary">
            <SquareTerminal className="size-4" />
          </span>
        ) : (
          <LogoTile name={PROVIDER_NAME[c.provider]} host={`${c.provider}.com`} size="small" />
        )}
        <div className="flex min-w-0 flex-col">
        <Text truncate>{[PROVIDER_NAME[c.provider], c.region].filter(Boolean).join(" · ")}</Text>
        <Text color="secondary" size="micro" truncate>
          {[c.plan, c.monthlyUsd !== undefined ? `월 약 $${c.monthlyUsd}` : null].filter(Boolean).join(" · ") || "—"}
        </Text>
        </div>
      </div>
      <div className="min-w-0 max-md:col-start-1 max-md:row-start-4">
        <Status c={c} />
      </div>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="transparent" size="small" round aria-label={`${c.name} 설정`} className="max-md:col-start-2 max-md:row-start-1 max-md:self-start">
            <Ellipsis aria-hidden className="size-4" />
          </Button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem
            title="등록 해제"
            description={c.provider === "own" ? "서버는 그대로 두고 에이전트 연결만 끊어요" : `서버와 요금은 ${PROVIDER_NAME[c.provider]}에 남아요. 지우려면 콘솔에서 지워요`}
            icon={<Trash2 className="size-4" />}
            onSelect={async () => {
              await api.removeComputer(c.name);
              await onChanged();
            }}
          />
        </MenuContent>
      </Menu>
    </div>
  );
}

function Status({ c }: { c: ComputerView }) {
  if (c.status === "ready")
    return (
      <Text className="flex items-center gap-2">
        <Dot tone="accent" />
        준비됨
      </Text>
    );
  if (c.status === "error")
    return (
      <Text color="alert" className="flex items-center gap-2">
        <Dot tone="alert" />
        {c.statusText ?? "문제가 생겼어요"}
      </Text>
    );
  return (
    <div className="flex min-w-0 items-center gap-2">
      <LoaderCircle aria-hidden className="size-3.5 shrink-0 text-foreground-secondary motion-safe:animate-spin" />
      <span className="flex min-w-0 flex-col">
        <Text truncate>{c.status === "creating" ? (c.provider === "own" ? "연결 기다리는 중" : "만드는 중") : "설치 중"}</Text>
        {c.statusText && (
          <Text size="micro" color="secondary" truncate>
            {c.statusText}
          </Text>
        )}
      </span>
    </div>
  );
}
