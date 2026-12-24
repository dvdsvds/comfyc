/** 자동완성, 실시간 오류 표시, 정의로 이동, 코드 정리예요. Rust가 실행한 clangd에 연결해요. */
import { Channel, invoke } from "@tauri-apps/api/core";
import * as vscode from "vscode";
import {
  AbstractMessageReader,
  AbstractMessageWriter,
  BaseLanguageClient,
  RevealOutputChannelOn,
  type DataCallback,
  type LanguageClientOptions,
  type Message,
  type MessageTransports,
} from "vscode-languageclient/browser.js";
import { toNative } from "./native";
import { buildOptions } from "./settings";

type ServerEvent = { kind: "message" | "closed"; text: string };
interface Command { file: string; cwd: string; args: string[] }

let nextId = 1;

class Clangd extends BaseLanguageClient {
  protected async createMessageTransports(): Promise<MessageTransports> {
    const id = `language-${nextId++}`;
    let deliver: DataCallback | undefined;
    const waiting: Message[] = [];
    const reader = new (class extends AbstractMessageReader {
      listen(callback: DataCallback) {
        deliver = callback;
        waiting.splice(0).forEach(callback);
        return { dispose: () => { deliver = undefined; } };
      }
      closed() { this.fireClose(); }
    })();
    let queue: Promise<unknown> = Promise.resolve();
    const writer = new (class extends AbstractMessageWriter {
      write(message: Message) {
        const sent = queue.then(() => invoke<void>("debug_send", { id, message: JSON.stringify(message) }));
        queue = sent.catch((e) => this.fireError(e));
        return sent;
      }
      end() { void invoke("debug_stop", { id }); }
    })();
    const events = new Channel<ServerEvent>();
    events.onmessage = (e) => {
      if (e.kind === "closed") return reader.closed();
      const message = JSON.parse(e.text) as Message;
      if (deliver) deliver(message);
      else waiting.push(message);
    };
    await invoke("language_start", { id, events });
    return { reader, writer };
  }
}

export interface Language {
  /** 파일별로 지금 화면에 보이는 실시간 오류예요. */
  live: Map<string, vscode.Diagnostic[]>;
  /** 빌드한 뒤처럼 컴파일 방법이 바뀌었을 수 있을 때 다시 알려줘요. */
  refresh(document?: vscode.TextDocument): Promise<void>;
}

const isCode = (d: vscode.TextDocument) => d.uri.scheme === "file" && (d.languageId === "cpp" || d.languageId === "c");

