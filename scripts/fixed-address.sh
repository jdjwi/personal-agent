#!/bin/bash
# 보드 고정 주소 만들기 (무료, 도메인 필요 없음): Tailscale Funnel → https://<이름>.<tailnet>.ts.net
#
#   npm run fixed-address            # 설치된 에이전트 폴더(기본 ~/kakao-agent)에 설정
#   DEST=/다른/폴더 npm run fixed-address
#
# 하는 일
#  1. tailscale/tailscaled 준비 (PATH 에 있으면 그대로, 없으면 Go 로 data/bin 에 빌드 — 관리자 권한 필요 없음)
#  2. tailscaled 를 사용자 서비스로 등록 (userspace 모드, 맥은 launchd · 리눅스는 systemd --user)
#  3. 로그인 (처음 한 번 — 링크가 뜨면 브라우저에서 구글 등으로 로그인)
#  4. Funnel 켜기 (처음 한 번 — 링크가 뜨면 'Enable Funnel' 클릭)
#  5. .env 에 BOARD_URL=https://… 쓰고 에이전트 다시 켜기
# 주소는 기기 이름(personal-agent)과 tailnet 이름으로 정해져서 다시 켜도 안 바뀐다.
set -euo pipefail

DEST="${DEST:-$HOME/kakao-agent}"
PORT="$(grep -E '^GATEWAY_PORT=' "$DEST/.env" 2>/dev/null | cut -d= -f2 || true)"; PORT="${PORT:-18790}"
HOSTNAME_TS="${TS_HOSTNAME:-personal-agent}"
BIN="$DEST/data/bin"
STATE="$DEST/data/tailscale"
SOCK="$STATE/tailscaled.sock"
mkdir -p "$BIN" "$STATE"

# 1. 프로그램 준비
if [ ! -x "$BIN/tailscale" ] || [ ! -x "$BIN/tailscaled" ]; then
  if ! command -v go >/dev/null; then
    GO_DIR="$HOME/.local/go"
    if [ ! -x "$GO_DIR/bin/go" ]; then
      V="$(curl -fsSL 'https://go.dev/VERSION?m=text' | head -1)"
      OS="$(uname -s | tr 'A-Z' 'a-z')"; ARCH="$(uname -m)"; [ "$ARCH" = x86_64 ] && ARCH=amd64; [ "$ARCH" = aarch64 ] && ARCH=arm64
      echo "Go $V 받는 중…"
      mkdir -p "$HOME/.local"; curl -fsSL "https://go.dev/dl/$V.$OS-$ARCH.tar.gz" | tar -xz -C "$HOME/.local"
    fi
    export PATH="$GO_DIR/bin:$PATH"
  fi
  echo "tailscale 빌드 중 (1~3분)…"
  GOPATH="$HOME/.local/gopath" GOBIN="$BIN" go install tailscale.com/cmd/tailscale@latest tailscale.com/cmd/tailscaled@latest
fi
cat > "$BIN/ts" <<EOF
#!/bin/sh
exec "$BIN/tailscale" --socket="$SOCK" "\$@"
EOF
chmod +x "$BIN/ts"
TS="$BIN/ts"

# 2. 사용자 서비스
ARGS=("$BIN/tailscaled" --tun=userspace-networking "--statedir=$STATE" "--socket=$SOCK" --port=0)
if [ "$(uname -s)" = Darwin ]; then
  LABEL=com.kakao-agent.tailscaled
  PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    echo "<plist version=\"1.0\"><dict><key>Label</key><string>$LABEL</string><key>ProgramArguments</key><array>"
    for a in "${ARGS[@]}"; do echo "<string>$a</string>"; done
    echo "</array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/>"
    echo "<key>StandardOutPath</key><string>$STATE/tailscaled.log</string><key>StandardErrorPath</key><string>$STATE/tailscaled.log</string></dict></plist>"
  } > "$PLIST"
  launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || launchctl bootstrap "gui/$(id -u)" "$PLIST"
else
  UNIT="$HOME/.config/systemd/user/pa-tailscaled.service"
  mkdir -p "$(dirname "$UNIT")"
  printf '[Unit]\nDescription=tailscaled (personal-agent)\n[Service]\nExecStart=%s\nRestart=always\n[Install]\nWantedBy=default.target\n' "${ARGS[*]}" > "$UNIT"
  systemctl --user daemon-reload && systemctl --user enable --now pa-tailscaled.service
  loginctl enable-linger "$USER" 2>/dev/null || true
fi
for _ in $(seq 1 20); do [ -S "$SOCK" ] && break; sleep 0.5; done

# 3. 로그인 (이미 돼 있으면 바로 지나감)
if ! "$TS" status >/dev/null 2>&1; then
  echo; echo "▶ 아래 링크를 열어 로그인하고 'Connect' 를 눌러 주세요."
  "$TS" up --hostname="$HOSTNAME_TS"
fi

# 4. Funnel (처음이면 켜는 링크가 뜨고, 켤 때까지 기다림)
echo; echo "▶ Funnel 을 켜는 중… 링크가 뜨면 열어서 'Enable Funnel' 을 눌러 주세요."
"$TS" funnel --bg "$PORT"

URL="https://$("$TS" status --json | python3 -c 'import json,sys;print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')"

# 5. .env 에 기록하고 에이전트 다시 켜기
if [ -f "$DEST/.env" ]; then
  if grep -qE '^BOARD_URL=' "$DEST/.env"; then
    sed -i.bak -E "s#^BOARD_URL=.*#BOARD_URL=$URL#" "$DEST/.env"
  else
    printf '\n# 고정 주소 (Tailscale Funnel)\nBOARD_URL=%s\n' "$URL" >> "$DEST/.env"
  fi
fi
if [ "$(uname -s)" = Darwin ] && launchctl print "gui/$(id -u)/com.kakao-agent.bot" >/dev/null 2>&1; then
  touch "$DEST/data/.deploying"
  launchctl kickstart -k "gui/$(id -u)/com.kakao-agent.bot"
fi

echo; echo "✅ 고정 주소: $URL"
echo "   구글 등 OAuth 앱을 직접 등록했다면 리디렉션 주소에 $URL/oauth/callback 도 추가하세요."
