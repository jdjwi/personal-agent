#!/bin/bash
# '건강 연결' 아이폰 앱을 이 맥에서 빌드해서 아이폰에 설치한다 (애플 개발자 유료 등록 없이, 무료 Apple ID 로).
#
#   bash scripts/ios-install.sh            빌드 + 설치 (아이폰이 케이블이나 같은 와이파이로 연결돼 있어야 함)
#   bash scripts/ios-install.sh --weekly   위와 같고, 6일마다 알아서 다시 설치하도록 등록 (무료 서명은 7일이면 만료)
#   bash scripts/ios-install.sh --check    준비 상태만 확인
#
# 처음 한 번 필요한 것 (ios/README.md 참고):
#   1) App Store 에서 Xcode 설치 → 한 번 열어서 추가 구성요소 설치
#   2) Xcode → 설정 → 계정 → + → Apple ID 로그인 (무료 '개인 팀'이 생김)
#   3) 아이폰을 케이블로 맥에 연결 → '이 컴퓨터를 신뢰' → 아이폰 설정 → 개인정보 보호 및 보안 → 개발자 모드 켜기
#   4) 설치 후 아이폰 설정 → 일반 → VPN 및 기기 관리 → 내 Apple ID 개발자 앱 '신뢰'
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT="$ROOT/ios/HealthLink/HealthLink.xcodeproj"
BUILD="$ROOT/data/ios-build"
LOG="$ROOT/data/ios-install.log"
LABEL="com.personal-agent.ios-reinstall"
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
mkdir -p "$ROOT/data"

say() { echo "▶ $*"; }
fail() { echo "✗ $*" >&2; [ "${WEEKLY_RUN:-}" = 1 ] && osascript -e "display notification \"$*\" with title \"건강 연결 앱 재설치 실패\"" 2>/dev/null || true; exit 1; }

# ── 1. Xcode ──
[ -d "$DEVELOPER_DIR" ] || fail "Xcode 가 없어요. App Store 에서 Xcode 를 설치하고 한 번 열어 주세요."
xcodebuild -version >/dev/null 2>&1 || fail "Xcode 를 한 번 열어서 라이선스 동의·추가 구성요소 설치를 마쳐 주세요."

# ── 2. 팀 (Xcode 에 로그인한 Apple ID 의 개인 팀) ──
TEAM="${TEAM_ID:-}"
if [ -z "$TEAM" ]; then
  TEAM="$(defaults read com.apple.dt.Xcode IDEProvisioningTeamByIdentifier 2>/dev/null | grep -m1 -E 'teamID' | sed -E 's/.*= "?([A-Z0-9]{10})"?;/\1/' || true)"
fi
if [ -z "$TEAM" ]; then
  TEAM="$(defaults read com.apple.dt.Xcode IDEProvisioningTeams 2>/dev/null | grep -m1 -E 'teamID' | sed -E 's/.*= "?([A-Z0-9]{10})"?;/\1/' || true)"
fi
if [ -z "$TEAM" ]; then
  # 이미 만든 개발 인증서가 있으면 거기서 (OU = 팀 ID)
  TEAM="$(security find-certificate -a -c "Apple Development" -p 2>/dev/null | openssl x509 -noout -subject 2>/dev/null | sed -nE 's/.*OU ?= ?([A-Z0-9]{10}).*/\1/p' | head -1 || true)"
fi
[ -n "$TEAM" ] || fail "Xcode 에 Apple ID 가 로그인돼 있지 않아요. Xcode → 설정 → 계정 → + 로 로그인해 주세요. (또는 TEAM_ID=XXXXXXXXXX 로 지정)"
LOWER="$(echo "$TEAM" | tr 'A-Z' 'a-z')"
BUNDLE="${BUNDLE_ID:-dev.personalagent.healthlink.$LOWER}"

# ── 3. 아이폰 ──
JSON="$(mktemp)"
xcrun devicectl list devices --json-output "$JSON" >/dev/null 2>&1 || true
UDID="${DEVICE_ID:-$(python3 -I - "$JSON" <<'PY'
import json, sys
try:
    devs = json.load(open(sys.argv[1]))["result"]["devices"]
except Exception:
    devs = []
