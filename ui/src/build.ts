/** F5(빌드하고 실행하거나 디버깅)와 처음 켤 때의 도구 설치예요. */
import { Channel, invoke } from "@tauri-apps/api/core";
import { getService } from "@codingame/monaco-vscode-api";
import { CommandsRegistry } from "@codingame/monaco-vscode-api/vscode/vs/platform/commands/common/commands";
import type { ITerminalInstance } from "@codingame/monaco-vscode-api/vscode/vs/workbench/contrib/terminal/browser/terminal";
import { ITerminalService } from "@codingame/monaco-vscode-terminal-service-override";
import * as vscode from "vscode";
import { registerDebugger } from "./debug";
import { startGit } from "./git";
import { startLanguage, type Language } from "./language";
import { toNative, toUri } from "./native";
import { buildOptions } from "./settings";
import { checkForUpdate } from "./update";

interface Diagnostic { file: string; line: number; column: number; severity: "error" | "warning"; message: string; hint: string | null }
export interface Launch { program: string; args: string[]; cwd: string }
interface BuildResult {
  ok: boolean;
  launch: Launch;
  diagnostics: Diagnostic[];
  output: string;
}

const baseName = (path: string) => path.split(/[\\/]/).pop()!;

export function activate(root: string) {
  const problems = vscode.languages.createDiagnosticCollection("build");
  const log = vscode.window.createOutputChannel("빌드");
  const statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
  let terminal: ITerminalInstance | undefined;
  let lastFile: string | undefined;
  let ready = false;
  let busy = false;
  let language: Language | undefined;

  const remember = (e?: vscode.TextEditor) => { if (e?.document.uri.scheme === "file") lastFile = toNative(e.document.uri); };
  remember(vscode.window.activeTextEditor);
  vscode.window.onDidChangeActiveTextEditor(remember);

  const setRunning = (on: boolean) => vscode.commands.executeCommand("setContext", "comfyc.running", on);

  async function stop() {
    if (vscode.debug.activeDebugSession) await vscode.debug.stopDebugging();
    const old = terminal;
    terminal = undefined;
    if (old) {
      const gone = old.exitCode === undefined ? new Promise<void>((done) => { old.onExit(() => done()); setTimeout(done, 6000); }) : undefined;
      old.dispose();
      await gone; // 실행 중인 .exe가 잠겨서 빌드가 실패하는 것을 막아요.
    }
    await setRunning(false);
  }

  /** 실시간 오류에 이미 있는 것은 두 번 보여주지 않아요. */
  const withoutLive = (uri: vscode.Uri, items: readonly vscode.Diagnostic[]) => {
    const live = language?.live.get(uri.toString()) ?? [];
    return items.filter((d) => !live.some((l) => l.severity === d.severity && l.range.start.line === d.range.start.line));
  };
  vscode.workspace.onDidChangeTextDocument((e) => { if (e.contentChanges.length) problems.delete(e.document.uri); });

  function show(result: BuildResult) {
    const byFile = new Map<string, vscode.Diagnostic[]>();
    for (const d of result.diagnostics) {
      const at = new vscode.Position(Math.max(0, d.line - 1), Math.max(0, d.column - 1));
      const doc = vscode.workspace.textDocuments.find((x) => x.uri.toString() === toUri(d.file).toString());
      const range = doc?.getWordRangeAtPosition(at) ?? new vscode.Range(at, at.translate(0, 1));
      const item = new vscode.Diagnostic(
        range,
        d.hint ? `${d.message}\n→ ${d.hint}` : d.message,
        d.severity === "error" ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning,
      );
      item.source = "C++";
      byFile.set(d.file, [...(byFile.get(d.file) ?? []), item]);
    }
    problems.clear();
    for (const [file, items] of byFile) {
      const uri = vscode.Uri.parse(toUri(file).toString());
      problems.set(uri, withoutLive(uri, items));
    }
  }

  async function openTerminal(name: string, { program, args, cwd }: Launch) {
    const terminals = await getService(ITerminalService);
    const instance = await terminals.createTerminal({
      config: { name, executable: program, args, cwd: toUri(cwd), waitOnExit: true },
    });
    terminal = instance;
    instance.onExit(() => { if (terminal === instance) void setRunning(false); });
    instance.onDisposed(() => { if (terminal === instance) { terminal = undefined; void setRunning(false); } });
    await setRunning(true);
    terminals.setActiveInstance(instance);
    await terminals.revealActiveTerminal();
    // 바로 cin 입력을 할 수 있게 해요. 터미널이 준비될 때까지 디버거를 기다리게 하지는 않아요.
    void instance.focusWhenReady(true);
  }

  registerDebugger(openTerminal);

  /** 중단점이 있으면 디버깅하고, 없으면 바로 실행해요. */
  const start = () => run(vscode.debug.breakpoints.some((b) => b.enabled));

  async function run(debug = false) {
    if (busy) return;
    if (!ready) return void vscode.window.showInformationMessage("컴파일러 설치 중입니다. 설치가 완료된 후 다시 실행하세요.");
    if (!lastFile) return void vscode.window.showInformationMessage("실행할 C 또는 C++ 파일을 여세요.");
    const active = lastFile;
    busy = true;
    try {
      await stop();
      await vscode.workspace.saveAll(false);
      statusItem.text = "$(sync~spin) 빌드 중";
      statusItem.show();
      const started = performance.now();
      const result = await invoke<BuildResult>("build_project", { root, active, options: buildOptions() });
      const name = baseName(result.launch.cwd);
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      show(result);
      void language?.refresh(); // stoke가 컴파일 방법을 바꿨을 수 있어요.
      log.clear();
      log.append(result.output || "빌드 완료\n");
      statusItem.text = result.ok ? `$(check) ${name} 빌드 완료 (${seconds}초)` : `$(error) ${name} 빌드 실패`;
      if (!result.ok) {
        const first = result.diagnostics.find((d) => d.severity === "error");
        if (!first) return log.show(true);
        // 프로그램이 켜져 있어서 실패한 것은 고칠 코드가 없으니 알림만 보여줘요.
        if (/cannot open output file/i.test(first.message) && first.hint) return void vscode.window.showErrorMessage(first.hint);
        const at = new vscode.Position(first.line - 1, Math.max(0, first.column - 1));
        await vscode.window.showTextDocument(vscode.Uri.parse(toUri(first.file).toString()), { selection: new vscode.Range(at, at) });
        await vscode.commands.executeCommand("workbench.actions.view.problems", { preserveFocus: true });
        return;
      }
      if (debug) {
        const { program, cwd } = await invoke<Launch>("debug_target", { root, active, launch: result.launch });
        await vscode.debug.startDebugging(undefined, {
          type: "comfyc",
          request: "launch",
          name,
          program,
          cwd,
          runInTerminal: true, // 디버깅 중에도 터미널에서 cin 입력을 받을 수 있어요.
          internalConsoleOptions: "neverOpen",
        });
        return;
      }
      await openTerminal(name, result.launch);
    } catch (e) {
      statusItem.text = "$(error) 빌드 실패";
      void vscode.window.showErrorMessage(e instanceof Error ? e.message : String(e));
    } finally {
      busy = false;
    }
  }

  async function prepare() {
    const have = await invoke<{ compiler: boolean; git: boolean }>("tools_ready");
    ready = have.compiler;
    if (have.compiler && have.git) return;
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "개발 환경 설치" }, async (progress) => {
        for (const name of ["compiler", "git"] as const) {
          if (have[name]) continue;
          const channel = new Channel<string>();
          channel.onmessage = (message) => progress.report({ message });
          await invoke("install_tool", { name, progress: channel });
          if (name === "compiler") ready = true;
        }
      });
      void vscode.window.showInformationMessage("개발 환경 설치 완료. 기존 터미널은 다시 여세요.");
    } catch (e) {
      if ((await vscode.window.showErrorMessage(String(e), "다시 시도")) === "다시 시도") await prepare();
    }
  }

  vscode.commands.registerCommand("comfyc.start", start);
  vscode.commands.registerCommand("comfyc.run", () => run());
  vscode.commands.registerCommand("comfyc.stop", stop);
  // launch.json 없이도 되도록 실행 메뉴의 "디버깅 시작"과 "디버깅 없이 실행"을 바꿔요.
  CommandsRegistry.registerCommand("workbench.action.debug.start", start);
  CommandsRegistry.registerCommand("workbench.action.debug.run", () => run());
  void setRunning(false);
  vscode.commands.registerCommand("comfyc.update", () => checkForUpdate(true));
  void prepare().then(async () => {
    startGit(root);
    void (vscode.workspace.getConfiguration("comfyc.update").get("checkOnStart", true) && checkForUpdate());
    if (!ready) return;
    try {
      language = await startLanguage(root, (uri) => {
        const old = problems.get(uri);
        if (old?.length) problems.set(uri, withoutLive(uri, old));
      });
    } catch (e) {
      void vscode.window.showErrorMessage(`코드 자동 완성을 시작하지 못했습니다. ${String(e)}`);
    }
  });
}
