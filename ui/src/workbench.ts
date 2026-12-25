/** VS Code의 실제 작업 화면을 띄워요. */
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import "vscode/localExtensionHost";
import "@codingame/monaco-vscode-search-result-default-extension";
import "@codingame/monaco-vscode-references-view-default-extension";
import { getService, IEditorService, initialize } from "@codingame/monaco-vscode-api";
import { ExtensionHostKind, registerExtension } from "@codingame/monaco-vscode-api/extensions";
import { URI } from "@codingame/monaco-vscode-api/vscode/vs/base/common/uri";
import { CommandsRegistry } from "@codingame/monaco-vscode-api/vscode/vs/platform/commands/common/commands";
import type { ICommandActionTitle } from "@codingame/monaco-vscode-api/vscode/vs/platform/action/common/action";
import { type IMenuItem, type ISubmenuItem, MenuId, MenuRegistry } from "@codingame/monaco-vscode-api/vscode/vs/platform/actions/common/actions";
import { ISearchService } from "@codingame/monaco-vscode-api/vscode/vs/workbench/services/search/common/search.service";
import accessibility from "@codingame/monaco-vscode-accessibility-service-override";
import bulkEdit from "@codingame/monaco-vscode-bulk-edit-service-override";
import configuration from "@codingame/monaco-vscode-configuration-service-override";
import debug from "@codingame/monaco-vscode-debug-service-override";
import dialogs from "@codingame/monaco-vscode-dialogs-service-override";
import environment from "@codingame/monaco-vscode-environment-service-override";
import explorer from "@codingame/monaco-vscode-explorer-service-override";
import extensions from "@codingame/monaco-vscode-extensions-service-override";
import { createIndexedDBProviders, registerFileSystemOverlay } from "@codingame/monaco-vscode-files-service-override";
import host from "@codingame/monaco-vscode-host-service-override";
import keybindings from "@codingame/monaco-vscode-keybindings-service-override";
import languageDetection from "@codingame/monaco-vscode-language-detection-worker-service-override";
import languages from "@codingame/monaco-vscode-languages-service-override";
import lifecycle from "@codingame/monaco-vscode-lifecycle-service-override";
import localization from "@codingame/monaco-vscode-localization-service-override";
import log from "@codingame/monaco-vscode-log-service-override";
import markers from "@codingame/monaco-vscode-markers-service-override";
import model from "@codingame/monaco-vscode-model-service-override";
import multiDiff from "@codingame/monaco-vscode-multi-diff-editor-service-override";
import notifications from "@codingame/monaco-vscode-notifications-service-override";
import outline from "@codingame/monaco-vscode-outline-service-override";
import output from "@codingame/monaco-vscode-output-service-override";
import preferences from "@codingame/monaco-vscode-preferences-service-override";
import quickaccess from "@codingame/monaco-vscode-quickaccess-service-override";
import scm from "@codingame/monaco-vscode-scm-service-override";
import search from "@codingame/monaco-vscode-search-service-override";
import secretStorage from "@codingame/monaco-vscode-secret-storage-service-override";
import snippets from "@codingame/monaco-vscode-snippets-service-override";
import storage from "@codingame/monaco-vscode-storage-service-override";
import task from "@codingame/monaco-vscode-task-service-override";
import terminal from "@codingame/monaco-vscode-terminal-service-override";
import textmate from "@codingame/monaco-vscode-textmate-service-override";
import theme from "@codingame/monaco-vscode-theme-service-override";
import timeline from "@codingame/monaco-vscode-timeline-service-override";
import profile from "@codingame/monaco-vscode-user-data-profile-service-override";
import banner from "@codingame/monaco-vscode-view-banner-service-override";
import statusBar from "@codingame/monaco-vscode-view-status-bar-service-override";
import titleBar from "@codingame/monaco-vscode-view-title-bar-service-override";
import welcome from "@codingame/monaco-vscode-welcome-service-override";
import workbench from "@codingame/monaco-vscode-workbench-service-override";
import workingCopy from "@codingame/monaco-vscode-working-copy-service-override";
import trust from "@codingame/monaco-vscode-workspace-trust-service-override";
import * as vscode from "vscode";
import editorWorkerUrl from "monaco-editor/esm/vs/editor/editor.worker.js?worker&url";
import detectionWorkerUrl from "@codingame/monaco-vscode-language-detection-worker-service-override/worker?worker&url";
import outputWorkerUrl from "@codingame/monaco-vscode-output-service-override/worker?worker&url";
import textmateWorkerUrl from "@codingame/monaco-vscode-textmate-service-override/worker?worker&url";
import { activate } from "./build";
import { themeNames } from "./look";
import { registerNewProject } from "./newproject";
import { registerLibraries } from "./libraries";
import { configuration as settings, registerSettings } from "./settings";
import { NativeFiles, NativeSearch, toNative, toUri } from "./native";
import { NativeTerminals } from "./terminal";
import licenses from "../../THIRD-PARTY-LICENSES.txt?raw";

