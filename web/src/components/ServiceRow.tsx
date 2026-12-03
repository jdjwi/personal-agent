import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Ellipsis, Unplug, Users } from "lucide-react";
import type { CatalogService } from "../../../src/board/types.ts";
import { api, isMock } from "../api";
import { Button } from "../ui/Button";
import { Input } from "../ui/Field";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/Menu";
import { Text } from "../ui/Text";
import { Badge, CopyLine, Dot, ExternalLink, LogoTile, brandHost } from "./bits";

type Result = { type: "pa:connected"; id: string } | { type: "pa:connect-failed"; id: string; error?: string };

/**
 * One-click connect. The popup opens synchronously on the click (so it isn't blocked), then goes to the provider's
 * login. The result comes back three ways, because providers' COOP headers can cut window.opener:
 * postMessage, a BroadcastChannel "pa", and polling /api/catalog every 2s while the popup is open.
 */
export function useConnect(onConnected: (id: string) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const done = useRef(onConnected);
  done.current = onConnected;
  const stop = useRef<() => void>(() => {});

  const finish = useCallback((r: Result) => {
    stop.current();
    setBusy(null);
    if (r.type === "pa:connected") {
      setErrors((e) => ({ ...e, [r.id]: "" }));
      done.current(r.id);
    } else setErrors((e) => ({ ...e, [r.id]: r.error ?? "연결하지 못했어요. 다시 눌러 주세요." }));
  }, []);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const d = e.data as Result | undefined;
      if (d && (d.type === "pa:connected" || d.type === "pa:connect-failed")) finish(d);
    };
    addEventListener("message", onMessage);
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("pa");
    channel?.addEventListener("message", onMessage);
    return () => {
      removeEventListener("message", onMessage);
      channel?.close();
      stop.current();
    };
  }, [finish]);

  const watch = (id: string, popup: Window | null) => {
    let closedOnce = false;
    const t = setInterval(async () => {
      const closed = popup === null || popup.closed;
      try {
        const s = (await api.catalog()).services.find((x) => x.id === id);
        if (s?.connected) return finish({ type: "pa:connected", id });
      } catch {
        /* keep waiting */
      }
      if (closed) {
        if (closedOnce) finish({ type: "pa:connect-failed", id, error: "창이 닫혔어요. 다시 눌러 주세요." });
        closedOnce = true;
      }
    }, 2000);
    stop.current = () => clearInterval(t);
  };

  const connect = async (service: Pick<CatalogService, "id" | "auth">, scope: "me" | "team" = "me") => {
    setBusy(service.id);
    setErrors((e) => ({ ...e, [service.id]: "" }));
    const popup = (service.auth === "oauth" || service.auth === "oauth-app") && !isMock() ? window.open("about:blank", "pa-connect", "popup,width=520,height=720") : null;
    try {
      const r = await api.connect(service.id, scope);
      if (r.error) throw new Error(r.error);
      if (r.connected) {
        popup?.close();
        return finish({ type: "pa:connected", id: service.id });
      }
      if (r.authorizeUrl) {
        if (r.authorizeUrl.startsWith("mock:")) return; // fixtures answer on the BroadcastChannel
        if (popup) popup.location.href = r.authorizeUrl;
        else window.open(r.authorizeUrl, "pa-connect", "popup,width=520,height=720");
        watch(service.id, popup);
      }
    } catch (err) {
      popup?.close();
      finish({ type: "pa:connect-failed", id: service.id, error: (err as Error).message });
    }
  };

  return { busy, errors, connect, setBusy };
}

