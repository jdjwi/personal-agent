import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

/**
 * 아이폰 '단축어' 파일 만들기: 받은 입력(문자 내용)에서 텍스트를 뽑아 각자 전달 주소로 POST {text}.
 * 입력 없이 직접 실행하면 클립보드를 씀 (문자를 복사해 두고 실행해도 전달됨).
 * 폰에서 먼저 걸러서 결제(승인·취소+금액)·인증번호 문자만 내보냄 — 다른 문자는 '승인'이 들어 있어도 폰 밖으로 안 나감.
 * 아이폰에서 링크를 열면 바로 추가되고, 사람은 '메시지에 승인/인증 포함 → 이 단축어 실행' 자동화만 만들면 된다.
 * 서명은 macOS 의 shortcuts CLI (누구나 열 수 있게 'anyone'). 맥이 아니면 만들 수 없음.
 */

const exec = promisify(execFile);

/**
 * 폰에서 먼저 거르는 조건 (이것과 안 맞는 문자는 폰 밖으로 안 나감):
 * 카드 승인·취소 + 금액, 또는 인증번호 문자.
 */
export const FILTER = "(승인|취소)[\\s\\S]{0,80}[0-9][0-9,]*\\s*원|[0-9][0-9,]*\\s*원[\\s\\S]{0,80}(승인|취소)|인증\\s*번호|verification code|G-[0-9]{6}";
const cache = new Map<string, Buffer>();

