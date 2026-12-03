import { useEffect, useRef, useState } from "react";
import { ArrowUp, KeyRound, Plug, Server } from "lucide-react";
import type { ChatMessage } from "../../../src/board/types.ts";
import { api } from "../api";
import { ChatCardView } from "../components/Cards";
import { ComputerDialog } from "../components/ComputerDialog";
import { go, useBoard } from "../lib";
import { Button } from "../ui/Button";
import { Textarea } from "../ui/Field";
import { Heading, Text } from "../ui/Text";
import { cn } from "../ui/cn";

const SUGGESTIONS = [
  { icon: <Plug aria-hidden className="size-3.5" />, label: "서비스 연결", text: "노션이랑 리니어 연결해줘" },
  { icon: <Server aria-hidden className="size-3.5" />, label: "컴퓨터 만들기", text: "홈택스 쓸 수 있게 내 컴퓨터 만들어줘" },
  { icon: <KeyRound aria-hidden className="size-3.5" />, label: "비밀값 넣기", text: "API 토큰 하나 넣고 싶어" },
];

/** Qatalog / Plane AI home (greeting, composer, suggestions) and Navan/WRITER result cards inside the thread. */
export function ChatScreen() {
  const { me } = useBoard();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState("");
  const [computerOpen, setComputerOpen] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.chatHistory().then(
      (r) => {
        setMessages(r.messages);
        setLoaded(true);
      },
      () => setLoaded(true)
    );
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, thinking]);

  const send = async (text: string) => {
    const t = text.trim();
    if (!t || thinking) return;
    setError("");
    setMessages((m) => [...m, { id: `local-${Date.now()}`, role: "user", text: t, at: Date.now() }]);
    setThinking(true);
    try {
      const r = await api.chat(t);
      setMessages((m) => [...m, r.message]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setThinking(false);
    }
  };

  const empty = loaded && messages.length === 0;

  return (
    <div className="flex min-h-[calc(100svh-3.5rem)] flex-col md:min-h-svh">
      {empty ? (
        <div className="mx-auto flex w-full max-w-[680px] flex-1 flex-col items-center justify-center gap-6 px-4 pb-16 md:px-10 md:pb-24">
          <img src="./flana-symbol.svg" alt="" className="size-9" />
          <Heading level="h1" size="medium" className="text-center">
            {me.name}님, 무엇을 도와드릴까요?
          </Heading>
          <Composer onSend={send} busy={thinking} />
          <div className="flex flex-wrap justify-center gap-2">
            {SUGGESTIONS.map((s) => (
              <Button key={s.label} variant="secondary" size="small" icon={s.icon} onClick={() => void send(s.text)}>
                {s.label}
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <>
          <div className="mx-auto flex w-full max-w-[720px] flex-1 flex-col gap-6 px-4 pt-6 pb-6 md:px-10 md:pt-12 md:pb-8">
            {messages.map((m) => (
              <Message key={m.id} m={m} onCreateComputer={() => setComputerOpen(true)} />
            ))}
            {thinking && (
              <div className="flex items-center gap-3">
                <img src="./flana-symbol.svg" alt="" className="size-6 motion-safe:animate-pulse" />
                <Text color="muted">생각하는 중…</Text>
              </div>
            )}
            {error && <Text color="alert">{error}</Text>}
            <div ref={end} className="scroll-mb-28" />
          </div>
          <div className="sticky bottom-0 bg-gradient-to-t from-background-primary from-70% to-transparent px-3 pt-4 pb-[max(12px,env(safe-area-inset-bottom))] md:px-10 md:pt-6 md:pb-6">
            <div className="mx-auto max-w-[720px]">
              <Composer onSend={send} busy={thinking} />
            </div>
          </div>
        </>
      )}
      <ComputerDialog
        open={computerOpen}
        onOpenChange={setComputerOpen}
        onCreated={() => {
          setComputerOpen(false);
          go("computers");
        }}
      />
    </div>
  );
}

function Message({ m, onCreateComputer }: { m: ChatMessage; onCreateComputer: () => void }) {
  if (m.role === "user")
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] break-words rounded-3xl md:max-w-[80%] bg-foreground-5 px-4 py-2.5 text-sm leading-[1.5] whitespace-pre-wrap">{m.text}</div>
      </div>
    );
  return (
    <div className="flex gap-3">
      <img src="./flana-symbol.svg" alt="" className="mt-0.5 size-6 shrink-0 max-md:hidden" />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {m.text && <Text size="regular" className="leading-[1.6] whitespace-pre-wrap">{m.text}</Text>}
        {m.cards?.map((c, i) => (
          <div key={i} className="max-w-[560px]">
            <ChatCardView card={c} onCreateComputer={onCreateComputer} />
          </div>
        ))}
      </div>
    </div>
  );
}

function Composer({ onSend, busy }: { onSend: (t: string) => Promise<void> | void; busy: boolean }) {
  const [text, setText] = useState("");
  const submit = () => {
    if (!text.trim() || busy) return;
    void onSend(text);
    setText("");
  };
  return (
    <form
      className={cn("flex w-full items-end gap-2 rounded-3xl border border-foreground-15 bg-background-primary py-2 pr-2 pl-2 shadow-popover", "focus-within:border-foreground-30")}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Textarea
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder="연결, 컴퓨터, 일정… 무엇이든 말해 주세요"
        aria-label="메시지"
        className="max-h-40 min-h-9 resize-none border-0 bg-transparent py-2 hover:enabled:border-0 focus-visible:border-0"
      />
      <Button type="submit" round aria-label="보내기" disabled={!text.trim() || busy}>
        <ArrowUp aria-hidden className="size-4" />
      </Button>
    </form>
  );
}