/** A catalog row: logo, name, one line, and one button. Token services open an inline field instead of a popup. */
export function ServiceRow({
  service,
  connecting,
  error,
  onConnect,
  onChanged,
  compact = false,
  canTeam = false,
  isOwner = false,
  redirectUri,
}: {
  service: CatalogService;
  connecting: boolean;
  error?: string;
  /** scope "team" is offered to the operator only */
  onConnect: (scope?: "me" | "team") => void;
  onChanged: () => void;
  compact?: boolean;
  canTeam?: boolean;
  /** oauth-app: only the operator registers the app */
  isOwner?: boolean;
  /** oauth-app: the address to register in the service's app settings */
  redirectUri?: string;
}) {
  const [actionError, setActionError] = useState("");
  const [tokenOpen, setTokenOpen] = useState(false);
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [tokenError, setTokenError] = useState("");
  const [appOpen, setAppOpen] = useState(false);
  const needsApp = service.auth === "oauth-app" && !service.appConfigured;

  const saveToken = async () => {
    setSaving(true);
    setTokenError("");
    try {
      const r = await api.connectToken(service.id, token);
      if (r.error) setTokenError(r.error);
      else {
        setTokenOpen(false);
        setToken("");
        onChanged();
      }
    } catch (err) {
      setTokenError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  // On phones the status badges get their own line under the name, so the name never gets squeezed out.
  const status = service.connected ? (
    <>
      <Badge tone="accent" className="max-md:max-w-full">
        <Dot tone="accent" />
        <span className="min-w-0 truncate">연결됨{service.account ? ` · ${service.account}` : ""}</span>
      </Badge>
      {service.scope === "team" && <Badge>팀 전체</Badge>}
    </>
  ) : service.needsReconnect && !connecting && !needsApp && service.auth !== "token" ? (
    <Badge tone="warning">
      <Dot tone="warning" />
      다시 연결 필요
    </Badge>
  ) : null;

  return (
    <div className={compact ? "px-4 py-3" : "px-4 py-3.5 md:px-5 md:py-4"}>
      <div className="flex items-center gap-3 md:gap-3.5">
        <LogoTile name={service.name} host={brandHost(service.url)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Text weight="bold" truncate>
            {service.name}
          </Text>
          <Text color="secondary" truncate className="max-md:line-clamp-2 max-md:whitespace-normal">
            {service.description}
          </Text>
          {status && <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1 md:hidden">{status}</div>}
        </div>
        {service.connected ? (
          <div className="flex shrink-0 items-center gap-1">
            <span className="flex items-center gap-1 max-md:hidden">{status}</span>
            <Menu>
              <MenuTrigger asChild>
                <Button variant="transparent" size="small" round aria-label={`${service.name} 설정`}>
                  <Ellipsis aria-hidden className="size-4" />
                </Button>
              </MenuTrigger>
              <MenuContent align="end">
                <MenuItem
                  title="연결 해제"
                  description="토큰을 Vault에서 지워요"
                  icon={<Unplug className="size-4" />}
                  onSelect={async () => {
                    setActionError("");
                    try {
                      const r = await api.disconnect(service.id, service.scope === "team");
                      if (r.error) setActionError(r.error);
                    } catch (err) {
                      setActionError((err as Error).message);
                    }
                    onChanged();
                  }}
                />
                {service.auth === "oauth-app" && isOwner && (
                    <MenuItem
                      title="앱 정보 지우기"
                      description="client id·secret 을 Vault 에서 지워요. 이미 연결된 건 그대로예요"
                      onSelect={async () => {
                        const r = await api.deleteOAuthApp(service.id).catch((err: Error) => ({ error: err.message }));
                        if (r && "error" in r && r.error) setActionError(String(r.error));
                        onChanged();
                      }}
                    />
                  )}
              </MenuContent>
            </Menu>
          </div>
        ) : needsApp ? (
          isOwner ? (
            <Button variant="secondary" size="small" onClick={() => setAppOpen((o) => !o)}>
              {appOpen ? "닫기" : "앱 등록"}
            </Button>
          ) : (
            <Badge>운영자 설정 필요</Badge>
          )
        ) : service.auth === "token" ? (
          <Button variant="secondary" size="small" onClick={() => setTokenOpen((o) => !o)}>
            {tokenOpen ? "닫기" : "연결"}
          </Button>
        ) : (
          <div className="flex shrink-0 items-center gap-0.5">
            {status && <span className="mr-1.5 flex max-md:hidden">{status}</span>}
            <Button variant="secondary" size="small" loading={connecting} onClick={() => onConnect(service.scope ?? "me")}>
              {connecting ? "로그인 기다리는 중" : "연결"}
            </Button>
            {canTeam && !connecting && (
              <Menu>
                <MenuTrigger asChild>
                  <Button variant="transparent" size="small" round aria-label={`${service.name} 연결 방식`}>
                    <ChevronDown aria-hidden className="size-3.5" />
                  </Button>
                </MenuTrigger>
                <MenuContent align="end">
                  <MenuItem title="나만 쓰게 연결" description="내 계정으로, 내 보드와 개인톡에서만" onSelect={() => onConnect("me")} />
                  <MenuItem title="팀 전체가 쓰게 연결" description="단톡방의 모두가 이 계정으로 써요" icon={<Users className="size-4" />} onSelect={() => onConnect("team")} />
                  {service.auth === "oauth-app" && isOwner && (
                    <MenuItem
                      title="앱 정보 지우기"
                      description="client id·secret 을 Vault 에서 지워요. 이미 연결된 건 그대로예요"
                      onSelect={async () => {
                        const r = await api.deleteOAuthApp(service.id).catch((err: Error) => ({ error: err.message }));
                        if (r && "error" in r && r.error) setActionError(String(r.error));
                        onChanged();
                      }}
                    />
                  )}
                </MenuContent>
              </Menu>
            )}
          </div>
        )}
      </div>
      {tokenOpen && !service.connected && (
        <form
          className="mt-3 flex flex-col gap-2 md:ml-[50px]"
          onSubmit={(e) => {
            e.preventDefault();
            void saveToken();
          }}
        >
          <div className="flex gap-2">
            <Input
              type="password"
              autoFocus
              autoComplete="off"
              placeholder={`${service.name} 토큰 붙여넣기`}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              aria-invalid={tokenError ? true : undefined}
            />
            <Button type="submit" loading={saving} disabled={!token.trim()}>
              저장
            </Button>
          </div>
          <Text size="micro" color="secondary">
            {tokenError ? <span className="text-alert-foreground">{tokenError}</span> : "Vault에 암호화해서 넣어요. "}
            {!tokenError && service.tokenHelpUrl && <ExternalLink href={service.tokenHelpUrl}>토큰 만드는 곳</ExternalLink>}
          </Text>
        </form>
      )}
      {appOpen && needsApp && isOwner && <AppSetup service={service} redirectUri={redirectUri} onSaved={() => { setAppOpen(false); onChanged(); }} />}
      {(error || actionError) && (
        <Text size="micro" color="alert" className="mt-2 md:ml-[50px]">
          {error || actionError}
        </Text>
      )}
    </div>
  );
}

/**
 * Services without dynamic client registration: the operator registers an app with the service once (3 steps),
 * then the row becomes a normal one-click 연결 for everyone. The secret goes straight to the Vault.
 */
function AppSetup({ service, redirectUri: given, onSaved }: { service: CatalogService; redirectUri?: string; onSaved: () => void }) {
  // a chat card doesn't carry the catalog: ask for the redirect address then
  const [fetched, setFetched] = useState<string>();
  useEffect(() => {
    if (given) return;
    api.catalog().then((c) => setFetched(c.redirectUri), () => {});
  }, [given]);
  const redirectUri = given ?? fetched;
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const step = (n: number, title: string, body: ReactNode) => (
    <li className="flex gap-3">
      <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-foreground-5 text-xs font-medium text-foreground-secondary tabular-nums">
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Text weight="bold">{title}</Text>
        {body}
      </div>
    </li>
  );
  return (
    <form
      className="mt-4 flex flex-col gap-4 rounded-2xl bg-foreground-3 p-4 md:ml-[50px]"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          const r = await api.saveOAuthApp(service.id, { clientId: clientId.trim(), ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}) });
          if (r.error) setError(r.error);
          else onSaved();
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <ol className="m-0 flex list-none flex-col gap-4 p-0">
        {step(
          1,
          `${service.name}에 앱 만들기`,
          <>
            <Text color="secondary">
              {service.appSetupUrl ? <ExternalLink href={service.appSetupUrl}>앱 만드는 곳</ExternalLink> : "그 서비스의 개발자 설정"}에서 OAuth 앱(웹 애플리케이션)을 하나 만들어요. 팀에 한 번만 하면 돼요.
            </Text>
            {service.id === "slack" && <SlackNameWarning />}
          </>
        )}
        {step(
          2,
          "리다이렉트 주소 등록",
          <>
            <CopyLine text={redirectUri ?? "…/oauth/callback"} />
            <Text size="micro" color="secondary">
              앱 설정의 리다이렉트(콜백) 주소 칸에 그대로 붙여넣어요. 보드 주소가 바뀌면 여기도 다시 등록해야 해요.
            </Text>
          </>
        )}
        {step(
          3,
          "앱 정보 넣기",
          <div className="flex flex-col gap-2">
            <Input placeholder="client id" autoComplete="off" value={clientId} onChange={(e) => setClientId(e.target.value)} aria-label="client id" className="font-mono" />
            <Input type="password" placeholder="client secret (있으면)" autoComplete="off" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} aria-label="client secret" />
          </div>
        )}
      </ol>
      <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Text size="micro" color={error ? "alert" : "secondary"}>
          {error || "Vault에 암호화해서 넣어요. 그다음부터는 누구나 연결 버튼 하나로 이어요."}
        </Text>
        <Button type="submit" size="small" loading={busy} disabled={!clientId.trim()}>
          저장
        </Button>
      </div>
    </form>
  );
}

/** Slack rejects app names in Korean (the app can't be created or installed). */
export function SlackNameWarning() {
  return (
    <Text size="micro" color="alert">
      앱 이름은 영어로 지어 주세요 (예: Kim Assistant). 한글 이름을 쓰면 Slack 에서 오류가 나요.
    </Text>
  );
}
