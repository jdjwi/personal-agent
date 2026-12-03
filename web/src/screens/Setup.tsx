import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, Check, SquareTerminal } from "lucide-react";
import type { CatalogService, LoginPresetView, ProviderView, SetupStep, SetupStepId } from "../../../src/board/types.ts";
import { api } from "../api";
import { CopyLine, ExternalLink, List, LogoTile, Progress } from "../components/bits";
import { BoardAccessCard } from "../components/BoardAccess";
import { ComputerDialog, type ComputerTab } from "../components/ComputerDialog";
import { ServiceRow, useConnect } from "../components/ServiceRow";
import { MessengerFlow } from "../components/Messenger";
import { AddLoginDialog, ago, ServiceIcon } from "../components/Logins";
import { MyPhone } from "../components/MyPhone";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/Tabs";
import { Page } from "../components/Shell";
import { go, param, STEP_TITLES, useBoard, useLoad } from "../lib";
import { Button } from "../ui/Button";
import { Input } from "../ui/Field";
import { Heading, Text } from "../ui/Text";
import { cn } from "../ui/cn";

/** The real service behind a step, shown next to its title (icon fetched at runtime from the brand's own site). */
const STEP_LOGO: Partial<Record<SetupStepId, { name: string; host: string }>> = {
  claude: { name: "Claude", host: "anthropic.com" },
  messenger: { name: "카카오톡", host: "kakaocorp.com" },
};

const STEP_HINTS: Record<SetupStepId, string> = {
  claude: "에이전트의 머리예요. 키 하나만 붙여넣으면 돼요.",
  messenger: "사람은 번호 받기와 본 기기 승인만 해요. 나머지는 여기서 버튼으로 끝나요.",
  computer: "홈택스처럼 로그인이 필요한 일을 하는 나만의 컴퓨터예요.",
  connections: "노션, 리니어처럼 이미 쓰는 서비스를 버튼 하나로 이어요.",
  team: "단톡방에 초대하면 멤버마다 자기 보드가 생겨요.",
  vault: "아이디·비밀번호만 넣으면 돼요. 에이전트가 로그인 화면에서 알아서 채워요.",
  phone: "앱에서만 되는 일(바나프레소 영수증 등)을 하는 나만의 안드로이드 폰이에요.",
  sms: "인증번호 문자가 오면 에이전트에게 자동으로 넘겨요. 매번 번호를 불러줄 필요가 없어요.",
};

/** 운영자가 한 번 하는 단계 / 각자 하는 단계 */
const OPERATOR_STEPS: SetupStepId[] = ["claude", "messenger", "team"];

/**
 * Setup after install: Graphite's numbered step cards (the open step expanded, done steps struck through, moves on by
 * itself), Outseta's progress line, and Klaviyo's "set up complete" ending.
 */
