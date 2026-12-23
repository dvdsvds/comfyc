/** 소스 제어 화면이에요. 앱에 들어 있는 git을 실행해서 보여줘요. */
import { invoke } from "@tauri-apps/api/core";
import * as vscode from "vscode";
import { toNative } from "./native";

// 글자로 바꿨다가 다시 읽으면 C: 가 c: 로 바뀌어서 열린 폴더와 다른 곳으로 봐요. 그래서 바로 만들어요.
const uriOf = (path: string) => vscode.Uri.file(path);
const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "");
const git = (cwd: string, args: string[], input?: string) => invoke<string>("git", { cwd, args, input: input ?? null });

interface Change { code: string; path: string; uri: vscode.Uri; staged: boolean }
interface State extends vscode.SourceControlResourceState { change: Change; repo: Repository }

const LETTERS: Record<string, [string, string]> = {
  M: ["수정됨", "gitDecoration.modifiedResourceForeground"],
  T: ["수정됨", "gitDecoration.modifiedResourceForeground"],
  A: ["추가됨", "gitDecoration.addedResourceForeground"],
  D: ["삭제됨", "gitDecoration.deletedResourceForeground"],
  R: ["이름 변경됨", "gitDecoration.renamedResourceForeground"],
  C: ["복사됨", "gitDecoration.renamedResourceForeground"],
  U: ["추적되지 않음", "gitDecoration.untrackedResourceForeground"],
  "!": ["충돌", "gitDecoration.conflictingResourceForeground"],
};

const decorationsChanged = new vscode.EventEmitter<undefined>();
const contentChanged = new vscode.EventEmitter<vscode.Uri>();
const repositories = new Map<string, Repository>();

/** 비교 화면 왼쪽에 보여줄 예전 내용의 주소예요. ref가 비어 있으면 스테이징된 내용이에요. */
const oldVersion = (repo: Repository, path: string, ref: string) =>
  uriOf(`${repo.root}/${path}`).with({ scheme: "comfygit", query: JSON.stringify({ root: repo.root, path, ref }) });

class Repository {
  private readonly scm: vscode.SourceControl;
  private readonly conflicts: vscode.SourceControlResourceGroup;
  private readonly index: vscode.SourceControlResourceGroup;
  private readonly working: vscode.SourceControlResourceGroup;
  readonly letters = new Map<string, string>();
  branch = "";
  private upstream = "";
  private last = "";
  private running?: Promise<void>;

  constructor(readonly root: string) {
    this.scm = vscode.scm.createSourceControl("comfygit", "Git", uriOf(root));
    this.conflicts = this.scm.createResourceGroup("conflicts", "병합 충돌");
    this.index = this.scm.createResourceGroup("index", "스테이징된 변경 사항");
    this.working = this.scm.createResourceGroup("working", "변경 사항");
    this.conflicts.hideWhenEmpty = this.index.hideWhenEmpty = true;
    this.scm.acceptInputCommand = { command: "comfyc.git.commit", title: "커밋", arguments: [this.scm] };
    this.scm.quickDiffProvider = {
      provideOriginalResource: (uri) => {
        const path = this.relative(uri);
        const letter = this.letters.get(uri.toString());
        return path && letter !== "U" && letter !== "A" ? oldVersion(this, path, "") : undefined;
      },
    };
  }

  owns(scm: unknown) { return scm === this.scm; }
  git(args: string[], input?: string) { return git(this.root, args, input); }

  private relative(uri: vscode.Uri) {
    const base = uriOf(this.root).path + "/";
    return uri.scheme === "file" && uri.path.startsWith(base) ? uri.path.slice(base.length) : undefined;
  }

  refresh() {
    return (this.running ??= this.update().catch((e) => console.warn(e)).finally(() => { this.running = undefined; }));
  }

  /** 이미 확인 중이던 것은 방금 한 일을 모를 수 있어서, 끝나길 기다렸다가 다시 확인해요. */
  async refreshAfterChange() {
    await this.running;
    await this.refresh();
  }