const workers: Record<string, string> = {
  editorWorkerService: editorWorkerUrl,
  TextMateWorker: textmateWorkerUrl,
  OutputLinkDetectionWorker: outputWorkerUrl,
  LanguageDetectionWorker: detectionWorkerUrl,
};
self.MonacoEnvironment = {
  getWorkerUrl: (_, label) => new URL(workers[label], import.meta.url).href,
  getWorkerOptions: () => ({ type: "module" }),
};

const files = new NativeFiles();
await createIndexedDBProviders(); // 설정, 단축키, 창 배치를 저장해요.
registerFileSystemOverlay(1, files);
await invoke("terminal_stop_all");

// ---------- 어떤 폴더를 열지 정하기 ----------

async function findRoot() {
  const last = localStorage.getItem("root");
  if (last && (await files.stat(toUri(last)).then((s) => (s.type & 2) !== 0, () => false))) return { root: last, first: false };
  return { root: await invoke<string>("default_workspace"), first: !last };
}
const { root, first } = await findRoot();
localStorage.setItem("root", root);
const rootUri = toUri(root);

function openRoot(path: string) {
  localStorage.setItem("root", path);
  location.reload();
}

const menus: Record<string, string[]> = {
  MenubarMainMenu: ["MenubarFileMenu", "MenubarViewMenu", "MenubarGoMenu", "MenubarDebugMenu", "MenubarHelpMenu"],
  MenubarFileMenu: [
    "welcome.showNewFileEntries", "comfyc.newProject", "comfyc.libraries", "workbench.action.newWindow", "workbench.action.files.openFile", "comfyc.openFolder", "MenubarRecentMenu",
    "workbench.action.files.save", "workbench.action.files.saveAs", "saveAll", "workbench.action.toggleAutoSave", "MenubarPreferencesMenu",
    "workbench.action.files.revert", "workbench.action.closeActiveEditor", "comfyc.exit",
  ],
  MenubarPreferencesMenu: ["workbench.action.openSettings", "workbench.action.openSnippets", "ThemesSubMenu"],
  MenubarViewMenu: [
    "workbench.action.showCommands", "MenubarAppearanceMenu", "MenubarLayoutMenu", "workbench.view.explorer", "workbench.view.search", "workbench.view.scm",
    "workbench.view.debug", "workbench.actions.view.problems", "workbench.action.output.toggleOutput", "workbench.debug.action.toggleRepl",
    "workbench.action.terminal.toggleTerminal", "editor.action.toggleWordWrap",
  ],
  MenubarAppearanceMenu: [
    "workbench.action.toggleFullScreen", "workbench.action.toggleSidebarVisibility", "workbench.action.toggleStatusbarVisibility",
    "workbench.action.togglePanel", "breadcrumbs.toggle", "editor.action.toggleStickyScroll",
  ],
  MenubarLayoutMenu: ["workbench.action.splitEditorUp", "workbench.action.splitEditorDown", "workbench.action.splitEditorLeft", "workbench.action.splitEditorRight"],
  MenubarGoMenu: [
    "workbench.action.navigateBack", "workbench.action.navigateForward", "workbench.action.navigateToLastEditLocation", "MenubarSwitchEditorMenu",
    "workbench.action.quickOpen", "workbench.action.showAllSymbols", "workbench.action.gotoSymbol", "editor.action.revealDefinition",
    "editor.action.revealDeclaration", "editor.action.goToReferences", "workbench.action.gotoLine", "editor.action.jumpToBracket",
    "editor.action.marker.nextInFiles", "editor.action.marker.prevInFiles", "editor.action.dirtydiff.next", "editor.action.dirtydiff.previous",
  ],
  MenubarSwitchEditorMenu: ["workbench.action.nextEditor", "workbench.action.previousEditor"],
  MenubarDebugMenu: [
    "workbench.action.debug.start", "workbench.action.debug.run", "workbench.action.debug.stop", "workbench.action.debug.restart",
    "workbench.action.debug.stepOver", "workbench.action.debug.stepInto", "workbench.action.debug.stepOut", "workbench.action.debug.continue",
    "editor.debug.action.toggleBreakpoint", "workbench.debug.viewlet.action.enableAllBreakpoints",
    "workbench.debug.viewlet.action.disableAllBreakpoints", "workbench.debug.viewlet.action.removeAllBreakpoints",
  ],
  MenubarHelpMenu: ["workbench.action.openLicenseUrl", "comfyc.update", "workbench.action.showAboutDialog"],
};
const swap: Record<string, string> = {
  "workbench.action.debug.start": "comfyc.start",
  "workbench.action.debug.run": "comfyc.run",
  "workbench.action.openLicenseUrl": "comfyc.licenses",
  "workbench.action.showAboutDialog": "comfyc.about",
};
const itemId = (item: IMenuItem | ISubmenuItem) => ("command" in item ? item.command.id : item.submenu.id);
const noDots = (text: string) => text.replace(/\s*(\.\.\.|…)(?=(\(&&\w\))?$)/, "");
const plainTitle = (title: string | ICommandActionTitle) =>
  typeof title === "string" ? noDots(title) : { ...title, value: noDots(title.value), mnemonicTitle: title.mnemonicTitle && noDots(title.mnemonicTitle) };
