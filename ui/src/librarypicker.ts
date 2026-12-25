import { invoke } from "@tauri-apps/api/core";

export interface Entry { name: string; repo: string }
export interface Picked { name: string; repo: string; tag: string; target: string | null }
export interface Failure { message: string; repo: string | null; targets: string[] }

export const REPO = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: object = {}, ...children: (Node | string)[]) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

export const message = (e: unknown) => (typeof e === "object" && e && "message" in e ? String((e as Failure).message) : String(e));
const asRepo = (text: string) => text.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\/$/, "").replace(/\.git$/i, "");

export function libraryPicker(prefix: string, has: (repo: string) => boolean, onAdd: (lib: Picked) => Promise<Failure | void> | Failure | void) {
  let catalog: Entry[] = [];
  let busy = false;
  const search = el("input", { type: "search", id: `${prefix}-search`, placeholder: "라이브러리 검색 또는 소유자/리포지토리 입력", spellcheck: false });
  search.setAttribute("aria-label", "라이브러리 검색");
  const results = el("div", { className: "results" });
  const pickerName = el("strong");
  const versions = el("select", { id: `${prefix}-version` });
  versions.setAttribute("aria-label", "버전");
  const targets = el("select", { id: `${prefix}-target`, hidden: true });
  targets.setAttribute("aria-label", "연결할 라이브러리");
  const add = el("button", {}, "추가");
  const cancel = el("button", { className: "secondary" }, "취소");
  const state = el("p", { className: "state" });
  const picker = el("div", { className: "picker", hidden: true }, pickerName, versions, targets, add, cancel, state);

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
    targets.replaceChildren();
    versions.hidden = add.hidden = targets.hidden = true;
    state.className = "state";
    state.textContent = "버전 목록 다운로드 중";
    try {
      const tags = await invoke<string[]>("project_tags", { repo });
      if (mine !== turn) return;
      versions.replaceChildren(...tags.map((t, i) => el("option", { value: t }, i === 0 ? `${t} (최신)` : t)));
      versions.hidden = add.hidden = false;
      state.textContent = "";
      versions.focus();
    } catch (e) {
      if (mine !== turn) return;
      state.className = "error";
      state.textContent = message(e);
    }
  }
  const close = () => { turn++; choosing = undefined; picker.hidden = true; };
  cancel.onclick = close;
  add.onclick = async () => {
    if (!choosing || !versions.value) return;
    const failed = await onAdd({ ...choosing, tag: versions.value, target: targets.hidden ? null : targets.value });
    if (failed) {
      state.className = "error";
      state.textContent = failed.message;
      if (failed.targets?.length) {
        targets.replaceChildren(...failed.targets.map((t) => el("option", { value: t }, t)));
        targets.hidden = false;
      }
      return;
    }
    close();
    search.value = "";
    showResults();
  };

  return {
    search,
    results,
    picker,
    refresh: showResults,
    close,
    progress(text: string) { state.className = "state"; state.textContent = text; },
    setBusy(on: boolean) {
      busy = on;
      for (const c of [search, versions, targets, add, cancel]) c.disabled = on;
      showResults();
    },
    async load() {
      results.replaceChildren(el("p", { className: "state" }, "라이브러리 목록 다운로드 중"));
      try {
        catalog = await invoke<Entry[]>("project_catalog");
        showResults();
      } catch (e) {
        results.replaceChildren(el("p", { className: "error" }, message(e)));
      }
    },
  };
}