  private async update() {
    const out = await this.git(["status", "--porcelain=v1", "-z", "-b", "--untracked-files=all"]);
    if (out === this.last) return;
    this.last = out;
    const fields = out.split("\0");
    const head = /^## (?:No commits yet on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.*)\])?$/.exec(fields.shift() ?? "");
    this.branch = head?.[1] ?? "";
    this.upstream = head?.[2] ?? "";
    const ahead = /ahead (\d+)/.exec(head?.[3] ?? "")?.[1] ?? "0";
    const behind = /behind (\d+)/.exec(head?.[3] ?? "")?.[1] ?? "0";

    const groups = { conflicts: [] as State[], index: [] as State[], working: [] as State[] };
    this.letters.clear();
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i];
      if (field.length < 4) continue;
      const [x, y] = field;
      const path = field.slice(3);
      if (x === "R" || x === "C") i++; // 다음 칸은 바뀌기 전 이름이에요.
      if (x === "U" || y === "U" || (x === y && (x === "A" || x === "D"))) groups.conflicts.push(this.state(path, "!", false));
      else if (x === "?") groups.working.push(this.state(path, "U", false));
      else {
        if (x !== " ") groups.index.push(this.state(path, x, true));
        if (y !== " ") groups.working.push(this.state(path, y, false));
      }
    }
    this.conflicts.resourceStates = groups.conflicts;
    this.index.resourceStates = groups.index;
    this.working.resourceStates = groups.working;
    this.scm.count = groups.conflicts.length + groups.index.length + groups.working.length;
    this.scm.inputBox.placeholder = `메시지(${this.branch}에서 Ctrl+Enter로 커밋)`;
    this.scm.statusBarCommands = [
      { command: "comfyc.git.checkout", title: `$(git-branch) ${this.branch}${this.scm.count ? "*" : ""}`, tooltip: "브랜치 전환", arguments: [this.scm] },
      this.upstream
        ? { command: "comfyc.git.sync", title: `$(sync) ${behind}↓ ${ahead}↑`, tooltip: "변경 사항 동기화", arguments: [this.scm] }
        : { command: "comfyc.git.push", title: "$(cloud-upload)", tooltip: "브랜치 푸시", arguments: [this.scm] },
    ];
    decorationsChanged.fire(undefined);
    for (const d of vscode.workspace.textDocuments) if (d.uri.scheme === "comfygit") contentChanged.fire(d.uri);
  }

  private state(path: string, code: string, staged: boolean): State {
    const uri = uriOf(`${this.root}/${path}`);
    this.letters.set(uri.toString(), code);
    const change = { code, path, uri, staged };
    const state = {
      change,
      repo: this,
      resourceUri: uri,
      contextValue: staged ? "staged" : "changed",
      decorations: { strikeThrough: code === "D", tooltip: LETTERS[code]?.[0] },
    } as State;
    (state as { command: vscode.Command }).command = { command: "comfyc.git.open", title: "변경 사항 열기", arguments: [state] };
    return state;
  }

  async open({ code, path, uri, staged }: Change) {
    const name = path.split("/").pop()!;
    if (code === "U" || code === "!") return void vscode.commands.executeCommand("vscode.open", uri);
    const left = oldVersion(this, code === "A" ? "" : path, staged ? "HEAD" : "");
    const right = code === "D" ? oldVersion(this, "", "") : staged ? oldVersion(this, path, "") : uri;
    await vscode.commands.executeCommand("vscode.diff", left, right, `${name} (${staged ? "스테이징됨" : "변경 사항"})`);
  }

  async stage(paths: string[]) { if (paths.length) await this.git(["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], paths.join("\0")); }

  async unstage(paths: string[]) {
    if (!paths.length) return;
    const first = await this.git(["rev-parse", "--verify", "-q", "HEAD"]).then(() => false, () => true);
    const command = first ? ["rm", "--cached", "-r", "-q"] : ["reset", "-q"];
    await this.git([...command, "--pathspec-from-file=-", "--pathspec-file-nul"], paths.join("\0"));
  }

  async discard(changes: Change[]) {
    if (!changes.length) return;
    const what = changes.length === 1 ? changes[0].path : `파일 ${changes.length}개`;
    const extra = changes.some((c) => c.code === "U") ? " 추적되지 않은 파일은 휴지통으로 이동합니다." : "";
    if ((await vscode.window.showWarningMessage(`${what}의 변경 사항을 취소합니다. 이 작업은 되돌릴 수 없습니다.${extra}`, { modal: true }, "변경 사항 취소")) !== "변경 사항 취소") return;
    const tracked = changes.filter((c) => c.code !== "U").map((c) => c.path);
    if (tracked.length) await this.git(["checkout", "-q", "--pathspec-from-file=-", "--pathspec-file-nul"], tracked.join("\0"));
    for (const c of changes) if (c.code === "U") await vscode.workspace.fs.delete(c.uri, { useTrash: true });
  }

  allPaths(group: "index" | "working") { return (this[group].resourceStates as State[]).map((s) => s.change); }

  async commit() {
    const message = this.scm.inputBox.value.trim();
    if (!message) return void vscode.window.showInformationMessage("커밋 메시지를 입력하세요.");
    await vscode.workspace.saveAll(false);
    await this.refresh();
    if (this.conflicts.resourceStates.length) return void vscode.window.showWarningMessage("병합 충돌이 있습니다. 충돌을 해결한 후 파일을 스테이징하세요.");
    if (!this.index.resourceStates.length) {
      if (!this.working.resourceStates.length) return void vscode.window.showInformationMessage("커밋할 변경 사항이 없습니다.");
      if ((await vscode.window.showWarningMessage("스테이징된 변경 사항이 없습니다. 모든 변경 사항을 커밋합니다.", { modal: true }, "모두 커밋")) !== "모두 커밋") return;
      await this.stage(this.allPaths("working").map((c) => c.path));
    }
    if (!(await this.identity())) return;
    await this.git(["commit", "-q", "-F", "-"], message);
    this.scm.inputBox.value = "";
  }

  /** 처음 커밋할 때 필요한 이름과 이메일을 물어봐요. */
  private async identity() {
    for (const [key, prompt] of [["user.name", "커밋 작성자 이름"], ["user.email", "커밋 작성자 이메일 (공개 리포지토리에서는 외부에 공개됨)"]]) {
      if (await this.git(["config", key]).catch(() => "")) continue;
      const value = await vscode.window.showInputBox({ prompt, ignoreFocusOut: true });
      if (!value?.trim()) return false;
      await this.git(["config", "--global", key, value.trim()]);
    }
    return true;
  }

  async push() {
    if (this.upstream) return void (await this.git(["push"]));
    if (!(await this.git(["remote"])).trim()) {
      const url = await vscode.window.showInputBox({ prompt: "푸시할 GitHub 리포지토리 주소", placeHolder: "https://github.com/사용자/리포지토리", ignoreFocusOut: true });
      if (!url?.trim()) return;
      await this.git(["remote", "add", "origin", url.trim()]);
    }
    const remote = (await this.git(["remote"])).trim().split("\n")[0];
    await this.git(["push", "-u", remote, this.branch]);
  }

  pull() { return this.git(["pull", "--no-rebase"]); }

  async checkout() {
    const names = (await this.git(["branch", "--format=%(refname:short)"])).split("\n").filter(Boolean);
    const create = "$(plus) 새 브랜치...";
    const pick = await vscode.window.showQuickPick([create, ...names], { placeHolder: "전환할 브랜치 선택" });
    if (!pick) return;
    if (pick !== create) return void (await this.git(["switch", pick]));
    const name = await vscode.window.showInputBox({ prompt: "새 브랜치 이름" });
    if (name?.trim()) await this.git(["switch", "-c", name.trim().replace(/\s+/g, "-")]);
  }
}

export function startGit(root: string) {
  const checked = new Set<string>();

  /** 폴더가 들어 있는 저장소를 찾아요. 열린 폴더 안에 따로 있는 저장소(stoke init 등)도 찾아요. */
  async function discover(folder: string, again = false) {
    if (checked.has(folder) && !again) return;
    checked.add(folder);
    const top = await git(folder, ["rev-parse", "--show-toplevel"]).then((t) => t.trim(), () => "");
    if (!top || repositories.has(top)) return;
    const repo = new Repository(top);
    repositories.set(top, repo);
    await repo.refresh();
  }
  const refreshAll = () => Promise.all([...repositories.values()].map((r) => r.refresh()));
  const activeFolder = () => {
    const uri = vscode.window.activeTextEditor?.document.uri;
    return uri?.scheme === "file" ? folderOf(toNative(uri)) : root;
  };
  /** 터미널에서 git init이나 stoke init으로 만든 저장소도 찾아요. */
  const lookAgain = async () => {
    await discover(root, true);
    if (activeFolder() !== root) await discover(activeFolder(), true);
    await refreshAll();
  };

  vscode.workspace.registerTextDocumentContentProvider("comfygit", {
    onDidChange: contentChanged.event,
    provideTextDocumentContent: ({ query }) => {
      const { root, path, ref } = JSON.parse(query) as { root: string; path: string; ref: string };
      return path ? git(root, ["show", `${ref}:${path}`]).catch(() => "") : "";
    },
  });
  vscode.window.registerFileDecorationProvider({
    onDidChangeFileDecorations: decorationsChanged.event,
    provideFileDecoration: (uri) => {
      for (const repo of repositories.values()) {
        const code = repo.letters.get(uri.toString());
        if (code) return { badge: code, tooltip: LETTERS[code]?.[0], color: new vscode.ThemeColor(LETTERS[code]?.[1] ?? ""), propagate: code !== "D" };
      }
    },
  });

  const find = (scm?: unknown) => {
    const all = [...repositories.values()];
    return all.find((r) => r.owns(scm)) ?? all[0];
  };
  /** 명령을 실행하고 화면을 새로 고쳐요. 실패하면 git의 오류 문구를 그대로 보여줘요. */
  const command = (name: string, work: (...args: any[]) => unknown, title?: string) =>
    vscode.commands.registerCommand(`comfyc.git.${name}`, async (...args: unknown[]) => {
      try {
        if (title) await vscode.window.withProgress({ location: vscode.ProgressLocation.SourceControl, title }, async () => work(...args));
        else await work(...args);
      } catch (e) {
        void vscode.window.showErrorMessage(`Git: ${String(e)}`);
      }
      await Promise.all([...repositories.values()].map((r) => r.refreshAfterChange()));
    });
  const each = async (states: State[], work: (repo: Repository, changes: Change[]) => Promise<unknown>) => {
    for (const repo of new Set(states.map((s) => s.repo))) await work(repo, states.filter((s) => s.repo === repo).map((s) => s.change));
  };
  const groupStates = (group: vscode.SourceControlResourceGroup) => group.resourceStates as State[];
  const paths = (changes: Change[]) => changes.map((c) => c.path);

  command("init", async () => { await git(root, ["init", "-q", "-b", "main"]); await discover(root, true); });
  command("refresh", lookAgain);
  command("open", (state: State) => state.repo.open(state.change));
  command("openFile", (state: State) => vscode.commands.executeCommand("vscode.open", state.change.uri));
  command("stage", (...states: State[]) => each(states, (r, c) => r.stage(paths(c))));
  command("unstage", (...states: State[]) => each(states, (r, c) => r.unstage(paths(c))));
  command("discard", (...states: State[]) => each(states, (r, c) => r.discard(c)));
  command("stageAll", (group) => each(groupStates(group), (r, c) => r.stage(paths(c))));
  command("unstageAll", (group) => each(groupStates(group), (r, c) => r.unstage(paths(c))));
  command("discardAll", (group) => each(groupStates(group), (r, c) => r.discard(c)));
  command("commit", (scm) => find(scm)?.commit(), "커밋");
  command("push", (scm) => find(scm)?.push(), "푸시");
  command("pull", (scm) => find(scm)?.pull(), "풀");
  command("sync", async (scm) => { const repo = find(scm); await repo?.pull(); await repo?.push(); }, "동기화");
  command("checkout", (scm) => find(scm)?.checkout());

  const look = (e?: vscode.TextEditor) => { if (e?.document.uri.scheme === "file") void discover(folderOf(toNative(e.document.uri))); };
  void discover(root);
  look(vscode.window.activeTextEditor);
  vscode.window.onDidChangeActiveTextEditor(look);
  vscode.workspace.onDidSaveTextDocument(() => void refreshAll());
  // 터미널에서 git이나 stoke를 써도 곧바로 보이게 해요.
  window.addEventListener("focus", () => void lookAgain());
  setInterval(() => { if (document.hasFocus()) void (repositories.size ? refreshAll() : lookAgain()); }, 4000);
}
