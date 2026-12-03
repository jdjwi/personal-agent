import { useState } from "react";
import type { BudgetUpdate, UsageDay, UsageView } from "../../../src/board/types.ts";
import { api } from "../api";
import { Label, PageHeader } from "../components/bits";
import { Page } from "../components/Shell";
import { param, useBoard, useLoad, usd } from "../lib";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Dialog, DialogActions, DialogContent } from "../ui/Dialog";
import { Input } from "../ui/Field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/Tabs";
import { Heading, Text } from "../ui/Text";
import { cn } from "../ui/cn";

/**
 * Bars are a deeper step of Flana mint. The theme's #69c9c6 fails the chart checks on white (contrast 1.9:1, reads
 * pale); #0aa39c passes lightness band, chroma floor and 3:1 contrast (dataviz validate_palette.js, light surface).
 */
const BAR = "#0aa39c";

/** Usage: a big month figure over a 30-day daily bar chart, budget meter and small figures on the right. */
export function UsageScreen() {
  const { me } = useBoard();
  const { data, reload } = useLoad(() => api.usage());
  if (!data) return null;
  const team = me.isOwner ? data.team : undefined;

  return (
    <Page width="default">
      <PageHeader title="사용량" description={team ? "에이전트가 Claude를 부를 때 쓴 비용이에요. 한도에 닿으면 다음 날(달)까지 쉬어요." : "내가 에이전트를 부를 때 쓴 비용이에요."} />
      {team ? (
        <Tabs defaultValue="team">
          <TabsList className="-m-1 mb-[18px] w-[calc(100%+8px)] p-1">
            <TabsTrigger value="team">팀 전체</TabsTrigger>
            <TabsTrigger value="me">내 사용량</TabsTrigger>
          </TabsList>
          <TabsContent value="team">
            <TeamUsage team={team} onChanged={reload} />
          </TabsContent>
          <TabsContent value="me">
            <MyUsage me={data.me} />
          </TabsContent>
        </Tabs>
      ) : (
        <MyUsage me={data.me} />
      )}
    </Page>
  );
}

function MyUsage({ me }: { me: UsageView["me"] }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[minmax(0,1fr)_240px]">
      <SpendChart title="이번 달 내 비용" month={me.monthUsd} days={me.days} />
      <div className="grid grid-cols-2 gap-3 md:flex md:flex-col">
        <Figure label="오늘" value={usd(me.todayUsd)} sub={`${me.todayCalls}번 불렀어요`} />
        <Figure label="이번 달 호출" value={`${me.monthCalls.toLocaleString()}번`} sub={me.monthCalls ? `한 번에 평균 ${usd(me.monthUsd / me.monthCalls)}` : undefined} />
      </div>
    </div>
  );
}

function TeamUsage({ team, onChanged }: { team: NonNullable<UsageView["team"]>; onChanged: () => Promise<void> }) {
  const b = team.budget;
  const [editing, setEditing] = useState(param("dialog") === "budget");
  return (
    <div className="flex flex-col gap-8">
      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[minmax(0,1fr)_240px]">
        <SpendChart title="이번 달 팀 비용" month={team.monthUsd} days={team.days} />
        <div className="flex flex-col gap-3">
          <Card className="flex flex-col gap-4 p-4">
            <div className="flex items-center justify-between">
              <Text weight="bold">한도</Text>
              <Button variant="ghost" size="small" onClick={() => setEditing(true)}>
                한도 바꾸기
              </Button>
            </div>
            <Meter label="오늘" value={team.todayUsd} max={b.dailyUsd} />
            <Meter label="이번 달" value={team.monthUsd} max={b.monthlyUsd} />
            <Text size="micro" color="secondary">
              하루 {b.dailyCalls}번, 한 사람이 1시간에 {b.userHourlyCalls}번까지 불러요.
            </Text>
          </Card>
          <BudgetDialog
            key={editing ? "open" : "closed"}
            open={editing}
            onOpenChange={setEditing}
            budget={b}
            onSaved={async () => {
              setEditing(false);
              await onChanged();
            }}
          />
          <Figure label="이번 달 호출" value={`${team.monthCalls.toLocaleString()}번`} sub={`오늘 ${team.todayCalls}번`} />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-8 md:grid-cols-2 md:gap-4">
        <Breakdown title="사람별" rows={team.byPerson} total={team.monthUsd} />
        <Breakdown title="장소별" rows={team.byPlace} total={team.monthUsd} />
      </div>
    </div>
  );
}

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="flex flex-col gap-1 p-4">
      <Text color="secondary">{label}</Text>
      <span className="text-2xl font-medium text-foreground-primary tabular-nums">{value}</span>
      {sub && (
        <Text size="micro" color="secondary">
          {sub}
        </Text>
      )}
    </Card>
  );
}