export function SetupScreen() {
  const { setup, reloadSetup, me } = useBoard();
  // "방 바꾸기" on Home reopens the messenger step even when it's done
  const [picked, setPicked] = useState<SetupStepId | null>(() => {
    const v = (param("step") ?? localStorage.getItem("pa:setup-open")) as SetupStepId | null;
    localStorage.removeItem("pa:setup-open");
    return v;
  });
  // Poll while open, so a step done elsewhere (terminal login, a chat) ticks by itself.
  useEffect(() => {
    const t = setInterval(() => void reloadSetup(), 3000);
    return () => clearInterval(t);
  }, [reloadSetup]);

  if (!setup) return null;
  const firstOpen = setup.steps.find((s) => s.status !== "done")?.id ?? null;
  const reopenable = (id: SetupStepId) => id === "messenger" || id === "vault" || id === "sms";
  const active = picked && (reopenable(picked) || setup.steps.find((s) => s.id === picked)?.status !== "done") ? picked : firstOpen;
  const complete = setup.done === setup.total || !firstOpen;

  return (
    <Page width="narrow">
      <header className="mb-6 flex items-start justify-between gap-4 sm:gap-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="m-0 text-2xl font-medium">{me.isOwner ? "설치 마무리" : "내 보드 준비"}</h1>
          <Text size="regular" color="secondary">
            {me.isOwner ? "몇 가지만 하면 바로 쓸 수 있어요. 끝난 단계는 알아서 넘어가요." : "각자 한 번씩만 하면 돼요. 끝난 단계는 알아서 넘어가요."}
          </Text>
        </div>
        {!complete && (
          <Button variant="secondary" size="small" className="shrink-0" onClick={() => go("home")}>
            나중에 하기
          </Button>
        )}
      </header>

      <div className="mb-8 flex items-center gap-3">
        <Progress value={setup.done} total={setup.total} className="max-w-[160px]" />
        <Text size="small" color="secondary" tabNums>
          {setup.done} / {setup.total} 완료
        </Text>
      </div>

      {complete && <SetupComplete />}

      {(() => {
        const ops = setup.steps.filter((s) => OPERATOR_STEPS.includes(s.id));
        const mine = setup.steps.filter((s) => !OPERATOR_STEPS.includes(s.id));
        const section = (label: string, sub: string, list: SetupStep[]) =>
          list.length > 0 && (
            <section className="mb-8">
              <div className="mb-3 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-1">
                <h2 className="m-0 text-sm font-medium text-foreground-primary">{label}</h2>
                <Text as="span" size="micro" color="muted">
                  {sub}
                </Text>
              </div>
              <ol className="m-0 flex list-none flex-col gap-2 p-0">
                {list.map((step, i) => (
                  <StepCard key={step.id} step={step} index={i + 1} open={step.id === active} onOpen={() => setPicked(step.id)} onChanged={reloadSetup} />
                ))}
              </ol>
            </section>
          );
        return (
          <>
            {me.isOwner && section("운영자 (한 번)", "봇 번호·메신저·팀 초대", ops)}
            {section("나 (각자)", "멤버마다 자기 보드에서 해요", mine)}
          </>
        );
      })()}
    </Page>
  );
}

function SetupComplete() {
  return (
    <div className="mb-8 flex flex-col items-center gap-3 rounded-3xl bg-paper px-5 py-10 text-center sm:px-8">
      <span className="grid size-12 place-items-center rounded-full bg-foreground-primary text-background-primary">
        <Check aria-hidden className="size-6" />
      </span>
      <Heading level="h2" size="small">
        준비 끝났어요
      </Heading>
      <Text color="secondary">단톡방에서 @비서로 부르거나, 여기 채팅에서 바로 말을 걸어 보세요.</Text>
      <div className="mt-2 flex gap-2">
        <Button onClick={() => go("chat")}>채팅 열기</Button>
        <Button variant="secondary" onClick={() => go("home")}>
          홈으로
        </Button>
      </div>
    </div>
  );
}

