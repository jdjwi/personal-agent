import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { RawCard } from "./brain.ts";
import { saveBoardFile } from "./board/files.ts";
import { messengerHooks } from "./messenger.ts";
import { endPhoneSession, foregroundApp, key, KEYS, listPackages, openApp, openPlayStore, phoneByName, screenshot, swipe, tap, typeSecret, typeText, type KeyName } from "./phone.ts";
import { loginsFor, loginValue } from "./vault.ts";
import { takeCode } from "./sms.ts";
import { presetFor } from "./login-catalog.ts";

/**
 * 폰 세션이 열려 있을 때만 모델에게 주는 도구. 좌표는 phone_screenshot 이 보여준 화면 기준.
 * 화면은 이미지 블록으로 돌려줘서 모델이 직접 본다.
 */
export function phoneSessionTools(s: { chatId: string; owner: string; phone: string; surface: "kakao" | "board" | "api" }, cards: RawCard[]) {
  const phone = () => {
    const p = phoneByName(s.phone);
    if (!p) throw new Error("폰을 찾을 수 없어요");
    return p;
  };
  const safe = async (f: () => Promise<string>) => {
    try {
      return await f();
    } catch (err) {
      return `실패: ${(err as Error).message}`;
    }
  };
  return [
    betaZodTool({
      name: "phone_screenshot",
      description: "폰 화면을 본다. 행동 하나 할 때마다 다시 찍어서 결과를 확인해. 탭 좌표는 이 이미지 기준(px).",
      inputSchema: z.object({}),
      run: async () => {
        try {
          const shot = await screenshot(phone(), s.owner);
          // 지금 앱에 맞는 Vault 로그인 항목이 있으면 알려 줌 → 로그인 화면이면 묻지 말고 바로 phone_fill_login
          const app = await foregroundApp(phone(), s.owner).catch(() => null);
          const logins = app ? loginsFor(s.owner, { app }) : [];
          const hint = logins.length
            ? `\n이 앱(${app})에 쓸 Vault 로그인: ${logins.map((l) => `${l.name} (${l.usernameHint}${l.hasTotp ? ", OTP 있음" : ""})`).join(", ")} → 로그인 화면이면 사람에게 묻지 말고 phone_fill_login 으로 바로 채워.`
            : app
              ? (() => {
                  const preset = presetFor({ app });
                  return preset
                    ? `\n지금 앱: ${preset.name} (${app}) — 금고에 이 서비스 로그인이 없어. 로그인 화면이면 request_login(service="${preset.id}") 으로 한 번 받아 둬 (보드). ${preset.note ?? ""}`
                    : `\n지금 앱: ${app}`;
                })()
              : "";
          return [
            { type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: shot.png.toString("base64") } },
            { type: "text" as const, text: `화면 ${shot.width}x${shot.height}px (좌표는 이 크기 기준)${hint}` },
          ];
        } catch (err) {
          return `실패: ${(err as Error).message}`;
        }
      },
    }),
    betaZodTool({
      name: "phone_tap",
      description: "화면의 한 점을 탭한다 (마지막 스크린샷 좌표).",
      inputSchema: z.object({ x: z.number(), y: z.number() }),
      run: async ({ x, y }) => safe(async () => (await tap(phone(), s.owner, x, y), "탭함. 결과는 phone_screenshot 으로 확인")),
    }),
    betaZodTool({
      name: "phone_swipe",
      description: "스와이프 (스크롤). 아래로 더 보려면 아래에서 위로: y1 > y2.",
      inputSchema: z.object({ x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number(), ms: z.number().int().optional() }),
      run: async ({ x1, y1, x2, y2, ms }) => safe(async () => (await swipe(phone(), s.owner, x1, y1, x2, y2, ms ?? 300), "스와이프함")),
    }),
    betaZodTool({
      name: "phone_type",
      description: "지금 포커스된 입력칸에 글자를 입력한다 (먼저 입력칸을 탭). 비밀번호·인증번호는 사람이 직접 주지 않았다면 절대 추측해서 넣지 마.",
      inputSchema: z.object({ text: z.string().max(500) }),
      run: async ({ text }) => safe(async () => `입력함 (${await typeText(phone(), s.owner, text)})`),
    }),
    betaZodTool({
      name: "phone_fill_sms_code",
      description:
        "인증문자로 온 번호를 지금 포커스된 칸에 넣는다 (먼저 그 칸을 phone_tap). 사람이 '인증문자 자동 전달'을 켜 두었으면 문자가 오는 대로 받아서 넣음 — 인증요청 버튼을 누른 직후 불러. 너는 번호를 못 봄. 90초 안에 안 오면 사람에게 번호를 물어봐.",
      inputSchema: z.object({ from: z.string().max(20).optional().describe("문자 앞머리 서비스명, 예: 바나프레소 (모르면 비워)"), submit: z.boolean().optional(), wait_seconds: z.number().int().min(5).max(180).optional() }),
      run: async ({ from, submit, wait_seconds }) =>
        safe(async () => {
          const c = await takeCode(s.owner, { since: Date.now() - 120_000, waitMs: (wait_seconds ?? 90) * 1000, ...(from ? { from } : {}) });
          if (!c) return "인증문자가 아직 안 왔어요. 사람에게 문자로 온 번호를 알려 달라고 하거나, 보드의 '인증문자 자동 전달'을 켜 달라고 해";
          await typeSecret(phone(), s.owner, c.code);
          if (submit) await key(phone(), s.owner, "enter");
          return `인증번호 입력함${c.from ? ` (${c.from} 문자)` : ""}${submit ? " + 엔터" : ""}. phone_screenshot 으로 확인`;
        }),
    }),
    betaZodTool({
      name: "phone_fill_login",
      description:
        "Vault 로그인 항목의 아이디/비밀번호/OTP 를 지금 포커스된 입력칸에 넣는다 (먼저 그 칸을 phone_tap). 너는 값을 못 보고 항목 이름만 지정. 지금 앱이 그 항목에 등록된 앱일 때만 입력됨. 로그인 화면이 보이면 사람에게 묻지 말고 이걸로 바로 로그인해.",
      inputSchema: z.object({ field: z.enum(["username", "password", "otp"]), login: z.string().optional().describe("Vault 로그인 항목 이름 (모르면 비워: 지금 앱에 맞는 걸 자동으로)"), submit: z.boolean().optional().describe("입력 후 엔터") }),
      run: async ({ login, field, submit }) =>
        safe(async () => {
          const app = await foregroundApp(phone(), s.owner);
          if (!app) return "지금 앱을 알 수 없어 입력하지 않았어요";
          const matches = loginsFor(s.owner, { app });
          const name = login ?? (matches.length === 1 ? matches[0].name : undefined);
          if (!name) return matches.length ? `이 앱에 맞는 로그인이 여러 개예요: ${matches.map((m) => m.name).join(", ")} — login 을 지정해` : `이 앱(${app})에 맞는 Vault 로그인이 없어요. 사람에게 보드에서 로그인 항목을 넣어 달라고 해 (request_login)`;
          login = name;
          const v = loginValue(login, field, { app }, `phone:${s.phone}`, s.owner);
          await typeSecret(phone(), s.owner, v);
          if (submit) await key(phone(), s.owner, "enter");
          return `${login} 의 ${field === "username" ? "아이디" : field === "password" ? "비밀번호" : "OTP"} 입력함${submit ? " + 엔터" : ""}. phone_screenshot 으로 확인`;
        }),
    }),
    betaZodTool({
      name: "phone_key",
      description: `키 누르기: ${Object.keys(KEYS).join(", ")}`,
      inputSchema: z.object({ key: z.enum(Object.keys(KEYS) as [KeyName, ...KeyName[]]) }),
      run: async ({ key: k }) => safe(async () => (await key(phone(), s.owner, k), `${k} 누름`)),
    }),
    betaZodTool({
      name: "phone_open_app",
      description: "설치된 앱을 패키지 이름으로 연다 (모르면 phone_list_apps).",
      inputSchema: z.object({ package: z.string() }),
      run: async (x) => safe(async () => (await openApp(phone(), s.owner, x.package), `${x.package} 열었음`)),
    }),
    betaZodTool({
      name: "phone_list_apps",
      description: "직접 설치한 앱 목록 (패키지 이름). filter 로 좁힐 수 있음.",
      inputSchema: z.object({ filter: z.string().max(40).optional() }),
      run: async ({ filter }) => safe(async () => (await listPackages(phone(), s.owner, filter ?? "")).join("\n") || "(없음)"),
    }),
    betaZodTool({
      name: "phone_play_store",
      description: "Play 스토어에서 앱을 찾는다: package 를 알면 그 앱 페이지, 모르면 query 로 검색. 설치 버튼은 화면을 보고 탭.",
      inputSchema: z.object({ package: z.string().optional(), query: z.string().max(80).optional() }),
      run: async (x) => safe(async () => (await openPlayStore(phone(), s.owner, x), "Play 스토어 열었음. phone_screenshot 으로 확인")),
    }),
    betaZodTool({
      name: "phone_send_screenshot",
      description: "지금 폰 화면을 PNG 로 이 사람에게 보낸다 (카톡이면 카톡 사진, 보드면 보드에 이미지). 영수증·확인 화면을 보내줄 때.",
      inputSchema: z.object({ caption: z.string().max(200).optional() }),
      run: async ({ caption }) =>
        safe(async () => {
          const shot = await screenshot(phone(), s.owner, 4096);
          if (s.surface === "board") {
            const id = saveBoardFile(s.owner, shot.original);
            cards.push({ type: "image", url: `/api/files/${id}`, ...(caption ? { caption } : {}) });
            return "보드에 이미지로 보냈음";
          }
          const h = messengerHooks();
          if (!h?.sendPhoto) return "실패: 메신저가 연결돼 있지 않아 사진을 보낼 수 없음";
          await h.sendPhoto(s.chatId, shot.original, caption);
          return "카톡으로 사진을 보냈음";
        }),
    }),
    betaZodTool({
      name: "end_phone_session",
      description: "폰 세션을 닫는다. 일이 끝나면 바로 닫아.",
      inputSchema: z.object({}),
      run: async () => (endPhoneSession(s.chatId) ? "폰 세션을 닫았어요" : "열린 세션 없음"),
    }),
  ];
}
