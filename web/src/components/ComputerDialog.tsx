import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Computers, OwnServerCommand, ProviderView } from "../../../src/board/types.ts";
import { api } from "../api";
import { Button } from "../ui/Button";
import { Dialog, DialogActions, DialogContent } from "../ui/Dialog";
import { Input } from "../ui/Field";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/Menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/Tabs";
import { Text } from "../ui/Text";
import { Callout, CopyLine, ExternalLink, Label, LogoTile, Option, RiskList } from "./bits";

export type ComputerTab = "cloud" | "own";

/**
 * Making a cloud computer, after Tailscale's "Add AWS VM": pick, see the cost and the risks, one button.
 * The provider token is asked once; after that, prices and regions come from the provider's own API.
 */
export function ComputerDialog({
  open,
  onOpenChange,
  initialTab = "cloud",
  initialProvider,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initialTab?: ComputerTab;
  initialProvider?: ProviderView["id"];
  onCreated: () => void;
}) {
  const [tab, setTab] = useState<ComputerTab>(initialTab);
  const [data, setData] = useState<Computers>();
  const reload = async () => setData(await api.computers());
  useEffect(() => {
    if (open) {
      setTab(initialTab);
      void reload();
    }
  }, [open, initialTab]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="컴퓨터 추가" description="에이전트가 쓰는 내 클라우드 컴퓨터예요. 로그인이 필요한 사이트도 여기서 열어요." size="medium">
        <Tabs value={tab} onValueChange={(v) => setTab(v as ComputerTab)}>
          <TabsList className="-m-1 mb-[18px] w-[calc(100%+8px)] p-1">
            <TabsTrigger value="cloud">새로 만들기</TabsTrigger>
            <TabsTrigger value="own">내 서버 쓰기</TabsTrigger>
          </TabsList>
          <TabsContent value="cloud">
            {data ? (
              <CloudForm data={data} initialProvider={initialProvider} onReload={reload} onCancel={() => onOpenChange(false)} onCreated={onCreated} />
            ) : (
              <Text color="muted">불러오는 중…</Text>
            )}
          </TabsContent>
          <TabsContent value="own">
            <OwnServerForm active={open && tab === "own"} onCancel={() => onOpenChange(false)} onCreated={onCreated} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function CloudForm({
  data,
  initialProvider,
  onReload,
  onCancel,
  onCreated,
}: {
  data: Computers;
  initialProvider?: ProviderView["id"];
  onReload: () => Promise<void>;
  onCancel: () => void;
  onCreated: () => void;
}) {
  const [providerId, setProviderId] = useState<ProviderView["id"]>(initialProvider ?? data.providers[0]?.id ?? "hetzner");
  const provider = data.providers.find((p) => p.id === providerId);
  const [region, setRegion] = useState("");
  const [plan, setPlan] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!provider) return;
    setRegion((provider.regions.find((r) => r.recommended) ?? provider.regions[0])?.id ?? "");
    setPlan((provider.plans.find((p) => p.recommended) ?? provider.plans[0])?.id ?? "");
    setError("");
  }, [provider?.id, provider?.connected, provider?.plans.length]);

  if (!provider) return null;
  const chosenPlan = provider.plans.find((p) => p.id === plan);
  const chosenRegion = provider.regions.find((r) => r.id === region);

  const saveToken = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api.providerToken(provider.id, token);
      if (r.error) setError(r.error);
      else {
        setToken("");
        await onReload();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api.createComputer({ provider: provider.id, region, plan });
      if (r.error) setError(r.error);
      else onCreated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div role="radiogroup" aria-label="어디에 만들까요" className="grid grid-cols-2 gap-2">
        {data.providers.map((p) => (
          <Option
            key={p.id}
            selected={p.id === providerId}
            onSelect={() => setProviderId(p.id)}
            leading={<LogoTile name={p.name} host={`${p.id}.com`} size="small" />}
            title={p.name}
            description={p.connected ? "계정 연결됨" : "계정 토큰 필요"}
          />
        ))}
      </div>

      {!provider.connected ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void saveToken();
          }}
        >
          <Label htmlFor="provider-token">{provider.name} API 토큰</Label>
          <div className="flex gap-2">
            <Input
              id="provider-token"
              type="password"
              autoComplete="off"
              placeholder="토큰 붙여넣기"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              aria-invalid={error ? true : undefined}
            />
            <Button type="submit" loading={busy} disabled={!token.trim()}>
              연결
            </Button>
          </div>
          <Text size="micro" color="secondary">
            계정 토큰을 한 번만 넣으면, 다음부터는 버튼 하나로 만들어요. 토큰은 Vault에 암호화해서 넣어요.{" "}
            <ExternalLink href={provider.tokenHelpUrl}>토큰 만드는 곳</ExternalLink>
          </Text>
          {error && (
            <Text size="micro" color="alert">
              {error}
            </Text>
          )}
          <Text size="micro" color="muted" className="mt-1">
            가격과 위치는 계정을 연결한 뒤 {provider.name}의 실제 값으로 보여요.
          </Text>
        </form>
      ) : (
        <>
          <div className="flex flex-col rounded-2xl border border-foreground-10 [&>*+*]:border-t [&>*+*]:border-foreground-6">
            <SettingRow
              label="위치"
              value={chosenRegion?.label ?? "—"}
              items={provider.regions.map((r) => ({ id: r.id, title: r.label, description: r.recommended ? "한국에서 가까워요" : undefined }))}
              selected={region}
              onSelect={setRegion}
            />
            <SettingRow
              label="사양"
              value={chosenPlan?.label ?? "—"}
              items={provider.plans.map((p) => ({ id: p.id, title: p.label, description: `월 약 $${p.monthlyUsd}${p.recommended ? " · 추천" : ""}` }))}
              selected={plan}
              onSelect={setPlan}
            />
          </div>
          <Callout title={`월 약 $${chosenPlan?.monthlyUsd ?? "?"} · 언제든 지울 수 있어요`}>
            <RiskList
              risks={[
                `매달 ${provider.name} 계정으로 청구돼요.`,
                "이 컴퓨터에서 로그인한 사이트는 에이전트도 쓸 수 있어요. 실행은 매번 내 승인 뒤에만 해요.",
                `서버를 지우는 건 ${provider.name} 콘솔에서 해요. 여기서 등록만 해제하면 서버와 요금은 남아요.`,
              ]}
            />
          </Callout>
          {error && (
            <Text size="small" color="alert">
              {error}
            </Text>
          )}
        </>
      )}

      <DialogActions className="mt-3">
        <Button variant="secondary" onClick={onCancel}>
          취소
        </Button>
        <Button onClick={create} loading={busy && provider.connected} disabled={!provider.connected || !plan || !region}>
          만들기
        </Button>
      </DialogActions>
    </div>
  );
}

