/** VS Code 터미널을 Rust의 실제 터미널에 연결해요. */
import { Channel, invoke } from "@tauri-apps/api/core";
import type { IProcessReadyEvent } from "@codingame/monaco-vscode-api/vscode/vs/platform/terminal/common/terminal";
import { Emitter } from "@codingame/monaco-vscode-api/vscode/vs/base/common/event";
import {
  type ITerminalChildProcess,
  SimpleTerminalBackend,
  SimpleTerminalProcess,
} from "@codingame/monaco-vscode-terminal-service-override";

const isWindows = navigator.userAgent.includes("Windows");
const SHELL = isWindows ? "powershell.exe" : "bash";
let nextId = 1;
const windowsBuild = invoke<number>("windows_build");

interface Launch { program: string; args: string[]; cwd: string }

class NativeProcess extends SimpleTerminalProcess {
  private readonly slot: string;
  private readonly exit = new Emitter<number | undefined>();
  override onProcessExit = this.exit.event;
  private readonly ready = new Emitter<IProcessReadyEvent>();
  override onProcessReady = this.ready.event;
  private readonly decoder = new TextDecoder();
  // 화면이 그린 만큼만 Rust에 알려줘서, 무한 출력에도 IDE가 멈추지 않아요.
  private readonly unread: { chars: number; bytes: number }[] = [];
  private acked = 0;

  constructor(
    id: number,
    cwd: string,
    private readonly data: Emitter<string>,
    private readonly launch: Launch | null, 
    private cols: number,
    private rows: number,
  ) {
    super(id, id, cwd, data.event);
    this.slot = `terminal-${id}`;
  }

  async start() {
    const events = new Channel<ArrayBuffer>();
    events.onmessage = (buffer) => {
      const bytes = new Uint8Array(buffer);
      const body = bytes.subarray(1);
      if (bytes[0] === 0) {
        const text = this.decoder.decode(body, { stream: true });
        this.unread.push({ chars: text.length, bytes: body.length });
        this.data.fire(text);
        return;
      }
      const { code, reason } = JSON.parse(new TextDecoder().decode(body)) as { code: number; reason: string | null };
      if (reason) this.data.fire(`\r\n\x1b[33m${reason}\x1b[0m\r\n`);
      if (this.launch) {
        const shown = code > 0xffff ? `0x${code.toString(16).toUpperCase()}` : code;
        this.data.fire(`\r\n\x1b[90m[프로그램 종료, 코드 ${shown}] 닫으려면 아무 키나 누르세요.\x1b[0m\r\n`);
      }
      this.exit.fire(code);
    };
    try {
      const { slot, launch, cwd: root, cols, rows } = this;
      await invoke("terminal_start", { slot, launch, root, cols, rows, events });
      const buildNumber = await windowsBuild;
      this.ready.fire({ pid: this.id, cwd: root, windowsPty: buildNumber ? { backend: "conpty", buildNumber } : undefined });
    } catch (e) {
      return { message: String(e) };
    }
    return undefined;
  }

  override acknowledgeDataEvent(chars = 0) {
    this.acked += chars;
    let bytes = 0;
    while (this.unread.length && this.unread[0].chars <= this.acked) {
      const chunk = this.unread.shift()!;
      this.acked -= chunk.chars;
      bytes += chunk.bytes;
    }
    if (bytes) void invoke("terminal_ack", { slot: this.slot, bytes });
  }
  override refreshProperty = (async (property: string) =>
    property === "cwd" || property === "initialCwd" ? this.cwd : undefined) as unknown as SimpleTerminalProcess["refreshProperty"];
  shutdown() { void invoke("terminal_stop", { slot: this.slot }).then(() => this.exit.fire(undefined)); }
  input(data: string) { void invoke("terminal_input", { slot: this.slot, data }); }
  resize(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    void invoke("terminal_resize", { slot: this.slot, cols, rows });
  }
  clearBuffer() {}
  sendSignal() { this.shutdown(); }
}

export class NativeTerminals extends SimpleTerminalBackend {
  constructor(private readonly root: string) { super(); }

  override getDefaultSystemShell = async () => SHELL;
  override getProfiles = async () => [
    { profileName: isWindows ? "PowerShell" : "bash", path: SHELL, isDefault: true, isAutoDetected: true },
  ];
  override createProcess: SimpleTerminalBackend["createProcess"] = async (config, cwd, cols, rows): Promise<ITerminalChildProcess> => {
    const folder = cwd || this.root;
    // VS Code가 PC에 없는 pwsh를 고르기도 해서, 셸 요청은 모두 기본 셸로 열어요.
    const isShell = !config.executable || /(^|[\\/])(cmd|pwsh|powershell|bash|sh)(\.exe)?$/i.test(config.executable);
    const args = typeof config.args === "string" ? [config.args] : [...(config.args ?? [])];
    // 셸은 Rust가 한글 설정까지 해서 열어요.
    const launch = isShell && !args.length ? null : { program: config.executable!, args, cwd: folder };
    return new NativeProcess(nextId++, folder, new Emitter<string>(), launch, cols, rows);
  };
}
