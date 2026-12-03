import assert from "node:assert/strict";
import { test } from "node:test";
import { addressesOther, isCalled, toBubbles } from "../src/trigger.ts";
import { buildIcs, validateInvite } from "../src/calendar.ts";

const BOT = "999";
const names = ["김비서"];

test("호출 인식", () => {
  assert.ok(isCalled({ message: "@김비서 목요일 저녁 잡아줘" }, BOT, names));
  assert.ok(isCalled({ message: "김비서야 이거 요약해줘" }, BOT, names));
  assert.ok(isCalled({ message: "김비서, 도와줘" }, BOT, names));
  assert.ok(isCalled({ message: "김비서" }, BOT, names));
  assert.ok(isCalled({ message: "근데 @김비서 어때" }, BOT, names));
  assert.ok(isCalled({ message: "아무말", mentions: [{ user_id: BOT }] }, BOT, names));
  assert.ok(isCalled({ message: "응 맞아", attachment: { src_userId: 999 } }, BOT, names));
  // 끝에서 부르기, 감탄사 뒤에서 부르기 (12-01 카톡에서 놓친 것들)
  assert.ok(isCalled({ message: "어떤가요 김비서" }, BOT, names));
  assert.ok(isCalled({ message: "이거 봐줘 김비서님 ㅋㅋ" }, BOT, names));
  assert.ok(isCalled({ message: "야야 비서야 부르면 나오라고" }, BOT, ["김비서", "비서"]));
  assert.ok(isCalled({ message: "근데 김비서야 이거 어때" }, BOT, names));
  assert.ok(isCalled({ message: "저기 김비서, 내일 날씨" }, BOT, names));
});

test("호출 아님", () => {
  assert.ok(!isCalled({ message: "어제 김비서가 말한 거 좋던데" }, BOT, names));
  assert.ok(!isCalled({ message: "김비서관 뉴스 봤어요?" }, BOT, names));
  assert.ok(!isCalled({ message: "ㅋㅋㅋ", mentions: [{ user_id: "123" }] }, BOT, names));
  assert.ok(!isCalled({ message: "응", attachment: { src_userId: 123 } }, BOT, names));
  assert.ok(!isCalled({ message: "김비서가 그러던데 맞아?" }, BOT, names));
  assert.ok(!isCalled({ message: "어제 김비서한테 물어봤는데 별로였어" }, BOT, names));
});

test("다른 사람을 부르는 말", () => {
  const others = ["박지은", "최현우"];
  assert.ok(addressesOther("지은아 내일 돼?", others));
  assert.ok(addressesOther("@박지은 이거 봐", others));
  assert.ok(addressesOther("현우님 어때요", others));
  assert.ok(addressesOther("지은 내일 시간 돼?", others));
  assert.ok(!addressesOther("응 그걸로 해줘", others));
  assert.ok(!addressesOther("내일 지은이랑 같이 가", others));
});

test("말풍선 분할 + 마크다운 제거", () => {
  assert.deepEqual(toBubbles("**좋아요**\n\n목요일 7시!"), ["좋아요", "목요일 7시!"]);
  assert.deepEqual(toBubbles("a\n\nb\n\nc\n\nd"), ["a", "b", "c\n\nd"]);
});

test("ICS 생성", () => {
  const input = {
    title: "팀 저녁",
    start: "2099-12-03T19:00:00+09:00",
    end: "2099-12-03T21:00:00+09:00",
    location: "강남, 보쌈집",
    attendees: [{ name: "A", email: "a@example.com" }],
  };
  assert.equal(validateInvite(input), null);
  const ics = buildIcs(input, "bot@example.com", "uid-1");
  assert.match(ics, /METHOD:REQUEST/);
  assert.match(ics, /DTSTART:20991203T100000Z/);
  assert.match(ics, /LOCATION:강남\\, 보쌈집/);
  assert.match(ics.replace(/\r\n /g, ""), /ATTENDEE;CN=A;.*mailto:a@example.com/);
  for (const line of ics.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
});

test("ICS 검증", () => {
  const base = { title: "x", start: "2099-01-01T10:00:00+09:00", end: "2099-01-01T09:00:00+09:00", attendees: [{ name: "a", email: "a@b.co" }] };
  assert.ok(validateInvite(base));
  assert.ok(validateInvite({ ...base, end: "2099-01-01T11:00:00+09:00", attendees: [{ name: "a", email: "nope" }] }));
});
