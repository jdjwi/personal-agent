#!/bin/bash
# 봇 계정의 "메인 폰"인 안드로이드 에뮬레이터(kakao-bot)를 띄움. 재인증할 때만 필요하고 평소엔 꺼 둬도 됨.
export ANDROID_HOME="$HOME/Library/Android/sdk"
mkdir -p "$HOME/Library/Android/logs"
nohup "$ANDROID_HOME/emulator/emulator" -avd kakao-bot -no-boot-anim > "$HOME/Library/Android/logs/kakao-bot-emulator.log" 2>&1 &
disown
echo "에뮬레이터 시작됨 (창이 곧 뜹니다). 끄기: $ANDROID_HOME/platform-tools/adb emu kill"
