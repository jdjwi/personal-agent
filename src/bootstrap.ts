// 가장 먼저 import 할 것. .env 의 "vault:NAME" 참조를 실제 값으로 풀어 process.env 에 넣는다.
// (Anthropic SDK 처럼 env 를 직접 읽는 라이브러리를 위해. 값은 메모리에만 있고 로그·모델로 나가지 않음)
import { deref } from "./vault.ts";

const SECRET_ENV = ["ANTHROPIC_API_KEY", "SMTP_PASS", "GCAL_TOKEN", "GATEWAY_TOKEN"];
for (const key of SECRET_ENV) {
  const v = process.env[key];
  if (v?.startsWith("vault:")) process.env[key] = deref(v, `env:${key}`);
}