/** 단축어 plist (바이너리) — Get Contents of URL(POST, JSON {text: 단축어 입력}) 하나 */
function plist(url: string): Buffer {
  // 의존성 없이 XML plist 로 쓰고 plutil 로 바이너리 변환
  const TEXT_UUID = "6F0E7C2A-3B1D-4E8F-9A5C-2D4B6E8F0A1C";
  const MATCH_UUID = "1B7D3E5F-8A2C-4D6E-9F0A-3C5E7A9B1D2F";
  const GROUP_UUID = "9C2E4A6B-1D3F-4B5D-8E7F-0A2C4E6A8B0D";
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>WFWorkflowClientVersion</key><string>2605.0.5</string>
<key>WFWorkflowMinimumClientVersion</key><integer>900</integer>
<key>WFWorkflowMinimumClientVersionString</key><string>900</string>
<key>WFWorkflowIcon</key><dict><key>WFWorkflowIconStartColor</key><integer>4282601983</integer><key>WFWorkflowIconGlyphNumber</key><integer>59511</integer></dict>
<key>WFWorkflowImportQuestions</key><array/>
<key>WFWorkflowTypes</key><array/>
<key>WFWorkflowHasShortcutInputVariables</key><true/>
<key>WFWorkflowInputContentItemClasses</key><array><string>WFStringContentItem</string><string>WFRichTextContentItem</string><string>WFGenericFileContentItem</string></array>
<key>WFWorkflowNoInputBehavior</key><dict><key>Name</key><string>WFWorkflowNoInputBehaviorGetClipboard</string><key>Parameters</key><dict/></dict>
<key>WFWorkflowOutputContentItemClasses</key><array/>
<key>WFQuickActionSurfaces</key><array/>
<key>WFWorkflowActions</key><array>
<dict>
<key>WFWorkflowActionIdentifier</key><string>is.workflow.actions.detect.text</string>
<key>WFWorkflowActionParameters</key><dict>
<key>UUID</key><string>${TEXT_UUID}</string>
<key>WFInput</key><dict><key>Value</key><dict><key>Type</key><string>ExtensionInput</string></dict><key>WFSerializationType</key><string>WFTextTokenAttachment</string></dict>
</dict>
</dict>
<dict>
<key>WFWorkflowActionIdentifier</key><string>is.workflow.actions.text.match</string>
<key>WFWorkflowActionParameters</key><dict>
<key>UUID</key><string>${MATCH_UUID}</string>
<key>WFMatchTextPattern</key><string>${esc(FILTER)}</string>
<key>WFMatchTextCaseSensitive</key><false/>
<key>text</key><dict><key>Value</key><dict><key>string</key><string>\uFFFC</string><key>attachmentsByRange</key><dict><key>{0, 1}</key><dict><key>OutputUUID</key><string>${TEXT_UUID}</string><key>Type</key><string>ActionOutput</string><key>OutputName</key><string>Text</string></dict></dict></dict><key>WFSerializationType</key><string>WFTextTokenString</string></dict>
</dict>
</dict>
<dict>
<key>WFWorkflowActionIdentifier</key><string>is.workflow.actions.conditional</string>
<key>WFWorkflowActionParameters</key><dict>
<key>GroupingIdentifier</key><string>${GROUP_UUID}</string>
<key>WFControlFlowMode</key><integer>0</integer>
<key>WFCondition</key><integer>100</integer>
<key>WFInput</key><dict><key>Type</key><string>Variable</string><key>Variable</key><dict><key>Value</key><dict><key>OutputUUID</key><string>${MATCH_UUID}</string><key>Type</key><string>ActionOutput</string><key>OutputName</key><string>Matches</string></dict><key>WFSerializationType</key><string>WFTextTokenAttachment</string></dict></dict>
</dict>
</dict>
<dict>
<key>WFWorkflowActionIdentifier</key><string>is.workflow.actions.downloadurl</string>
<key>WFWorkflowActionParameters</key><dict>
<key>WFURL</key><string>${esc(url)}</string>
<key>WFHTTPMethod</key><string>POST</string>
<key>WFHTTPBodyType</key><string>JSON</string>
<key>ShowHeaders</key><false/>
<key>WFJSONValues</key><dict>
<key>Value</key><dict><key>WFDictionaryFieldValueItems</key><array><dict>
<key>WFItemType</key><integer>0</integer>
<key>WFKey</key><dict><key>Value</key><dict><key>string</key><string>text</string></dict><key>WFSerializationType</key><string>WFTextTokenString</string></dict>
<key>WFValue</key><dict><key>Value</key><dict><key>string</key><string>\uFFFC</string><key>attachmentsByRange</key><dict><key>{0, 1}</key><dict><key>OutputUUID</key><string>${TEXT_UUID}</string><key>Type</key><string>ActionOutput</string><key>OutputName</key><string>Text</string></dict></dict></dict><key>WFSerializationType</key><string>WFTextTokenString</string></dict>
</dict></array></dict>
<key>WFSerializationType</key><string>WFDictionaryFieldValue</string>
</dict>
</dict>
</dict>
<dict>
<key>WFWorkflowActionIdentifier</key><string>is.workflow.actions.conditional</string>
<key>WFWorkflowActionParameters</key><dict>
<key>GroupingIdentifier</key><string>${GROUP_UUID}</string>
<key>WFControlFlowMode</key><integer>2</integer>
</dict>
</dict>
</array>
</dict></plist>`;
  return Buffer.from(xml, "utf8");
}

export async function signedShortcut(forwardUrl: string): Promise<Buffer> {
  const hit = cache.get(forwardUrl);
  if (hit) return hit;
  if (process.platform !== "darwin") throw new Error("단축어 파일은 맥에서만 만들 수 있어요. 아이폰에서 직접 만들어 주세요 (보드 안내 참고)");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pa-sc-"));
  try {
    const raw = path.join(dir, "in.shortcut");
    const out = path.join(dir, "out.shortcut");
    fs.writeFileSync(raw, plist(forwardUrl));
    await exec("plutil", ["-convert", "binary1", raw]);
    await exec("shortcuts", ["sign", "--mode", "anyone", "--input", raw, "--output", out], { timeout: 60_000 });
    const buf = fs.readFileSync(out);
    cache.set(forwardUrl, buf);
    return buf;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
