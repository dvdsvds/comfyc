/** ComfyC 설정 화면이에요. C/C++ 작업에 필요한 설정만 모았어요. 나머지는 settings.json에서 바꿀 수 있어요. */
import { getService, IEditorService } from "@codingame/monaco-vscode-api";
import { Codicon } from "@codingame/monaco-vscode-api/vscode/vs/base/common/codicons";
import { CommandsRegistry } from "@codingame/monaco-vscode-api/vscode/vs/platform/commands/common/commands";
import { registerEditorPane, SimpleEditorInput, SimpleEditorPane } from "@codingame/monaco-vscode-workbench-service-override";
import * as vscode from "vscode";
import { themeNames } from "./look";

type Value = string | number | boolean | null;
interface Setting { key: string; title: string; about: string; type: "toggle" | "choice" | "number" | "text"; choices?: [Value, string][]; min?: number; max?: number; hint?: string }

const toggle = (key: string, title: string, about: string): Setting => ({ key, title, about, type: "toggle" });
const choice = (key: string, title: string, about: string, choices: [Value, string][]): Setting => ({ key, title, about, type: "choice", choices });
const number = (key: string, title: string, about: string, min: number, max: number): Setting => ({ key, title, about, type: "number", min, max });
const text = (key: string, title: string, about: string, hint = ""): Setting => ({ key, title, about, type: "text", hint });

