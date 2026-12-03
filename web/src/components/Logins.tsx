import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronDown, CircleCheck, Globe, Info, KeyRound, Lock, PenLine, Plus, Search, Smartphone, Trash2, Users, X } from "lucide-react";
import type { LoginPresetView, LoginView } from "../../../src/board/types.ts";
import { api, isMock } from "../api";
import { param, useBoard } from "../lib";
import { Button, buttonClasses } from "../ui/Button";
import { Dialog, DialogActions, DialogContent } from "../ui/Dialog";
import { Input, Textarea } from "../ui/Field";
import { Switch } from "../ui/Switch";
import { Text } from "../ui/Text";
import { cn } from "../ui/cn";
import { Badge, Label } from "./bits";

/**
 * Vault login items, after Proton Pass (list left, item detail right: email · password · websites · last autofill),
 * 1Password (Logins as its own category) and Cloaked (site tile, then username · password · one-time passcode).
 * Values never come back from the server, so the password is always dots and there is no reveal button.
 */

/** "방금", "3분 전", "2시간 전", "어제", "12/1" */
export function ago(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  if (d < 60_000) return "방금";
  if (d < 3600_000) return `${Math.floor(d / 60_000)}분 전`;
  if (d < 86400_000) return `${Math.floor(d / 3600_000)}시간 전`;
  if (d < 2 * 86400_000) return "어제";
  const t = new Date(iso);
  return `${t.getMonth() + 1}/${t.getDate()}`;
}

const splitList = (v: string) => v.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

export function SiteChip({ children }: { children: ReactNode }) {
  return <span className="inline-flex h-5 max-w-full items-center truncate rounded-full bg-foreground-4 px-2 font-mono text-[11px] text-foreground-secondary">{children}</span>;
}

function AppChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-5 max-w-full items-center gap-1 truncate rounded-full border border-foreground-10 px-2 font-mono text-[11px] text-foreground-secondary">
      <Smartphone aria-hidden className="size-3 shrink-0" />
      {children}
    </span>
  );
}

/** The real icon: the app's Play Store icon, else the site's own favicon (fetched and cached by the agent); first letter if neither loads. */
function ItemTile({ item, large = false }: { item: LoginView; large?: boolean }) {
  const site = item.sites.map((h) => h.replace(/^\*\./, "")).find(Boolean);
  const sources = [
    ...brandApps(item.apps).slice(0, 1).map((a) => `./api/icon/app/${encodeURIComponent(a)}`),
    ...(site ? [`./api/icon/site/${encodeURIComponent(site)}`] : []),
  ];
  const [i, setI] = useState(0);
  const box = large ? "size-12 rounded-[14px]" : "size-9 rounded-xl";
  if (!isMock() && i < sources.length)
    return (
      <span aria-hidden className={cn("grid shrink-0 place-items-center overflow-hidden bg-background-primary shadow-[inset_0_0_0_1px_rgb(10_18_23/0.08)]", box)}>
        <img src={sources[i]} alt="" onError={() => setI((n) => n + 1)} className="size-full object-contain p-1.5" />
      </span>
    );
  const appOnly = item.sites.length === 0;
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center bg-foreground-5 font-medium text-foreground-secondary", box, large ? "text-lg" : "text-sm")}>
      {appOnly ? <Smartphone className={large ? "size-5" : "size-4"} /> : (item.title ?? item.name).slice(0, 1).toUpperCase()}
    </span>
  );
}

/**
 * A service's real icon from its sites/apps (Play Store app icon first, then the site favicon), on the same quiet tile
 * as ItemTile; the first letter only if neither loads (always in mock mode, which has no backend to fetch from).
 */
/** 시스템 앱(구글 Play 서비스 등)은 서비스 로고가 아니라서 사이트 아이콘을 씀 */
const SYSTEM_APPS = new Set(["com.google.android.gms"]);
const brandApps = (apps: string[]) => apps.filter((a) => !SYSTEM_APPS.has(a));

