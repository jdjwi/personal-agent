// 봇 계정이 들어가 있는 카톡방 목록 (chat_id 확인용)
import { KakaoTalkClient } from "agent-messenger/kakaotalk";

const client = await new KakaoTalkClient().login();
const chats = await client.getChats({ all: true, resolveTitles: true });
for (const c of chats) {
  console.log(`${c.chat_id}\t${c.type}\t${c.active_members}명\t${c.title ?? c.display_name ?? ""}`);
}
client.close();