function StepCard({ step, index, open, onOpen, onChanged }: { step: SetupStep; index: number; open: boolean; onOpen: () => void; onChanged: () => Promise<void> }) {
  const done = step.status === "done";
  return (
    <li
      className={cn(
        "rounded-2xl border bg-background-primary transition-shadow",
        open ? "border-foreground-15 shadow-popover" : "border-foreground-8"
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        disabled={(done && !["messenger", "vault", "sms"].includes(step.id)) || open}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-4 py-4 text-left disabled:cursor-default sm:px-5"
      >
        <span
          aria-hidden
          className={cn(
            "grid size-6 shrink-0 place-items-center rounded-full text-xs font-medium tabular-nums",
            done ? "bg-background-accent text-foreground-primary" : open ? "bg-foreground-primary text-background-primary" : "bg-foreground-5 text-foreground-secondary"
          )}
        >
          {done ? <Check className="size-3.5" strokeWidth={2.5} /> : index}
        </span>
        {STEP_LOGO[step.id] && <LogoTile name={STEP_LOGO[step.id]!.name} host={STEP_LOGO[step.id]!.host} size="small" />}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn("text-sm font-medium", done ? "text-foreground-muted line-through decoration-foreground-25" : open ? "text-foreground-primary" : "text-foreground-secondary")}>
            {STEP_TITLES[step.id]}
            {step.status === "optional" && !done && <span className="ml-1.5 font-normal text-foreground-muted">선택</span>}
          </span>
          {open && <span className="mt-0.5 text-sm text-foreground-secondary">{STEP_HINTS[step.id]}</span>}
          {/* phones: the detail goes under the title so the title keeps its line */}
          {done && step.detail && !open && <span className="mt-0.5 truncate text-xs text-foreground-secondary sm:hidden">{step.detail}</span>}
        </span>
        {done && step.detail && !open && <span className="shrink-0 truncate text-sm text-foreground-secondary max-sm:hidden">{step.detail}</span>}
        {step.ownerOnly && !done && <span className="shrink-0 text-xs text-foreground-muted">운영자가 해요</span>}
      </button>
      {open && !step.ownerOnly && <div className="px-4 pb-4 sm:px-5 sm:pb-5 sm:pl-14">{STEP_BODY[step.id]({ onChanged })}</div>}
    </li>
  );
}

type Body = (p: { onChanged: () => Promise<void> }) => ReactNode;

const STEP_BODY: Record<SetupStepId, Body> = {
  claude: (p) => <ClaudeKeyStep {...p} />,
  messenger: (p) => <MessengerFlow {...p} />,
  computer: (p) => <ComputerStep {...p} />,
  connections: (p) => <ConnectionsStep {...p} />,
  team: () => <TeamStep />,
  vault: (p) => <VaultStep {...p} />,
  phone: () => <PhoneStep />,
  sms: (p) => <SmsStep {...p} />,
};

function ClaudeKeyStep({ onChanged }: { onChanged: () => Promise<void> }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          const r = await api.claudeKey(key.trim());
          if (!r.ok) setError(r.error ?? "키를 확인하지 못했어요");
          else await onChanged();
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex gap-2">
        <Input type="password" autoFocus autoComplete="off" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} aria-label="Claude API 키" aria-invalid={error ? true : undefined} />
        <Button type="submit" loading={busy} disabled={!key.trim()}>
          확인
        </Button>
      </div>
      <Text size="micro" color={error ? "alert" : "secondary"}>
        {error || (
          <>
            이 컴퓨터의 Vault에 암호화해서 넣어요. <ExternalLink href="https://console.anthropic.com/settings/keys">키 만드는 곳</ExternalLink>
          </>
        )}
      </Text>
    </form>
  );
}

function ComputerStep({ onChanged }: { onChanged: () => Promise<void> }) {
  const [dialog, setDialog] = useState<{ tab: ComputerTab; provider?: ProviderView["id"] } | null>(null);
  const tile = (label: string, sub: string, icon: ReactNode, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      className="flex cursor-pointer items-center gap-3 rounded-2xl border border-foreground-10 bg-background-primary p-4 text-left hover:border-foreground-20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground-primary sm:flex-col sm:items-start"
    >
      <span aria-hidden className="grid size-5 place-items-center text-foreground-secondary [&_img]:size-5 [&_svg]:size-5">{icon}</span>
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-medium text-foreground-primary">{label}</span>
        <span className="text-xs text-foreground-secondary">{sub}</span>
      </span>
    </button>
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {tile("Hetzner", "새 서버 바로 만들기", <LogoTile name="Hetzner" host="hetzner.com" size="small" />, () => setDialog({ tab: "cloud", provider: "hetzner" }))}
        {tile("DigitalOcean", "새 Droplet 바로 만들기", <LogoTile name="DigitalOcean" host="digitalocean.com" size="small" />, () => setDialog({ tab: "cloud", provider: "digitalocean" }))}
        {tile("내 서버 쓰기", "이미 있는 Ubuntu 서버", <SquareTerminal />, () => setDialog({ tab: "own" }))}
      </div>
      <Text size="micro" color="secondary">
        가격은 계정을 연결하면 실제 값으로 보여 드려요. 만들기 전에 비용과 리스크를 한 번 더 보여 드려요.
      </Text>
      <ComputerDialog
        open={dialog !== null}
        onOpenChange={(o) => !o && setDialog(null)}
        initialTab={dialog?.tab}
        initialProvider={dialog?.provider}
        onCreated={() => {
          setDialog(null);
          void onChanged();
          go("computers");
        }}
      />
    </div>
  );
}

