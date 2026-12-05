import { useState, type ReactNode } from "react";
import { Ellipsis, HeartPulse, RefreshCw, ShieldCheck, Trash2, Watch } from "lucide-react";
import type { WellnessDay, WellnessStatus } from "../../../src/board/types.ts";
import { api } from "../api";
import { Badge, Callout, CopyLine, ExternalLink, List, PageHeader } from "../components/bits";
import { Page } from "../components/Shell";
import { useBoard, useLoad } from "../lib";
import { Button, buttonClasses } from "../ui/Button";
import { Card } from "../ui/Card";
import { Dialog, DialogActions, DialogClose, DialogContent } from "../ui/Dialog";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/Menu";
import { Text } from "../ui/Text";

/** Apple Watch data: each person's iPhone sends Health data to their own address; the agent reads it to judge how they're doing. */

const dayLabel = (key: string) => {
  const d = new Date(`${key}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} (${"일월화수목금토"[d.getUTCDay()]})`;
};
const hm = (m?: number) => (m == null ? "–" : `${Math.floor(m / 60)}시간 ${m % 60}분`);
const n = (v?: number, unit = "") => (v == null ? "–" : `${Math.round(v).toLocaleString("ko-KR")}${unit}`);
const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "방금" : m < 60 ? `${m}분 전` : m < 2880 ? `${Math.round(m / 60)}시간 전` : `${Math.round(m / 1440)}일 전`;
};

export function WellnessScreen() {
  const { me } = useBoard();
  const { data, reload, setData } = useLoad(() => api.wellness(), 60_000);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const has = Boolean(data?.lastReceivedAt);
  const stale = data?.lastReceivedAt ? Date.now() - Date.parse(data.lastReceivedAt) > 36 * 3600_000 : false;

  const rotate = async () => {
    setBusy(true);
    try {
      setData(await api.wellnessRotate());
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await api.deleteWellness();
      setConfirm(false);
      await reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <PageHeader
        title="건강 데이터"
        description="애플워치 기록(수면·심박·HRV·걸음·운동)을 받아 두면, 에이전트가 컨디션을 보고 답하고 일정도 무리가 없는지 같이 봐요."
        actions={
          data && (
            <Menu>
              <MenuTrigger asChild>
                <Button variant="transparent" size="small" round aria-label="건강 데이터 설정">
                  <Ellipsis aria-hidden className="size-4" />
                </Button>
              </MenuTrigger>
              <MenuContent align="end">
                <MenuItem title="주소 새로 만들기" description="예전 주소는 바로 끊겨요. 앱에 새 주소를 넣어야 해요" icon={<RefreshCw className="size-4" />} onSelect={() => void rotate()} />
                <MenuItem title="받은 기록 전부 지우기" description="되돌릴 수 없어요" icon={<Trash2 className="size-4" />} onSelect={() => setConfirm(true)} />
              </MenuContent>
            </Menu>
          )
        }
      />

      {data && (
        <div className="flex flex-col gap-6">
          {has ? <Recent s={data} stale={stale} /> : null}
          <Connect s={data} isOwner={me.isOwner} connected={has} busy={busy} />
          <Callout icon={<ShieldCheck aria-hidden />}>
            <Text size="micro" color="secondary">
              기록은 에이전트가 도는 컴퓨터에만 저장되고, 나와의 1:1 대화(개인톡·보드 채팅)에서만 꺼내요. 단톡방에서는 먼저 물어봐요. 답할 때는 AI(Anthropic)로 전달돼요. 의학적 진단이 아니에요.
            </Text>
          </Callout>
        </div>
      )}

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent title="받은 건강 기록을 전부 지울까요?" description="지운 기록은 되돌릴 수 없고, 전용 주소도 끊겨요. 다시 받으려면 새 주소를 앱에 넣어야 해요.">
          <DialogActions>
            <DialogClose asChild>
              <Button variant="secondary">취소</Button>
            </DialogClose>
            <Button variant="danger" loading={busy} onClick={() => void remove()}>
              지우기
            </Button>
          </DialogActions>
        </DialogContent>
      </Dialog>
    </Page>
  );
}

function Recent({ s, stale }: { s: WellnessStatus; stale: boolean }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 px-1">
        <Text weight="bold">최근 7일</Text>
        <Badge tone={stale ? "warning" : "accent"} className="h-5 px-2">
          {stale ? `멈춤 · ${ago(s.lastReceivedAt!)}` : `받는 중 · ${ago(s.lastReceivedAt!)}`}
        </Badge>
      </div>
      {stale && <Text color="warning">하루 넘게 새 기록이 없어요. 아이폰에서 Health Auto Export 를 한 번 열어 주세요 (잠금·저전력 모드면 자동 보내기가 멈춰요).</Text>}

      {s.signals && (s.signals.flags.length > 0 || s.signals.good.length > 0 || !s.signals.enough) && (
        <Card className="flex flex-col gap-2 p-4 sm:p-5">
          <Text weight="bold">에이전트가 보는 점</Text>
          {s.signals.flags.map((f) => (
            <Signal key={f} tone="warning">
              {f}
            </Signal>
          ))}
          {s.signals.good.map((f) => (
            <Signal key={f} tone="accent">
              {f}
            </Signal>
          ))}
          <Text size="micro" color="secondary">
            {s.signals.baseline}
          </Text>
        </Card>
      )}

      <List>
        {s.days.map((d) => (
          <DayRow key={d.date} d={d} />
        ))}
      </List>
      {s.kinds.length > 0 && (
        <Text size="micro" color="secondary" className="px-1">
          받는 항목: {s.kinds.join(", ")}
        </Text>
      )}
    </section>
  );
}

