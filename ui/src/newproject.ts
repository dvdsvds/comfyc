import { Channel, invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { getService, IEditorService } from "@codingame/monaco-vscode-api";
import { Codicon } from "@codingame/monaco-vscode-api/vscode/vs/base/common/codicons";
import { registerEditorPane, SimpleEditorInput, SimpleEditorPane } from "@codingame/monaco-vscode-workbench-service-override";
import * as vscode from "vscode";

interface Entry { name: string; repo: string }
interface Library { name: string; repo: string; tag: string; target: string | null; targets: string[] }
interface Failure { message: string; repo: string | null; targets: string[] }

const NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;
const REPO = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const RESERVED = ["all", "clean", "help", "install", "test", "package", "package_source"];
const STANDARDS = ["c++11", "c++14", "c++17", "c++20", "c++23"];
const LOCATION = "newProject.location";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: object = {}, ...children: (Node | string)[]) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

function nameError(name: string) {
  if (!name) return "프로젝트 이름을 입력하세요.";
  if (!NAME.test(name)) return "사용할 수 없는 이름입니다. 영문자로 시작하고 영문, 숫자, -, _만 사용하세요.";
  if (RESERVED.includes(name.toLowerCase())) return `${name}은(는) CMake가 사용하는 이름입니다. 다른 이름을 입력하세요.`;
  return "";
}

const asRepo = (text: string) => text.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\/$/, "").replace(/\.git$/i, "");
const message = (e: unknown) => (typeof e === "object" && e && "message" in e ? String((e as Failure).message) : String(e));

async function confirmLeave() {
  const dirty = vscode.workspace.textDocuments.filter((d) => d.isDirty);
  if (!dirty.length) return true;
  const answer = await vscode.window.showWarningMessage(
    `저장되지 않은 파일이 ${dirty.length}개 있습니다.`,
    { modal: true, detail: "프로젝트를 생성하면 새 프로젝트 폴더가 열립니다." },
    "저장",
    "저장 안 함",
  );
  if (answer === "저장") return vscode.workspace.saveAll(true);
  return answer === "저장 안 함";
}

