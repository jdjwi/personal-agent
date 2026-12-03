#!/bin/bash
# 저장소(유일한 원본) → 실행 위치(DEPLOY_DIR)로 배포. data/ 와 .env 는 실행 위치 것을 그대로 둔다.
#   bash scripts/deploy.sh            (기본 DEPLOY_DIR=~/kakao-agent)
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${DEPLOY_DIR:-$HOME/kakao-agent}"
LABEL="${LAUNCHD_LABEL:-com.kakao-agent.bot}"
export PATH="$HOME/.local/node/bin:$PATH"

echo "▶ 검사 (타입체크 + 단위 테스트)"
(cd "$SRC" && npx tsc --noEmit && node --test --test-concurrency=1 test/ >/dev/null)

echo "▶ 보드 화면 빌드 (web/dist)"
(cd "$SRC/web" && { [ -d node_modules ] || npm ci --silent; } && npm run build >/dev/null)

echo "▶ 복사 $SRC → $DEST"
mkdir -p "$DEST"
rsync -a --delete \
  --exclude node_modules --exclude data --exclude .env --exclude '*.tmp.ts' \
  "$SRC"/ "$DEST"/

echo "▶ 자기소개(버전·변경 내역) 갱신 → data/whats-new.md"
mkdir -p "$DEST/data"
VER="$(node -p "require('$SRC/package.json').version")"
{ echo "버전: personal-agent $VER (배포 $(date +%Y-%m-%d))."; cat "$SRC/docs/whats-new.md"; } > "$DEST/data/whats-new.md"

echo "▶ 의존성 설치 (package-lock 그대로)"
(cd "$DEST" && npm ci --silent)

if launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
  echo "▶ 재시작 $LABEL"
  touch "$DEST/data/.deploying"   # 의도한 재시작이라 '계속 재시작' 알림에서 빼기
  launchctl kickstart -k "gui/$(id -u)/$LABEL"
  for i in $(seq 1 40); do
    tail -n 5 "$DEST/data/bot.log" 2>/dev/null | grep -q "단톡방 연결\|시작 실패" && break
    sleep 1
  done
  tail -n 3 "$DEST/data/bot.log"
fi
echo "✓ 배포 완료"
