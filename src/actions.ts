import { deleteByAuthor } from "./archive.ts";
import { startSession } from "./browser.ts";
import { startPhoneSession } from "./phone.ts";
import { addComputer, computersFor, removeComputer, runCommand, type Computer } from "./computers.ts";
import { config } from "./config.ts";
import { addConnection, httpRequest, removeConnection, type HttpInput } from "./connections.ts";
import { addGuests, cancelEvent, createEvent, removeGuests } from "./gcal.ts";
import { forget, load as loadMemory, remember } from "./memory.ts";
import type { PendingAction } from "./pending.ts";

/**
 * 승인된 초안 실행. 채팅(execute_pending 도구)과 보드의 [승인] 버튼이 같은 코드를 쓴다.
 * 승인 권한 확인은 부르는 쪽에서 pending.take() 로 이미 끝난 상태여야 함.
 */
const fmtKst = (iso: string) => new Date(iso).toLocaleString("ko-KR", { timeZone: config.timezone });

export async function executeAction(p: PendingAction, chatId: string, userId: string): Promise<string> {
  const x = p.payload as {
    title?: string; start?: string; end?: string; location?: string; description?: string;
    attendees?: { name: string; email: string }[]; eventId?: string; emails?: string[];
  };
  try {
    switch (p.kind) {
      case "calendar_create": {
        const ev = await createEvent({ title: x.title!, start: x.start!, end: x.end!, location: x.location, description: x.description, guests: x.attendees!.map((a) => a.email) });
        remember(chatId, `캘린더 일정: ${x.title} (${fmtKst(x.start!)})`, `eventId=${ev.id} | 참석자=${ev.guests.join(", ")}`, "일정", undefined, {
          expiresAt: new Date(new Date(x.end!).getTime() + 86400_000).toISOString(),
        });
        return `완료: ${config.operatorName} 캘린더에 일정 생성, 구글 초대 보냄 → ${ev.guests.join(", ") || "(초대할 사람 없음)"} (eventId ${ev.id})`;
      }
      case "calendar_cancel":
        await cancelEvent(x.eventId!);
        return `완료: 일정 취소됨 (eventId ${x.eventId}). 관련 '캘린더 일정' 기억과 알림 작업도 정리해.`;
      case "calendar_add_guests":
        return `완료: 현재 참석자 ${(await addGuests(x.eventId!, x.emails ?? [])).join(", ")}`;
      case "calendar_remove_guests":
        return `완료: 현재 참석자 ${(await removeGuests(x.eventId!, x.emails ?? [])).join(", ")}`;
      case "http_request":
        return await httpRequest(p.payload as unknown as HttpInput, `chat:${chatId}`, p.requestedBy);
      case "connection_add": {
        const c = p.payload as { name: string; url: string; tokenSecret?: string; scope: "this_chat" | "all" };
        addConnection({ name: c.name, url: c.url, tokenSecret: c.tokenSecret, scopes: c.scope === "all" ? ["*"] : [chatId], addedBy: p.requestedBy, addedAt: new Date().toISOString() });
        return `완료: ${c.name} 연결됨. 다음 대화부터 이 서비스의 도구를 쓸 수 있음.`;
      }
      case "connection_remove":
        return removeConnection(String(p.payload.name), userId) ? `완료: ${p.payload.name} 연결 해제` : "그런 연결 없음";
      case "computer_add": {
        const c = p.payload as unknown as Omit<Computer, "scopes" | "addedBy" | "addedAt"> & { scope: "this_chat" | "all" };
        const { scope, ...rest } = c;
        addComputer({ ...rest, scopes: rest.owner || scope !== "all" ? [chatId] : ["*"], addedBy: p.requestedBy, addedAt: new Date().toISOString() });
        return `완료: 서버 ${c.name} 등록됨`;
      }
      case "computer_remove":
        return removeComputer(String(p.payload.name), userId) ? `완료: ${p.payload.name} 서버 등록 해제` : "그런 서버 없음";
      case "computer_run": {
        const c = computersFor(chatId, userId).find((x) => x.name === p.payload.computer);
        if (!c) return "그 서버가 이 방에 등록돼 있지 않음";
        return await runCommand(c, String(p.payload.command), Number(p.payload.timeoutSec ?? 60));
      }
      case "browser_session": {
        const c = computersFor(chatId, userId).find((x) => x.name === p.payload.computer);
        if (!c) return "그 컴퓨터를 쓸 수 없음 (주인만 가능)";
        return await startSession(chatId, userId, c, Number(p.payload.minutes ?? 30));
      }
      case "phone_session":
        return await startPhoneSession(chatId, userId, Number(p.payload.minutes ?? 15), (p.payload.surface as "kakao" | "board" | "api") ?? "kakao");
      case "delete_my_data": {
        const who = p.payload as { userId: string; name: string };
        const n = deleteByAuthor(chatId, who.userId, who.name);
        let m = 0;
        for (const [k, v] of Object.entries(loadMemory(chatId))) if (v.about === who.name && forget(chatId, k)) m++;
        return `완료: ${who.name}님 메시지 기록 ${n}개, 기억 ${m}개 삭제 (이미 만든 하루 요약 속 언급은 남아 있을 수 있음)`;
      }
      default:
        return `알 수 없는 초안 종류: ${p.kind}`;
    }
  } catch (err) {
    return `실행 실패: ${(err as Error).message}`;
  }
}