function render(openProject: (root: string) => void) {
  const libraries: Library[] = [];
  let catalog: Entry[] = [];
  let busy = false;

  const name = el("input", { type: "text", id: "new-name", placeholder: "my-app", spellcheck: false });
  const nameHint = el("p", {}, "영문자로 시작하고 영문, 숫자, -, _를 사용합니다.");
  const location = el("input", { type: "text", id: "new-location", spellcheck: false });
  const browse = el("button", { className: "secondary" }, "찾아보기");
  const standard = el("select", { id: "new-standard" }, ...STANDARDS.map((s) => el("option", { value: s }, s.toUpperCase())));
  standard.value = "c++20";
  const target = el("p", { className: "path" });

  const search = el("input", { type: "search", id: "new-search", placeholder: "라이브러리 검색 또는 소유자/리포지토리 입력", spellcheck: false });
  search.setAttribute("aria-label", "라이브러리 검색");
  const results = el("div", { className: "results" });
  const pickerName = el("strong");
  const versions = el("select", { id: "new-version" });
  versions.setAttribute("aria-label", "버전");
  const add = el("button", {}, "추가");
  const cancel = el("button", { className: "secondary" }, "취소");
  const pickerState = el("p", { className: "state" });
  const picker = el("div", { className: "picker", hidden: true }, pickerName, versions, add, cancel, pickerState);
  const added = el("div", { className: "added" });

  const create = el("button", { className: "primary" }, "프로젝트 생성");
  const status = el("p", { className: "state" });
  const failure = el("p", { className: "error", hidden: true });

  const showName = (force = false) => {
    const error = name.value || force ? nameError(name.value.trim()) : "";
    nameHint.textContent = error || "영문자로 시작하고 영문, 숫자, -, _를 사용합니다.";
    nameHint.classList.toggle("error", !!error);
    const sep = location.value.includes("\\") ? "\\" : "/";
    const base = location.value.trim().replace(/[\\/]+$/, "");
    target.textContent = base && name.value.trim() ? `생성 위치: ${base}${sep}${name.value.trim()}` : "";
    return !error;
  };
  name.oninput = () => showName();
  location.oninput = () => showName();
  browse.onclick = async () => {
    const path = await openDialog({ directory: true, title: "위치 선택", defaultPath: location.value || undefined });
    if (typeof path === "string") { location.value = path; showName(); }
  };

  const has = (repo: string) => libraries.some((l) => l.repo.toLowerCase() === repo.toLowerCase());

  function showResults() {
    const query = search.value.trim().toLowerCase();
    const words = query.split(/\s+/).filter(Boolean);
    const found = catalog.filter((e) => words.every((w) => `${e.name} ${e.repo}`.toLowerCase().includes(w)));
    const typed = asRepo(search.value);
    const rows: [string, string, string][] = found.map((e) => [e.name, e.repo, e.repo]);
    if (REPO.test(typed) && !catalog.some((e) => e.repo.toLowerCase() === typed.toLowerCase())) rows.unshift([typed.split("/")[1], typed, "GitHub 리포지토리"]);
    results.replaceChildren(...rows.map(([label, repo, about]) => {
      const done = has(repo);
      const row = el("button", { className: "result", disabled: done || busy, onclick: () => void choose(label, repo) }, el("strong", {}, label), el("span", {}, done ? "추가됨" : about));
      row.dataset.repo = repo;
      return row;
    }));
    if (!rows.length && query) results.append(el("p", { className: "state" }, "검색 결과가 없습니다. 소유자/리포지토리 형식으로 입력하세요."));
  }
  search.oninput = showResults;
  search.onkeydown = (e) => { if (e.key === "Enter") results.querySelector<HTMLButtonElement>(".result:not([disabled])")?.click(); };

  let choosing: { name: string; repo: string } | undefined;
  let turn = 0;
  async function choose(label: string, repo: string) {
    const mine = ++turn;
    choosing = { name: label, repo };
    picker.hidden = false;
    pickerName.textContent = repo;
    versions.replaceChildren();
    versions.hidden = add.hidden = true;
    pickerState.className = "state";
    pickerState.textContent = "버전 목록 다운로드 중";
    try {
      const tags = await invoke<string[]>("project_tags", { repo });
      if (mine !== turn) return;
      versions.replaceChildren(...tags.map((t, i) => el("option", { value: t }, i === 0 ? `${t} (최신)` : t)));
      versions.hidden = add.hidden = false;
      pickerState.textContent = "";
      versions.focus();
    } catch (e) {
      if (mine !== turn) return;
      pickerState.className = "error";
      pickerState.textContent = message(e);
    }
  }
  const closePicker = () => { turn++; choosing = undefined; picker.hidden = true; };
  cancel.onclick = closePicker;
  add.onclick = () => {
    if (!choosing || !versions.value) return;
    libraries.push({ ...choosing, tag: versions.value, target: null, targets: [] });
    closePicker();
    search.value = "";
    showResults();
    showAdded();
  };

  function showAdded() {
    if (!libraries.length) return added.replaceChildren(el("p", { className: "state" }, "추가된 라이브러리가 없습니다."));
    added.replaceChildren(...libraries.map((lib) => {
      const remove = el("button", { className: "secondary", disabled: busy, onclick: () => { libraries.splice(libraries.indexOf(lib), 1); showAdded(); showResults(); } }, "제거");
      const row = el("div", { className: "library" }, el("strong", {}, lib.name), el("span", {}, lib.repo), el("span", { className: "tag" }, lib.tag));
      if (lib.targets.length) {
        const pick = el("select", { disabled: busy }, ...lib.targets.map((t) => el("option", { value: t }, t)));
        pick.setAttribute("aria-label", `${lib.repo} 연결할 라이브러리`);
        pick.value = lib.target ?? lib.targets[0];
        lib.target = pick.value;
        pick.onchange = () => { lib.target = pick.value; };
        row.append(pick);
      }
      row.append(remove);
      row.dataset.repo = lib.repo;
      return row;
    }));
  }

  const controls = () => [name, location, browse, standard, search, versions, add, cancel, create, ...page.querySelectorAll<HTMLButtonElement | HTMLSelectElement>(".added button, .added select")];
  const setBusy = (on: boolean) => {
    busy = on;
    controls().forEach((c) => { c.disabled = on; });
    showResults();
  };

  create.onclick = async () => {
    failure.hidden = true;
    if (!showName(true)) return name.focus();
    if (!location.value.trim()) { failure.hidden = false; failure.textContent = "위치를 입력하세요."; return location.focus(); }
    if (!(await confirmLeave())) return;
    setBusy(true);
    const progress = new Channel<string>();
    progress.onmessage = (m) => { status.textContent = m; };
    status.textContent = "프로젝트 생성 중";
    try {
      const root = await invoke<string>("project_create", {
        location: location.value.trim(),
        name: name.value.trim(),
        standard: standard.value,
        libraries: libraries.map(({ repo, tag, target }) => ({ repo, tag, target })),
        progress,
      });
      localStorage.setItem(LOCATION, location.value.trim());
      status.textContent = "프로젝트 생성 완료";
      openProject(root);
    } catch (e) {
      status.textContent = "";
      failure.hidden = false;
      failure.textContent = message(e);
      const f = e as Failure;
      const lib = typeof f === "object" && f?.repo ? libraries.find((l) => l.repo === f.repo) : undefined;
      if (lib && f.targets?.length) { lib.targets = f.targets; lib.target = null; }
      setBusy(false);
      showAdded();
    }
  };

  const section = (title: string, ...children: Node[]) => el("section", {}, el("h2", {}, title), ...children);
  const field = (label: string, id: string, about: Node | null, ...control: Node[]) =>
    el("div", { className: "field" }, el("label", { htmlFor: id }, label), el("div", { className: "control" }, ...control), ...(about ? [about] : []));
  const page = el("div", { className: "comfyc-new" },
    el("main", {},
      el("h1", {}, "새 프로젝트"),
      el("p", { className: "about" }, "stoke 프로젝트를 생성하고 폴더를 엽니다."),
      section("프로젝트",
        field("이름", "new-name", nameHint, name),
        field("위치", "new-location", target, location, browse),
        field("C++ 표준", "new-standard", null, standard)),
      section("라이브러리",
        el("p", { className: "about" }, "목록에서 검색하거나 GitHub의 소유자/리포지토리를 입력합니다. 프로젝트를 생성할 때 함께 다운로드합니다."),
        search, results, picker, el("h3", {}, "추가된 라이브러리"), added),
      el("footer", {}, create, status, failure)));

  page.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });

  async function load() {
    location.value = localStorage.getItem(LOCATION) ?? (await invoke<string>("project_location").catch(() => ""));
    showName();
    results.replaceChildren(el("p", { className: "state" }, "라이브러리 목록 다운로드 중"));
    try {
      catalog = await invoke<Entry[]>("project_catalog");
      showResults();
    } catch (e) {
      results.replaceChildren(el("p", { className: "error" }, message(e)));
    }
  }
  void load();
  showAdded();
  return { page, focus: () => name.focus() };
}

class NewProjectInput extends SimpleEditorInput {
  constructor() {
    super();
    this.setName("새 프로젝트");
    this.setTitle("새 프로젝트");
  }
  override getIcon() { return Codicon.newFolder; }
  get typeId() { return "comfyc.newProject"; }
}

let openProject: (root: string) => void = () => {};

class NewProjectPane extends SimpleEditorPane {
  private view!: ReturnType<typeof render>;
  constructor(group: ConstructorParameters<typeof SimpleEditorPane>[1]) {
    super("comfyc.newProject", group);
  }
  initialize() {
    this.view = render(openProject);
    return this.view.page;
  }
  async renderInput() {
    this.view.focus();
    return { dispose() {} };
  }
  override focus() { this.view.focus(); }
}

export async function registerNewProject(open: (root: string) => void) {
  openProject = open;
  registerEditorPane("comfyc.newProject", "새 프로젝트", NewProjectPane, [NewProjectInput]);
  const editors = await getService(IEditorService);
  let page: NewProjectInput | undefined;
  vscode.commands.registerCommand("comfyc.newProject", async () => {
    if (!page || page.isDisposed()) page = new NewProjectInput();
    await editors.openEditor(page, { pinned: true });
  });
}