const plainItem = (item: IMenuItem | ISubmenuItem): IMenuItem | ISubmenuItem =>
  "command" in item ? { ...item, command: { ...item.command, title: plainTitle(item.command.title) } } : { ...item, title: plainTitle(item.title) };
const menuItems = MenuRegistry.getMenuItems.bind(MenuRegistry);
MenuRegistry.getMenuItems = (menu) => {
  const items = menuItems(menu).map(plainItem);
  if (menu === MenuId.CommandPalette) return items.filter((item) => !("command" in item && /extension|exthost/i.test(item.command.id)));
  const keep = menus[menu.id];
  if (!keep) return items;
  return items
    .filter((item) => keep.includes(itemId(item)))
    .map((item) => ("command" in item && swap[item.command.id] ? { ...item, command: { ...item.command, id: swap[item.command.id] } } : item));
};

await initialize(
  {
    ...log(), ...environment(), ...host(), ...lifecycle(), ...storage({ fallbackOverride: { "workbench.activity.showAccounts": false } }),
    ...extensions({ enableWorkerExtensionHost: false }), ...model(), ...notifications(), ...dialogs(),
    ...configuration(), ...keybindings(), ...textmate(), ...theme(), ...languages(), ...languageDetection(), ...preferences(),
    ...profile(), ...secretStorage(), ...workingCopy(), ...bulkEdit(), ...trust(), ...accessibility(), ...snippets(),
    ...explorer(), ...search(), ...scm(), ...debug(), ...task(), ...markers(), ...output(), ...outline(), ...timeline(), ...multiDiff(),
    ...terminal(new NativeTerminals(root)), ...welcome(), ...banner(), ...statusBar(), ...titleBar(), ...workbench(),
    ...localization({
      availableLanguages: [{ locale: "ko", languageName: "한국어" }],
      async setLocale() {},
      async clearLocale() {},
    }),
    ...quickaccess({ isKeybindingConfigurationVisible: () => true, shouldUseGlobalPicker: () => true }),
  },
  document.getElementById("workbench")!,
  {
    enableWorkspaceTrust: false,
    workspaceProvider: {
      trusted: true,
      workspace: { folderUri: rootUri },
      async open(target) {
        if (target && "folderUri" in target) openRoot(toNative(URI.revive(target.folderUri)));
        else await invoke("new_window");
        return true;
      },
    },
    productConfiguration: {
      nameShort: "ComfyC",
      nameLong: "ComfyC",
    },
    defaultLayout: first ? { editors: [{ uri: URI.joinPath(rootUri, "main.cpp") }] } : undefined,
    configurationDefaults: {
      "window.menuBarVisibility": "visible",
      "workbench.colorTheme": themeNames[0],
      "workbench.iconTheme": "comfyc",
      "workbench.preferredDarkColorTheme": themeNames[0],
      "workbench.preferredLightColorTheme": themeNames[2],
      "window.commandCenter": true,
      "workbench.startupEditor": "none",
      "files.autoGuessEncoding": true, // 예전 한글(CP949) 파일도 읽어요.
      "files.exclude": { "**/.build": true, "**/.stoke": true, "**/.git": true },
      "terminal.integrated.profiles.windows": { PowerShell: { path: "powershell.exe", icon: "terminal-powershell" } },
      "terminal.integrated.defaultProfile.windows": "PowerShell",
      "editor.inlayHints.enabled": "offUnlessPressed",
      "debug.openDebug": "openOnSessionStart", // 멈추기 전에 열려 있어야 변수(Locals)가 저절로 펼쳐져요.
      "terminal.integrated.commandsToSkipShell": ["comfyc.start", "comfyc.run", "comfyc.stop"], // 터미널을 쓰는 중에도 F5가 돼요.
      "terminal.integrated.fontFamily": 'Consolas, "D2Coding", "Noto Sans Mono CJK KR", monospace',
      "terminal.integrated.shellIntegration.decorationsEnabled": "never",
    },
  },
  { userHome: URI.file("/") },
);