function SettingRow({
  label,
  value,
  items,
  selected,
  onSelect,
}: {
  label: string;
  value: string;
  items: { id: string; title: string; description?: string }[];
  selected: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
      <Text color="secondary">{label}</Text>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="transparent" size="small" className="-mr-1.5 gap-1 font-medium">
            {value}
            <ChevronDown aria-hidden className="size-3.5 text-foreground-secondary" />
          </Button>
        </MenuTrigger>
        <MenuContent align="end">
          {items.map((i) => (
            <MenuItem key={i.id} title={i.title} description={i.description} checked={i.id === selected} onSelect={() => onSelect(i.id)} />
          ))}
        </MenuContent>
      </Menu>
    </div>
  );
}

function OwnServerForm({ active, onCancel, onCreated }: { active: boolean; onCancel: () => void; onCreated: () => void }) {
  const [cmd, setCmd] = useState<OwnServerCommand>();
  const [host, setHost] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (active && !cmd) void api.ownCommand().then(setCmd, (e: Error) => setError(e.message));
  }, [active, cmd]);

  const check = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api.addOwn({ host: host.trim() });
      if (r.error) setError(r.error);
      else onCreated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void check();
      }}
    >
      <div className="flex flex-col gap-2">
        <Label>1. 서버에서 한 번 실행</Label>
        {cmd ? <CopyLine text={cmd.command} wrap /> : <Text color={error ? "alert" : "muted"}>{error || "명령을 만드는 중…"}</Text>}
        {cmd && (
          <ul className="m-0 mt-1 flex list-disc flex-col gap-0.5 pl-5 text-sm text-foreground-secondary">
            {cmd.does.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="own-host">2. 서버 주소</Label>
        <Input id="own-host" placeholder="203.0.113.10 또는 my.server.com" value={host} onChange={(e) => setHost(e.target.value)} aria-invalid={error ? true : undefined} />
        <Text size="micro" color={error ? "alert" : "secondary"}>
          {error || `Ubuntu 22.04·24.04용이에요. 접속이 되면 ${cmd?.name ? `${cmd.name} 이름으로 ` : ""}바로 등록돼요.`}
        </Text>
      </div>
      <DialogActions className="mt-3">
        <Button variant="secondary" onClick={onCancel}>
          취소
        </Button>
        <Button type="submit" loading={busy} disabled={!host.trim()}>
          연결 확인
        </Button>
      </DialogActions>
    </form>
  );
}
