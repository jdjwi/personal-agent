import { useState } from "react";
import { CalendarClock, CircleX, Ellipsis } from "lucide-react";
import type { TaskView } from "../../../src/board/types.ts";
import { api } from "../api";
import { Badge, Callout, List, PageHeader } from "../components/bits";
import { Page } from "../components/Shell";
import { koDateTime, useLoad } from "../lib";
import { Button } from "../ui/Button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/Menu";
import { Text } from "../ui/Text";
import { Empty } from "./Memory";

const REPEAT: Record<TaskView["repeat"], string> = { none: "한 번", daily: "매일", weekdays: "평일", weekly: "매주" };

/** Scheduled reminders and agent runs, grouped by room and sorted by the next run. */
export function TasksScreen() {
  const { data, reload } = useLoad(() => api.tasks());
  const [error, setError] = useState("");
  const tasks = [...(data?.tasks ?? [])].sort((a, b) => a.next.localeCompare(b.next));
  const rooms = [...new Map(tasks.map((t) => [t.roomId, t.roomName])).entries()];

  const cancel = async (t: TaskView) => {
    setError("");
    try {
      const r = await api.cancelTask(t.id);
      if (r.error) setError(r.error);
    } catch (err) {
      setError((err as Error).message);
    }
    void reload();
  };

  return (
    <Page>
      <PageHeader title="예약 작업" description="정해진 시간에 보내는 알림과, 그 시간에 에이전트가 하는 일이에요." />
      <div className="mb-6">
        <Callout icon={<CalendarClock aria-hidden />}>
          <Text color="secondary">채팅에서 '매일 아침 9시에 …' 처럼 말하면 만들어져요.</Text>
        </Callout>
      </div>
      {error && (
        <Text color="alert" className="mb-3">
          {error}
        </Text>
      )}
      {data && tasks.length === 0 && <Empty text="예약된 작업이 없어요." />}
      <div className="flex flex-col gap-7">
        {rooms.map(([roomId, roomName]) => (
          <section key={roomId} className="flex flex-col gap-2.5">
            <Text weight="bold" className="px-1">
              {roomName}
            </Text>
            <List>
              {tasks
                .filter((t) => t.roomId === roomId)
                .map((t) => (
                  // phones: kind + menu on top, the text full width, then when it runs
                  <div key={t.id} className="grid grid-cols-[minmax(0,1fr)_30px] items-start gap-x-3 gap-y-1.5 px-4 py-3.5 md:grid-cols-[96px_minmax(0,1fr)_200px_36px] md:gap-4 md:px-5">
                    <div className="pt-px max-md:col-start-1 max-md:row-start-1 max-md:self-center max-md:pt-0">
                      <Badge tone={t.kind === "agent" ? "accent" : "neutral"} className="h-5 px-2">
                        {t.kind === "agent" ? "에이전트 작업" : "알림"}
                      </Badge>
                    </div>
                    <div className="flex min-w-0 flex-col gap-1 max-md:col-span-2 max-md:row-start-2">
                      <Text className="text-pretty">{t.text}</Text>
                      {t.mine && (
                        <Text size="micro" color="muted">
                          내가 만든 작업
                        </Text>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-0.5 text-right max-md:col-span-2 max-md:row-start-3 max-md:flex-row max-md:items-baseline max-md:gap-2 max-md:text-left">
                      <Text tabNums>{koDateTime(t.next)}</Text>
                      <Text size="micro" color="secondary">
                        {REPEAT[t.repeat]}
                      </Text>
                    </div>
                    {t.canCancel ? (
                      <Menu>
                        <MenuTrigger asChild>
                          <Button variant="transparent" size="small" round aria-label="작업 설정" className="max-md:col-start-2 max-md:row-start-1">
                            <Ellipsis aria-hidden className="size-4" />
                          </Button>
                        </MenuTrigger>
                        <MenuContent align="end">
                          <MenuItem
                            title="취소"
                            description={t.repeat === "none" ? "이번 알림을 보내지 않아요" : "앞으로 반복도 멈춰요"}
                            icon={<CircleX className="size-4" />}
                            onSelect={() => void cancel(t)}
                          />
                        </MenuContent>
                      </Menu>
                    ) : (
                      <span className="max-md:col-start-2 max-md:row-start-1" />
                    )}
                  </div>
                ))}
            </List>
          </section>
        ))}
      </div>
    </Page>
  );
}