export async function startLanguage(root: string, onDiagnostics: (uri: vscode.Uri) => void): Promise<Language> {
  const live: Language["live"] = new Map();
  const known = new Map<string, string>();
  const newest = new Map<string, number>();

  async function refresh(document = vscode.window.activeTextEditor?.document) {
    if (!document || !isCode(document)) return;
    const commands = await invoke<Command[]>("language_commands", { root, active: toNative(document.uri), options: buildOptions() });
    const changes: Record<string, { workingDirectory: string; compilationCommand: string[] }> = {};
    for (const { file, cwd, args } of commands) {
      const text = JSON.stringify([cwd, args]);
      if (known.get(file) === text) continue;
      known.set(file, text);
      for (const key of new Set([file, file.replace(/^[a-z]:/i, (d) => d.toLowerCase()), file.replace(/^[a-z]:/i, (d) => d.toUpperCase())])) {
        changes[key] = { workingDirectory: cwd, compilationCommand: args };
      }
    }
    if (Object.keys(changes).length === 0) return;
    await client.sendNotification("workspace/didChangeConfiguration", { settings: { compilationDatabaseChanges: changes } });
  }
  const quietRefresh = (document?: vscode.TextDocument) => refresh(document).catch((e) => console.warn(e));

  async function format(document: vscode.TextDocument, range?: vscode.Range) {
    const text = document.getText();
    const lines = range && [range.start.line + 1, range.end.line + 1];
    try {
      const tidy = await invoke<string>("format_code", { file: toNative(document.uri), text, lines: lines ?? null });
      const all = new vscode.Range(document.positionAt(0), document.positionAt(text.length));
      return tidy === text ? [] : [vscode.TextEdit.replace(all, tidy)];
    } catch (e) {
      void vscode.window.showErrorMessage(String(e));
      return [];
    }
  }

  // 실시간 오류 표시를 껐다 켜도 바로 바뀌게 마지막 결과를 가지고 있어요.
  const received = new Map<string, { uri: vscode.Uri; diagnostics: vscode.Diagnostic[]; next: (uri: vscode.Uri, d: vscode.Diagnostic[]) => void }>();
  function publish(key: string) {
    const { uri, diagnostics, next } = received.get(key)!;
    const shown = vscode.workspace.getConfiguration("comfyc.analysis").get("liveErrors", true) ? diagnostics : [];
    live.set(key, shown);
    next(uri, shown);
    onDiagnostics(uri);
  }
  vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration("comfyc.analysis")) for (const key of received.keys()) publish(key);
    if (e.affectsConfiguration("comfyc.build")) void quietRefresh();
  });

  const options: LanguageClientOptions = {
    documentSelector: [{ scheme: "file", language: "cpp" }, { scheme: "file", language: "c" }],
    outputChannelName: "C/C++ 분석",
    revealOutputChannelOn: RevealOutputChannelOn.Never,
    uriConverters: {
      code2Protocol: (uri) => uri.toString(),
      // clangd는 C:, VS Code는 c: 로 적어요. 같은 파일이 두 번 열리지 않게 맞춰요.
      protocol2Code: (text) => vscode.Uri.parse(vscode.Uri.parse(text).toString()),
    },
    middleware: {
      didOpen: async (document, next) => { await quietRefresh(document); await next(document); },
      didSave: async (document, next) => { await next(document); await quietRefresh(document); },
      handleDiagnostics: async (uri, all, next) => {
        // 헤더 하나가 여러 헤더를 묶어 주는 라이브러리에서는 "안 쓰는 헤더" 경고가 자주 틀려요.
        const diagnostics = all.filter((d) => (typeof d.code === "object" ? d.code.value : d.code) !== "unused-includes");
        const key = uri.toString();
        const turn = (newest.get(key) ?? 0) + 1;
        newest.set(key, turn);
        const hints = diagnostics.length ? await invoke<(string | null)[]>("explain", { messages: diagnostics.map((d) => d.message) }) : [];
        if (newest.get(key) !== turn) return; // 기다리는 동안 더 새로운 결과가 왔어요.
        diagnostics.forEach((d, i) => { if (hints[i]) d.message += `\n→ ${hints[i]}`; });
        received.set(key, { uri, diagnostics, next });
        publish(key);
      },
      provideDocumentLinks: () => [], // #include마다 밑줄이 생겨서 꺼요. Ctrl+클릭과 F12로 열 수 있어요.
      provideDocumentFormattingEdits: (document) => format(document),
      provideDocumentRangeFormattingEdits: (document, range) => format(document, range),
    },
  };
  const client = new Clangd("clangd", "C/C++ 분석", options);
  await client.start();

  // 터미널에서 stoke build를 해도 바뀐 컴파일 방법을 바로 다시 읽어요.
  let seen = "";
  setInterval(async () => {
    const document = vscode.window.activeTextEditor?.document;
    if (!document || !isCode(document)) return;
    const stamps: string[] = [];
    for (let dir = vscode.Uri.joinPath(document.uri, ".."); ; dir = vscode.Uri.joinPath(dir, "..")) {
      // 빌드가 실패하면 빌드 폴더에만 있어요.
      for (const place of ["", ".stoke/build/debug", ".stoke/build/release"]) {
        const file = vscode.Uri.joinPath(dir, place, "compile_commands.json");
        const mtime = await vscode.workspace.fs.stat(file).then((s) => s.mtime, () => 0);
        if (mtime) stamps.push(`${file}:${mtime}`);
      }
      if (toNative(dir).length <= root.length) break;
    }
    const now = stamps.join("|");
    if (now === seen) return;
    seen = now;
    await quietRefresh(document);
  }, 3000);
  return { live, refresh: quietRefresh };
}