function ConnectionsStep({ onChanged }: { onChanged: () => Promise<void> }) {
  const { data, reload } = useLoad(() => api.catalog());
  const { busy, errors, connect } = useConnect(() => {
    void reload();
    void onChanged();
  });
  const top: CatalogService[] = data?.services.filter((s) => s.auth !== "oauth-app").slice(0, 4) ?? [];
  return (
    <div className="flex flex-col gap-3">
      <List>
        {top.map((s) => (
          <ServiceRow
            key={s.id}
            compact
            service={s}
            connecting={busy === s.id}
            error={errors[s.id]}
            onConnect={(scope) => connect(s, scope)}
            onChanged={() => {
              void reload();
              void onChanged();
            }}
          />
        ))}
      </List>
      <button type="button" onClick={() => go("connections")} className="flex w-fit cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-sm text-foreground-secondary hover:text-foreground-primary max-md:min-h-10">
        {data ? `${data.services.length}개 전부 보기` : "전부 보기"}
        <ArrowRight aria-hidden className="size-3.5" />
      </button>
    </div>
  );
}

function TeamStep() {
  const { me } = useBoard();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Text weight="bold">1. 단톡방에 초대</Text>
        <CopyLine text="단톡방에 봇을 초대하고 '@비서 안녕'" />
      </div>
      <div className="flex flex-col gap-2">
        <Text weight="bold">2. 각자의 보드 받기</Text>
        <CopyLine text="/보드" label="복사" />
        <Text color="secondary">봇과의 1:1 대화에서 /보드 라고 보내면 내 보드 링크가 와요. 운영자도 이렇게 메신저 계정을 이어요. 멤버도 똑같이 하면 각자 자기 보드가 생겨요.</Text>
      </div>
      {me.isOwner && (
        <div className="flex flex-col gap-2">
          <Text weight="bold">3. 멤버 폰에서도 열리게</Text>
          <div className="rounded-2xl border border-foreground-8 p-4">
            <BoardAccessCard bare />
          </div>
        </div>
      )}
    </div>
  );
}


/** 자주 쓰는 서비스 6개를 바로 고르는 타일 → 그 서비스의 로그인 입력 창 (아이디·비밀번호만) */
const POPULAR = ["google", "naver", "kakao", "coupang", "baemin", "toss"];

function VaultStep({ onChanged }: { onChanged: () => Promise<void> }) {
  const { data, reload } = useLoad(() => api.loginCatalog());
  const [preset, setPreset] = useState<string | null>(null);
  const tiles: LoginPresetView[] = POPULAR.map((id) => data?.services.find((s) => s.id === id)).filter((s): s is LoginPresetView => !!s);
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {tiles.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setPreset(s.id)}
            className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-foreground-10 bg-background-primary p-3 text-left hover:border-foreground-20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground-primary"
          >
            <ServiceIcon name={s.name} sites={s.sites} apps={s.apps} size="small" />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-sm font-medium text-foreground-primary">{s.name}</span>
              <span className="truncate text-xs text-foreground-secondary">{s.saved ? "저장됨" : "아이디·비밀번호"}</span>
            </span>
            {s.saved && <Check aria-label="저장됨" className="ml-auto size-4 shrink-0 text-foreground-accent" />}
          </button>
        ))}
      </div>
      <button type="button" onClick={() => go("secrets")} className="flex w-fit cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-sm text-foreground-secondary hover:text-foreground-primary max-md:min-h-10">
        {data ? `${data.services.length}개 서비스 전체 보기` : "전체 보기"}
        <ArrowRight aria-hidden className="size-3.5" />
      </button>
      <AddLoginDialog
        open={preset !== null}
        initialPreset={preset ?? undefined}
        onOpenChange={(o) => !o && setPreset(null)}
        onSaved={() => {
          setPreset(null);
          void reload();
          void onChanged();
        }}
      />
    </div>
  );
}