const SECTIONS: { name: string; about?: string; items: Setting[] }[] = [
  {
    name: "빌드",
    about: "CMakeLists.txt가 없는 폴더에 적용됩니다. stoke 프로젝트는 CMakeLists.txt의 설정을 따릅니다.",
    items: [
      choice("comfyc.build.cppStandard", "C++ 표준", "C++ 소스에 적용할 언어 표준을 설정합니다.", [["c++11", "C++11"], ["c++14", "C++14"], ["c++17", "C++17"], ["c++20", "C++20"], ["c++23", "C++23"]]),
      choice("comfyc.build.cStandard", "C 표준", "C 소스에 적용할 언어 표준을 설정합니다.", [["gnu99", "C99"], ["gnu11", "C11"], ["gnu17", "C17"], ["gnu23", "C23"]]),
      choice("comfyc.build.warnings", "경고 수준", "컴파일러가 표시할 경고의 범위를 설정합니다.", [["none", "표시 안 함"], ["basic", "기본 (-Wall)"], ["extra", "확장 (-Wall -Wextra)"], ["strict", "엄격 (-Wpedantic 포함)"]]),
      choice("comfyc.build.optimization", "최적화", "최적화 수준이 높으면 디버깅 중 일부 변수가 표시되지 않습니다.", [["O0", "사용 안 함 (-O0)"], ["O1", "낮음 (-O1)"], ["O2", "보통 (-O2)"], ["O3", "높음 (-O3)"]]),
      text("comfyc.build.compilerOptions", "추가 컴파일 옵션", "컴파일 명령에 추가할 옵션을 공백으로 구분하여 입력합니다.", "-DDEBUG"),
      text("comfyc.build.linkerOptions", "추가 링크 옵션", "링크 명령에 추가할 옵션을 공백으로 구분하여 입력합니다.", "-lws2_32"),
    ],
  },
  {
    name: "코드 분석",
    items: [
      toggle("comfyc.analysis.liveErrors", "실시간 오류 표시", "입력 중 코드의 오류와 경고를 표시합니다."),
      toggle("editor.suggestOnTriggerCharacters", "멤버 자동 제안", ". 또는 -> 입력 시 자동 완성 목록을 표시합니다."),
      toggle("editor.parameterHints.enabled", "매개변수 정보", "함수 호출 입력 시 매개변수 정보를 표시합니다."),
      choice("editor.inlayHints.enabled", "인라인 힌트", "매개변수 이름과 추론된 자료형을 코드 안에 표시합니다.", [["on", "항상 표시"], ["offUnlessPressed", "Ctrl+Alt를 누를 때만 표시"], ["off", "표시 안 함"]]),
      toggle("editor.formatOnSave", "저장 시 코드 서식 적용", "파일을 저장할 때 코드 서식을 적용합니다."),
    ],
  },
  {
    name: "편집기",
    items: [
      text("editor.fontFamily", "글꼴", "편집기에 사용할 글꼴 이름을 쉼표로 구분하여 입력합니다."),
      number("editor.fontSize", "글꼴 크기", "편집기 글꼴 크기를 픽셀 단위로 설정합니다.", 8, 40),
      number("editor.tabSize", "들여쓰기 크기", "들여쓰기 한 단계의 공백 수를 설정합니다.", 1, 8),
      toggle("editor.insertSpaces", "공백으로 들여쓰기", "Tab 키 입력 시 탭 문자 대신 공백을 삽입합니다."),
      choice("files.autoSave", "자동 저장", "변경된 파일을 자동으로 저장할 시점을 설정합니다.", [["off", "사용 안 함"], ["afterDelay", "입력 후 잠시 뒤"], ["onFocusChange", "다른 파일로 이동할 때"], ["onWindowChange", "다른 창으로 이동할 때"]]),
      choice("editor.wordWrap", "자동 줄 바꿈", "편집기 너비를 넘는 줄을 다음 줄에 표시합니다.", [["off", "사용 안 함"], ["on", "사용"]]),
      choice("editor.lineNumbers", "줄 번호", "줄 번호의 표시 방식을 설정합니다.", [["on", "표시"], ["relative", "커서 기준 거리"], ["off", "표시 안 함"]]),
      choice("editor.renderWhitespace", "공백 문자", "공백과 탭 문자를 기호로 표시합니다.", [["none", "표시 안 함"], ["selection", "선택 영역만"], ["all", "모두 표시"]]),
      toggle("editor.bracketPairColorization.enabled", "괄호 쌍 색상", "짝이 맞는 괄호를 같은 색으로 표시합니다."),
    ],
  },
  {
    name: "모양",
    items: [
      choice("workbench.colorTheme", "색 테마", "전체 화면의 색상을 설정합니다.", themeNames.map((n) => [n, n])),
      choice("workbench.iconTheme", "파일 아이콘", "탐색기와 탭의 파일 아이콘을 설정합니다.", [["comfyc", "표시"], [null, "표시 안 함"]]),
      toggle("editor.minimap.enabled", "미니맵", "편집기 오른쪽에 코드 전체의 축소 화면을 표시합니다."),
      choice("workbench.sideBar.location", "사이드바 위치", "탐색기와 소스 제어 영역의 위치를 설정합니다.", [["left", "왼쪽"], ["right", "오른쪽"]]),
    ],
  },
  {
    name: "터미널",
    items: [
      number("terminal.integrated.fontSize", "글꼴 크기", "터미널 글꼴 크기를 픽셀 단위로 설정합니다.", 8, 40),
      number("terminal.integrated.scrollback", "출력 보관 줄 수", "터미널에 보관할 최대 출력 줄 수를 설정합니다.", 100, 100000),
      choice("terminal.integrated.cursorStyle", "커서 모양", "터미널 커서의 모양을 설정합니다.", [["block", "블록"], ["line", "세로선"], ["underline", "밑줄"]]),
    ],
  },
  { name: "업데이트", items: [toggle("comfyc.update.checkOnStart", "시작 시 업데이트 확인", "ComfyC를 시작할 때 새 버전을 확인합니다.")] },
];

