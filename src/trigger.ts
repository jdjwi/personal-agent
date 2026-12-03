/** 봇을 부른 메시지인지 판단하는 순수 함수들 (테스트하기 쉽게 분리). */

export interface IncomingLike {
  message: string;
  mentions?: { user_id: string }[];
  attachment?: Record<string, unknown> | null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const END = "(?=[\\s,!?.~ㅋㅎ^]|$)";
const INTERJECTION = "(?:야+|야야|저기요?|헤이|hey|어이|아|오|자|근데|그럼|혹시)";

/**
 * 호출로 보는 경우:
 * 1) 카톡 @멘션으로 봇을 태그
 * 2) 본문 어디든 "@이름"
 * 3) 메시지 맨 앞에서 이름으로 부름: "김비서야 ...", "김비서, ...", "김비서님 ..."
 * 4) 감탄사 뒤에서 부름: "야야 비서야 ...", "저기 김비서 ..."
 * 5) 문장 어디서든 "김비서야/김비서아" 처럼 부르는 말투(호격)로 부름
 * 6) 메시지 맨 끝에서 부름: "어떤가요 김비서", "이거 봐줘 김비서님 ㅋㅋ"
 * 7) 봇의 메시지에 답장(인용)
 * 이름이 문장 중간에 그냥 나오는 건("어제 김비서가 말한 거") 호출로 안 봄.
 */
export function isCalled(msg: IncomingLike, botUserId: string, names: string[]): boolean {
  if (msg.mentions?.some((m) => m.user_id === botUserId)) return true;
  const src = msg.attachment?.["src_userId"];
  if (src !== undefined && String(src) === botUserId) return true;

  const text = msg.message ?? "";
  for (const name of names) {
    const n = escapeRe(name);
    if (new RegExp(`@${n}`, "i").test(text)) return true;
    if (new RegExp(`^\\s*${n}(야|아|님|씨)?${END}`, "i").test(text)) return true;
    if (new RegExp(`^\\s*${INTERJECTION}[\\s,!~]+${n}(야|아|님|씨)?${END}`, "i").test(text)) return true;
    if (new RegExp(`(^|\\s)${n}(야|아)${END}`, "i").test(text)) return true;
    if (new RegExp(`(^|\\s)${n}(야|아|님|씨)?[\\s,!?.~ㅋㅎ^]*$`, "i").test(text)) return true;
  }
  return false;
}

/**
 * 다른 멤버를 불러서 하는 말인지 ("지은아 내일 돼?", "@박지은 이거 봐", "민수님 어때요").
 * 이어지는 대화(태그 없이 이어 말하기)에서 사람끼리 하는 말에 봇이 끼어들지 않게 씀.
 */
export function addressesOther(text: string, otherNames: string[]): boolean {
  for (const full of otherNames) {
    if (!full) continue;
    const forms = new Set([full]);
    // 한글 세 글자 이름이면 성을 뗀 이름으로도 부름 (박지은 → 지은아)
    if (/^[가-힣]{3}$/.test(full)) forms.add(full.slice(1));
    for (const f of forms) {
      const n = escapeRe(f);
      if (new RegExp(`@${n}`).test(text)) return true;
      if (new RegExp(`(^|\\s)${n}(아|야|이|님|씨|형|누나|언니|오빠)${END}`).test(text)) return true;
      if (new RegExp(`^\\s*${n}[\\s,!?]`).test(text)) return true;
    }
  }
  return false;
}

/** 답장을 카톡 말풍선 단위로 쪼갬: 빈 줄 기준, 최대 maxBubbles 개. 마크다운 강조 기호는 제거. */
export function toBubbles(text: string, maxBubbles = 3): string[] {
  const cleaned = text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/```[a-z]*\n?/g, "")
    .trim();
  const parts = cleaned
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= maxBubbles) return parts;
  return [...parts.slice(0, maxBubbles - 1), parts.slice(maxBubbles - 1).join("\n\n")];
}
