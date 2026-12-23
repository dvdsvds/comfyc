/** ComfyC의 색, 아이콘, 코드 색칠 규칙을 VS Code 화면에 등록해요. 외부 확장은 쓰지 않아요. */
import { registerExtension } from "@codingame/monaco-vscode-api/extensions";
import { iconFiles, iconTheme } from "./icons";
import { languages } from "./languages";
import { themes } from "./theme";

// 형 선언에는 빠져 있지만 어디서 실행되든 파일을 등록할 수 있어요.
const { registerFileUrl } = registerExtension(
  {
    name: "look",
    publisher: "comfyc",
    version: "1.0.0",
    engines: { vscode: "*" },
    contributes: {
      themes: themes.map(({ name, type }) => ({ id: name, label: name, uiTheme: type === "dark" ? "vs-dark" : "vs", path: `./${name}.json` })),
      iconThemes: [{ id: "comfyc", label: "ComfyC", path: "./icons.json" }],
      languages: languages.map(({ id, aliases, extensions, filenames }) => ({ id, aliases, extensions, filenames, configuration: `./${id}.rules.json` })),
      grammars: languages.map(({ id, grammar }) => ({ language: id, scopeName: grammar.scopeName, path: `./${id}.grammar.json` })),
      snippets: languages.filter((l) => l.snippets).map(({ id }) => ({ language: id, path: `./${id}.code-snippets` })),
    },
  },
  undefined,
  { system: true },
) as unknown as { registerFileUrl(path: string, url: string): void };

const file = (name: string, content: string, type = "application/json") => registerFileUrl(`./${name}`, `data:${type};charset=utf-8,${encodeURIComponent(content)}`);
const jsonFile = (name: string, content: object) => file(name, JSON.stringify(content));

for (const { name, json } of themes) jsonFile(`${name}.json`, json);
jsonFile("icons.json", iconTheme);
for (const [name, content] of iconFiles) file(name, content, "image/svg+xml");
for (const { id, rules, grammar, snippets } of languages) {
  jsonFile(`${id}.rules.json`, rules);
  jsonFile(`${id}.grammar.json`, grammar);
  if (snippets) jsonFile(`${id}.code-snippets`, snippets);
}

export const themeNames = themes.map((t) => t.name);