const enums = Object.fromEntries(SECTIONS.flatMap((s) => s.items).map((i) => [i.key, i.choices?.map(([v]) => v)]));
const declare = (key: string, type: string, value: Value, description: string) => [key, { type, default: value, description, enum: enums[key], scope: "application" }];
/** ComfyC에만 있는 설정이에요. 연 폴더가 마음대로 바꾸지 못하게 사용자 설정에서만 읽어요. */
export const configuration = {
  title: "ComfyC",
  properties: Object.fromEntries([
    declare("comfyc.build.cppStandard", "string", "c++20", "C++ 표준"),
    declare("comfyc.build.cStandard", "string", "gnu17", "C 표준"),
    declare("comfyc.build.warnings", "string", "extra", "경고 수준"),
    declare("comfyc.build.optimization", "string", "O0", "최적화"),
    declare("comfyc.build.compilerOptions", "string", "", "추가 컴파일 옵션"),
    declare("comfyc.build.linkerOptions", "string", "", "추가 링크 옵션"),
    declare("comfyc.analysis.liveErrors", "boolean", true, "실시간 오류 표시"),
    declare("comfyc.update.checkOnStart", "boolean", true, "시작 시 업데이트 확인"),
  ]),
};

/** 빌드와 코드 분석에 같이 넘기는 옵션이에요. */
export function buildOptions() {
  const c = vscode.workspace.getConfiguration("comfyc.build");
  return Object.fromEntries(["cppStandard", "cStandard", "warnings", "optimization", "compilerOptions", "linkerOptions"].map((k) => [k, c.get(k)]));
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: object = {}, ...children: (Node | string)[]) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const config = () => vscode.workspace.getConfiguration();

function control(item: Setting, save: (value: Value) => void): { node: HTMLElement; show: (value: Value) => void } {
  const id = `setting-${item.key}`;
  if (item.type === "toggle") {
    const box = el("input", { id, type: "checkbox", className: "codicon", onchange: () => save(box.checked) });
    return { node: box, show: (v) => { box.checked = !!v; } };
  }
  if (item.type === "choice") {
    const list = el("select", { id, onchange: () => save(item.choices![Number(list.value)][0]) }, ...item.choices!.map(([, label], i) => el("option", { value: String(i) }, label)));
    return { node: list, show: (v) => { list.value = String(item.choices!.findIndex(([c]) => c === v)); } };
  }
  const input = el("input", { id, type: item.type, placeholder: item.hint ?? "", spellcheck: false });
  let current: Value = "";
  const show = (v: Value) => { current = v; if (document.activeElement !== input) input.value = String(v ?? ""); };
  if (item.type === "number") Object.assign(input, { min: String(item.min), max: String(item.max) });
  input.onchange = () => {
    if (item.type === "text") return save(input.value.trim());
    const value = Math.round(input.valueAsNumber);
    if (Number.isNaN(value)) input.value = String(current);
    else save(Math.min(item.max!, Math.max(item.min!, value)));
  };
  input.onblur = () => { input.value = String(current ?? ""); };
  return { node: input, show };
}

