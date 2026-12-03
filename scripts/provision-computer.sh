#!/bin/bash
# 개인 클라우드 컴퓨터 준비 (Ubuntu 22.04/24.04, 새 VM 에서 root 로 한 번 실행 — cloud-init user-data 로 넣어도 됨)
#   curl -fsSL <이 파일 URL> | sudo bash -s -- "<에이전트용 SSH 공개키 한 줄>"
# 하는 일: 권한이 작은 전용 계정 'agent' 생성, Node.js LTS + 헤드리스 Chromium(Playwright) 설치, SSH 키 등록.
# 하지 않는 일: 비밀번호 로그인 허용, 포트 개방 (SSH 22 외에는 아무것도 열지 않음)
set -euo pipefail
PUBKEY="${1:?에이전트용 SSH 공개키를 인자로 주세요}"
PW_MCP="${PLAYWRIGHT_MCP_PKG:-@playwright/mcp@0.0.86}"

id agent >/dev/null 2>&1 || useradd -m -s /bin/bash agent
install -d -m 700 -o agent -g agent /home/agent/.ssh
echo "$PUBKEY" > /home/agent/.ssh/authorized_keys
chown agent:agent /home/agent/.ssh/authorized_keys && chmod 600 /home/agent/.ssh/authorized_keys

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl gnupg fonts-noto-cjk
if ! command -v node >/dev/null || [ "$(node -v | cut -c2- | cut -d. -f1)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
# 브라우저와 의존 패키지 (한글 폰트 포함 — 홈택스 등 한글 사이트 렌더링)
npx -y playwright@latest install-deps chromium
sudo -u agent -H bash -c "npx -y playwright@latest install chromium && npx -y $PW_MCP --help >/dev/null"

# 비밀번호 SSH 로그인 끄기 (키 로그인만)
sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config
systemctl reload ssh || systemctl reload sshd || true
echo "✓ 준비 완료: agent@$(hostname -I | awk '{print $1}')"
