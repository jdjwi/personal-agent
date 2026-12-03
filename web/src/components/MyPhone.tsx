import { useEffect, useState } from "react";
import { LoaderCircle, Power, Smartphone } from "lucide-react";
import type { PhoneView } from "../../../src/board/types.ts";
import { api } from "../api";
import { useLoad } from "../lib";
import { Button } from "../ui/Button";
import { Text } from "../ui/Text";
import { Badge, Dot } from "./bits";

const STATUS: Record<PhoneView["status"], { label: string; tone: "accent" | "warning" | "muted" }> = {
  on: { label: "켜짐", tone: "accent" },
  booting: { label: "켜는 중", tone: "warning" },
  off: { label: "꺼짐", tone: "muted" },
};

/** 내 폰 (안드로이드, 이 컴퓨터에서 실행): 켜기/끄기와 3초마다 새로 보는 작은 화면 미리보기. */
export function MyPhone({ bare = false }: { bare?: boolean } = {}) {
  const [poll, setPoll] = useState<number | false>(false);
  const { data, reload } = useLoad(async () => {
    const d = await api.phones();
    setPoll(d.phones.some((p) => p.mine && p.status !== "off") ? 3000 : false);
    return d;
  }, poll);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const phone = data?.phones.find((p) => p.mine);
  const on = phone?.status === "on";

  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setTick((n) => n + 1), 3000);
    return () => clearInterval(t);
  }, [on]);

  const act = async (f: () => Promise<{ error?: string }>) => {
    setBusy(true);
    setError("");
    try {
      const r = await f();
      if (r.error) setError(r.error);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
    void reload();
  };

  const note = (
    <Text size="small" color="secondary">
      처음 한 번: 폰 창에서 구글 Play 로그인, 앱 로그인 문자 인증은 사람이 해요. 그다음부터는 '바나프레소 영수증 보내줘'처럼 말하면 에이전트가 폰을 조작해요.
    </Text>
  );

  return (
    <section className={bare ? "" : "mt-8"}>
      <div className={bare ? "hidden" : "mb-3 flex items-end justify-between gap-4"}>
        <div>
          <Text size="regular" weight="bold">
            내 폰
          </Text>
          <Text color="secondary" className="mt-0.5">
            폰에만 있는 앱(바나프레소 영수증 같은)을 에이전트가 대신 다뤄요. 나만 쓸 수 있어요.
          </Text>
        </div>
      </div>
      <div className="rounded-2xl border border-foreground-10 p-4 md:flex md:gap-5 md:p-5">
        {/* phones: a smaller preview beside the name and buttons; the long note goes full width underneath */}
        <div className="flex gap-4 md:contents">
        <div className="flex h-[232px] w-[108px] shrink-0 items-center justify-center overflow-hidden rounded-[16px] border border-foreground-10 bg-foreground-3 md:h-[296px] md:w-[136px] md:rounded-[18px]">
          {on && phone ? (
            <img key={tick} src={api.phoneScreenUrl(phone.name)} alt="내 폰 화면" className="h-full w-full object-cover object-top" />
          ) : phone?.status === "booting" ? (
            <LoaderCircle aria-hidden className="size-5 text-foreground-muted motion-safe:animate-spin" />
          ) : (
            <Smartphone aria-hidden className="size-6 text-foreground-muted" />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          {phone ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Text weight="bold">{phone.note ?? phone.name}</Text>
                <Badge tone={STATUS[phone.status].tone === "accent" ? "accent" : "neutral"}>
                  <Dot tone={STATUS[phone.status].tone} />
                  {STATUS[phone.status].label}
                </Badge>
              </div>
              <div className="flex gap-2">
                {phone.status === "off" ? (
                  <Button size="small" icon={<Power aria-hidden className="size-3.5" />} loading={busy} onClick={() => act(() => api.startPhone(phone.name))}>
                    켜기
                  </Button>
                ) : (
                  <Button size="small" variant="secondary" loading={busy} onClick={() => act(() => api.stopPhone(phone.name))}>
                    끄기
                  </Button>
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-col items-start gap-2">
              <Text color="secondary">아직 폰이 없어요. 이 컴퓨터에 나만 쓰는 안드로이드 폰을 하나 만들어요.</Text>
              <Button size="small" loading={busy} onClick={() => act(() => api.createPhone())}>
                내 폰 만들기
              </Button>
            </div>
          )}
          {error && <Text color="alert">{error}</Text>}
          <div className="mt-auto rounded-xl bg-foreground-3 px-3.5 py-3 max-md:hidden">{note}</div>
        </div>
        </div>
        <div className="mt-4 rounded-xl bg-foreground-3 px-3.5 py-3 md:hidden">{note}</div>
      </div>
    </section>
  );
}
