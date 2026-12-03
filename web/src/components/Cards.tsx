import { useState, type ReactNode } from "react";
import { CircleCheck, KeyRound, Lock, LogIn, Server, ShieldCheck } from "lucide-react";
import { LoginRequestForm, ServiceIcon } from "./Logins";
import type { CatalogService, ChatCard, PendingView } from "../../../src/board/types.ts";
import { api } from "../api";
import { useBoard } from "../lib";
import { Button } from "../ui/Button";
import { Input } from "../ui/Field";
import { Text } from "../ui/Text";
import { RiskList } from "./bits";
import { ServiceRow, useConnect } from "./ServiceRow";

/** The frame every inline card shares: an outlined 16px card with a quiet label on top (Navan/WRITER result cards). */
export function ActionCard({ icon, label, children, flush = false }: { icon: ReactNode; label: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-foreground-10 bg-background-primary">
      <div className="flex items-start gap-2 px-4 pt-3 text-xs font-medium text-foreground-secondary [&_svg]:mt-px [&_svg]:size-3.5 [&_svg]:shrink-0">
        {icon}
        <span className="min-w-0">{label}</span>
      </div>
      <div className={flush ? "" : "px-4 pt-2 pb-4"}>{children}</div>
    </section>
  );
}

export function ApprovalCard({ pending, onDone }: { pending: PendingView; onDone?: () => void }) {
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const act = async (kind: "approve" | "reject") => {
    setBusy(kind);
    try {
      if (kind === "approve") {
        const r = await api.approve(pending.id);
        setResult(r.error ? { ok: false, text: r.error } : { ok: true, text: r.result ?? "실행했어요" });
      } else {
        const r = await api.reject(pending.id);
        setResult(r.error ? { ok: false, text: r.error } : { ok: true, text: "보류했어요. 실행하지 않아요." });
      }
      onDone?.();
    } catch (err) {
      setResult({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };
  const who = pending.approval === "owner" ? "운영자 승인 필요" : pending.approval === "self" ? "요청한 사람이 승인" : "누구나 승인 가능";
  return (
    <ActionCard icon={<ShieldCheck aria-hidden />} label={`승인 요청 · ${pending.where} · ${who}`}>
      <div className="flex flex-col gap-3">
        <Text size="regular" weight="bold" className="[overflow-wrap:anywhere]">
          {pending.summary}
        </Text>
        <RiskList risks={pending.risks} />
        {result ? (
          <Text color={result.ok ? "accent" : "alert"} className="flex items-center gap-1.5">
            {result.ok && <CircleCheck aria-hidden className="size-4" />}
            {result.text}
          </Text>
        ) : pending.canApprove ? (
          <div className="flex gap-2">
            <Button size="small" loading={busy === "approve"} disabled={busy !== null} onClick={() => act("approve")}>
              승인하고 실행
            </Button>
            <Button size="small" variant="secondary" loading={busy === "reject"} disabled={busy !== null} onClick={() => act("reject")}>
              보류
            </Button>
          </div>
        ) : (
          <Text color="muted">{pending.approval === "owner" ? "운영자가 승인하면 실행돼요." : "요청한 사람만 승인할 수 있어요."}</Text>
        )}
      </div>
    </ActionCard>
  );
}

function ConnectCard({ service: initial }: { service: CatalogService }) {
  const { me } = useBoard();
  const isOwner = me.isOwner;
  const [service, setService] = useState(initial);
  const refresh = async () => {
    const s = (await api.catalog()).services.find((x) => x.id === service.id);
    if (s) setService(s);
  };
  const { busy, errors, connect } = useConnect(() => void refresh());
  return (
    <ActionCard icon={<KeyRound aria-hidden />} label="서비스 연결" flush>
      <ServiceRow compact service={service} connecting={busy === service.id} error={errors[service.id]} onConnect={(scope) => connect(service, scope)} onChanged={refresh} isOwner={isOwner} />
    </ActionCard>
  );
}

function SecretCard({ name, hosts, why }: { name: string; hosts: string[]; why: string }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.saveSecret({ name, value, hosts });
      setState(r.error ? { ok: false, text: r.error } : { ok: true, text: `${name} 저장됨 · ${hosts.join(", ")}에서만 써요` });
      if (!r.error) setValue("");
    } catch (err) {
      setState({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <ActionCard icon={<Lock aria-hidden />} label="비밀값 넣기">
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <Text weight="bold">
            <code className="text-[13px]">{name}</code>
          </Text>
          <Text color="secondary">
            {why} 쓰는 곳: {hosts.join(", ")}
          </Text>
        </div>
        {state?.ok ? (
          <Text color="accent" className="flex items-center gap-1.5">
            <CircleCheck aria-hidden className="size-4" />
            {state.text}
          </Text>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Input type="password" autoComplete="off" placeholder="값 붙여넣기" value={value} onChange={(e) => setValue(e.target.value)} aria-label={`${name} 값`} aria-invalid={state ? true : undefined} />
            <Button type="submit" loading={busy} disabled={!value.trim()}>
              저장
            </Button>
          </form>
        )}
        <Text size="micro" color={state && !state.ok ? "alert" : "muted"}>
          {state && !state.ok ? state.text : "이 값은 대화나 AI에 남지 않고 바로 Vault로 가요."}
        </Text>
      </div>
    </ActionCard>
  );
}

function ComputerCard({ onCreate }: { onCreate: () => void }) {
  return (
    <ActionCard icon={<Server aria-hidden />} label="클라우드 컴퓨터">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Text weight="bold">내 클라우드 컴퓨터 만들기</Text>
          <Text color="secondary">Hetzner나 DigitalOcean에 나만 쓰는 컴퓨터를 만들어요. 몇 분이면 준비돼요.</Text>
        </div>
        <Button size="small" onClick={onCreate}>
          만들기
        </Button>
      </div>
    </ActionCard>
  );
}

/** A picture the agent sent (e.g. a receipt captured from the phone). Click opens it full size. */
function ImageCard({ url, caption }: { url: string; caption?: string }) {
  return (
    <figure className="m-0 flex max-w-[320px] flex-col gap-1.5">
      <a href={url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-2xl border border-foreground-10 bg-foreground-2">
        <img src={url} alt={caption ?? "보낸 이미지"} className="block h-auto w-full" loading="lazy" />
      </a>
      {caption && (
        <figcaption>
          <Text size="micro" color="secondary">
            {caption}
          </Text>
        </figcaption>
      )}
    </figure>
  );
}

export function ChatCardView({ card, onCreateComputer }: { card: ChatCard; onCreateComputer: () => void }) {
  switch (card.type) {
    case "connect":
      return <ConnectCard service={card.service} />;
    case "approval":
      return <ApprovalCard pending={card.pending} />;
    case "secret":
      return <SecretCard name={card.name} hosts={card.hosts} why={card.why} />;
    case "computer":
      return <ComputerCard onCreate={onCreateComputer} />;
    case "image":
      return <ImageCard url={card.url} caption={card.caption} />;
    case "login":
      return (
        <ActionCard icon={<LogIn aria-hidden />} label="로그인 넣기">
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              {card.service && <ServiceIcon name={card.title} sites={card.sites} apps={card.apps} />}
              <div className="flex min-w-0 flex-col gap-0.5">
                <Text weight="bold">{card.title}</Text>
                <Text color="secondary">{card.why}</Text>
              </div>
            </div>
            <LoginRequestForm title={card.title} sites={card.sites} apps={card.apps} service={card.service} />
          </div>
        </ActionCard>
      );
  }
}
