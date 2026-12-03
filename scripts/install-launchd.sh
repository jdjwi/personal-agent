#!/bin/bash
# Mac 로그인 시 봇을 자동 실행하고, 죽으면 다시 띄우는 launchd 등록 스크립트.
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE="${NODE:-$HOME/.local/node/bin/node}"
LABEL="com.kakao-agent.bot"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

case "$DIR" in
  */conductor/workspaces/*) echo "⚠️  Conductor 워크스페이스 안에서 실행 중입니다. 워크스페이스를 지우면 봇도 멈춥니다. 먼저 ~/kakao-agent 같은 곳으로 복사하세요." >&2; exit 1;;
esac
[ -f "$DIR/.env" ] || { echo ".env 가 없습니다. .env.example 을 복사해서 채우세요." >&2; exit 1; }
mkdir -p "$DIR/data" "$HOME/Library/LaunchAgents"

cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string><string>-i</string>
    <string>$NODE</string><string>--env-file=.env</string><string>src/index.ts</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$DIR/data/bot.log</string>
  <key>StandardErrorPath</key><string>$DIR/data/bot.log</string>
</dict>
</plist>
PL

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "등록 완료. 로그: tail -f $DIR/data/bot.log"
echo "끄기: launchctl bootout gui/$(id -u)/$LABEL"