export function ServiceIcon({ name, sites, apps, size = "medium" }: { name: string; sites: string[]; apps: string[]; size?: "small" | "medium" | "large" }) {
  const site = sites.map((h) => h.replace(/^\*\./, "")).find(Boolean);
  const sources = [...brandApps(apps).slice(0, 1).map((a) => `./api/icon/app/${encodeURIComponent(a)}`), ...(site ? [`./api/icon/site/${encodeURIComponent(site)}`] : [])];
  const [i, setI] = useState(0);
  const box = { small: "size-7 rounded-[10px] text-xs", medium: "size-10 rounded-xl text-sm", large: "size-14 rounded-2xl text-xl" }[size];
  if (!isMock() && i < sources.length)
    return (
      <span aria-hidden className={cn("grid shrink-0 place-items-center overflow-hidden bg-background-primary shadow-[inset_0_0_0_1px_rgb(10_18_23/0.08)]", box)}>
        <img src={sources[i]} alt="" onError={() => setI((n) => n + 1)} className="size-full object-contain p-1.5" />
      </span>
    );
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center bg-foreground-5 font-medium text-foreground-secondary", box)}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

const CATEGORIES = ["전체", "기본", "쇼핑", "금융", "공공", "생활", "교통·여행", "SNS·업무", "콘텐츠", "통신"] as const;

function useWide(min = 1180) {
  const q = `(min-width: ${min}px)`;
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [q]);
  return wide;
}

