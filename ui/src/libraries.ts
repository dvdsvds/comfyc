import { Channel, invoke } from "@tauri-apps/api/core";
import { getService, IEditorService } from "@codingame/monaco-vscode-api";
import { Codicon } from "@codingame/monaco-vscode-api/vscode/vs/base/common/codicons";
import { registerEditorPane, SimpleEditorInput, SimpleEditorPane } from "@codingame/monaco-vscode-workbench-service-override";
import * as vscode from "vscode";
import { el, type Failure, libraryPicker, message, type Picked } from "./librarypicker";
import { toNative } from "./native";

interface Installed { repo: string; tag: string; targets: string[] }
interface Listing { project: string; name: string; libraries: Installed[] }
interface Update { repo: string; old: string; new: string }

let root = "";
let lastFile: string | undefined;

const same = (a: string, b: string) => a.replace(/\//g, "\\").toLowerCase() === b.replace(/\//g, "\\").toLowerCase();

async function saveCMake(project: string) {
  const file = `${project}${project.includes("\\") ? "\\" : "/"}CMakeLists.txt`;
  const doc = vscode.workspace.textDocuments.find((d) => d.uri.scheme === "file" && d.isDirty && same(toNative(d.uri), file));
  if (!doc) return true;
  const answer = await vscode.window.showWarningMessage(
    "CMakeLists.txt에 저장되지 않은 변경 내용이 있습니다.",
    { modal: true, detail: "라이브러리를 바꾸기 전에 CMakeLists.txt를 저장해야 합니다." },
    "저장",
  );
  return answer === "저장" && doc.save();
}

function render() {
  let listing: Listing | undefined;
  let updates: Update[] = [];
  let busy = false;

  const where = el("p", { className: "path" });
  const check = el("button", { className: "secondary" }, "업데이트 확인");
  const updateAll = el("button", { hidden: true }, "모두 업데이트");
  const list = el("div", { className: "added" });
  const status = el("p", { className: "state" });
  const failure = el("p", { className: "error", hidden: true });

  const has = (repo: string) => !!listing?.libraries.some((l) => l.repo.toLowerCase() === repo.toLowerCase());
  const picker = libraryPicker("lib", has, addLibrary);

  const report = (text: string) => { status.textContent = text; failure.hidden = true; };
  const fail = (e: unknown) => { status.textContent = ""; failure.hidden = false; failure.textContent = message(e); };

  const setBusy = (on: boolean) => {
    busy = on;
    check.disabled = updateAll.disabled = on || !listing;
    picker.setBusy(on || !listing);
    show();
  };

  async function run(job: () => Promise<void>) {
    if (busy || !listing || !(await saveCMake(listing.project))) return false;
    setBusy(true);
    try {
      await job();
      return true;
    } finally {
      await load();
      setBusy(false);
    }
  }

  function show() {
    if (!listing) return;
    if (!listing.libraries.length) return list.replaceChildren(el("p", { className: "state" }, "추가된 라이브러리가 없습니다."));
    list.replaceChildren(...listing.libraries.map((lib) => {
      const row = el("div", { className: "library" }, el("strong", {}, lib.repo.split("/")[1]), el("span", {}, lib.repo));
      if (lib.targets.length) row.append(el("span", {}, `연결: ${lib.targets.join(", ")}`));
      row.append(el("span", { className: "tag" }, lib.tag));
      const found = updates.find((u) => u.repo.toLowerCase() === lib.repo.toLowerCase());
      if (found) {
        row.append(el("span", { className: "newer" }, `→ ${found.new}`), el("button", { disabled: busy, onclick: () => void update(found) }, "업데이트"));
      }
      row.append(el("button", { className: "secondary", disabled: busy, onclick: () => void remove(lib) }, "제거"));
      row.dataset.repo = lib.repo;
      return row;
    }));
  }

  async function load() {
    try {
      listing = await invoke<Listing>("project_libraries", { root, active: lastFile ?? null });
      where.textContent = `프로젝트: ${listing.name} (${listing.project})`;
      updates = updates.filter((u) => listing!.libraries.some((l) => l.repo.toLowerCase() === u.repo.toLowerCase() && l.tag === u.old));
      updateAll.hidden = updates.length < 2;
      addArea.hidden = false;
    } catch (e) {
      listing = undefined;
      updates = [];
      where.textContent = "";
      list.replaceChildren(el("p", { className: "error" }, message(e)));
      updateAll.hidden = true;
      addArea.hidden = true;
    }
    check.disabled = busy || !listing;
    show();
    picker.refresh();
  }

  async function addLibrary(lib: Picked): Promise<Failure | void> {
    let failed: Failure | undefined;
    const ran = await run(async () => {
      const progress = new Channel<string>();
      progress.onmessage = (m) => picker.progress(m);
      picker.progress(`${lib.repo} 다운로드 중`);
      try {
        await invoke("project_library_add", { project: listing!.project, library: { repo: lib.repo, tag: lib.tag, target: lib.target }, progress });
        report(`${lib.repo} ${lib.tag}을(를) 추가했습니다.`);
      } catch (e) {
        failed = typeof e === "object" && e && "message" in e ? (e as Failure) : { message: String(e), repo: lib.repo, targets: [] };
      }
    });
    return ran ? failed : { message: "CMakeLists.txt를 저장한 뒤 다시 추가하세요.", repo: lib.repo, targets: [] };
  }

  async function remove(lib: Installed) {
    const answer = await vscode.window.showWarningMessage(
      `${lib.repo}을(를) 제거할까요?`,
      { modal: true, detail: "CMakeLists.txt에서 이 라이브러리를 지웁니다. 다시 추가할 수 있습니다." },
      "제거",
    );
    if (answer !== "제거") return;
    await run(async () => {
      report(`${lib.repo} 제거 중`);
      try {
        await invoke("project_library_remove", { project: listing!.project, repo: lib.repo });
        report(`${lib.repo}을(를) 제거했습니다.`);
      } catch (e) { fail(e); }
    });
  }

  async function update(found?: Update) {
    await run(async () => {
      report(found ? `${found.repo} 업데이트 중` : "모든 라이브러리 업데이트 중");
      try {
        await invoke("project_library_update", { project: listing!.project, repo: found?.repo ?? null });
        const done = found ? [found] : updates;
        updates = updates.filter((u) => !done.includes(u));
        report(found ? `${found.repo}을(를) ${found.new}(으)로 업데이트했습니다. 다음 빌드 때 새 버전을 사용합니다.` : "모든 라이브러리를 업데이트했습니다. 다음 빌드 때 새 버전을 사용합니다.");
      } catch (e) { fail(e); }
    });
  }

  check.onclick = () => void run(async () => {
    report("업데이트 확인 중");
    try {
      updates = await invoke<Update[]>("project_library_check", { project: listing!.project });
      report(updates.length ? `업데이트할 수 있는 라이브러리가 ${updates.length}개 있습니다.` : "모든 라이브러리가 최신 버전입니다.");
    } catch (e) { fail(e); }
  });
  updateAll.onclick = () => void update();

  const section = (title: string, ...children: Node[]) => el("section", {}, el("h2", {}, title), ...children);
  const addArea = section("라이브러리 추가",
    el("p", { className: "about" }, "목록에서 검색하거나 GitHub의 소유자/리포지토리를 입력합니다. 추가하면 바로 다운로드합니다."),
    picker.search, picker.results, picker.picker);
  const page = el("div", { className: "comfyc-page comfyc-libs" },
    el("main", {},
      el("h1", {}, "라이브러리"),
      el("p", { className: "about" }, "열린 프로젝트의 라이브러리를 추가, 제거, 업데이트합니다."),
      where,
      section("추가된 라이브러리", el("div", { className: "actions" }, check, updateAll), list, status, failure),
      addArea));

  page.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
  void picker.load();
  return { page, refresh: () => { if (!busy) void load(); }, focus: () => picker.search.focus() };
}

class LibrariesInput extends SimpleEditorInput {
  constructor() {
    super();
    this.setName("라이브러리");
    this.setTitle("라이브러리");
  }
  override getIcon() { return Codicon.library; }
  get typeId() { return "comfyc.libraries"; }
}

class LibrariesPane extends SimpleEditorPane {
  private view!: ReturnType<typeof render>;
  constructor(group: ConstructorParameters<typeof SimpleEditorPane>[1]) {
    super("comfyc.libraries", group);
  }
  initialize() {
    this.view = render();
    return this.view.page;
  }
  async renderInput() {
    this.view.refresh();
    this.view.focus();
    return { dispose() {} };
  }
  override focus() { this.view.focus(); }
}

export async function registerLibraries(workspace: string) {
  root = workspace;
  const remember = (e?: vscode.TextEditor) => { if (e?.document.uri.scheme === "file") lastFile = toNative(e.document.uri); };
  remember(vscode.window.activeTextEditor);
  vscode.window.onDidChangeActiveTextEditor(remember);
  registerEditorPane("comfyc.libraries", "라이브러리", LibrariesPane, [LibrariesInput]);
  const editors = await getService(IEditorService);
  let page: LibrariesInput | undefined;
  vscode.commands.registerCommand("comfyc.libraries", async () => {
    if (!page || page.isDisposed()) page = new LibrariesInput();
    await editors.openEditor(page, { pinned: true });
  });
}
