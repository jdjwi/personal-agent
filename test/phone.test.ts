import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";

// 진짜 에뮬레이터·adb 없이: 가짜 adb 가 받은 명령을 기록하고, 스크린샷으로 1080x2400 PNG 를 돌려줌
process.env.DRY_RUN = "1";
process.env.OWNER_USER_IDS = "op1";
process.env.GATEWAY_TOKEN = "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pa-phone-test-"));
const avdHome = path.join(tmp, "avd");
fs.mkdirSync(path.join(avdHome, "pa-phone-owner.avd"), { recursive: true });
fs.writeFileSync(
  path.join(avdHome, "pa-phone-owner.avd", "config.ini"),
  "AvdId=pa-phone-owner\nPlayStore.enabled=yes\nimage.sysdir.1=system-images/android-36/google_apis_playstore/arm64-v8a/\nhw.lcd.width=1080\nhw.lcd.height=2400\navd.ini.displayname=Owner\n",
);

function makePng(w: number, h: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const pngFile = path.join(tmp, "screen.png");
fs.writeFileSync(pngFile, makePng(1080, 2400));
const log = path.join(tmp, "adb.log");
const fakeAdb = path.join(tmp, "adb");
fs.writeFileSync(
  fakeAdb,
  `#!/bin/bash
echo "$@" >> "${log}"
if [ "$1" = "devices" ]; then echo "List of devices attached"; for s in $FAKE_ADB_DEVICES; do printf "%s\\tdevice\\n" "$s"; done; exit 0; fi
shift 2
case "$*" in
  "exec-out screencap -p") cat "${pngFile}";;
  "shell getprop sys.boot_completed") echo 1;;
  "shell pm list packages com.android.adbkeyboard") [ -n "$FAKE_ADB_KB" ] && echo "package:com.android.adbkeyboard";;
  "shell pm list packages -3") printf "package:com.banapresso.app\\npackage:com.other.app\\n";;
esac
exit 0
`,
  { mode: 0o755 },
);
const fakeEmu = path.join(tmp, "emulator");
fs.writeFileSync(fakeEmu, `#!/bin/bash\necho "$@" >> "${log}.emu"\n`, { mode: 0o755 });
process.env.PA_ADB = fakeAdb;
process.env.PA_EMULATOR = fakeEmu;
process.env.PA_AVD_HOME = avdHome;
process.env.FAKE_ADB_DEVICES = "emulator-5556 emulator-5558";

const phone = await import("../src/phone.ts");
const { phoneSessionTools } = await import("../src/phone-tools.ts");
const { issueLink } = await import("../src/board/auth.ts");
const { saveBoardFile } = await import("../src/board/files.ts");
const { startGateway } = await import("../src/gateway.ts");

const clean = () => {
  for (const f of ["phones.dry.json", "vault-audit.dry.jsonl", "board-auth.dry.json"]) fs.rmSync(`data/${f}`, { force: true });
  fs.rmSync("data/board-files.dry", { recursive: true, force: true });
};
const lastAdb = () => fs.readFileSync(log, "utf8").trim().split("\n").at(-1) ?? "";

test("폰 등록: 기존 운영자 폰을 운영자 것으로, 새 폰은 AVD 복제 + 빈 짝수 포트", () => {
  clean();
  const list = phone.loadPhones();
  assert.deepEqual(list.map((p) => [p.name, p.owner, p.port]), [["pa-phone-owner", "op1", 5556]]);
  const a = phone.createPhone("alice", "앨리스");
  assert.equal(a.port, 5558);
  assert.equal(a.serial, "emulator-5558");
  const cfg = fs.readFileSync(path.join(avdHome, `${a.avd}.avd`, "config.ini"), "utf8");
  assert.match(cfg, new RegExp(`AvdId=${a.avd}`));
  assert.match(cfg, /PlayStore.enabled=yes/);
  assert.equal(cfg.match(/AvdId=/g)!.length, 1, "원본 AvdId 는 지움");
  assert.ok(fs.existsSync(path.join(avdHome, `${a.avd}.ini`)));
  assert.equal(phone.createPhone("alice", "앨리스").name, a.name, "한 사람에 하나");
  assert.equal(phone.createPhone("bob", "밥").port, 5560);
  assert.equal(phone.freePort([5556, 5558]), 5560);
  clean();
});

test("주인만 조작, 봇 본 기기(kakao-bot)는 절대 안 됨", async () => {
  clean();
  const op = phone.phoneOf("op1")!;
  await assert.rejects(phone.screenshot(op, "alice"), /다른 사람/);
  await assert.rejects(phone.tap(op, "alice", 1, 1), /다른 사람/);
  assert.throws(() => phone.own({ ...op, avd: "kakao-bot" }, "op1"), /봇 계정 전용/);
  assert.throws(() => phone.own(undefined, "op1"), /내 폰 만들기/);
  clean();
});

test("스크린샷은 긴 변 1280 이하로 줄이고, 모델 좌표를 실제 좌표로 바꿔 탭", async () => {
  clean();
  const op = phone.phoneOf("op1")!;
  await assert.rejects(phone.tap(op, "op1", 10, 10), /먼저 phone_screenshot/);
  const shot = await phone.screenshot(op, "op1");
  assert.ok(Math.max(shot.width, shot.height) <= 1280);
  assert.deepEqual(phone.pngSize(shot.original), { width: 1080, height: 2400 });
  await phone.tap(op, "op1", 100, 200);
  const [, , , , , x, y] = lastAdb().split(" ");
  assert.equal(Number(x), Math.round(100 * shot.scale));
  assert.equal(Number(y), Math.round(200 * shot.scale));
  assert.ok(shot.scale > 1.8 && shot.scale < 1.9);
  await assert.rejects(phone.tap(op, "op1", 5000, 10), /화면.*밖/);
  clean();
});

test("입력: 영문은 input text(이스케이프), 한글은 ADBKeyBoard 가 있을 때만", async () => {
  clean();
  const op = phone.phoneOf("op1")!;
  assert.equal(await phone.typeText(op, "op1", "hi there; $x"), "ascii");
  assert.match(lastAdb(), /input text 'hi%sthere;%s\$x'$/);
  delete process.env.FAKE_ADB_KB;
  await assert.rejects(phone.typeText(op, "op1", "바나프레소"), /ADBKeyBoard/);
  process.env.FAKE_ADB_KB = "1";
  assert.equal(await phone.typeText(op, "op1", "바나프레소"), "adbkeyboard");
  assert.match(lastAdb(), new RegExp(`ADB_INPUT_B64 --es msg ${Buffer.from("바나프레소").toString("base64").replace(/[+/=]/g, "\\$&")}$`));
  delete process.env.FAKE_ADB_KB;
  assert.deepEqual(await phone.listPackages(op, "op1", "bana"), ["com.banapresso.app"]);
  await assert.rejects(phone.openApp(op, "op1", "rm -rf /"), /형식/);
  clean();
});

test("폰 세션 도구: 스크린샷은 이미지 블록으로, 보드면 화면 PNG 를 이미지 카드로", async () => {
  clean();
  const cards: { type: string; url?: string; caption?: string }[] = [];
  const tools = phoneSessionTools({ chatId: "board-x", owner: "op1", phone: "pa-phone-owner", surface: "board" }, cards as never);
  const shotTool = tools.find((t) => t.name === "phone_screenshot")!;
  const out = (await shotTool.run({} as never)) as { type: string; source?: { media_type: string; data: string } }[];
  assert.equal(out[0].type, "image");
  assert.equal(out[0].source!.media_type, "image/png");
  assert.ok(Buffer.from(out[0].source!.data, "base64").subarray(1, 4).toString() === "PNG");
  const send = tools.find((t) => t.name === "phone_send_screenshot")!;
  assert.match(String(await send.run({ caption: "영수증" } as never)), /보드에 이미지/);
  assert.equal(cards[0].type, "image");
  assert.match(cards[0].url!, /^\/api\/files\/[a-f0-9]{24}$/);
  assert.equal(cards[0].caption, "영수증");
  clean();
});

test("보드: 파일은 받은 사람만, 폰 목록은 내 것만(운영자는 전부), 남의 폰은 못 켬", async () => {
  clean();
  const alicePhone = phone.createPhone("alice", "앨리스");
  const id = saveBoardFile("alice", makePng(10, 10));
  const server = startGateway({ version: "t", notify: async () => {}, port: 18980 });
  await new Promise((r) => server.once("listening", r));
  const base = "http://127.0.0.1:18980";
  const login = async (u: string) => (await fetch(`${base}/login`, { method: "POST", body: new URLSearchParams({ t: issueLink(u, u) }), redirect: "manual" })).headers.get("set-cookie")!.split(";")[0];
  try {
    const alice = await login("alice");
    const bob = await login("bob");
    const op = await login("op1");
    const f = await fetch(`${base}/api/files/${id}`, { headers: { cookie: alice } });
    assert.equal(f.status, 200);
    assert.equal(f.headers.get("content-type"), "image/png");
    assert.equal((await fetch(`${base}/api/files/${id}`, { headers: { cookie: bob } })).status, 404);
    const mine = (await (await fetch(`${base}/api/phones`, { headers: { cookie: alice } })).json()).phones;
    assert.deepEqual(mine.map((p: { name: string; mine: boolean; status: string }) => [p.name, p.mine, p.status]), [[alicePhone.name, true, "on"]]);
    assert.equal((await (await fetch(`${base}/api/phones`, { headers: { cookie: op } })).json()).phones.length, 2);
    assert.equal((await fetch(`${base}/api/phones/${alicePhone.name}/start`, { method: "POST", headers: { cookie: bob } })).status, 403);
    assert.equal((await fetch(`${base}/api/phones/${alicePhone.name}/screen`, { headers: { cookie: op } })).status, 403);
    const scr = await fetch(`${base}/api/phones/${alicePhone.name}/screen`, { headers: { cookie: alice } });
    assert.equal(scr.status, 200);
    assert.ok(Math.max(...Object.values(phone.pngSize(Buffer.from(await scr.arrayBuffer())))) <= 720);
    const created = await (await fetch(`${base}/api/phones`, { method: "POST", headers: { cookie: bob } })).json();
    assert.equal(created.phone.mine, true);
    assert.equal(created.phone.status, "off", "emulator-5560 은 가짜 adb 목록에 없음");
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
  clean();
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
