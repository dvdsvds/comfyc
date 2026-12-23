/** 새 버전을 확인하고, 누르면 설치한 뒤 다시 켜요. */
import { Channel, invoke } from "@tauri-apps/api/core";
import * as vscode from "vscode";

export async function checkForUpdate(manual = false) {
  try {
    const version = await invoke<string | null>("update_check");
    if (!version) {
      if (manual) void vscode.window.showInformationMessage("이미 최신 버전이에요.");
      return;
    }
    if ((await vscode.window.showInformationMessage(`새 버전 ${version}이(가) 있어요.`, "업데이트", "나중에")) !== "업데이트") return;
    if (!(await vscode.workspace.saveAll(false))) return;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "업데이트" }, async (progress) => {
      const channel = new Channel<string>();
      channel.onmessage = (message) => progress.report({ message });
      await invoke("update_install", { progress: channel });
    });
  } catch (e) {
    // 인터넷이 없을 때마다 방해하지 않도록, 직접 확인했거나 설치하다가 실패했을 때만 알려요.
    const text = String(e);
    if (manual || !text.startsWith("업데이트를 확인하지")) void vscode.window.showErrorMessage(text);
  }
}
