import { useEffect, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, CreditCard, Download, Ellipsis, PencilLine, Receipt, Smartphone, Trash2 } from "lucide-react";
import type { Expense, ExpenseSettings, WorkHours } from "../../../src/board/types.ts";
import { api } from "../api";
import { Badge, Callout, CopyLine, Dot, ExternalLink, Label, List, PageHeader } from "../components/bits";
import { SlackNameWarning } from "../components/ServiceRow";
import { Page } from "../components/Shell";
import { useBoard, useLoad } from "../lib";
import { Button, buttonClasses } from "../ui/Button";
import { Card } from "../ui/Card";
import { Dialog, DialogActions, DialogClose, DialogContent } from "../ui/Dialog";
import { Input } from "../ui/Field";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/Menu";
import { Switch } from "../ui/Switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/Tabs";
import { Heading, Text } from "../ui/Text";
import { cn } from "../ui/cn";

/** Corporate-card spending: card-approval texts forwarded from each Galaxy phone, collected per month and posted to Slack. */

const CATEGORIES = ["식대", "교통", "회의", "소모품", "기타"] as const;
const won = (n: number) => `${n < 0 ? "−" : ""}${Math.abs(n).toLocaleString("ko-KR")}원`;
const kst = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000);
const thisMonth = () => kst(new Date().toISOString()).toISOString().slice(0, 7);
const shiftMonth = (m: string, d: number) => {
  const [y, mo] = m.split("-").map(Number);
  const t = new Date(Date.UTC(y, mo - 1 + d, 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
};
const monthLabel = (m: string) => `${m.slice(0, 4)}년 ${Number(m.slice(5, 7))}월`;
const dayKey = (iso: string) => kst(iso).toISOString().slice(0, 10);
const dayLabel = (key: string) => {
  const d = new Date(`${key}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${"일월화수목금토"[d.getUTCDay()]})`;
};
const hhmm = (iso: string) => kst(iso).toISOString().slice(11, 16);

export function ExpensesScreen() {
  const { me } = useBoard();
  const [month, setMonth] = useState(thisMonth);
  const { data, reload } = useLoad(() => api.expenses(month), 15_000);
  const settings = useLoad(() => api.expenseSettings());
  const [editing, setEditing] = useState<Expense | null>(null);
  const [error, setError] = useState("");
  const list = data?.month === month ? data.expenses : [];
  const days = [...new Set(list.map((e) => dayKey(e.at)))].sort().reverse();

  useEffect(() => {
    void reload();
  }, [month, reload]);
  const changeMonth = (d: number) => setMonth(shiftMonth(month, d));

  // 영수증 사진 올리기 (expenseId 가 있으면 그 건에 붙임)
  const [notice, setNotice] = useState("");
  const [uploading, setUploading] = useState(false);
  const pickReceipt = (expenseId?: string) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      setError("");
      setNotice("");
      setUploading(true);
      try {
        const b64 = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result).replace(/^data:[^,]+,/, ""));
          r.onerror = () => reject(new Error("사진을 읽지 못했어요"));
          r.readAsDataURL(file);
        });
        const r = await api.uploadReceipt({ image: b64, mime: file.type || "image/jpeg", ...(expenseId ? { expenseId } : {}) });
        if (r.error) setError(r.error);
        else setNotice(r.matched ? "카드 결제 건에 영수증을 붙였어요." : "카드 승인 문자가 없어서 영수증으로 새 건을 기록했어요 (슬랙에도 올라가요).");
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setUploading(false);
        void reload();
      }
    };
    input.click();
  };

  const remove = async (e: Expense) => {
    setError("");
    const r = await api.deleteExpense(e.id).catch((err: Error) => ({ error: err.message }));
    if (r.error) setError(r.error);
    void reload();
  };

  return (
    <Page>
      <PageHeader
        title="법카 지출"
        description={me.isOwner ? "법인카드로 결제하면 승인 문자가 여기로 모이고 슬랙 채널에도 올라가요." : "내 법인카드 결제가 여기로 모이고 슬랙 채널에도 올라가요."}
        actions={
          <div className="flex gap-2">
          <Button variant="secondary" icon={<Receipt aria-hidden className="size-4" />} loading={uploading} onClick={() => pickReceipt()}>
            영수증 올리기
          </Button>
          <a href={api.expensesCsvUrl(month)} download={`법카지출-${month}.csv`} className={buttonClasses({ variant: "secondary", hasIcon: true })}>
            <Download aria-hidden className="size-4" />
            엑셀로 받기
          </a>
          </div>
        }
      />

      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1">
            <Button variant="transparent" size="small" round aria-label="이전 달" onClick={() => changeMonth(-1)}>
              <ChevronLeft aria-hidden className="size-4" />
            </Button>
            <Text weight="bold" className="min-w-[104px] text-center" tabNums>
              {monthLabel(month)}
            </Text>
            <Button variant="transparent" size="small" round aria-label="다음 달" disabled={month >= thisMonth()} onClick={() => changeMonth(1)}>
              <ChevronRight aria-hidden className="size-4" />
            </Button>
          </div>
          <Text size="micro" color="secondary" className="pl-2">
            {me.isOwner ? "이번 달 팀 전체" : "이번 달 내 결제"} · {list.filter((e) => e.kind === "approve").length}건
          </Text>
        </div>
        <Heading level="h2" size="large" className="tabular-nums">
          {data?.month === month ? won(data.total) : "—"}
        </Heading>
      </div>

      {me.isOwner && data && data.byPerson.length > 0 && (
        <div className="-mx-4 mb-8 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fill,minmax(180px,1fr))] sm:gap-3 sm:overflow-visible sm:px-0">
          {data.byPerson.map((p) => (
            <Card key={p.owner} className="flex flex-[1_0_104px] flex-col gap-0.5 px-3.5 py-3 sm:gap-1 sm:px-4 sm:py-3.5">
              <Text color="secondary" truncate>
                {p.ownerName}
              </Text>
              <Text size="large" weight="bold" tabNums className="whitespace-nowrap max-sm:text-base">
                {won(p.total)}
              </Text>
              <Text size="micro" color="muted">
                {p.count}건
              </Text>
            </Card>
          ))}
        </div>
      )}

      {error && (
        <Text color="alert" className="mb-3">
          {error}
        </Text>
      )}
      {notice && (
        <Text color="accent" className="mb-3">
          {notice}
        </Text>
      )}

      {data && list.length === 0 && (
        <div className="mb-8 rounded-2xl border border-dashed border-foreground-15 px-6 py-10 text-center">
          <Text color="secondary">아직 받은 결제가 없어요. 아래 '폰 설정'을 한 번 해 두면 결제할 때마다 여기와 슬랙에 쌓여요.</Text>
        </div>
      )}

      <div className="mb-10 flex flex-col gap-6">
        {days.map((day) => (
          <section key={day} className="flex flex-col gap-2">
            <Text weight="bold" className="px-1">
              {dayLabel(day)}
            </Text>
            <List>
              {list
                .filter((e) => dayKey(e.at) === day)
                .map((e) => (
                  <ExpenseRow key={e.id} e={e} showOwner={me.isOwner} canEdit={e.owner === me.userId} onEdit={() => setEditing(e)} onDelete={() => void remove(e)} onReceipt={() => pickReceipt(e.id)} />
                ))}
            </List>
          </section>
        ))}
      </div>

      <div className="flex flex-col gap-4">
        {settings.data && <WorkHoursCard w={settings.data.workHours} canEdit={me.isOwner} onChanged={() => void settings.reload()} />}
        {me.isOwner && settings.data && <SlackCard s={settings.data} onChanged={() => void settings.reload()} />}
        {settings.data && <GalaxyCard s={settings.data} isOwner={me.isOwner} />}
      </div>

      {editing && <MemoDialog e={editing} onClose={() => setEditing(null)} onSaved={() => void reload()} />}
    </Page>
  );
}