// ---------- 앱 연결 ----------

const searchService = await getService(ISearchService);
for (const type of [0, 1]) searchService.registerSearchResultProvider("file", type, new NativeSearch());
void files.watchRoot(root).catch((e) => console.warn("폴더를 감시할 수 없습니다.", e));

async function pickFolder() {
  const path = await openDialog({ directory: true, title: "폴더 열기", defaultPath: root });
  if (path) openRoot(path);
}
async function pickFile() {
  const path = await openDialog({ title: "파일 열기", defaultPath: root });
  if (path) await (await getService(IEditorService)).openEditor({ resource: toUri(path) });
}
// 같은 이름으로 다시 등록하면 메뉴와 단축키가 Windows 기본 창을 열어요.
for (const id of ["comfyc.openFolder", "workbench.action.files.openFolder", "workbench.action.addRootFolder"]) CommandsRegistry.registerCommand(id, pickFolder);
for (const id of ["workbench.action.files.openFile", "workbench.action.files.openFileFolder"]) CommandsRegistry.registerCommand(id, pickFile);

// 브라우저판 메뉴에 빠져 있는 항목이에요.
CommandsRegistry.registerCommand("comfyc.exit", () => getCurrentWindow().close());
MenuRegistry.appendMenuItem(MenuId.MenubarFileMenu, {
  group: "2_open",
  order: 2,
  command: { id: "comfyc.openFolder", title: "폴더 열기" },
});
MenuRegistry.appendMenuItem(MenuId.MenubarFileMenu, { group: "1_new", order: 2.5, command: { id: "comfyc.newProject", title: "새 프로젝트" } });
MenuRegistry.appendMenuItem(MenuId.MenubarFileMenu, { group: "1_new", order: 2.6, command: { id: "comfyc.libraries", title: "라이브러리 관리" } });
MenuRegistry.appendMenuItem(MenuId.MenubarHelpMenu, { group: "z_about", order: 0, command: { id: "comfyc.update", title: "업데이트 확인" } });
MenuRegistry.appendMenuItem(MenuId.MenubarFileMenu, { group: "z_Exit", order: 1, command: { id: "comfyc.exit", title: "끝내기" } });