/** Meter: the fill carries severity (mint → warning from 80% → alert at the limit) on a lighter mint track. */
function Meter({ label, value, max }: { label: string; value: number; max: number }) {
  const ratio = max > 0 ? value / max : 0;
  const tone = ratio >= 1 ? "bg-alert" : ratio >= 0.8 ? "bg-warning" : "bg-background-accent";
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <Text color="secondary">{label}</Text>
        <Text tabNums>
          {usd(value)} <span className="text-foreground-muted">/ {usd(max)}</span>
        </Text>
      </div>
      <div role="meter" aria-label={`${label} 한도`} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-2 overflow-hidden rounded-full bg-background-accent-soft">
        <div className={cn("h-full rounded-full", tone)} style={{ width: `${Math.min(100, ratio * 100)}%` }} />
      </div>
      {ratio >= 0.8 && (
        <Text size="micro" color="secondary">
          {ratio >= 1 ? "한도에 닿아서 쉬는 중이에요" : "한도에 가까워요"}
        </Text>
      )}
    </div>
  );
}

function Breakdown({ title, rows, total }: { title: string; rows: { name: string; monthUsd: number; monthCalls: number }[]; total: number }) {
  return (
    <section className="flex flex-col gap-2.5">
      <Text color="secondary" weight="bold" className="px-1">
        {title}
      </Text>
      <div className="overflow-hidden rounded-2xl border border-foreground-10">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-foreground-2 text-left text-xs text-foreground-secondary">
              <th className="px-4 py-2.5 font-normal">이름</th>
              <th className="px-4 py-2.5 text-right font-normal">호출</th>
              <th className="px-4 py-2.5 text-right font-normal">이번 달</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} className="border-t border-foreground-6">
                <td className="px-4 py-2.5">
                  <span className="flex flex-col gap-1.5">
                    {r.name}
                    {/* share of the month, a thin bar under the name */}
                    <span aria-hidden className="block h-1 w-full max-w-[140px] overflow-hidden rounded-full bg-foreground-5">
                      <span className="block h-full rounded-full" style={{ width: `${total ? (r.monthUsd / total) * 100 : 0}%`, background: BAR }} />
                    </span>
                  </span>
                </td>
                <td className="px-4 py-2.5 text-right text-foreground-secondary tabular-nums">{r.monthCalls.toLocaleString()}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{usd(r.monthUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ───────── 30-day bar chart (plain SVG) ─────────

/**
 * The chart is drawn at two widths and CSS shows one: 600 wide from md up, 320 wide on phones, so the axis text stays
 * near 11px instead of shrinking to ~6px when a 600-wide drawing is scaled into a 320px card.
 */
const SIZES = {
  wide: { W: 600, H: 200 },
  narrow: { W: 320, H: 180 },
} as const;
const PAD = { top: 12, right: 8, bottom: 26, left: 44 };

function niceMax(v: number): number {
  if (v <= 0) return 0.1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function SpendChart({ title, month, days }: { title: string; month: number; days: UsageDay[] }) {
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="flex flex-col gap-1">
          <Text color="secondary">{title}</Text>
          <Heading level="h2" size="large" className="tabular-nums">
            {usd(month)}
          </Heading>
        </div>
        <Text size="micro" color="secondary" className="pb-1">
          최근 30일 · 하루 비용
        </Text>
      </div>
      <div className="md:hidden">
        <Bars title={title} days={days} size="narrow" />
      </div>
      <div className="max-md:hidden">
        <Bars title={title} days={days} size="wide" />
      </div>
      {/* the same numbers as a table, for screen readers */}
      <table className="sr-only">
        <caption>{title} 날짜별</caption>
        <thead>
          <tr>
            <th>날짜</th>
            <th>비용</th>
            <th>호출</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.date}>
              <td>{d.date}</td>
              <td>{usd(d.usd)}</td>
              <td>{d.calls}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Bars({ title, days, size }: { title: string; days: UsageDay[]; size: keyof typeof SIZES }) {
  const { W, H } = SIZES[size];
  const [hover, setHover] = useState<number | null>(null);
  const top = niceMax(Math.max(...days.map((d) => d.usd)));
  const ticks = [0, top / 2, top];
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const slot = iw / days.length;
  const bw = Math.min(14, slot - 2); // thin bars; the 2px+ gap is surface between them
  const y = (v: number) => PAD.top + ih - (v / top) * ih;
  const h = hover === null ? null : days[hover];

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`${title}, 최근 30일 하루 비용 막대 그래프`} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--color-foreground-8)" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--color-foreground-secondary)">
              {usd(t)}
            </text>
          </g>
        ))}
        {days.map((d, i) => {
          const x = PAD.left + i * slot + (slot - bw) / 2;
          const bh = Math.max(0, y(0) - y(d.usd));
          const r = Math.min(4, bw / 2, bh);
          const yt = y(0) - bh;
          // 4px rounded data-end, square at the baseline
          const path = bh > 0 ? `M${x},${y(0)} V${yt + r} Q${x},${yt} ${x + r},${yt} H${x + bw - r} Q${x + bw},${yt} ${x + bw},${yt + r} V${y(0)} Z` : "";
          return (
            <g key={d.date}>
              {path && <path d={path} fill={BAR} opacity={hover === null || hover === i ? 1 : 0.45} />}
              {/* hit target: the whole column, bigger than the mark */}
              <rect x={PAD.left + i * slot} y={PAD.top} width={slot} height={ih} fill="transparent" onMouseEnter={() => setHover(i)} />
            </g>
          );
        })}
        <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} stroke="var(--color-foreground-30)" strokeWidth={1} />
        {[0, 14, days.length - 1].map((i) => (
          <text key={i} x={PAD.left + i * slot + slot / 2} y={H - 8} textAnchor={i === 0 ? "start" : i === days.length - 1 ? "end" : "middle"} fontSize={11} fill="var(--color-foreground-secondary)">
            {i === days.length - 1 ? "오늘" : md(days[i].date)}
          </text>
        ))}
      </svg>
      {h && hover !== null && (
        <div
          className="pointer-events-none absolute top-0 z-10 flex -translate-x-1/2 flex-col gap-0.5 rounded-xl border border-foreground-8 bg-background-primary px-3 py-2 text-xs shadow-popover"
          // kept inside the card near the left/right edges
          style={{ left: `${Math.min(88, Math.max(12, ((PAD.left + hover * slot + slot / 2) / W) * 100))}%` }}
        >
          <span className="text-foreground-secondary">{md(h.date)}</span>
          <span className="font-medium text-foreground-primary tabular-nums">{usd(h.usd)}</span>
          <span className="text-foreground-secondary tabular-nums">{h.calls}번</span>
        </div>
      )}
    </div>
  );
}

