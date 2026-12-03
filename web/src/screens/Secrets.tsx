import { useState } from "react";
import { Ellipsis, KeyRound, Lock, Plus, Trash2 } from "lucide-react";
import type { SecretKind, SecretView } from "../../../src/board/types.ts";
import { api } from "../api";
import { Badge, Callout, Label, PageHeader } from "../components/bits";
import { Page } from "../components/Shell";
import { param, useLoad } from "../lib";
import { Button } from "../ui/Button";
import { Dialog, DialogActions, DialogContent } from "../ui/Dialog";
import { Input } from "../ui/Field";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/Menu";
import { Text } from "../ui/Text";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/Tabs";
import { LoginsPanel } from "../components/Logins";

const KIND: Record<SecretKind, string> = {
  manual: "직접 넣음",
  connection: "연결 토큰",
  ssh: "SSH 키",
  cloud: "클라우드 토큰",
  app: "앱 정보",
  system: "시스템",
};

/** "방금", "3시간 전", "어제", "12/1" */
function when(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  if (d < 60_000) return "방금";
  if (d < 3600_000) return `${Math.floor(d / 60_000)}분 전`;
  if (d < 86400_000) return `${Math.floor(d / 3600_000)}시간 전`;
  if (d < 2 * 86400_000) return "어제";
  const t = new Date(iso);
  return `${t.getMonth() + 1}/${t.getDate()}`;
}

// phones: name · hosts · kind+time stacked in the first column, the menu on the right
const GRID =
  "grid grid-cols-[minmax(0,1fr)_30px] items-center gap-x-3 gap-y-1.5 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1.4fr)_minmax(0,0.8fr)_72px_36px] md:gap-4";

/** Secrets table: monospace names, hosts as chips, add-secret dialog. */
export function SecretsScreen() {
  const { data, reload } = useLoad(() => api.secrets());
  const [adding, setAdding] = useState(param("dialog") === "secret");
  const [error, setError] = useState("");
  const list = data?.secrets ?? [];
  const mine = list.filter((s) => s.mine);
  const team = list.filter((s) => !s.mine);

  const remove = async (s: SecretView) => {
    setError("");
    try {
      const r = await api.deleteSecret(s.name);
      if (r.error) setError(r.error);
    } catch (err) {
      setError((err as Error).message);
    }
    void reload();
  };

  const table = (rows: SecretView[]) => (
    <div className="overflow-hidden rounded-2xl border border-foreground-10 bg-background-primary">
      <div className={`${GRID} border-b border-foreground-6 bg-foreground-2 px-5 py-2.5 text-xs text-foreground-secondary max-md:hidden`}>
        <span>이름</span>
        <span>보낼 수 있는 주소</span>
        <span>종류</span>
        <span className="text-right">바뀐 때</span>
        <span />
      </div>
      {rows.map((s) => (
        <div key={s.name} className={`${GRID} border-b border-foreground-6 px-4 py-3 last:border-b-0 md:px-5`}>
          <div className="flex min-w-0 flex-col gap-0.5 max-md:col-start-1 max-md:row-start-1">
            <span className="flex min-w-0 items-center gap-1.5">
              <code className="truncate font-mono text-[13px] text-foreground-primary">{s.name}</code>
              {!s.mine && <Badge className="h-5 px-2">팀</Badge>}
            </span>
            {s.note && (
              <Text size="micro" color="secondary" truncate>
                {s.note}
              </Text>
            )}
          </div>
          <div className="flex min-w-0 flex-wrap gap-1 max-md:col-start-1 max-md:row-start-2">
            {s.hosts.length ? (
              s.hosts.slice(0, 2).map((h) => (
                <span key={h} className="inline-flex h-5 max-w-full items-center truncate rounded-full bg-foreground-4 px-2 font-mono text-[11px] text-foreground-secondary">
                  {h}
                </span>
              ))
            ) : (
              <Text size="micro" color="muted">
                어디로도 안 보냄
              </Text>
            )}
            {s.hosts.length > 2 && (
              <Text as="span" size="micro" color="muted">
                +{s.hosts.length - 2}
              </Text>
            )}
          </div>
          <Text color="secondary" truncate className="max-md:hidden">
            {KIND[s.kind]}
          </Text>
          <Text color="secondary" className="text-right max-md:hidden" tabNums>
            {when(s.updatedAt)}
          </Text>
          <Text size="micro" color="secondary" tabNums className="col-start-1 row-start-3 md:hidden">
            {KIND[s.kind]} · {when(s.updatedAt)}
          </Text>
          {s.managed ? (
            <span title="연결·컴퓨터 화면에서 관리" className="grid size-[30px] place-items-center text-foreground-muted max-md:col-start-2 max-md:row-start-1">
              <Lock aria-label="연결·컴퓨터 화면에서 관리" className="size-3.5" />
            </span>
          ) : (
            <Menu>
              <MenuTrigger asChild>
                <Button variant="transparent" size="small" round aria-label={`${s.name} 설정`} className="max-md:col-start-2 max-md:row-start-1">
                  <Ellipsis aria-hidden className="size-4" />
                </Button>
              </MenuTrigger>
              <MenuContent align="end">
                <MenuItem title="삭제" description="이 값을 쓰는 작업은 더 이상 안 돼요" icon={<Trash2 className="size-4" />} onSelect={() => void remove(s)} />
              </MenuContent>
            </Menu>
          )}
        </div>
      ))}
    </div>
  );

  return (
    <Page>
      <PageHeader title="Vault" description="에이전트가 쓰는 로그인과 키예요. 이름만 보이고, 값은 누구도 다시 꺼내 볼 수 없어요." />
      <Tabs defaultValue={param("tab") === "secrets" || param("dialog") === "secret" ? "secrets" : "logins"}>
        <TabsList className="-m-1 mb-[18px] w-[calc(100%+8px)] p-1">
          <TabsTrigger value="logins">로그인</TabsTrigger>
          <TabsTrigger value="secrets">비밀값 (API 키 등)</TabsTrigger>
        </TabsList>
        <TabsContent value="logins">
          <LoginsPanel />
        </TabsContent>
        <TabsContent value="secrets">
      <div className="mb-6 flex flex-col items-start gap-3 sm:flex-row sm:justify-between sm:gap-4">
        <Text color="secondary" className="max-w-[560px]">
          API 키·토큰처럼 요청에 실려 가는 값이에요. 허용한 주소로만 보내져요.
        </Text>
        <Button icon={<Plus aria-hidden className="size-4" />} onClick={() => setAdding(true)} className="shrink-0">
          비밀값 넣기
        </Button>
      </div>

      <div className="mb-6">
        <Callout icon={<KeyRound aria-hidden />}>
          <Text color="secondary">값은 아무도(운영자·AI 포함) 볼 수 없어요. 허용한 주소로만 보내져요. 자물쇠가 있는 줄은 연결·컴퓨터 화면에서 관리해요.</Text>
        </Callout>
      </div>

      {error && (
        <Text color="alert" className="mb-3">
          {error}
        </Text>
      )}

      <section className="flex flex-col gap-2.5">
        <Text color="secondary" weight="bold" className="px-1">
          내 비밀값
        </Text>
        {mine.length ? (
          table(mine)
        ) : (
          <div className="rounded-2xl border border-dashed border-foreground-15 px-6 py-10 text-center">
            <Text color="secondary">아직 넣은 비밀값이 없어요.</Text>
          </div>
        )}
      </section>

      {team.length > 0 && (
        <section className="mt-8 flex flex-col gap-2.5">
          <div className="flex items-baseline gap-2 px-1">
            <Text color="secondary" weight="bold">
              팀 비밀값
            </Text>
            <Text size="micro" color="muted">
              운영자에게만 보여요
            </Text>
          </div>
          {table(team)}
        </section>
      )}

        </TabsContent>
      </Tabs>

      <AddSecretDialog
        open={adding}
        onOpenChange={setAdding}
        onSaved={() => {
          setAdding(false);
          void reload();
        }}
      />
    </Page>
  );
}