const { setAsDefaultApi, registerFileUrl } = registerExtension(
  {
    name: "build",
    publisher: "comfyc",
    version: "1.0.0",
    engines: { vscode: "*" },
    browser: "extension.js", // 디버거를 등록하면 이게 있어야 확장이 꺼지지 않아요. 내용은 비어 있어요.
    contributes: {
      configuration: settings,
      breakpoints: [{ language: "cpp" }, { language: "c" }],
      debuggers: [{ type: "comfyc", label: "C++", languages: ["cpp", "c"] }],
      viewsWelcome: [{ view: "scm", contents: "현재 폴더에 Git 리포지토리가 없습니다.\n[리포지토리 초기화](command:comfyc.git.init)" }],
      colors: [
        ["modified", "수정된 파일", "#E2C08D", "#895503"],
        ["added", "추가된 파일", "#81B88B", "#587C0C"],
        ["deleted", "삭제된 파일", "#C74E39", "#AD0707"],
        ["renamed", "이름이 변경된 파일", "#73C991", "#007100"],
        ["untracked", "추적되지 않은 파일", "#73C991", "#007100"],
        ["conflicting", "충돌한 파일", "#E4676B", "#AD0707"],
      ].map(([id, description, dark, light]) => ({
        id: `gitDecoration.${id}ResourceForeground`, description, defaults: { dark, light, highContrast: dark, highContrastLight: light },
      })),
      commands: [
        { command: "comfyc.start", title: "ComfyC: 실행 또는 디버그", icon: "$(play)" },
        { command: "comfyc.run", title: "ComfyC: 디버깅 없이 실행" },
        { command: "comfyc.update", title: "ComfyC: 업데이트 확인" },
        { command: "comfyc.newProject", title: "ComfyC: 새 프로젝트" },
        { command: "comfyc.libraries", title: "ComfyC: 라이브러리 관리" },
        { command: "comfyc.git.init", title: "리포지토리 초기화", category: "Git" },
        { command: "comfyc.git.refresh", title: "새로 고침", category: "Git", icon: "$(refresh)" },
        { command: "comfyc.git.commit", title: "커밋", category: "Git", icon: "$(check)" },
        { command: "comfyc.git.push", title: "푸시", category: "Git" },
        { command: "comfyc.git.pull", title: "풀", category: "Git" },
        { command: "comfyc.git.sync", title: "동기화", category: "Git" },
        { command: "comfyc.git.checkout", title: "브랜치 전환", category: "Git" },
        { command: "comfyc.git.openFile", title: "파일 열기", category: "Git", icon: "$(go-to-file)" },
        { command: "comfyc.git.stage", title: "변경 사항 스테이징", category: "Git", icon: "$(add)" },
        { command: "comfyc.git.unstage", title: "스테이징 취소", category: "Git", icon: "$(remove)" },
        { command: "comfyc.git.discard", title: "변경 사항 취소", category: "Git", icon: "$(discard)" },
        { command: "comfyc.git.stageAll", title: "모든 변경 사항 스테이징", category: "Git", icon: "$(add)" },
        { command: "comfyc.git.unstageAll", title: "모두 스테이징 취소", category: "Git", icon: "$(remove)" },
        { command: "comfyc.git.discardAll", title: "모든 변경 사항 취소", category: "Git", icon: "$(discard)" },
        { command: "comfyc.stop", title: "ComfyC: 실행 중지", icon: "$(debug-stop)" },
      ],
      keybindings: [
        { command: "comfyc.start", key: "f5", when: "!inDebugMode" },
        { command: "comfyc.run", key: "ctrl+f5" },
        { command: "comfyc.stop", key: "shift+f5", when: "!inDebugMode" },
        // 브라우저판에서 다르게 잡힌 단축키를 설치판과 같게 맞춰요.
        { command: "welcome.showNewFileEntries", key: "ctrl+n" },
        { command: "-editor.action.revealDefinition", key: "ctrl+f12" },
        { command: "workbench.action.newWindow", key: "ctrl+shift+n" },
        { command: "comfyc.openFolder", key: "ctrl+k ctrl+o" },
        { command: "workbench.action.quickOpenPreviousRecentlyUsedEditorInGroup", key: "ctrl+tab", when: "!inEditorsPicker" },
        { command: "workbench.action.quickOpenLeastRecentlyUsedEditorInGroup", key: "ctrl+shift+tab", when: "!inEditorsPicker" },
      ],
      menus: {
        "editor/title/run": [{ command: "comfyc.start", when: "resourceLangId == cpp || resourceLangId == c" }],
        commandPalette: ["openFile", "stage", "unstage", "discard", "stageAll", "unstageAll", "discardAll"].map((c) => ({ command: `comfyc.git.${c}`, when: "false" })),
        "scm/title": [
          { command: "comfyc.git.commit", when: "scmProvider == comfygit", group: "navigation@1" },
          { command: "comfyc.git.refresh", when: "scmProvider == comfygit", group: "navigation@2" },
          { command: "comfyc.git.pull", when: "scmProvider == comfygit", group: "1@1" },
          { command: "comfyc.git.push", when: "scmProvider == comfygit", group: "1@2" },
          { command: "comfyc.git.checkout", when: "scmProvider == comfygit", group: "1@3" },
        ],
        "scm/resourceGroup/context": [
          { command: "comfyc.git.discardAll", when: "scmProvider == comfygit && scmResourceGroup == working", group: "inline@1" },
          { command: "comfyc.git.stageAll", when: "scmProvider == comfygit && scmResourceGroup != index", group: "inline@2" },
          { command: "comfyc.git.unstageAll", when: "scmProvider == comfygit && scmResourceGroup == index", group: "inline@2" },
        ],
        "scm/resourceState/context": [
          { command: "comfyc.git.openFile", when: "scmProvider == comfygit", group: "inline@0" },
          { command: "comfyc.git.discard", when: "scmProvider == comfygit && scmResourceGroup == working", group: "inline@1" },
          { command: "comfyc.git.stage", when: "scmProvider == comfygit && scmResourceGroup != index", group: "inline@2" },
          { command: "comfyc.git.unstage", when: "scmProvider == comfygit && scmResourceGroup == index", group: "inline@2" },
        ],
        "editor/title": [{ command: "comfyc.stop", when: "comfyc.running && !inDebugMode", group: "navigation" }],
      },
    },
  },
  ExtensionHostKind.LocalProcess,
);
registerFileUrl("./extension.js", "data:text/javascript,");
await setAsDefaultApi();
activate(root);
await registerSettings();
await registerLibraries(root);
await registerNewProject((path) => {
  localStorage.setItem("openMain", path);
  openRoot(path);
});
if (localStorage.getItem("openMain") === root) {
  localStorage.removeItem("openMain");
  void (await getService(IEditorService)).openEditor({ resource: URI.joinPath(rootUri, "src", "main.cpp") });
}
vscode.workspace.registerTextDocumentContentProvider("comfyc", { provideTextDocumentContent: () => licenses });
vscode.commands.registerCommand("comfyc.licenses", () => vscode.window.showTextDocument(vscode.Uri.parse("comfyc:/THIRD-PARTY-LICENSES.txt")));
vscode.commands.registerCommand("comfyc.about", async () => vscode.window.showInformationMessage("ComfyC", { modal: true, detail: `버전 ${await getVersion()}` }));