function ExpenseRow({ e, showOwner, canEdit, onEdit, onDelete, onReceipt }: { e: Expense; showOwner: boolean; canEdit: boolean; onEdit: () => void; onDelete: () => void; onReceipt?: () => void }) {
  const cancel = e.kind === "cancel";
  const tags = (
    <>
      {cancel && (
        <Badge tone="alert" className="h-5 px-2">
          취소
        </Badge>
      )}
      {e.installment && e.installment !== "일시불" && <Badge className="h-5 px-2">{e.installment}</Badge>}
      {e.category && (
        <Badge tone="accent" className="h-5 px-2">
          {e.category}
        </Badge>
      )}
      {e.receiptId && (
        <a href={`./api/files/${e.receiptId}`} target="_blank" rel="noreferrer" aria-label="영수증 보기" className="inline-flex shrink-0 items-center gap-1 text-xs text-foreground-secondary hover:text-foreground-primary">
          <Receipt aria-hidden className="size-3.5" />
          영수증
        </a>
      )}
    </>
  );
  return (
    <div className="grid grid-cols-[40px_minmax(0,1fr)_auto_40px] items-center gap-x-2.5 px-4 py-3 md:grid-cols-[52px_minmax(0,1fr)_auto_36px] md:gap-4 md:px-5">
      <Text color="secondary" tabNums>
        {hhmm(e.at)}
      </Text>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <Text weight="bold" truncate>
            {e.merchant}
          </Text>
          <span className="contents max-md:hidden">{tags}</span>
        </div>
        {/* phones: tags go to the second line so the merchant name gets the whole first line */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
          <span className="contents md:hidden">{tags}</span>
          <Text size="micro" color="secondary" className="max-w-full truncate">
            {[showOwner ? e.ownerName : null, `${e.card}${e.last4 ? ` ${e.last4}` : ""}`, e.memo].filter(Boolean).join(" · ")}
            {!e.posted && " · 슬랙에 아직 안 올라감"}
          </Text>
        </div>
      </div>
      <Text weight="bold" tabNums className={cn("text-right whitespace-nowrap", cancel && "text-alert-foreground")}>
        {won(cancel ? -e.amount : e.amount)}
      </Text>
      {canEdit ? (
        <Menu>
          <MenuTrigger asChild>
            <Button variant="transparent" size="small" round aria-label="결제 설정">
              <Ellipsis aria-hidden className="size-4" />
            </Button>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuItem title="메모·용도" description="정산할 때 보일 내용" icon={<PencilLine className="size-4" />} onSelect={onEdit} />
            {onReceipt && <MenuItem title={e.receiptId ? "영수증 바꾸기" : "영수증 붙이기"} description="사진을 고르면 이 건에 붙어요" icon={<Receipt className="size-4" />} onSelect={onReceipt} />}
            <MenuItem title="삭제" description="잘못 잡힌 건만" icon={<Trash2 className="size-4" />} onSelect={onDelete} />
          </MenuContent>
        </Menu>
      ) : (
        <span />
      )}
    </div>
  );
}

function MemoDialog({ e, onClose, onSaved }: { e: Expense; onClose: () => void; onSaved: () => void }) {
  const [memo, setMemo] = useState(e.memo ?? "");
  const [category, setCategory] = useState(e.category ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api.updateExpense(e.id, { memo: memo.trim(), category });
      if (r.error) return setError(r.error);
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="메모·용도" description={`${e.merchant} · ${won(e.amount)}`}>
        <div className="flex flex-col gap-4">
          <div>
            <Label>용도</Label>
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((c) => (
                <Button key={c} variant="toggle" size="small" active={category === c} onClick={() => setCategory(category === c ? "" : c)}>
                  {c}
                </Button>
              ))}
            </div>
          </div>
          <div>
            <Label htmlFor="exp-memo">메모</Label>
            <Input id="exp-memo" value={memo} maxLength={80} placeholder="예: 거래처 미팅 커피" onChange={(ev) => setMemo(ev.target.value)} />
          </div>
          {error && <Text color="alert">{error}</Text>}
        </div>
        <DialogActions>
          <DialogClose asChild>
            <Button variant="secondary">취소</Button>
          </DialogClose>
          <Button loading={busy} onClick={() => void save()}>
            저장
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}

const DAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"];
const daysLabel = (days: number[]) =>
  days.join() === "1,2,3,4,5" ? "평일(월~금)" : days.join() === "0,1,2,3,4,5,6" ? "매일" : days.map((d) => DAY_NAMES[d]).join("·");

/** 근무시간에 결제한 것만 기록 (그 밖의 결제는 저장하지 않음) */
function WorkHoursCard({ w, canEdit, onChanged }: { w: WorkHours; canEdit: boolean; onChanged: () => void }) {
  const [draft, setDraft] = useState<WorkHours>(w);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "alert" | "accent"; text: string } | null>(null);
  useEffect(() => setDraft(w), [w.enabled, w.start, w.end, w.days.join()]);
  const dirty = draft.start !== w.start || draft.end !== w.end || draft.days.join() !== w.days.join();
  const save = async (next: WorkHours) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.saveExpenseSettings({ workHours: next });
      if (r.error) setMsg({ tone: "alert", text: r.error });
      else setMsg({ tone: "accent", text: "저장했어요." });
      onChanged();
    } catch (err) {
      setMsg({ tone: "alert", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const toggleDay = (d: number) =>
    setDraft((x) => ({ ...x, days: x.days.includes(d) ? x.days.filter((y) => y !== d) : [...x.days, d].sort() }));
  return (
    <Card className="flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3 sm:items-center">
        <div className="flex min-w-0 flex-col gap-0.5">
          <Text weight="bold">근무시간 결제만 기록</Text>
          <Text color="secondary">
            {w.enabled
              ? `${daysLabel(w.days)} ${w.start}~${w.end} 에 결제한 것만 여기에 모여요. 그 밖의 결제는 저장하지 않아요.`
              : "지금은 시간과 상관없이 모든 승인 문자를 기록해요."}
          </Text>
        </div>
        {canEdit ? (
          <Switch checked={w.enabled} disabled={busy} onCheckedChange={(v) => void save({ ...w, enabled: v })} aria-label="근무시간 결제만 기록" />
        ) : (
          w.enabled && <Badge tone="accent">켜짐</Badge>
        )}
      </div>
      {canEdit && w.enabled && (
        <div className="flex flex-col gap-3 rounded-2xl bg-foreground-3 px-4 py-3">
          <div className="flex flex-wrap gap-1 sm:gap-1.5" role="group" aria-label="요일">
            {DAY_NAMES.map((n, d) => (
              <button
                key={d}
                type="button"
                aria-pressed={draft.days.includes(d)}
                onClick={() => toggleDay(d)}
                className={cn(
                  "grid size-9 cursor-pointer place-items-center rounded-full border text-sm sm:size-10",
                  draft.days.includes(d) ? "border-transparent bg-foreground-primary text-background-primary" : "border-foreground-10 bg-background-primary text-foreground-secondary",
                )}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input type="time" aria-label="시작 시간" value={draft.start} onChange={(e) => setDraft((x) => ({ ...x, start: e.target.value }))} className="w-[8.5rem]" />
            <Text color="secondary">부터</Text>
            <Input type="time" aria-label="끝 시간" value={draft.end} onChange={(e) => setDraft((x) => ({ ...x, end: e.target.value }))} className="w-[8.5rem]" />
            <Text color="secondary">전까지</Text>
          </div>
          {dirty && (
            <div className="flex flex-wrap gap-2">
              <Button size="small" loading={busy} onClick={() => void save(draft)}>
                저장
              </Button>
              <Button variant="transparent" size="small" onClick={() => setDraft(w)}>
                되돌리기
              </Button>
            </div>
          )}
          <Text size="micro" color="secondary">
            근무시간에 결제한 건을 저녁에 취소한 문자는 합계가 맞도록 받아요. 공휴일은 따로 빼지 않아요.
          </Text>
        </div>
      )}
      {msg && <Text size="micro" color={msg.tone === "alert" ? "alert" : "accent"}>{msg.text}</Text>}
    </Card>
  );
}

function SlackCard({ s, onChanged }: { s: ExpenseSettings; onChanged: () => void }) {
  const [hook, setHook] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "alert" | "accent"; text: string } | null>(null);
  const save = async (body: { slackWebhook?: string; dailySummary?: boolean }) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.saveExpenseSettings(body);
      if (r.error) setMsg({ tone: "alert", text: r.error });
      else if (body.slackWebhook) setHook("");
      onChanged();
    } catch (err) {
      setMsg({ tone: "alert", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setBusy(true);
    setMsg(null);
    const r = await api.testExpenseSlack().catch((err: Error) => ({ error: err.message, ok: false }));
    setMsg(r.error ? { tone: "alert", text: r.error } : { tone: "accent", text: "슬랙 채널에 시험 메시지를 보냈어요." });
    setBusy(false);
  };
  return (
    <Card className="flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3 sm:items-center">
        <div className="flex flex-col gap-0.5">
          <Text weight="bold">슬랙으로 보내기</Text>
          <Text color="secondary">결제가 들어올 때마다 정해 둔 슬랙 채널에 한 줄씩 올려요.</Text>
        </div>
        {s.slackConnected && (
          <Badge tone="accent">
            <Dot tone="accent" />
            연결됨
          </Badge>
        )}
      </div>
      {s.slackConnected ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-foreground-3 px-4 py-3">
            <div className="flex flex-col">
              <Text>매일 저녁 9시 합계 보내기</Text>
              <Text size="micro" color="secondary">
                사람별 오늘 합계와 이번 달 누계를 한 번에 올려요.
              </Text>
            </div>
            <Switch checked={s.dailySummary} disabled={busy} onCheckedChange={(v) => void save({ dailySummary: v })} aria-label="매일 저녁 9시 합계 보내기" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="small" loading={busy} onClick={() => void test()}>
              시험 메시지 보내기
            </Button>
            <Button variant="transparent" size="small" onClick={() => setHook(" ")}>
              웹훅 주소 바꾸기
            </Button>
          </div>
        </div>
      ) : (
        <ol className="m-0 flex flex-col gap-1.5 pl-5 text-sm text-foreground-primary">
          <li>
            <ExternalLink href="https://api.slack.com/apps">api.slack.com/apps</ExternalLink> → Create New App → From scratch
            <SlackNameWarning />
          </li>
          <li>Incoming Webhooks 켜기</li>
          <li>Add New Webhook → 보낼 채널 선택</li>
          <li>주소 복사해서 아래에 붙여넣기</li>
        </ol>
      )}
      {(!s.slackConnected || hook) && (
        <form
          className="flex gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            void save({ slackWebhook: hook.trim() });
          }}
        >
          <Input type="password" autoComplete="off" value={hook.trim() ? hook : ""} placeholder="웹훅 주소 (https://hooks.slack.com/…)" onChange={(ev) => setHook(ev.target.value)} />
          <Button type="submit" loading={busy} disabled={!hook.trim()}>
            저장
          </Button>
        </form>
      )}
      {msg && <Text color={msg.tone}>{msg.text}</Text>}
      <Text size="micro" color="muted">
        웹훅 주소는 Vault 에 넣고 다시 보여주지 않아요.
      </Text>
    </Card>
  );
}

function GalaxyCard({ s, isOwner }: { s: ExpenseSettings; isOwner: boolean }) {
  return (
    <Card className="flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex items-center gap-2.5">
        <Smartphone aria-hidden className="size-4 text-foreground-secondary" />
        <Text weight="bold">폰 설정 (각자 한 번)</Text>
      </div>

      <Step n={1} title="카드 승인 문자 받기">
        <Text color="secondary">카드사 앱이나 고객센터에서 법인카드 '승인 문자(SMS) 알림'을 켜요. 이미 받고 있으면 건너뛰어요.</Text>
      </Step>

      <Step n={2} title="승인 문자를 에이전트로 넘기기">
        {!s.reachable || !s.forwardUrl ? (
          <Text color="secondary">
            {isOwner ? "먼저 홈 → 보드 열기에서 고정 주소를 만들어 주세요. 폰이 이 주소에 닿아야 문자를 넘길 수 있어요. 임시 주소로 열어도 되지만, 에이전트를 다시 켜면 주소가 바뀌어 단축어를 다시 받아야 해요." : "운영자가 바깥 열기를 켜야 해요. 운영자에게 '보드 바깥 열기'를 켜 달라고 해 주세요."}
          </Text>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Text size="micro" color="secondary">
                내 전용 주소
              </Text>
              <CopyLine text={s.forwardUrl} wrap />
            </div>
            <Tabs defaultValue="app">
              <TabsList className="mb-3 flex-wrap">
                <TabsTrigger value="app">갤럭시 (추천)</TabsTrigger>
                <TabsTrigger value="iphone">아이폰</TabsTrigger>
                <TabsTrigger value="macro">갤럭시 다른 방법</TabsTrigger>
              </TabsList>
              <TabsContent value="app">
                <ol className="m-0 flex flex-col gap-1.5 pl-5 text-sm text-foreground-primary">
                  <li>
                    <ExternalLink href="https://play.google.com/store/apps/details?id=com.frzinapps.smsforward">SMS 자동전달 - 문자, 메신저•은행•카드 알림 전달</ExternalLink> 앱 설치
                  </li>
                  <li>필터 추가 → 대상: 웹훅 URL 에 위 주소</li>
                  <li>키워드: '승인' (카드 승인 문자) — 인증문자도 같이 받으려면 '인증' 필터를 하나 더</li>
                  <li>앱 알림도 받으려면 같은 앱에서 알림 전달을 켜고 카드사 앱·삼성 월렛을 고르기</li>
                  <li>문자·알림 접근 권한, 배터리 최적화 예외 허용</li>
                </ol>
                <Text size="micro" color="secondary" className="mt-2">
                  본문 형식은 기본값 그대로 두면 돼요.
                </Text>
              </TabsContent>
              <TabsContent value="iphone">
                <ol className="m-0 flex flex-col gap-1.5 pl-5 text-sm text-foreground-primary">
                  <li>단축어 앱 → 자동화 → + → 메시지</li>
                  <li>'메시지 내용에 다음이 포함됨: 승인' 선택, '즉시 실행' 켜기</li>
                  <li>동작: 'URL의 콘텐츠 가져오기' — URL 에 위 주소, 방법 POST, 요청 본문 JSON, 키 text = 단축어 입력(메시지)</li>
                  <li>저장 (인증문자도 받으려면 '인증' 포함 자동화를 하나 더)</li>
                </ol>
                <Text size="micro" color="secondary" className="mt-2">
                  아이폰은 다른 앱의 알림을 넘길 수 없어요. 그래서 카드사 '승인 문자(SMS)'를 꼭 켜 주세요.
                </Text>
              </TabsContent>
              <TabsContent value="macro">
                <Text color="secondary" className="mb-2">
                  자동화 앱을 이미 쓰고 있다면 <ExternalLink href="https://play.google.com/store/apps/details?id=com.arlosoft.macrodroid">MacroDroid</ExternalLink> 로도 돼요.
                </Text>
                <ol className="m-0 flex flex-col gap-1.5 pl-5 text-sm text-foreground-primary">
                  <li>트리거: 알림 수신 (또는 SMS 수신) → 카드사 앱·삼성 월렛 선택</li>
                  <li>동작: HTTP 요청 · POST · URL 에 위 주소 · 본문에 알림 제목과 내용</li>
                  <li>알림 접근 권한, 배터리 최적화 예외 허용</li>
                </ol>
              </TabsContent>
            </Tabs>
          </div>
        )}
      </Step>

      <Step n={3} title="결제해 보기">
        <Text color="secondary">결제 한 번 해 보면 몇 초 안에 이 화면과 슬랙에 떠요.</Text>
      </Step>

      <Callout icon={<CreditCard aria-hidden />}>
        <Text size="micro" color="secondary">
          인증문자 자동 전달과 같은 주소예요. 인증번호 문자는 인증번호로, 카드 승인 문자는 지출로 알아서 나눠요. 문자 원문은 저장하지 않아요.
        </Text>
      </Callout>
    </Card>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[24px_minmax(0,1fr)] gap-3">
      <span className="grid size-6 place-items-center rounded-full bg-foreground-5 text-xs font-medium text-foreground-secondary">{n}</span>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Text weight="bold">{title}</Text>
        {children}
      </div>
    </div>
  );
}