function render() {
  const rows: { item: Setting; row: HTMLElement; update: () => void }[] = [];
  const save = async (key: string, value: Value | undefined) => {
    try {
      await config().update(key, value, vscode.ConfigurationTarget.Global);
    } catch (e) {
      void vscode.window.showErrorMessage(`설정을 저장하지 못했습니다. ${String(e)}`);
    }
    rows.forEach((r) => r.update());
  };

  const sections = SECTIONS.map(({ name, about, items }) => {
    const section = el("section", {}, el("h2", {}, name));
    if (about) section.append(el("p", { className: "about" }, about));
    for (const item of items) {
      const { node, show } = control(item, (v) => void save(item.key, v));
      const reset = el("button", { className: "reset codicon codicon-discard", title: "기본값으로 복원", onclick: () => void save(item.key, undefined) });
      reset.setAttribute("aria-label", `${item.title} 기본값으로 복원`);
      const title = el("div", { className: "title" }, el("span", { className: "category" }, `${name}: `), el("label", { htmlFor: node.id }, item.title));
      const row = el("div", { className: `row ${item.type}` }, el("span", { className: "indicator" }), reset, title);
      if (item.type === "toggle") row.append(el("label", { className: "description", htmlFor: node.id }, node, el("span", {}, item.about)));
      else row.append(el("p", { className: "description" }, item.about), el("div", { className: "value" }, node));
      const update = () => {
        const state = config().inspect<Value>(item.key);
        show(config().get<Value>(item.key) ?? null);
        row.classList.toggle("modified", state?.globalValue !== undefined && state.globalValue !== state.defaultValue);
      };
      update();
      rows.push({ item, row, update });
      section.append(row);
    }
    return section;
  });

  const list = el("main", {});
  const nav = el("nav", {}, ...SECTIONS.map(({ name }, i) => el("button", { onclick: () => list.scrollTo({ top: sections[i].offsetTop - list.offsetTop }) }, name)));
  const current = () => {
    const visible = sections.filter((s) => !s.hidden);
    const top = list.scrollTop + list.offsetTop + 8;
    const at = visible.filter((s) => s.offsetTop <= top).pop() ?? visible[0];
    sections.forEach((s, i) => nav.children[i].classList.toggle("selected", s === at));
  };
  const empty = el("p", { className: "empty", hidden: true }, "검색 결과가 없습니다.");
  const count = el("span", { className: "count" });
  const search = el("input", { type: "search", placeholder: "설정 검색", spellcheck: false });
  search.setAttribute("aria-label", "설정 검색");
  const filter = (query: string) => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    for (const { item, row } of rows) {
      const content = `${item.title} ${item.about} ${item.key} ${item.choices?.map(([, l]) => l).join(" ") ?? ""}`.toLowerCase();
      row.hidden = !words.every((w) => content.includes(w));
    }
    sections.forEach((s, i) => { s.hidden = nav.children[i].toggleAttribute("disabled", [...s.querySelectorAll<HTMLElement>(".row")].every((r) => r.hidden)); });
    empty.hidden = sections.some((s) => !s.hidden);
    count.textContent = words.length ? `설정 ${rows.filter((r) => !r.row.hidden).length}개` : "";
    list.scrollTop = 0;
    current();
  };
  search.oninput = () => filter(search.value);
  list.append(...sections, empty);
  list.addEventListener("scroll", current, { passive: true });
  list.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });

  const run = (label: string, command: string) => el("button", { className: "link", onclick: () => void vscode.commands.executeCommand(command) }, label);
  const page = el("div", { className: "comfyc-settings" },
    el("header", {},
      el("div", { className: "search" }, search, count),
      el("div", { className: "controls" }, el("span", { className: "tab checked" }, "사용자"), el("div", { className: "links" }, run("키보드 단축키", "workbench.action.openGlobalKeybindings"), run("settings.json", "workbench.action.openSettingsJson")))),
    el("div", { className: "body" }, nav, list));
  requestAnimationFrame(current);
  return { page, update: () => rows.forEach((r) => r.update()), focus: () => search.focus() };
}

class SettingsInput extends SimpleEditorInput {
  constructor() {
    super();
    this.setName("설정");
    this.setTitle("ComfyC 설정");
  }
  override getIcon() { return Codicon.settingsGear; }
  get typeId() { return "comfyc.settings"; }
}

class SettingsPane extends SimpleEditorPane {
  private view!: ReturnType<typeof render>;
  constructor(group: ConstructorParameters<typeof SimpleEditorPane>[1]) {
    super("comfyc.settings", group);
  }
  initialize() {
    this.view = render();
    this._register(vscode.workspace.onDidChangeConfiguration(() => this.view.update()));
    return this.view.page;
  }
  async renderInput() {
    this.view.update();
    return { dispose() {} };
  }
  override focus() { this.view.focus(); }
}

export async function registerSettings() {
  registerEditorPane("comfyc.settings", "설정", SettingsPane, [SettingsInput]);
  const editors = await getService(IEditorService);
  let page: SettingsInput | undefined;
  const open = async () => {
    if (!page || page.isDisposed()) page = new SettingsInput();
    await editors.openEditor(page, { pinned: true });
  };
  for (const id of ["workbench.action.openSettings", "workbench.action.openSettings2", "workbench.action.openGlobalSettings"]) CommandsRegistry.registerCommand(id, open);
}