function AddSecretDialog({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const [name, setName] = useState("");
  const [hosts, setHosts] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const nameOk = /^[A-Z][A-Z0-9_]{1,63}$/.test(name);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api.saveSecret({
        name,
        value,
        hosts: hosts.split(/[\s,]+/).map((h) => h.trim()).filter(Boolean),
      });
      if (r.error) setError(r.error);
      else {
        setName("");
        setHosts("");
        setValue("");
        onSaved();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="비밀값 넣기" description="내 비밀값으로 저장돼요. 대화나 AI를 거치지 않고 바로 Vault로 가요." size="small">
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div>
            <Label htmlFor="sec-name">이름</Label>
            <Input
              id="sec-name"
              className="font-mono"
              placeholder="HOMETAX_PASSWORD"
              value={name}
              onChange={(e) => setName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))}
              aria-invalid={name && !nameOk ? true : undefined}
            />
            <Text size="micro" color="muted" className="mt-1.5">
              영문 대문자, 숫자, _ · 대화에서는 {"{{vault:이름}}"} 으로 써요
            </Text>
          </div>
          <div>
            <Label htmlFor="sec-hosts">보낼 수 있는 주소</Label>
            <Input id="sec-hosts" placeholder="hometax.go.kr, www.hometax.go.kr" value={hosts} onChange={(e) => setHosts(e.target.value)} />
            <Text size="micro" color="muted" className="mt-1.5">
              이 주소로 보낼 때만 값이 들어가요. 비워 두면 어디로도 안 보내요 (SSH 키 등).
            </Text>
          </div>
          <div>
            <Label htmlFor="sec-value">값</Label>
            <Input id="sec-value" type="password" autoComplete="off" placeholder="붙여넣기" value={value} onChange={(e) => setValue(e.target.value)} />
          </div>
          {error && (
            <Text color="alert" size="small">
              {error}
            </Text>
          )}
          <DialogActions className="mt-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              취소
            </Button>
            <Button type="submit" loading={busy} disabled={!nameOk || !value}>
              저장
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}
