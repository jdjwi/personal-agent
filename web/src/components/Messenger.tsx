import { useEffect, useState, type ReactNode } from "react";
import { Check, LoaderCircle, MessageCircle, RefreshCw, Sparkles, Users } from "lucide-react";
import type { AsideJob, AsideTaskKind, MessengerState } from "../../../src/board/types.ts";
import { api } from "../api";
import { go, useLoad } from "../lib";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Dialog, DialogActions, DialogClose, DialogContent } from "../ui/Dialog";
import { Input } from "../ui/Field";
import { Text } from "../ui/Text";
import { cn } from "../ui/cn";
import { Badge, Callout, Dot, Label, List, LogoTile, RiskList } from "./bits";

/**
 * Setup step 2, KakaoTalk. People do only two things: get a second phone number for the bot, and on the bot's own
 * phone (or emulator) sign up and approve the login code. The board does the rest. With Aside on this computer,
 * the web part of getting the number is one button too. Graphite's numbered sub-steps, the open one expanded.
 */

type Stage = "number" | "device" | "login" | "room";
const STAGES: { id: Stage; title: string; who: "사람" | "보드" | "사람 · Aside" }[] = [
  { id: "number", title: "봇 전용 번호", who: "사람 · Aside" },
  { id: "device", title: "본 기기에 카카오톡 가입", who: "사람" },
  { id: "login", title: "봇 계정 로그인", who: "보드" },
  { id: "room", title: "단톡방 고르기", who: "보드" },
];
const STAGE_KEY = "pa:messenger-stage";

const KIND_LABEL: Record<string, string> = { group: "단톡", dm: "개인톡", open: "오픈채팅", memo: "나와의 채팅" };