const FIELDS: { key: keyof BudgetUpdate; label: string; unit: string; step: string; hint: string }[] = [
  { key: "dailyUsd", label: "하루 예산", unit: "$", step: "0.5", hint: "넘으면 다음 날까지 쉬어요" },
  { key: "monthlyUsd", label: "한 달 예산", unit: "$", step: "1", hint: "넘으면 다음 달까지 쉬어요" },
  { key: "dailyCalls", label: "하루 호출 수", unit: "번", step: "10", hint: "모두 합쳐서" },
  { key: "userHourlyCalls", label: "한 사람 1시간 호출 수", unit: "번", step: "1", hint: "한 사람이 너무 자주 부르지 않게" },
];

function BudgetDialog({ open, onOpenChange, budget, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; budget: BudgetUpdate; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState<Record<keyof BudgetUpdate, string>>({
    dailyUsd: String(budget.dailyUsd),
    monthlyUsd: String(budget.monthlyUsd),
    dailyCalls: String(budget.dailyCalls),
    userHourlyCalls: String(budget.userHourlyCalls),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const values = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, Number(v)])) as unknown as BudgetUpdate;
  const valid = FIELDS.every((f) => Number.isFinite(values[f.key]) && values[f.key] > 0);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api.saveBudget(values);
      if (r.error) setError(r.error);
      else await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="한도 바꾸기" description="저장하면 바로 적용돼요. Anthropic 콘솔의 월 한도는 따로 걸어 두는 게 안전해요." size="small">
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid grid-cols-2 gap-x-4 gap-y-5">
            {FIELDS.map((f) => (
              <div key={f.key}>
                <Label htmlFor={`budget-${f.key}`}>{f.label}</Label>
                <div className="relative">
                  {f.unit === "$" && <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-foreground-muted">$</span>}
                  <Input
                    id={`budget-${f.key}`}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step={f.step}
                    className={f.unit === "$" ? "pl-6 tabular-nums" : "pr-9 tabular-nums"}
                    value={form[f.key]}
                    onChange={(e) => setForm((x) => ({ ...x, [f.key]: e.target.value }))}
                    aria-invalid={!(Number(form[f.key]) > 0) ? true : undefined}
                  />
                  {f.unit === "번" && <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-foreground-muted">번</span>}
                </div>
                <Text size="micro" color="muted" className="mt-1.5">
                  {f.hint}
                </Text>
              </div>
            ))}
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
            <Button type="submit" loading={busy} disabled={!valid}>
              저장
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}