export function LoginsPanel() {
  const { me } = useBoard();
  const [list, setList] = useState<LoginView[] | null>(null);
  const [selected, setSelected] = useState<string | null>(param("login"));
  const [adding, setAdding] = useState(param("dialog") === "login");
  const [error, setError] = useState("");
  const wide = useWide();

  const load = async () => {
    try {
      const r = await api.logins();
      setList(r.logins);
      setSelected((cur) => (cur === "first" ? (r.logins[0]?.name ?? null) : cur));
    } catch (err) {
      setError((err as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const item = list?.find((l) => l.name === selected) ?? null;
  const remove = async (l: LoginView) => {
    setError("");
    const r = await api.deleteLogin(l.name).catch((err: Error) => ({ error: err.message }));
    if (r.error) setError(r.error);
    else setSelected(null);
    void load();
  };

  const mine = (list ?? []).filter((l) => l.mine);
  const team = (list ?? []).filter((l) => !l.mine);

  const rows = (items: LoginView[]) => (
    <div className="overflow-hidden rounded-2xl border border-foreground-10 bg-background-primary">
      {items.map((l) => {
        const active = l.name === selected;
        return (
          <button
            key={l.name}
            type="button"
            onClick={() => setSelected(active ? null : l.name)}
            aria-pressed={active}
            className={cn(
              "flex w-full cursor-pointer items-center gap-3 border-0 border-b border-foreground-6 bg-transparent px-4 py-3.5 text-left font-sans last:border-b-0 max-md:items-start md:gap-3.5",
              "transition-colors duration-100 hover:bg-foreground-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground-primary",
              active && "bg-foreground-3 hover:bg-foreground-3"
            )}
          >
            <ItemTile item={l} />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex min-w-0 items-center gap-1.5">
                <Text as="span" weight="bold" truncate>
                  {l.title ?? l.name}
                </Text>
                <Text as="span" size="small" color="secondary" truncate className="font-mono text-[13px] max-md:hidden">
                  {l.usernameHint}
                </Text>
              </span>
              {/* phones: the masked id gets its own line instead of squeezing the name */}
              {l.usernameHint && (
                <Text as="span" size="small" color="secondary" truncate className="-mt-0.5 font-mono text-[13px] md:hidden">
                  {l.usernameHint}
                </Text>
              )}
              <span className="flex min-w-0 flex-wrap items-center gap-1">
                {l.sites.slice(0, 2).map((s) => (
                  <SiteChip key={s}>{s}</SiteChip>
                ))}
                {l.apps.slice(0, 1).map((a) => (
                  <AppChip key={a}>{a}</AppChip>
                ))}
                {l.sites.length + l.apps.length > 3 && (
                  <Text as="span" size="micro" color="muted">
                    +{l.sites.length + l.apps.length - 3}
                  </Text>
                )}
              </span>
              <Text as="span" size="micro" color={l.lastUsedAt ? "secondary" : "muted"} tabNums className="md:hidden">
                {l.lastUsedAt ? `자동 입력 ${ago(l.lastUsedAt)}` : "아직 안 씀"}
              </Text>
            </span>
            <span className="flex shrink-0 flex-col items-end gap-1">
              <span className="flex gap-1">
                {l.hasTotp && <Badge className="h-5 px-2">OTP</Badge>}
                {!l.mine && <Badge className="h-5 px-2">팀</Badge>}
              </span>
              <Text as="span" size="micro" color={l.lastUsedAt ? "secondary" : "muted"} tabNums className="max-md:hidden">
                {l.lastUsedAt ? `자동 입력 ${ago(l.lastUsedAt)}` : "아직 안 씀"}
              </Text>
            </span>
          </button>
        );
      })}
    </div>
  );

  const detail = item && <LoginDetail item={item} onDelete={() => void remove(item)} onClose={() => setSelected(null)} />;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <Text color="secondary" className="max-w-[560px]">
          여기 넣어 두면 에이전트가 폰·클라우드 컴퓨터·이 PC 에서 로그인 화면을 만났을 때 묻지 않고 바로 로그인해요. 문자 인증·패스키만 사람에게 물어요.
        </Text>
        <Button icon={<Plus aria-hidden className="size-4" />} onClick={() => setAdding(true)} className="shrink-0">
          로그인 추가
        </Button>
      </div>

      {error && <Text color="alert">{error}</Text>}

      <div className={cn("grid items-start gap-4", wide && item ? "grid-cols-[minmax(0,1fr)_320px]" : "grid-cols-1")}>
        <div className="flex min-w-0 flex-col gap-6">
          <section className="flex flex-col gap-2.5">
            <Text color="secondary" weight="bold" className="px-1">
              내 로그인 <span className="font-normal text-foreground-muted tabular-nums">{mine.length}</span>
            </Text>
            {list === null ? (
              <div className="h-24 rounded-2xl bg-foreground-3" />
            ) : mine.length ? (
              rows(mine)
            ) : (
              <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-foreground-15 px-6 py-10 text-center">
                <KeyRound aria-hidden className="size-5 text-foreground-muted" />
                <Text color="secondary">아직 넣은 로그인이 없어요. 자주 쓰는 사이트나 앱부터 하나 넣어 보세요.</Text>
              </div>
            )}
          </section>
          {team.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <div className="flex items-baseline gap-2 px-1">
                <Text color="secondary" weight="bold">
                  팀 로그인
                </Text>
                <Text size="micro" color="muted">
                  {me.isOwner ? "팀 모두의 대화에서 써요. 운영자에게만 보여요" : "운영자가 넣은 팀 로그인"}
                </Text>
              </div>
              {rows(team)}
            </section>
          )}
        </div>
        {wide && detail}
      </div>

      {!wide && (
        <Dialog open={Boolean(item)} onOpenChange={(o) => !o && setSelected(null)}>
          {item && (
            <DialogContent title={item.title ?? item.name} description="로그인 항목" size="small">
              <LoginDetail item={item} bare onDelete={() => void remove(item)} />
            </DialogContent>
          )}
        </Dialog>
      )}

      <AddLoginDialog
        open={adding}
        onOpenChange={setAdding}
        onSaved={(name) => {
          setAdding(false);
          setSelected(name ?? null);
          void load();
        }}
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b border-foreground-6 px-4 py-3 last:border-b-0">
      <Text as="span" size="micro" color="secondary">
        {label}
      </Text>
      <div className="min-w-0 text-sm text-foreground-primary">{children}</div>
    </div>
  );
}

/** Proton Pass's detail stack (fields in one rounded card, then dates), on Flana's outline card. */
function LoginDetail({ item, onDelete, onClose, bare = false }: { item: LoginView; onDelete: () => void; onClose?: () => void; bare?: boolean }) {
  const body = (
    <div className="flex flex-col gap-4">
      <div className="overflow-hidden rounded-2xl border border-foreground-10">
        <Field label="아이디">
          <span className="font-mono text-[13px]">{item.usernameHint}</span>
        </Field>
        <Field label="비밀번호">
          <span className="flex items-center justify-between gap-2">
            <span aria-label="가려진 비밀번호" className="tracking-[0.2em] text-foreground-secondary">
              ••••••••
            </span>
            <Lock aria-hidden className="size-3.5 text-foreground-muted" />
          </span>
        </Field>
        {item.hasTotp && (
          <Field label="2단계 인증 (OTP)">
            <Text as="span" color="secondary">
              시드 저장됨 · 에이전트가 그때그때 6자리를 만들어요
            </Text>
          </Field>
        )}
        <Field label="사이트">
          {item.sites.length ? (
            <span className="flex flex-wrap gap-1">
              {item.sites.map((s) => (
                <SiteChip key={s}>{s}</SiteChip>
              ))}
            </span>
          ) : (
            <Text as="span" color="muted">
              없음 (앱 전용)
            </Text>
          )}
        </Field>
        <Field label="앱">
          {item.apps.length ? (
            <span className="flex flex-wrap gap-1">
              {item.apps.map((a) => (
                <AppChip key={a}>{a}</AppChip>
              ))}
            </span>
          ) : (
            <Text as="span" color="muted">
              없음 (사이트 전용)
            </Text>
          )}
        </Field>
      </div>

      <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 px-1 text-xs">
        <dt className="text-foreground-secondary">마지막 자동 입력</dt>
        <dd className="m-0 tabular-nums">{item.lastUsedAt ? ago(item.lastUsedAt) : "아직 안 씀"}</dd>
        <dt className="text-foreground-secondary">바뀐 때</dt>
        <dd className="m-0 tabular-nums">{ago(item.updatedAt)}</dd>
        <dt className="text-foreground-secondary">쓰는 사람</dt>
        <dd className="m-0">{item.mine ? "나만" : "팀 전체"}</dd>
      </dl>

      <div className="flex items-start gap-2 rounded-2xl bg-foreground-3 px-3.5 py-3">
        <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0 text-foreground-secondary" />
        <Text size="micro" color="secondary">
          값은 이 화면에도 다시 안 나와요. 에이전트가 맞는 사이트·앱에서만 직접 입력해요. 바꾸려면 지우고 다시 넣어요.
        </Text>
      </div>

      <div className="flex justify-end">
        <Button variant="secondary" size="small" icon={<Trash2 aria-hidden className="size-3.5" />} onClick={onDelete}>
          삭제
        </Button>
      </div>
    </div>
  );
  if (bare) return body;
  return (
    <aside className="sticky top-6 flex flex-col gap-4 rounded-3xl border border-foreground-8 bg-background-primary p-5">
      <div className="flex items-center gap-3">
        <ItemTile item={item} large />
        <div className="flex min-w-0 flex-1 flex-col">
          <Text size="large" weight="bold" truncate>
            {item.title ?? item.name}
          </Text>
          <Text size="micro" color="muted" truncate className="font-mono">
            {item.name}
          </Text>
        </div>
        {onClose && (
          <Button variant="transparent" size="small" round aria-label="닫기" onClick={onClose}>
            <X aria-hidden className="size-4" />
          </Button>
        )}
      </div>
      {body}
    </aside>
  );
}

/** The username · password · OTP fields, shared by the add dialog and the chat card. */
export function LoginFields({
  idPrefix,
  username,
  password,
  totp,
  onUsername,
  onPassword,
  onTotp,
  autoFocus,
  idHint,
}: {
  idPrefix: string;
  username: string;
  password: string;
  totp: string | null;
  onUsername: (v: string) => void;
  onPassword: (v: string) => void;
  onTotp: (v: string | null) => void;
  autoFocus?: boolean;
  /** What the service uses as the ID ("이메일", "휴대폰 번호") */
  idHint?: string;
}) {
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${idPrefix}-user`}>아이디</Label>
          <Input id={`${idPrefix}-user`} autoComplete="off" autoFocus={autoFocus} placeholder={idHint ?? "아이디 또는 이메일"} value={username} onChange={(e) => onUsername(e.target.value)} />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-pw`}>비밀번호</Label>
          <Input id={`${idPrefix}-pw`} type="password" autoComplete="new-password" placeholder="••••••••" value={password} onChange={(e) => onPassword(e.target.value)} />
        </div>
      </div>
      {totp === null ? (
        <button
          type="button"
          onClick={() => onTotp("")}
          className="inline-flex w-fit cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-sans text-sm text-foreground-secondary hover:text-foreground-primary max-md:-my-2.5 max-md:min-h-10"
        >
          <ChevronDown aria-hidden className="size-3.5" />
          2단계 인증(OTP) 있음
        </button>
      ) : (
        <div>
          <div className="flex items-center justify-between">
            <Label htmlFor={`${idPrefix}-otp`}>OTP 시드</Label>
            <button type="button" onClick={() => onTotp(null)} className="cursor-pointer border-0 bg-transparent p-0 font-sans text-xs text-foreground-muted hover:text-foreground-secondary max-md:-my-3 max-md:-mr-2 max-md:px-2 max-md:py-3">
              없애기
            </button>
          </div>
          <Input id={`${idPrefix}-otp`} className="font-mono" autoComplete="off" placeholder="JBSW Y3DP EHPK 3PXP" value={totp} onChange={(e) => onTotp(e.target.value)} />
          <Text size="micro" color="muted" className="mt-1.5">
            OTP 앱에 등록할 때 쓰는 비밀 키(영문·숫자)예요. 저장하면 에이전트가 그때그때 6자리를 만들어요.
          </Text>
        </div>
      )}
    </>
  );
}