function PhoneStep() {
  return (
    <div className="flex flex-col gap-2">
      <Text size="micro" color="secondary">
        에이전트가 도는 이 컴퓨터에서 무료로 돌아가요. 따로 폰을 살 필요가 없어요.
      </Text>
      <MyPhone bare />
    </div>
  );
}

function SmsStep({ onChanged }: { onChanged: () => Promise<void> }) {
  const { me } = useBoard();
  const { data, reload } = useLoad(() => api.sms(), 5000);
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  if (!data.reachable)
    return (
      <Text color="secondary">
        {me.isOwner ? "먼저 홈 → 보드 열기에서 고정 주소를 만들어 주세요. 폰이 이 주소에 닿아야 문자를 넘길 수 있어요. 임시 주소로 열어도 되지만, 에이전트를 다시 켜면 주소가 바뀌어 단축어를 다시 받아야 해요." : "운영자가 바깥 열기를 켜야 해요. 운영자에게 '보드 바깥 열기'를 켜 달라고 해 주세요."}
      </Text>
    );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Text weight="bold">내 전용 주소</Text>
        {data.url && <CopyLine text={data.url} wrap />}
        <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">
          <Button
            variant="secondary"
            size="small"
            className="shrink-0"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api.smsRotate();
                await reload();
                await onChanged();
              } finally {
                setBusy(false);
              }
            }}
          >
            주소 새로 만들기
          </Button>
          <Text size="micro" color="secondary">
            {data.lastReceivedAt ? `마지막 받음 ${ago(data.lastReceivedAt)}` : "아직 받은 문자가 없어요"} · 이 주소는 나만 알고 있어야 해요. 새로 만들면 예전 주소는 바로 막혀요.
          </Text>
        </div>
      </div>
      <Tabs defaultValue={param("os") === "android" ? "android" : "ios"}>
        <TabsList className="mb-3">
          <TabsTrigger value="ios">아이폰</TabsTrigger>
          <TabsTrigger value="android">안드로이드</TabsTrigger>
        </TabsList>
        <TabsContent value="ios">
          <ol className="m-0 flex flex-col gap-2 pl-5 text-sm text-foreground-primary">
            <li>단축어 앱 → 자동화 → + → 메시지</li>
            <li>'메시지 내용에 다음이 포함됨: 인증' 선택, '즉시 실행' 켜기</li>
            <li>동작: 'URL의 내용 가져오기' — URL에 위 주소, 방법 POST, 본문 JSON, 키 text = 단축어 입력(메시지)</li>
            <li>저장</li>
          </ol>
        </TabsContent>
        <TabsContent value="android">
          <Text>'SMS 전달' 류 앱(예: 오픈소스 SMS Forwarder)에서 웹훅 주소로 위 주소를 넣고 본문에 문자 내용을 보내게 하세요.</Text>
        </TabsContent>
      </Tabs>
      <Text size="micro" color="secondary">
        에이전트는 숫자 코드만 뽑아 10분 동안만 들고 있다가 폰·브라우저의 인증번호 칸에 직접 넣어요. 문자 원문은 저장하지 않아요.
      </Text>
    </div>
  );
}