function Signal({ tone, children }: { tone: "warning" | "accent"; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <span aria-hidden className={`mt-[7px] size-1.5 shrink-0 rounded-full ${tone === "warning" ? "bg-warning" : "bg-background-accent"}`} />
      <Text>{children}</Text>
    </div>
  );
}

function DayRow({ d }: { d: WellnessDay }) {
  const cell = (label: string, value: string) => (
    <div className="flex min-w-0 flex-col">
      <Text size="micro" color="secondary">
        {label}
      </Text>
      <Text tabNums>{value}</Text>
    </div>
  );
  return (
    <div className="flex flex-col gap-2 px-4 py-3.5 md:px-5">
      <div className="flex items-baseline justify-between gap-3">
        <Text weight="bold" tabNums>
          {dayLabel(d.date)}
        </Text>
        {d.workouts.length > 0 && (
          <Text size="micro" color="secondary" truncate>
            {d.workouts.join(", ")}
          </Text>
        )}
      </div>
      <div className="grid grid-cols-3 gap-x-4 gap-y-2 sm:grid-cols-6">
        {cell("수면", hm(d.sleepMin))}
        {cell("안정시 심박", n(d.restingHr))}
        {cell("HRV", n(d.hrv, "ms"))}
        {cell("걸음", n(d.steps))}
        {cell("활동", n(d.activeKcal, "kcal"))}
        {cell("운동", n(d.exerciseMin, "분"))}
      </div>
    </div>
  );
}

function Connect({ s, isOwner, connected, busy }: { s: WellnessStatus; isOwner: boolean; connected: boolean; busy: boolean }) {
  return (
    <Card className="flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex items-center gap-2.5">
        <Watch aria-hidden className="size-4 text-foreground-secondary" />
        <Text weight="bold">{connected ? "아이폰 연결 (설정 다시 보기)" : "아이폰 연결 (한 번)"}</Text>
      </div>
      {!s.reachable || !s.url ? (
        <Text color="secondary">
          {isOwner
            ? "먼저 홈 → 보드 열기에서 고정 주소를 만들어 주세요. 아이폰이 이 주소에 닿아야 기록을 보낼 수 있어요."
            : "운영자가 '보드 바깥 열기'를 켜야 해요. 운영자에게 부탁해 주세요."}
        </Text>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <Text size="micro" color="secondary">
              내 전용 주소 (다른 사람에게 알려주지 마세요)
            </Text>
            <CopyLine text={s.url} wrap />
          </div>
          {s.appLink && (
            <div className="flex flex-col gap-1.5">
              <a className={buttonClasses({ variant: "primary" })} href={s.appLink}>
                이 아이폰에 연결
              </a>
              <Text size="micro" color="secondary">
                아이폰에서 이 화면을 보고 있다면 누르세요. '건강 연결' 앱이 열리고 주소가 자동으로 들어가요. 앱에서 '허용하고 시작'만 누르면 끝이에요.
              </Text>
            </div>
          )}
          <ol className="m-0 flex flex-col gap-1.5 pl-5 text-sm text-foreground-primary">
            <li>아이폰에 '건강 연결' 앱 설치 ({isOwner ? "맥에서 한 번: ios/README.md" : "운영자에게 부탁"})</li>
            <li>아이폰에서 이 화면을 열고 '이 아이폰에 연결' (또는 위 주소를 복사해 앱에 붙여넣기)</li>
            <li>'허용하고 시작' → 건강 권한 화면에서 '모두 선택' → '허용' → '최근 30일 및 향후 데이터' → '허용'. 지난 30일 기록을 한 번에 보내요</li>
            <li>끝. 그다음부터는 새 기록이 생기면 알아서 보내요 (잠금이 풀려 있을 때)</li>
          </ol>
          <details className="text-sm">
            <summary className="cursor-pointer text-foreground-secondary">다른 방법: Health Auto Export 앱 (유료)</summary>
            <ol className="mt-2 mb-0 flex flex-col gap-1.5 pl-5 text-foreground-primary">
              <li>App Store 에서 Health Auto Export 설치 → 읽기 권한 모두 허용 (자동 보내기는 유료)</li>
              <li>Automations → + → REST API → URL 에 위 주소</li>
              <li>Data Type: Health Metrics, 형식 JSON, 버전 2, Summarize Data 켜고 묶는 단위 Hours</li>
              <li>Date Range Since Last Sync, Sync Frequency 1 Hours, Batch Requests 켜기 (운동은 Workouts 로 하나 더)</li>
            </ol>
            <Text size="micro" color="secondary" className="mt-2">
              자세한 설정은 <ExternalLink href="https://help.healthyapps.dev/en/health-auto-export/automations/rest-api">Health Auto Export 설명서</ExternalLink>.
            </Text>
          </details>
          {busy && (
            <Text size="micro" color="muted">
              처리 중…
            </Text>
          )}
        </>
      )}
      {connected && (
        <Callout icon={<HeartPulse aria-hidden />}>
          <Text size="micro" color="secondary">
            에이전트에게 "요즘 나 컨디션 어때?", "오늘 운동해도 돼?" 라고 물어보거나, "매일 아침 8시에 내 컨디션 알려줘" 라고 예약해 보세요.
          </Text>
        </Callout>
      )}
      {s.ignored.length > 0 && (
        <Text size="micro" color="muted">
          받았지만 아직 쓰지 않는 항목: {s.ignored.join(", ")}
        </Text>
      )}
    </Card>
  );
}
