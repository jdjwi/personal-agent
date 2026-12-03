import { issueLink } from "./board/auth.ts";
import { deleteSecret, listSecrets, NAME_RE, setSecret } from "./vault.ts";

/**
 * AI 를 거치지 않고 코드가 직접 처리하는 채팅 명령.
 * 비밀값이 모델 컨텍스트·대화 아카이브에 들어가지 않게 하려는 것.
 *
 *   /vault set 이름 허용호스트[,호스트] 값...   (호스트가 필요 없으면 '-')
 *   /vault list
 *   /vault rm 이름
 */

export const isCommand = (text: string) => /^\s*\/vault\b/i.test(text) || isBoardCommand(text);
const isBoardCommand = (text: string) => /^\s*\/(보드|board)\s*$/i.test(text);

/** 보드 주소. 바깥에서 열려면 터널 주소를 BOARD_URL 에 (SECURITY.md) */
export const boardUrl = () => (process.env.BOARD_URL || `http://localhost:${process.env.GATEWAY_PORT ?? 18790}`).replace(/\/$/, "");

export function handleCommand(text: string, ctx: { userId: string; where: "dm" | "group"; name?: string }): string {
  if (isBoardCommand(text)) {
    if (ctx.where !== "dm") return "보드 링크는 개인톡에서만 보내드려요. 저한테 1:1 로 '/보드' 라고 보내 주세요.";
    const link = `${boardUrl()}/login?t=${issueLink(ctx.userId, ctx.name ?? "멤버")}`;
    const local = !process.env.BOARD_URL;
    return [
      `내 보드 링크예요 (15분 안에 한 번만 열 수 있어요):\n${link}`,
      "여기서 서비스 연결, 내 클라우드 컴퓨터, 비밀값, 승인함을 버튼으로 다룰 수 있어요. 다른 사람에게 이 링크를 보내지 마세요.",
      ...(local ? ["※ 아직 보드는 에이전트가 설치된 컴퓨터에서만 열려요 (운영자가 BOARD_URL 을 설정하면 어디서든 열려요)."] : []),
    ].join("\n\n");
  }
  if (ctx.where !== "dm") {
    return "⚠️ /vault 명령은 단톡방에서 쓰면 안 돼요. 방금 보낸 내용은 저장하지 않았어요. 비밀값을 보냈다면 이미 방 사람들과 카톡 서버에 노출됐으니 그 비밀번호/토큰을 바로 바꿔주세요. 개인톡에서 다시 해주세요.";
  }
  const body = text.trim().replace(/^\/vault\s*/i, "");
  const [sub, ...rest] = body.split(/\s+/);
  switch ((sub ?? "").toLowerCase()) {
    case "set": {
      const m = body.match(/^set\s+(\S+)\s+(\S+)\s+([\s\S]+)$/i);
      if (!m) return "형식: /vault set 이름 허용호스트 값\n예: /vault set HOMETAX_ID www.hometax.go.kr,hometax.go.kr myid\n(호스트가 필요 없는 SSH 키 등은 호스트 자리에 '-')";
      const [, rawName, hostsRaw, value] = m;
      const name = rawName.toUpperCase();
      if (!NAME_RE.test(name)) return "이름은 영문 대문자/숫자/_ 로 (예: HOMETAX_PW)";
      const hosts = hostsRaw === "-" ? [] : hostsRaw.split(",").map((h) => h.trim()).filter(Boolean);
      try {
        setSecret(name, value.trim(), hosts, "chat /vault", `kakao:${ctx.userId}`, ctx.userId);
      } catch (err) {
        return `저장 실패: ${(err as Error).message}`;
      }
      return [
        `🔐 ${name} 저장했어요 (허용 호스트: ${hosts.join(", ") || "없음(로컬 전용)"}). 이 값은 AI 에게도 보이지 않고, 당신이 요청한 작업에서만 쓰여요.`,
        "단, 방금 보낸 메시지 원문은 카카오 서버와 이 대화방에 남아 있어요. 휴대폰에서 그 메시지를 길게 눌러 삭제해 주세요. 더 안전하게 하려면 나중에 비밀번호를 한 번 바꿔주세요.",
      ].join("\n\n");
    }
    case "list": {
      const mine = listSecrets(ctx.userId).filter((s) => s.owner === ctx.userId);
      return mine.length ? `내 비밀값:\n${mine.map((s) => `- ${s.name} [${s.hosts.join(", ") || "로컬 전용"}]`).join("\n")}` : "저장된 내 비밀값이 없어요.";
    }
    case "rm": {
      const name = (rest[0] ?? "").toUpperCase();
      try {
        return deleteSecret(name, `kakao:${ctx.userId}`, ctx.userId) ? `지웠어요: ${name}` : `없어요: ${name}`;
      } catch (err) {
        return `실패: ${(err as Error).message}`;
      }
    }
    default:
      return "사용법:\n/vault set 이름 허용호스트 값\n/vault list\n/vault rm 이름";
  }
}
