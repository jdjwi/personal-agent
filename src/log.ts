/** 모든 로그 줄 앞에 시각을 붙임 (bot.log 에서 언제 일어난 일인지 바로 보이게) */
export const log = (...args: unknown[]) => console.log(new Date().toISOString(), ...args);