// 없어진 VS Code 테마를 골라 둔 설정은 지워서 ComfyC 테마가 나오게 해요.
const look = vscode.workspace.getConfiguration("workbench");
if (!themeNames.includes(look.get("colorTheme", ""))) void look.update("colorTheme", undefined, vscode.ConfigurationTarget.Global);
if (look.get("iconTheme") !== "comfyc") void look.update("iconTheme", undefined, vscode.ConfigurationTarget.Global);

// ---------- 창 버튼 ----------

const win = getCurrentWindow();
document.getElementById("win-min")!.onclick = () => void win.minimize();
document.getElementById("win-max")!.onclick = () => void win.toggleMaximize();
document.getElementById("win-close")!.onclick = () => void win.close();

const isTitleBar = (e: MouseEvent) => {
  const el = e.target as Element;
  return e.button === 0 && !!el.closest(".part.titlebar") && !el.closest("a, button, .action-item, .menubar-menu-button, .command-center, .monaco-toolbar");
};
window.addEventListener("mousedown", (e) => { if (isTitleBar(e) && e.detail === 1) void win.startDragging(); }, true);
window.addEventListener("dblclick", (e) => { if (isTitleBar(e)) void win.toggleMaximize(); }, true);

const applyTheme = (kind: vscode.ColorThemeKind) =>
  document.body.classList.toggle("light", kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight);
applyTheme(vscode.window.activeColorTheme.kind);
vscode.window.onDidChangeActiveColorTheme((t) => applyTheme(t.kind));

// 저장하지 않은 파일이 있으면 닫기 전에 물어봐요.
void win.onCloseRequested(async (event) => {
  const dirty = vscode.workspace.textDocuments.filter((d) => d.isDirty);
  if (!dirty.length) return;
  event.preventDefault();
  const answer = await vscode.window.showWarningMessage(
    `저장되지 않은 파일이 ${dirty.length}개 있습니다.`,
    { modal: true },
    "저장",
    "저장 안 함",
  );
  if (answer === "저장" && !(await vscode.workspace.saveAll(true))) return;
  if (answer) await win.destroy();
});