phones = [d for d in devs if d.get("hardwareProperties", {}).get("deviceType") == "iPhone" and d.get("hardwareProperties", {}).get("reality") == "physical"]
# 지금 닿는 것(케이블·와이파이) 먼저
phones.sort(key=lambda d: d.get("connectionProperties", {}).get("tunnelState") != "connected")
print(phones[0]["hardwareProperties"]["udid"] if phones else "")
PY
)}"
rm -f "$JSON"
[ -n "$UDID" ] || fail "아이폰을 못 찾았어요. 케이블로 맥에 연결하고 '이 컴퓨터를 신뢰'를 눌러 주세요."

# 개발자 모드 (꺼져 있으면 아이폰에 설치할 수 없음)
DM="$(xcrun devicectl device info details --device "$UDID" --json-output /dev/stdout 2>/dev/null | python3 -I -c 'import json,sys
try: print(json.load(sys.stdin)["result"]["deviceProperties"].get("developerModeStatus",""))
except Exception: print("")' || true)"
if [ "$DM" = "disabled" ]; then
  fail "아이폰 개발자 모드가 꺼져 있어요. 아이폰 설정 → 개인정보 보호 및 보안 → 맨 아래 '개발자 모드' 켜기 → 재시동 → '켜기'."
fi

if [ "${1:-}" = "--check" ]; then
  echo "✓ Xcode: $(xcodebuild -version | head -1) · 팀: $TEAM · 아이폰: $UDID · 번들: $BUNDLE"
  exit 0
fi

# ── 4. 빌드 (백그라운드 전달 권한이 무료 팀에서 거절되면 기본 권한으로 다시) ──
build() {
  xcodebuild -project "$PROJECT" -scheme HealthLink -configuration Release \
    -destination "id=$UDID" -derivedDataPath "$BUILD" \
    -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
    DEVELOPMENT_TEAM="$TEAM" PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE" CODE_SIGN_ENTITLEMENTS="$1" \
    build >"$LOG" 2>&1
}
say "빌드 (팀 $TEAM, 번들 $BUNDLE)"
if ! build HealthLink/HealthLink.entitlements; then
  if grep -qiE "healthkit.background-delivery" "$LOG" && grep -qiE "provisioning profile|entitlement" "$LOG"; then
    say "백그라운드 전달 권한이 거절돼서 기본 권한으로 다시 빌드 (앱을 열 때·한두 시간마다 보냄)"
    build HealthLink/HealthLink-basic.entitlements || fail "빌드 실패. $LOG 마지막 부분을 확인해 주세요."
  else
    tail -n 30 "$LOG" >&2
    fail "빌드 실패. $LOG 를 확인해 주세요."
  fi
fi
APP="$BUILD/Build/Products/Release-iphoneos/HealthLink.app"
[ -d "$APP" ] || fail "빌드 결과물이 없어요: $APP"

# ── 5. 설치 ──
say "아이폰에 설치"
xcrun devicectl device install app --device "$UDID" "$APP" >>"$LOG" 2>&1 || fail "설치 실패 (아이폰 잠금을 풀고, 개발자 모드가 켜져 있는지 확인). $LOG 참고"
echo "✓ 설치 완료 $(date '+%m/%d %H:%M'). 처음이면 아이폰 설정 → 일반 → VPN 및 기기 관리 → 개발자 앱 '신뢰'." | tee -a "$LOG"

# ── 6. 6일마다 다시 설치 (무료 서명은 7일 뒤 만료 → 앱이 안 열림) ──
if [ "${1:-}" = "--weekly" ]; then
  PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
  cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$ROOT/scripts/ios-install.sh</string></array>
  <key>EnvironmentVariables</key><dict><key>WEEKLY_RUN</key><string>1</string><key>TEAM_ID</key><string>$TEAM</string><key>DEVICE_ID</key><string>$UDID</string><key>PATH</key><string>/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>StartInterval</key><integer>518400</integer>
  <key>StandardOutPath</key><string>$ROOT/data/ios-reinstall.out</string>
  <key>StandardErrorPath</key><string>$ROOT/data/ios-reinstall.out</string>
</dict></plist>
EOF
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  echo "✓ 6일마다 자동 재설치 등록 ($LABEL). 그때 아이폰이 같은 와이파이에 있고 맥이 켜져 있어야 해요. 실패하면 맥 알림이 떠요."
fi
