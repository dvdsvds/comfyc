import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

/** VS Code 코드는 CSS를 문자열로 불러와요. */
const vscodeCss: Plugin = {
  name: "vscode-css-as-string",
  enforce: "pre",
  async resolveId(source, importer, options) {
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
    if (resolved && /node_modules\/(@codingame\/monaco-vscode|vscode|monaco-editor).*\.css$/.test(resolved.id)) {
      return { ...resolved, id: `${resolved.id}?inline` };
    }
  },
};

/** 메뉴를 설치판 VS Code처럼 "파일(F)"로 보여줘요. 브라우저판은 글쇠 표시를 숨겨요. */
const menuMnemonics: Plugin = {
  name: "menu-mnemonics",
  enforce: "pre",
  transform(code, id) {
    if (!id.endsWith("/browser/parts/titlebar/menubarControl.js")) return;
    const from = "(!isWeb || isFullscreen(mainWindow))";
    if (!code.includes(from)) this.error("menubarControl.js가 바뀌었어요. vite.config.ts를 확인해 주세요.");
    return { code: code.replace(from, "true"), map: null };
  },
};

export default defineConfig({
  clearScreen: false,
  plugins: [vscodeCss, menuMnemonics],
  server: { port: 5173, strictPort: true, watch: { ignored: ["**/target/**", "**/tools/**"] } },
  worker: { format: "es" },
  esbuild: { minifySyntax: false },
  build: { target: "esnext", chunkSizeWarningLimit: 20000, reportCompressedSize: false },
  resolve: {
    dedupe: ["vscode", "@codingame/monaco-vscode-api"],
    alias: { "node:diagnostics_channel": fileURLToPath(new URL("ui/src/node-diagnostics.ts", import.meta.url)) },
  },
});