export function MessengerFlow({ onChanged }: { onChanged: () => Promise<void> }) {
  const { data: st, reload, setData } = useLoad(() => api.messenger(), 2000);
  const [picked, setPicked] = useState<Stage | null>(() => (localStorage.getItem(STAGE_KEY) as Stage | null) ?? null);
  const pick = (s: Stage) => {
    localStorage.setItem(STAGE_KEY, s);
    setPicked(s);
  };
  // login just finished → go on to picking the room
  const loggedIn = st?.loggedIn;
  useEffect(() => {
    if (loggedIn && picked === "login") pick("room");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loggedIn]);
  if (!st) return <Text color="muted">불러오는 중…</Text>;

  const open: Stage = st.loggedIn ? (picked === "login" ? "login" : "room") : picked && picked !== "room" ? picked : "number";
  const order: Stage[] = ["number", "device", "login", "room"];
  const doneOf = (s: Stage) => (s === "room" ? Boolean(st.loggedIn && st.room) : s === "login" ? st.loggedIn : st.loggedIn || order.indexOf(s) < order.indexOf(open));

  return (
    <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
      {STAGES.map((s, i) => {
        const isOpen = s.id === open;
        const done = doneOf(s.id) && !isOpen;
        return (
          <li key={s.id} className={cn("rounded-[18px] border", isOpen ? "border-foreground-10 bg-background-primary" : "border-transparent bg-foreground-3")}>
            <button
              type="button"
              onClick={() => pick(s.id)}
              disabled={isOpen}
              aria-expanded={isOpen}
              className="flex w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-4 py-3 text-left disabled:cursor-default"
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-medium tabular-nums",
                  done ? "bg-background-accent text-foreground-primary" : isOpen ? "bg-foreground-primary text-background-primary" : "bg-foreground-6 text-foreground-secondary"
                )}
              >
                {done ? <Check className="size-3" strokeWidth={2.5} /> : i + 1}
              </span>
              <span className={cn("flex-1 text-sm", isOpen ? "font-medium text-foreground-primary" : done ? "text-foreground-secondary" : "text-foreground-secondary")}>{s.title}</span>
              <span className="shrink-0 text-xs text-foreground-muted">{s.who}</span>
            </button>
            {isOpen && (
              <div className="px-4 pb-4 sm:pl-12">
                {s.id === "number" && <NumberStage aside={st.aside} onNext={() => pick("device")} />}
                {s.id === "device" && <DeviceStage aside={st.aside} onNext={() => pick("login")} />}
                {s.id === "login" && <LoginStage st={st} onState={(x) => setData(x)} />}
                {s.id === "room" && <RoomStage st={st} onState={async (x) => (setData(x), await onChanged())} reload={reload} />}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ── a. 봇 전용 번호 ──

function NumberStage({ aside, onNext }: { aside: boolean; onNext: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const job = useAsideJob("bot-number");
  return (
    <div className="flex flex-col gap-3">
      <Text color="secondary">봇 계정은 사람 계정과 따로예요. 번호가 하나 더 필요해요 (통신사 '투넘버'류 부가서비스, 월 몇천 원).</Text>
      {job.view}
      <div className="flex flex-wrap gap-2">
        {aside && !job.running && !job.done && (
          <Button icon={<Sparkles aria-hidden className="size-4" />} onClick={() => setConfirm(true)}>
            Aside로 번호 받기
          </Button>
        )}
        <Button variant={job.done || !aside ? "primary" : "secondary"} onClick={onNext}>
          {job.done ? "다음" : "직접 했어요"}
        </Button>
      </div>
      {!aside && <Text size="micro" color="muted">이 컴퓨터에 Aside(브라우저 에이전트)가 있으면 이 단계도 버튼 하나로 맡길 수 있어요.</Text>}
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent title="Aside에게 번호 받기를 맡길까요?" description="Aside가 이 컴퓨터의 브라우저에서 통신사 사이트에 들어가 부가서비스로 두 번째 번호를 받아요.">
          <RiskList
            risks={[
              "월 요금이 나가요. Aside가 3,300원 이하 상품만 고르고, 가입 전에 이름·요금을 보여줘요.",
              "내 통신사 계정으로 가입돼요. 해지는 통신사 앱·사이트에서 해요.",
              "본인 인증이나 비밀번호를 물으면 Aside는 거기서 멈추고 알려줘요.",
            ]}
          />
          <DialogActions>
            <DialogClose asChild>
              <Button variant="secondary">취소</Button>
            </DialogClose>
            <Button
              icon={<Sparkles aria-hidden className="size-4" />}
              onClick={() => {
                setConfirm(false);
                void job.start();
              }}
            >
              맡기기
            </Button>
          </DialogActions>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── b. 본 기기에 카카오톡 가입 ──

function DeviceStage({ aside, onNext }: { aside: boolean; onNext: () => void }) {
  const job = useAsideJob("kakao-device-guide");
  return (
    <div className="flex flex-col gap-3">
      <ol className="m-0 flex flex-col gap-1 pl-5 text-sm text-foreground-secondary">
        <li>그 번호로 폰(또는 안드로이드 에뮬레이터)에 카카오톡을 설치해요.</li>
        <li>새 카카오계정으로 가입하고, 이메일·비밀번호를 정해 둬요. 다음 단계에서 그대로 넣어요.</li>
        <li>프로필 이름은 단톡방에서 부를 이름으로 (예: 김비서).</li>
      </ol>
      {job.view}
      <div className="flex flex-wrap gap-2">
        <Button onClick={onNext}>가입했어요</Button>
        {aside && !job.running && !job.done && (
          <Button variant="ghost" icon={<Sparkles aria-hidden className="size-4" />} onClick={() => void job.start()}>
            Aside에게 순서 물어보기
          </Button>
        )}
      </div>
    </div>
  );
}

// ── c. 봇 계정 로그인 (보드) ──

function LoginStage({ st, onState }: { st: MessengerState; onState: (s: MessengerState) => void }) {
  const [email, setEmail] = useState(st.login.account ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const step = st.login.step;
  const waiting = step === "logging_in" || step === "passcode";

  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            const r = await api.messengerLogin({ email: email.trim(), password: password || undefined });
            if (r.error) setError(r.error);
            onState(r);
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-2">
          <div>
            <Label htmlFor="kakao-email">카카오계정 이메일</Label>
            <Input id="kakao-email" type="email" autoComplete="off" placeholder="bot@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="kakao-pw">비밀번호</Label>
            <Input id="kakao-pw" type="password" autoComplete="new-password" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
        </div>
        <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">
          <Button type="submit" loading={busy} disabled={!email.trim() || (!password && step !== "error") || waiting}>
            {step === "error" || step === "passcode" ? "다시 연결" : "연결"}
          </Button>
          <Text size="micro" color={error || step === "error" ? "alert" : "secondary"}>
            {error || (step === "error" ? (st.login.error ?? "로그인하지 못했어요") : "비밀번호는 이 컴퓨터의 Vault로 바로 가요. 대화나 AI에 남지 않아요.")}
          </Text>
        </div>
      </form>

      {step === "logging_in" && (
        <Text color="secondary" className="flex items-center gap-2">
          <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" />
          카카오에 로그인하는 중…
        </Text>
      )}
      {step === "passcode" && st.login.passcode && (
        <div className="flex flex-col items-center gap-2 rounded-3xl bg-paper px-6 py-7 text-center">
          <Text size="micro" color="secondary">
            본 기기 승인 코드
          </Text>
          <span className="font-mono text-3xl font-medium tracking-[0.35em] text-foreground-primary tabular-nums" aria-live="polite">
            {st.login.passcode}
          </span>
          <Text color="secondary" className="max-w-[420px] text-pretty">
            본 기기(봇 폰)의 카카오톡에 뜬 알림에서 이 코드를 확인하고 승인하세요. 20초 안에 안 되면 다시 [연결]을 누르면 같은 기기로 이어져요.
          </Text>
          <Text size="micro" color="muted" className="flex items-center gap-1.5">
            <LoaderCircle aria-hidden className="size-3 motion-safe:animate-spin" />
            승인을 기다리는 중
          </Text>
        </div>
      )}
    </div>
  );
}

// ── d. 단톡방 고르기 (보드) ──

function RoomStage({ st, onState, reload }: { st: MessengerState; onState: (s: MessengerState) => Promise<void>; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  // a room the bot was just invited to shows up within 5s
  useEffect(() => {
    const t = setInterval(() => void reload(), 5000);
    return () => clearInterval(t);
  }, [reload]);

  return (
    <div className="flex flex-col gap-3">
      <Text color="secondary" className="flex items-center gap-1.5">
        <Check aria-hidden className="size-3.5 text-foreground-accent" />
        {st.login.account ?? "봇 계정"} 로그인됨
      </Text>
      {st.rooms.length ? (
        <List>
          {st.rooms.map((r) => {
            const selectable = r.kind === "group";
            const current = st.room?.id === r.id;
            return (
              <button
                key={r.id}
                type="button"
                disabled={!selectable || current || busy !== null}
                onClick={async () => {
                  setBusy(r.id);
                  setError("");
                  try {
                    const x = await api.messengerRoom(r.id);
                    if (x.error) setError(x.error);
                    await onState(x);
                  } catch (err) {
                    setError((err as Error).message);
                  } finally {
                    setBusy(null);
                  }
                }}
                className={cn(
                  "flex w-full items-center gap-3 border-0 bg-transparent px-3.5 py-3 text-left sm:px-4",
                  selectable && !current ? "cursor-pointer hover:bg-foreground-2" : "cursor-default",
                  !selectable && "opacity-55"
                )}
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-foreground-5 text-foreground-secondary">
                  {r.kind === "group" ? <Users aria-hidden className="size-4" /> : <MessageCircle aria-hidden className="size-4" />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium text-foreground-primary">{r.title}</span>
                  <span className="text-xs text-foreground-secondary tabular-nums">
                    {r.members}명<span className="sm:hidden"> · {KIND_LABEL[r.kind] ?? r.kind}</span>
                  </span>
                </span>
                <Badge className="max-sm:hidden">{KIND_LABEL[r.kind] ?? r.kind}</Badge>
                <span className="grid w-auto shrink-0 justify-items-end sm:w-16">
                  {current ? (
                    <Badge tone="accent">
                      <Check aria-hidden className="size-3" strokeWidth={2.5} />
                      듣는 중
                    </Badge>
                  ) : busy === r.id ? (
                    <LoaderCircle aria-hidden className="size-4 text-foreground-secondary motion-safe:animate-spin" />
                  ) : selectable ? (
                    <span className="text-xs font-medium text-foreground-secondary">고르기</span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </List>
      ) : (
        <div className="rounded-2xl border border-dashed border-foreground-15 px-6 py-6 text-center">
          <Text color="secondary">아직 봇이 들어간 방이 없어요.</Text>
        </div>
      )}
      {error && <Text color="alert">{error}</Text>}
      <Text size="micro" color="muted" className="flex items-center gap-1.5">
        <RefreshCw aria-hidden className="size-3" />
        봇 계정을 단톡방에 초대하면 여기 나타나요 (5초마다 새로 봐요). 단톡방만 고를 수 있어요.
      </Text>
    </div>
  );
}

// ── Aside 작업 (시작 → 3초마다 확인 → 답) ──

function useAsideJob(task: AsideTaskKind): { start: () => Promise<void>; running: boolean; done: boolean; view: ReactNode } {
  const key = `pa:aside:${task}`;
  const [id, setId] = useState<string | null>(() => localStorage.getItem(key));
  const [job, setJob] = useState<AsideJob | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!id) return;
    let stop = false;
    const tick = async () => {
      try {
        const j = await api.asideJob(id);
        if (stop) return;
        setJob(j);
        if (j.status !== "running") return;
      } catch (err) {
        setError((err as Error).message);
      }
      if (!stop) t = setTimeout(tick, 3000);
    };
    let t = setTimeout(tick, 0);
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [id]);

  const start = async () => {
    setError("");
    try {
      const j = await api.aside(task);
      if (j.error || !j.id) return setError(j.error ?? "Aside를 시작하지 못했어요");
      localStorage.setItem(key, j.id);
      setJob(j);
      setId(j.id);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const running = job?.status === "running";
  const done = job?.status === "done";
  const elapsed = job ? Math.max(0, Math.round((Date.now() - job.startedAt) / 1000)) : 0;
  const view = error || job?.status === "error" ? (
    <Text color="alert">{error || job?.error || "Aside가 멈췄어요"}</Text>
  ) : running ? (
    <div className="flex items-center gap-3 rounded-2xl bg-foreground-3 px-4 py-3.5">
      <LoaderCircle aria-hidden className="size-4 shrink-0 text-foreground-secondary motion-safe:animate-spin" />
      <div className="flex min-w-0 flex-1 flex-col">
        <Text weight="bold">Aside가 브라우저에서 하고 있어요</Text>
        <Text size="micro" color="secondary">
          {task === "bot-number" ? "통신사 사이트에서 투넘버 상품을 찾는 중. 가입 전에 이름·요금을 보여줘요." : "순서를 정리하는 중"} · {elapsed}초
        </Text>
      </div>
      <Dot tone="warning" />
    </div>
  ) : done && job?.answer ? (
    <Callout title={task === "bot-number" ? "Aside가 끝냈어요" : "Aside가 정리한 순서"} icon={<Sparkles aria-hidden />}>
      <Text color="secondary" className="whitespace-pre-wrap">
        {job.answer}
      </Text>
    </Callout>
  ) : null;
  return { start, running, done, view };
}

// ── 홈 카드 (운영자) ──

export function MessengerCard() {
  const { data: st } = useLoad(() => api.messenger(), 10_000);
  const connected = Boolean(st?.loggedIn);
  return (
    <Card className="flex items-center gap-3 p-4 sm:gap-4 sm:p-5">
      <LogoTile name="카카오톡" host="kakaocorp.com" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-2">
          <Text weight="bold">카카오톡</Text>
          <Badge tone={connected ? "accent" : "warning"}>
            <Dot tone={connected ? "accent" : "warning"} />
            {connected ? "로그인됨" : st ? "연결 안 됨" : "확인 중"}
          </Badge>
        </div>
        {connected ? (
          // phones: account and room on their own lines so neither is cut off
          <Text color="secondary" className="sm:truncate">
            <span className="block truncate sm:inline">{st?.login.account ?? "봇 계정"}</span>
            <span className="max-sm:hidden"> · </span>
            <span className="block truncate sm:inline">{st?.room?.title ?? "단톡방을 아직 안 골랐어요"}</span>
          </Text>
        ) : (
          <Text color="secondary" className="sm:truncate">
            봇 계정을 연결하면 단톡방에서 부를 수 있어요.
          </Text>
        )}
      </div>
      <Button
        variant="secondary"
        size="small"
        className="shrink-0"
        onClick={() => {
          localStorage.setItem(STAGE_KEY, connected ? "room" : "number");
          localStorage.setItem("pa:setup-open", "messenger");
          go("setup");
        }}
      >
        {connected ? "방 바꾸기" : "연결하기"}
      </Button>
    </Card>
  );
}
