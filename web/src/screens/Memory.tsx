import { useState } from "react";
import { Brain, Ellipsis, Trash2 } from "lucide-react";
import type { MemoryItem, MemoryRoom } from "../../../src/board/types.ts";
import { api } from "../api";
import { Badge, Callout, List, PageHeader } from "../components/bits";
import { Page } from "../components/Shell";
import { koDate, useLoad } from "../lib";
import { Button } from "../ui/Button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/Menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/Tabs";
import { Text } from "../ui/Text";

const ORDER: MemoryItem["category"][] = ["규칙", "사람", "일정", "선호", "기타"];
const CATEGORY_HINT: Record<MemoryItem["category"], string> = {
  규칙: "앞으로 이렇게 해 달라고 한 것",
  사람: "멤버별 사실",
  일정: "정해진 약속",
  선호: "방 전체가 좋아하는 것",
  기타: "그 밖에 기억할 것",
};

/** Memory: what the agent remembers, one room at a time (rooms never see each other's memory). */
export function MemoryScreen() {
  const { data, reload } = useLoad(() => api.memory());
  const [error, setError] = useState("");
  const rooms = data?.rooms ?? [];

  const forget = async (room: MemoryRoom, key: string) => {
    setError("");
    try {
      const r = await api.forget(room.id, key);
      if (r.error) setError(r.error);
    } catch (err) {
      setError((err as Error).message);
    }
    void reload();
  };

  return (
    <Page>
      <PageHeader title="기억" description="에이전트가 방마다 따로 기억하는 것들이에요. 다른 방에서는 보이지 않아요." />
      <div className="mb-6">
        <Callout icon={<Brain aria-hidden />}>
          <Text color="secondary">대화에서 '기억해줘'라고 하면 여기 쌓여요. 방마다 따로예요.</Text>
        </Callout>
      </div>
      {error && (
        <Text color="alert" className="mb-3">
          {error}
        </Text>
      )}
      {data && rooms.length === 0 && <Empty text="아직 기억이 있는 방이 없어요." />}
      {rooms.length > 0 && (
        <Tabs defaultValue={rooms[0].id}>
          <TabsList className="-m-1 mb-[18px] w-[calc(100%+8px)] p-1">
            {rooms.map((r) => (
              <TabsTrigger key={r.id} value={r.id}>
                {r.name}
                <span className="ml-1 text-foreground-muted tabular-nums">{r.entries.length}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          {rooms.map((r) => (
            <TabsContent key={r.id} value={r.id}>
              <RoomMemory room={r} onForget={(k) => void forget(r, k)} />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </Page>
  );
}

function RoomMemory({ room, onForget }: { room: MemoryRoom; onForget: (key: string) => void }) {
  if (room.entries.length === 0) return <Empty text={room.kind === "board" ? "보드 채팅에서 '기억해줘'라고 하면 여기 생겨요." : "이 방에는 아직 기억한 게 없어요."} />;
  return (
    <div className="flex flex-col gap-7">
      {ORDER.map((cat) => {
        const items = room.entries.filter((e) => e.category === cat);
        if (!items.length) return null;
        return (
          <section key={cat} className="flex flex-col gap-2.5">
            <div className="flex items-baseline gap-2 px-1">
              <Text weight="bold">{cat}</Text>
              <Text size="micro" color="muted">
                {CATEGORY_HINT[cat]}
              </Text>
            </div>
            <List>
              {items.map((e) => (
                <div key={e.key} className="flex items-start gap-3 px-4 py-3.5 md:px-5">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <Text weight="bold">{e.key}</Text>
                    <Text color="secondary" className="text-pretty">
                      {e.value}
                    </Text>
                    <Meta e={e} />
                  </div>
                  {room.canEdit && (
                    <Menu>
                      <MenuTrigger asChild>
                        <Button variant="transparent" size="small" round aria-label={`${e.key} 설정`}>
                          <Ellipsis aria-hidden className="size-4" />
                        </Button>
                      </MenuTrigger>
                      <MenuContent align="end">
                        <MenuItem title="지우기" description="에이전트가 이 내용을 잊어요" icon={<Trash2 className="size-4" />} onSelect={() => onForget(e.key)} />
                      </MenuContent>
                    </Menu>
                  )}
                </div>
              ))}
            </List>
          </section>
        );
      })}
    </div>
  );
}

function Meta({ e }: { e: MemoryItem }) {
  const bits = [e.about && `누구: ${e.about}`, e.expiresAt && `${koDate(e.expiresAt)}까지`].filter(Boolean) as string[];
  if (!bits.length && e.source !== "auto") return null;
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
      {bits.map((b) => (
        <Text key={b} as="span" size="micro" color="muted">
          {b}
        </Text>
      ))}
      {e.source === "auto" && <Badge className="h-5 px-2">자동 정리</Badge>}
    </div>
  );
}

export function Empty({ text }: { text: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-foreground-15 px-6 py-10 text-center">
      <Text color="secondary">{text}</Text>
    </div>
  );
}
