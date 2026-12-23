/** VS Code 화면이 쓰는 파일과 검색 기능을 Rust에 연결해요. */
import { Channel, invoke } from "@tauri-apps/api/core";
import { Emitter, Event } from "@codingame/monaco-vscode-api/vscode/vs/base/common/event";
import { Disposable } from "@codingame/monaco-vscode-api/vscode/vs/base/common/lifecycle";
import { URI } from "@codingame/monaco-vscode-api/vscode/vs/base/common/uri";
import {
  type IFileQuery,
  type IFileMatch,
  type ISearchComplete,
  type ISearchProgressItem,
  type ISearchResultProvider,
  type ITextQuery,
  pathIncludedInQuery,
  TextSearchMatch,
  OneLineRange,
} from "@codingame/monaco-vscode-api/vscode/vs/workbench/services/search/common/search";
import {
  FileSystemProviderCapabilities,
  FileSystemProviderError,
  FileSystemProviderErrorCode,
  type IFileChange,
  type IFileDeleteOptions,
  type IFileOverwriteOptions,
  type IFileSystemProviderWithFileReadWriteCapability,
  type IStat,
} from "@codingame/monaco-vscode-files-service-override";

const isWindows = navigator.userAgent.includes("Windows");

/** file:///c%3A/a/b → C:\a\b */
export function toNative(uri: URI) {
  if (!isWindows) return uri.path;
  if (uri.authority) return `\\\\${uri.authority}${uri.path.replace(/\//g, "\\")}`;
  return uri.path.replace(/^\/([a-z]):/i, (_, drive: string) => `${drive.toUpperCase()}:`).replace(/\//g, "\\");
}
export const toUri = (path: string) => URI.file(path.replace(/^\\\\\?\\/, ""));

/** Rust가 보낸 "FileNotFound:설명" 형식의 오류를 VS Code 오류로 바꿔요. */
async function call<T>(command: string, args: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    const [name, ...rest] = String(e).split(":");
    const code = FileSystemProviderErrorCode[name as keyof typeof FileSystemProviderErrorCode] ?? FileSystemProviderErrorCode.Unknown;
    throw FileSystemProviderError.create(rest.join(":") || String(e), code);
  }
}

export class NativeFiles implements IFileSystemProviderWithFileReadWriteCapability {
  readonly capabilities =
    FileSystemProviderCapabilities.FileReadWrite |
    FileSystemProviderCapabilities.Trash |
    (isWindows ? 0 : FileSystemProviderCapabilities.PathCaseSensitive);
  readonly onDidChangeCapabilities = Event.None;
  private readonly changes = new Emitter<readonly IFileChange[]>();
  readonly onDidChangeFile = this.changes.event;

  /** 작업 폴더 전체를 한 번에 감시하므로 개별 요청은 따로 할 일이 없어요. */
  watch() { return Disposable.None; }

  async watchRoot(root: string) {
    const channel = new Channel<{ kind: number; path: string }[]>();
    channel.onmessage = (list) => this.changes.fire(list.map((c) => ({ type: c.kind, resource: toUri(c.path) })));
    await invoke("fs_watch", { root, changes: channel });
  }

  async stat(uri: URI): Promise<IStat> {
    const s = await call<{ kind: number; size: number; mtime: number; ctime: number; readonly: boolean }>("fs_stat", { path: toNative(uri) });
    return { type: s.kind, size: s.size, mtime: s.mtime, ctime: s.ctime, permissions: s.readonly ? 1 : undefined };
  }
  readdir(uri: URI) { return call<[string, number][]>("fs_readdir", { path: toNative(uri) }); }
  async readFile(uri: URI) { return new Uint8Array(await call<ArrayBuffer>("fs_read", { path: toNative(uri) })); }
  async writeFile(uri: URI, content: Uint8Array) {
    const exists = await this.stat(uri).then(() => true, () => false);
    try {
      await invoke("fs_write", content, { headers: { path: encodeURIComponent(toNative(uri)) } });
    } catch (e) {
      throw FileSystemProviderError.create(String(e).replace(/^\w+:/, ""), FileSystemProviderErrorCode.Unknown);
    }
    this.changes.fire([{ type: exists ? 0 : 1, resource: uri }]);
  }
  mkdir(uri: URI) { return call<void>("fs_mkdir", { path: toNative(uri) }); }
  delete(uri: URI, opts: IFileDeleteOptions) { return call<void>("fs_delete", { path: toNative(uri), trash: opts.useTrash }); }
  rename(from: URI, to: URI, opts: IFileOverwriteOptions) {
    return call<void>("fs_rename", { from: toNative(from), to: toNative(to), overwrite: opts.overwrite });
  }
}

interface Match { path: string; line: number; start: number; end: number; text: string }

export class NativeSearch implements ISearchResultProvider {
  async getAIName() { return undefined; }
  async clearCache() {}

  async fileSearch(query: IFileQuery): Promise<ISearchComplete> {
    const pattern = (query.filePattern ?? "").toLowerCase().replace(/[\s\\]/g, (c) => (c === "\\" ? "/" : ""));
    const results: IFileMatch[] = [];
    for (const folder of query.folderQueries) {
      for (const path of await invoke<string[]>("find_files", { root: toNative(folder.folder) })) {
        const resource = toUri(path);
        if (!pathIncludedInQuery(query, resource.fsPath) || !contains(resource.path.toLowerCase(), pattern)) continue;
        results.push({ resource });
        if (query.maxResults && results.length >= query.maxResults) return { results, limitHit: true, messages: [] };
      }
    }
    return { results, limitHit: false, messages: [] };
  }

  async textSearch(query: ITextQuery, onProgress?: (p: ISearchProgressItem) => void): Promise<ISearchComplete> {
    const files = new Map<string, IFileMatch>();
    let count = 0;
    let limitHit = false;
    for (const folder of query.folderQueries) {
      const { pattern, isRegExp, isCaseSensitive, isWordMatch } = query.contentPattern;
      const found = await invoke<Match[]>("search_text", {
        root: toNative(folder.folder),
        query: { pattern, isRegExp: !!isRegExp, isCaseSensitive: !!isCaseSensitive, isWordMatch: !!isWordMatch },
      });
      for (const m of found) {
        let file = files.get(m.path);
        if (!file) {
          file = { resource: toUri(m.path), results: [] };
          files.set(m.path, file);
          if (!pathIncludedInQuery(query, file.resource.fsPath)) file.results = undefined;
        }
        if (!file.results) continue;
        if (query.maxResults && count >= query.maxResults) { limitHit = true; break; }
        file.results.push(new TextSearchMatch(m.text, new OneLineRange(m.line, m.start, m.end), query.previewOptions));
        count++;
      }
    }
    const results = [...files.values()].filter((f) => f.results?.length);
    for (const f of results) onProgress?.(f);
    return { results, limitHit, messages: [] };
  }
}

/** 빠른 열기(Ctrl+P)처럼 글자가 순서대로 들어 있으면 맞는 것으로 봐요. 순위는 VS Code가 정해요. */
function contains(text: string, query: string) {
  let at = 0;
  for (const ch of query) {
    at = text.indexOf(ch, at) + 1;
    if (!at) return false;
  }
  return true;
}
