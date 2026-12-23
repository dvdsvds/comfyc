import { invoke } from "@tauri-apps/api/core";
import "./style.css";

const report = (e: unknown) => {
  if (e instanceof Error && e.name === "Canceled") return; // 검색어를 바꾸면 늘 나는 정상적인 취소예요.
  void invoke("log_error", { message: e instanceof Error ? `${e.message}\n${e.stack}` : String(e) }).catch(() => {});
};
for (const level of ["error", "warn"] as const) {
  const original = console[level];
  console[level] = (...args: unknown[]) => { original(...args); args.forEach(report); };
}
window.addEventListener("error", (e) => report(e.error ?? e.message));
window.addEventListener("unhandledrejection", (e) => report(e.reason));

// 한국어는 VS Code 코드보다 먼저 불러와야 적용돼요.
await import("@codingame/monaco-vscode-language-pack-ko");
await import("./workbench");
