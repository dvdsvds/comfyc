// 터미널 글꼴 기능이 Node.js 전용 모듈을 불러와서, 아무 일도 하지 않는 것으로 대신해요.
const none = { hasSubscribers: false };
export const channel = () => none;
export const tracingChannel = () => none;
