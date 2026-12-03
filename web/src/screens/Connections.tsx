import { useState } from "react";
import { Ellipsis, Plug, Plus, Unplug } from "lucide-react";
import type { ConnectAuth, ServiceCategory } from "../../../src/board/types.ts";
import { api } from "../api";
import { Badge, Dot, Label, List, Option, PageHeader } from "../components/bits";
import { ServiceRow, useConnect } from "../components/ServiceRow";
import { Page } from "../components/Shell";
import { param, useBoard, useLoad } from "../lib";
import { Button } from "../ui/Button";
import { Dialog, DialogActions, DialogContent } from "../ui/Dialog";
import { Input } from "../ui/Field";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/Menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/Tabs";
import { Text } from "../ui/Text";

const CATEGORIES: ServiceCategory[] = ["업무", "개발", "디자인", "데이터", "결제"];

/** Luma's connector list, LangChain Fleet's category sections and "연결됨" badge, Plane's add-connector dialog. */
export function ConnectionsScreen() {
  const { me } = useBoard();
  const { data, reload } = useLoad(() => api.catalog());
  const { busy, errors, connect, setBusy } = useConnect(() => void reload());
  const [adding, setAdding] = useState(param("dialog") === "custom");
  const services = data?.services ?? [];
  const connected = services.filter((s) => s.connected);

  const row = (id: string) => {
    const s = services.find((x) => x.id === id)!;
    return (
      <ServiceRow
        key={s.id}
        service={s}
        connecting={busy === s.id}
        error={errors[s.id]}
        onConnect={(scope) => connect(s, scope)}
        onChanged={() => void reload()}
        canTeam={me.isOwner}
        isOwner={me.isOwner}
        redirectUri={data?.redirectUri}
      />
    );
  };

  const customRow = (
    <div className="flex items-center gap-3 px-4 py-3.5 md:gap-3.5 md:px-5 md:py-4">
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl border border-dashed border-foreground-20 text-foreground-secondary">
        <Plug className="size-4" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <Text weight="bold">직접 추가</Text>
        <Text color="secondary">목록에 없는 원격 MCP 서버를 주소로 이어요</Text>
      </div>
      <Button variant="secondary" size="small" onClick={() => setAdding(true)}>
        추가
      </Button>
    </div>
  );

  return (
    <Page>
      <PageHeader
        title="연결"
        description="에이전트가 쓸 수 있는 서비스예요. 연결 버튼을 누르고 그 서비스에 로그인하면 끝나요."
        actions={
          <Button variant="secondary" icon={<Plus aria-hidden className="size-4" />} onClick={() => setAdding(true)}>
            직접 추가
          </Button>
        }
      />
      <Tabs defaultValue="all">
        <TabsList className="-m-1 mb-[18px] w-[calc(100%+8px)] p-1">
          <TabsTrigger value="all">전체</TabsTrigger>
          <TabsTrigger value="connected">
            연결됨 <span className="text-foreground-secondary tabular-nums">{connected.length + (data?.custom.length ?? 0)}</span>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="all" className="flex flex-col gap-7">
          {CATEGORIES.map((cat) => {
            const list = services.filter((s) => s.category === cat && s.auth !== "oauth-app");
            if (!list.length) return null;
            return (
              <section key={cat} className="flex flex-col gap-2.5">
                <Text size="small" color="secondary" weight="bold" className="px-1">
                  {cat}
                </Text>
                <List>{list.map((s) => row(s.id))}</List>
              </section>
            );
          })}
          {services.some((s) => s.auth === "oauth-app") && (
            <section id="app-services" className="flex flex-col gap-2.5">
              <div className="flex flex-col gap-0.5 px-1">
                <Text size="small" color="secondary" weight="bold">
                  앱 등록 후 원클릭 (운영자가 한 번)
                </Text>
                <Text size="micro" color="muted">
                  {me.isOwner
                    ? "이 서비스들은 자동 등록을 받지 않아요. 운영자가 그 서비스에 앱을 한 번 만들어 넣으면, 그다음부터는 모두 연결 버튼 하나로 이어요."
                    : "운영자가 앱을 한 번 등록하면 연결 버튼이 생겨요."}
                </Text>
              </div>
              <List>{services.filter((s) => s.auth === "oauth-app").map((s) => row(s.id))}</List>
            </section>
          )}
          <List>{customRow}</List>
        </TabsContent>
        <TabsContent value="connected" className="flex flex-col gap-2.5">
          {connected.length || data?.custom.length ? (
            <List>
              {connected.map((s) => row(s.id))}
              {data?.custom.map((c) => (
                <div key={c.name} className="flex items-center gap-3 px-4 py-3.5 md:gap-3.5 md:px-5 md:py-4">
                  <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-foreground-5 text-sm font-medium text-foreground-secondary">
                    {c.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <Text weight="bold" truncate>
                      {c.name}
                    </Text>
                    <Text color="secondary" truncate>
                      {c.url}
                    </Text>
                    {/* phones: status on its own line under the name */}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1 md:hidden">
                      <Badge tone="accent">
                        <Dot tone="accent" />
                        연결됨
                      </Badge>
                      {c.scope === "team" && <Badge>팀 전체</Badge>}
                    </div>
                  </div>
                  <Badge tone="accent" className="max-md:hidden">
                    <Dot tone="accent" />
                    연결됨
                  </Badge>
                  {c.scope === "team" && <Badge className="max-md:hidden">팀 전체</Badge>}
                  <Menu>
                    <MenuTrigger asChild>
                      <Button variant="transparent" size="small" round aria-label={`${c.name} 설정`}>
                        <Ellipsis aria-hidden className="size-4" />
                      </Button>
                    </MenuTrigger>
                    <MenuContent align="end">
                      <MenuItem title="연결 해제" icon={<Unplug className="size-4" />} onSelect={async () => { await api.disconnect(c.name, c.scope === "team"); void reload(); }} />
                    </MenuContent>
                  </Menu>
                </div>
              ))}
            </List>
          ) : (
            <Text color="muted" className="px-1 py-6">
              아직 연결한 서비스가 없어요.
            </Text>
          )}
        </TabsContent>
      </Tabs>

      <CustomConnectorDialog
        open={adding}
        onOpenChange={setAdding}
        onStarted={(name) => setBusy(name)}
        onDone={() => {
          setAdding(false);
          void reload();
        }}
      />
    </Page>
  );
}

function CustomConnectorDialog({ open, onOpenChange, onDone, onStarted }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void; onStarted: (name: string) => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [auth, setAuth] = useState<ConnectAuth>("oauth");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const nameOk = /^[a-z][a-z0-9_-]{1,30}$/.test(name);

  const submit = async () => {
    setBusy(true);
    setError("");
    // the login popup has to open on the click itself
    const popup = auth === "oauth" ? window.open("about:blank", "pa-connect", "popup,width=520,height=720") : null;
    try {
      const r = await api.addCustom({ name, url: url.trim(), auth, ...(auth === "token" ? { token } : {}) });
      if (r.error) {
        popup?.close();
        setError(r.error);
      } else if (r.authorizeUrl && !r.authorizeUrl.startsWith("mock:")) {
        if (popup) popup.location.href = r.authorizeUrl;
        onStarted(name);
        onDone();
      } else {
        popup?.close();
        onDone();
      }
    } catch (err) {
      popup?.close();
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="직접 추가" description="원격 MCP 서버 주소만 있으면 이어요. 사내 도구도 돼요." size="small">
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div>
            <Label htmlFor="cc-name">이름</Label>
            <Input id="cc-name" placeholder="company-wiki" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} aria-invalid={name && !nameOk ? true : undefined} />
            <Text size="micro" color="muted" className="mt-1.5">
              영문 소문자, 숫자, -, _ · 대화에서 이 이름으로 불러요
            </Text>
          </div>
          <div>
            <Label htmlFor="cc-url">MCP 서버 주소</Label>
            <Input id="cc-url" type="url" placeholder="https://mcp.example.com/mcp" value={url} onChange={(e) => setUrl(e.target.value)} />
          </div>
          <div>
            <Label>로그인 방식</Label>
            <div role="radiogroup" aria-label="로그인 방식" className="flex flex-col gap-2">
              <Option selected={auth === "oauth"} onSelect={() => setAuth("oauth")} title="로그인 (OAuth)" description="버튼을 누르면 그 서비스 로그인 창이 열려요" />
              <Option selected={auth === "token"} onSelect={() => setAuth("token")} title="토큰" description="서비스에서 만든 토큰을 붙여넣어요" />
              <Option selected={auth === "none"} onSelect={() => setAuth("none")} title="없음" description="로그인이 필요 없는 공개 서버" />
            </div>
          </div>
          {auth === "token" && (
            <div>
              <Label htmlFor="cc-token">토큰</Label>
              <Input id="cc-token" type="password" autoComplete="off" placeholder="토큰 붙여넣기" value={token} onChange={(e) => setToken(e.target.value)} />
              <Text size="micro" color="muted" className="mt-1.5">
                Vault에 암호화해서 넣고, 이 서버 주소로 보낼 때만 꺼내요.
              </Text>
            </div>
          )}
          {error && (
            <Text color="alert" size="small">
              {error}
            </Text>
          )}
          <DialogActions className="mt-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              취소
            </Button>
            <Button type="submit" loading={busy} disabled={!nameOk || !url.trim() || (auth === "token" && !token.trim())}>
              {auth === "oauth" ? "추가하고 로그인" : "추가"}
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}
