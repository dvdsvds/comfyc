/** VS Code의 디버그 화면을 Rust가 실행한 디버거(lldb-dap)에 연결해요. */
import { Channel, invoke } from "@tauri-apps/api/core";
import * as vscode from "vscode";
import type { Launch } from "./build";

type Terminal = (name: string, launch: Launch) => Promise<unknown>;
type Message = vscode.DebugProtocolMessage & {
  seq: number;
  type: "request" | "response" | "event";
  command?: string;
  event?: string;
  arguments?: { args: string[]; cwd?: string };
  body?: {
    exceptionBreakpointFilters?: { filter: string; label: string }[];
    breakpoints?: { column?: number }[];
    breakpoint?: { column?: number };
    stackFrames?: { column: number }[];
  };
};
type AdapterEvent = { kind: "message" | "closed"; text: string };

const EXCEPTIONS: Record<string, string> = { cpp_throw: "예외 발생 시 중단 (throw)", cpp_catch: "예외 처리 시 중단 (catch)" };

/** 화면에 보이기 좋게 다듬어요. */
function tidy({ body }: Message) {
  if (!body) return;
  // C++와 상관없는 Objective-C, Swift 항목은 빼요.
  body.exceptionBreakpointFilters = body.exceptionBreakpointFilters
    ?.filter((f) => f.filter in EXCEPTIONS)
    .map((f) => ({ ...f, label: EXCEPTIONS[f.filter] }));
  // 칸 번호가 있으면 중단점과 화살표가 코드 중간에도 끼어들어요. 줄 번호 옆에만 보이게 해요.
  for (const b of [...(body.breakpoints ?? []), ...(body.breakpoint ? [body.breakpoint] : [])]) delete b.column;
  for (const f of body.stackFrames ?? []) f.column = 1;
}

let nextId = 1;

class LldbAdapter implements vscode.DebugAdapter {
  private readonly id = `debug-${nextId++}`;
  private readonly sent = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
  readonly onDidSendMessage = this.sent.event;
  private readonly started: Promise<void>;
  private queue: Promise<unknown>;
  private closed = false;

  constructor(private readonly session: vscode.DebugSession, private readonly openTerminal: Terminal) {
    const events = new Channel<AdapterEvent>();
    events.onmessage = (e) => (e.kind === "message" ? this.receive(JSON.parse(e.text) as Message) : this.close(e.text));
    this.started = invoke("debug_start", { id: this.id, events });
    this.queue = this.started.catch((e) => this.close(String(e)));
  }

  /** 화면 → 디버거. 순서가 바뀌지 않게 하나씩 보내요. */
  handleMessage(message: vscode.DebugProtocolMessage) {
    this.queue = this.queue
      .then(() => (this.closed ? undefined : invoke("debug_send", { id: this.id, message: JSON.stringify(message) })))
      .catch((e) => this.close(String(e)));
  }

  /** 디버거 → 화면. 터미널에서 실행해 달라는 요청만 여기서 직접 처리해요. */
  private receive(message: Message) {
    if (message.type === "request" && message.command === "runInTerminal") void this.runInTerminal(message);
    else {
      tidy(message);
      this.sent.fire(message);
    }
  }

  private async runInTerminal(request: Message) {
    const reply = { type: "response", seq: 0, request_seq: request.seq, command: request.command };
    try {
      const { args, cwd } = request.arguments!;
      const launch = await invoke<Launch>("debug_terminal", { args, cwd: cwd ?? this.session.configuration.cwd });
      await this.openTerminal(this.session.name, launch);
      this.handleMessage({ ...reply, success: true, body: {} });
    } catch (e) {
      this.handleMessage({ ...reply, success: false, message: String(e) });
    }
  }

  private close(error: string) {
    if (this.closed) return;
    this.closed = true;
    if (error) void vscode.window.showErrorMessage(`디버거: ${error}`);
    this.sent.fire({ type: "event", seq: 0, event: "terminated" } as vscode.DebugProtocolMessage);
  }

  dispose() {
    this.closed = true;
    void this.started.then(() => invoke("debug_stop", { id: this.id }), () => {});
  }
}

export function registerDebugger(openTerminal: Terminal) {
  vscode.debug.registerDebugAdapterDescriptorFactory("comfyc", {
    createDebugAdapterDescriptor: (session) => new vscode.DebugAdapterInlineImplementation(new LldbAdapter(session, openTerminal)),
  });
}
