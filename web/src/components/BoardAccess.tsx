import { useEffect, useState } from "react";
import { Globe, LoaderCircle, Pin } from "lucide-react";
import type { BoardAccess } from "../../../src/board/types.ts";
import { api } from "../api";
import { useLoad } from "../lib";
import { Card } from "../ui/Card";
import { Switch } from "../ui/Switch";
import { Text } from "../ui/Text";
import { Badge, CopyLine, Dot, RiskList } from "./bits";

const STATUS: Record<BoardAccess["tunnel"], { label: string; tone: "accent" | "warning" | "alert" | "muted" }> = {
  off: { label: "이 컴퓨터에서만", tone: "muted" },
  starting: { label: "임시 주소 만드는 중", tone: "warning" },
  on: { label: "임시 주소로 바깥에서도 열림", tone: "warning" },
  error: { label: "임시 주소 오류", tone: "alert" },
};

/**
 * Operator only. Opening the board to phones: the fixed address (`npm run fixed-address`, Tailscale Funnel) is
 * recommended first; the switch is the fallback temporary Cloudflare address that changes on every restart.
 * With a fixed address (BOARD_URL) the temporary one is off and only the address is shown.
 * The risks are said next to the switch, not hidden behind it (risk policy).
 */
export function BoardAccessCard({ bare = false }: { bare?: boolean }) {
  const { data, reload, setData } = useLoad(() => api.board());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // the tunnel takes a few seconds to get its address
  useEffect(() => {
    if (data?.tunnel !== "starting") return;
    const t = setInterval(() => void reload(), 1500);
    return () => clearInterval(t);
  }, [data?.tunnel, reload]);

  if (!data) return null;
  const st = STATUS[data.tunnel];

  const toggle = async (on: boolean) => {
    setBusy(true);
    setError("");
    try {
      setData(await api.setBoardPublic(on));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const body = data.fixed ? (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3.5">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl border border-foreground-8 text-foreground-secondary [&_svg]:size-4">
          <Globe />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {/* phones: the badge sits under the title instead of squeezing the text column */}
          <Text weight="bold">폰·다른 컴퓨터에서도 열기</Text>
          <Badge tone="accent" className="my-1 self-start sm:hidden">
            <Dot tone="accent" />
            고정 주소
          </Badge>
          <Text color="secondary">멤버가 '/보드' 링크를 자기 폰에서 열 수 있어요. 에이전트를 다시 켜도 주소가 안 바뀌어요.</Text>
        </div>
        <Badge tone="accent" className="max-sm:hidden">
          <Dot tone="accent" />
          고정 주소
        </Badge>
      </div>
      <div className="flex flex-col gap-2 sm:pl-[50px]">
        <CopyLine text={data.url} />
      </div>
    </div>
  ) : (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3.5">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl border border-foreground-8 text-foreground-secondary [&_svg]:size-4">
          <Globe />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Text weight="bold">폰·다른 컴퓨터에서도 열기</Text>
          <Text color="secondary">멤버가 '/보드' 링크를 자기 폰에서 열 수 있게 돼요.</Text>
        </div>
      </div>

      {/* 1순위: 고정 주소 */}
      <div className="flex flex-col gap-2 rounded-2xl bg-foreground-3 px-4 py-3.5">
        <div className="flex items-center gap-2">
          <Pin aria-hidden className="size-4 text-foreground-secondary" />
          <Text weight="bold">고정 주소 만들기</Text>
          <Badge tone="accent">추천</Badge>
        </div>
        <Text color="secondary">
          이 컴퓨터의 터미널에서 아래 명령을 한 번 실행하면 다시 켜도 바뀌지 않는 https 주소가 생겨요 (Tailscale, 무료). 처음 한 번 로그인 링크가 떠요. 다 되면 아래 임시 주소는 저절로 꺼져요.
        </Text>
        <CopyLine text="npm run fixed-address" wrap />
      </div>

      {/* 2순위: 임시 주소 (Cloudflare 임시 터널) */}
      <div className="flex flex-col gap-2">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <Text weight="bold" as="label" htmlFor="board-public" className="flex flex-wrap items-center gap-x-2 gap-y-1">
              임시 주소로 열기
              <Badge tone="warning">임시 주소</Badge>
            </Text>
            <Text color="secondary">지금 바로 쓸 수 있지만, 에이전트를 다시 켤 때마다 주소가 바뀌어요.</Text>
          </div>
          <div className="flex shrink-0 items-center gap-2 pt-0.5">
            {(busy || data.tunnel === "starting") && <LoaderCircle aria-hidden className="size-3.5 text-foreground-secondary motion-safe:animate-spin" />}
            <Switch id="board-public" checked={data.public || data.tunnel === "starting"} disabled={busy || data.tunnel === "starting"} onCheckedChange={(on) => void toggle(on)} />
          </div>
        </div>
        <Text size="micro" color="secondary" className="flex items-center gap-1.5">
          <Dot tone={st.tone} />
          {st.label}
        </Text>
        <CopyLine text={data.url} />
        {(error || data.error) && (
          <Text size="micro" color="alert">
            {error || data.error}
          </Text>
        )}
        <RiskList
          risks={[
            "켜면 인터넷 어디서든 이 주소로 들어올 수 있어요. 로그인은 개인톡 '/보드' 일회용 링크로만 돼요.",
            "임시 주소라 에이전트를 다시 켜면 주소가 바뀌어요. 멤버는 '/보드' 로 새 링크를 받아야 하고, 아이폰 단축어·구글 연결에 넣은 주소도 다시 바꿔야 해요.",
          ]}
        />
      </div>
    </div>
  );

  return bare ? body : <Card className="p-5">{body}</Card>;
}