function TeamSwitch({ id, team, onTeam }: { id: string; team: boolean; onTeam: (v: boolean) => void }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl bg-foreground-3 px-4 py-3">
      <span className="flex flex-col gap-0.5">
        <Text as="span" weight="bold" className="inline-flex items-center gap-1.5">
          <Users aria-hidden className="size-3.5" />팀 전체가 쓰기
        </Text>
        <Text as="span" size="micro" color="secondary">
          끄면 나만, 내 개인톡·보드에서만 써요.
        </Text>
      </span>
      <Switch id={id} checked={team} onCheckedChange={onTeam} />
    </label>
  );
}

/** Step 1: pick a service from the catalog (Luma/LangChain connector grid, Cloaked's favicon tiles). */
function ServicePicker({ onPick, onCustom }: { onPick: (p: LoginPresetView) => void; onCustom: () => void }) {
  const [services, setServices] = useState<LoginPresetView[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string>(param("cat") ?? "전체");
  useEffect(() => {
    api.loginCatalog().then((r) => setServices(r.services), (err: Error) => setError(err.message));
  }, []);
  const query = q.trim().toLowerCase();
  const shown = (services ?? []).filter(
    (x) =>
      (cat === "전체" || x.category === cat) &&
      (!query || x.name.toLowerCase().includes(query) || x.id.includes(query) || x.sites.some((h) => h.includes(query)) || x.apps.some((a) => a.includes(query))),
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-foreground-muted" />
        <Input autoFocus aria-label="서비스 찾기" placeholder="서비스 이름이나 주소로 찾기 (예: 쿠팡, hometax)" className="pl-10" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="-mx-5 -my-[5px] flex gap-1.5 overflow-x-auto px-5 py-[5px] [scrollbar-width:none] sm:-mx-1 sm:my-0 sm:py-0 sm:flex-wrap sm:overflow-visible sm:px-1">
        {CATEGORIES.map((c) => (
          <button key={c} type="button" onClick={() => setCat(c)} aria-pressed={cat === c} className={buttonClasses({ variant: "toggle", size: "small", active: cat === c })}>
            {c}
          </button>
        ))}
      </div>
      {error && <Text color="alert">{error}</Text>}
      <div className="grid grid-cols-2 gap-2 sm:max-h-[392px] sm:grid-cols-3 sm:overflow-y-auto sm:pr-1">
        {services === null && !error && <Text color="muted" className="col-span-full py-6 text-center">불러오는 중…</Text>}
        {shown.map((x) => (
          <button
            key={x.id}
            type="button"
            onClick={() => onPick(x)}
            className="group flex min-w-0 cursor-pointer items-center gap-3 rounded-2xl border border-foreground-8 bg-background-primary p-3 text-left font-sans transition-colors hover:border-foreground-15 hover:bg-foreground-2 focus-visible:outline-2 focus-visible:outline-foreground-primary"
          >
            <ServiceIcon name={x.name} sites={x.sites} apps={x.apps} />
            <span className="flex min-w-0 flex-1 flex-col">
              <Text as="span" weight="bold" truncate>
                {x.name}
              </Text>
              <Text as="span" size="micro" color="muted" truncate>
                {x.saved ? "저장됨" : (x.sites[0] ?? x.apps[0] ?? "").replace(/^\*\./, "")}
              </Text>
            </span>
            {x.saved && <CircleCheck aria-label="저장됨" className="size-4 shrink-0 text-foreground-accent" />}
          </button>
        ))}
        {services !== null && shown.length === 0 && (
          <Text color="muted" className="col-span-full py-4 text-center">
            목록에 없어요. 아래 '직접 입력'으로 넣어 주세요.
          </Text>
        )}
        <button
          type="button"
          onClick={onCustom}
          className="flex min-w-0 cursor-pointer items-center gap-3 rounded-2xl border border-dashed border-foreground-15 bg-transparent p-3 text-left font-sans transition-colors hover:bg-foreground-2"
        >
          <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-foreground-4 text-foreground-secondary">
            <PenLine className="size-4" />
          </span>
          <span className="flex min-w-0 flex-col">
            <Text as="span" weight="bold">
              직접 입력
            </Text>
            <Text as="span" size="micro" color="muted">
              사이트·앱을 내가 정해요
            </Text>
          </span>
        </button>
      </div>
      <Text size="micro" color="muted">
        이름·사이트·앱은 미리 들어 있어요. 아이디와 비밀번호만 넣으면 돼요.
      </Text>
    </div>
  );
}

export function AddLoginDialog({ open, onOpenChange, onSaved, initialPreset }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: (name?: string) => void; initialPreset?: string }) {
  const { me } = useBoard();
  const [step, setStep] = useState<"pick" | "custom" | LoginPresetView>("pick");
  const [title, setTitle] = useState("");
  const [sites, setSites] = useState("");
  const [apps, setApps] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState<string | null>(null);
  const [team, setTeam] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preset = typeof step === "object" ? step : null;
  const where = splitList(sites).length + splitList(apps).length > 0;
  const ok = preset ? username && password : title.trim() && username && password && where;

  // ?dialog=login&preset=<id> opens straight on step 2 (for links and screenshots)
  useEffect(() => {
    const id = initialPreset ?? param("preset");
    if (open && id && step === "pick") api.loginCatalog().then((r) => {
      const p = r.services.find((x) => x.id === id);
      if (p) setStep(p);
    }, () => {});
  }, [open, initialPreset]);

  const reset = () => {
    setStep("pick");
    setTitle("");
    setSites("");
    setApps("");
    setUsername("");
    setPassword("");
    setTotp(null);
    setTeam(false);
    setError("");
  };

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const creds = { username, password, ...(totp ? { totp } : {}), ...(team ? { team: true } : {}) };
      const r = preset ? await api.saveLogin({ service: preset.id, ...creds }) : await api.saveLogin({ title: title.trim(), sites: splitList(sites), apps: splitList(apps), ...creds });
      if (r.error) setError(r.error);
      else {
        reset();
        onSaved(r.name);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const back = (
    <button
      type="button"
      onClick={() => {
        setStep("pick");
        setError("");
      }}
      className="-mt-2 inline-flex w-fit cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-sans text-sm text-foreground-secondary hover:text-foreground-primary max-md:-my-2.5 max-md:min-h-10"
    >
      <ArrowLeft aria-hidden className="size-3.5" />
      다른 서비스 고르기
    </button>
  );

  const footer = (
    <>
      {me.isOwner && <TeamSwitch id="login-team" team={team} onTeam={setTeam} />}
      {error && <Text color="alert">{error}</Text>}
      <DialogActions className="mt-1">
        <Button variant="secondary" onClick={() => onOpenChange(false)}>
          취소
        </Button>
        <Button type="submit" loading={busy} disabled={!ok}>
          저장
        </Button>
      </DialogActions>
    </>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent
        title={step === "pick" ? "로그인 추가" : preset ? `${preset.name} 로그인` : "직접 입력"}
        description={step === "pick" ? "어떤 서비스의 로그인인가요?" : "값은 대화나 AI를 거치지 않고 바로 Vault로 가요. 다시 꺼내 볼 수 없어요."}
        size={step === "pick" ? "large" : "medium"}
      >
        {step === "pick" ? (
          <ServicePicker onPick={setStep} onCustom={() => setStep("custom")} />
        ) : (
          <form
            className="flex flex-col gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            {back}
            {preset ? (
              <>
                <div className="flex items-center gap-4 rounded-2xl bg-foreground-3 p-4">
                  <ServiceIcon name={preset.name} sites={preset.sites} apps={preset.apps} size="large" />
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Text size="regular" weight="bold">
                      {preset.name}
                    </Text>
                    <span className="flex flex-wrap gap-1">
                      {preset.sites.map((h) => (
                        <SiteChip key={h}>{h}</SiteChip>
                      ))}
                      {preset.apps.map((a) => (
                        <AppChip key={a}>{a}</AppChip>
                      ))}
                    </span>
                    <Text size="micro" color="muted">
                      사이트·앱은 자동으로 채워져요.
                    </Text>
                  </div>
                </div>
                {preset.note && (
                  <Text size="small" color="secondary" className="-mt-2 flex items-start gap-1.5">
                    <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                    {preset.note}
                  </Text>
                )}
                <LoginFields idPrefix="login" autoFocus idHint={preset.idHint} username={username} password={password} totp={totp} onUsername={setUsername} onPassword={setPassword} onTotp={setTotp} />
              </>
            ) : (
              <>
                <div>
                  <Label htmlFor="login-title">이름</Label>
                  <Input id="login-title" autoFocus placeholder="바나프레소" value={title} onChange={(e) => setTitle(e.target.value)} />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="login-sites">
                      <span className="inline-flex items-center gap-1">
                        <Globe aria-hidden className="size-3.5" />
                        사이트
                      </span>
                    </Label>
                    <Textarea id="login-sites" rows={2} className="font-mono text-[13px]" placeholder={"www.hometax.go.kr\n*.hometax.go.kr"} value={sites} onChange={(e) => setSites(e.target.value)} />
                  </div>
                  <div>
                    <Label htmlFor="login-apps">
                      <span className="inline-flex items-center gap-1">
                        <Smartphone aria-hidden className="size-3.5" />앱
                      </span>
                    </Label>
                    <Textarea id="login-apps" rows={2} className="font-mono text-[13px]" placeholder="com.example.app" value={apps} onChange={(e) => setApps(e.target.value)} />
                  </div>
                </div>
                <Text size="micro" color="muted" className="-mt-3">
                  쉼표나 줄바꿈으로 여러 개. 사이트나 앱 중 하나는 있어야 해요. 앱 패키지 이름은 에이전트가 폰 화면에서 알려줘요.
                </Text>
                <LoginFields idPrefix="login" username={username} password={password} totp={totp} onUsername={setUsername} onPassword={setPassword} onTotp={setTotp} />
              </>
            )}
            {footer}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The chat card: the agent asks for a login it doesn't have yet; the form posts straight to the Vault. */
export function LoginRequestForm({ title, sites, apps, service }: { title: string; sites: string[]; apps: string[]; service?: string }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async () => {
    setBusy(true);
    try {
      const creds = { username, password, ...(totp ? { totp } : {}) };
      const r = service ? await api.saveLogin({ service, ...creds }) : await api.saveLogin({ title, sites, apps, ...creds });
      setState(r.error ? { ok: false, text: r.error } : { ok: true, text: "저장됨 · 에이전트가 이어서 로그인해요" });
      if (!r.error) {
        setUsername("");
        setPassword("");
        setTotp(null);
      }
    } catch (err) {
      setState({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  if (state?.ok)
    return (
      <Text color="accent" className="flex items-center gap-1.5">
        <CircleCheck aria-hidden className="size-4" />
        {state.text}
      </Text>
    );
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {!service && (
        <span className="flex flex-wrap gap-1">
          {sites.map((s) => (
            <SiteChip key={s}>{s}</SiteChip>
          ))}
          {apps.map((a) => (
            <AppChip key={a}>{a}</AppChip>
          ))}
        </span>
      )}
      <LoginFields idPrefix={`card-${title}`} username={username} password={password} totp={totp} onUsername={setUsername} onPassword={setPassword} onTotp={setTotp} />
      <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <Text size="micro" color={state && !state.ok ? "alert" : "muted"}>
          {state && !state.ok ? state.text : "이 값은 대화나 AI에 남지 않고 바로 Vault로 가요."}
        </Text>
        <Button type="submit" size="small" loading={busy} disabled={!username || !password}>
          저장
        </Button>
      </div>
    </form>
  );
}
