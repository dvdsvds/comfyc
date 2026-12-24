// 설치 파일로 설치한 앱을 켜서 사람이 하듯이 눌러봐요. 화면은 e2e/out 에 남아요.
import { chromium } from "playwright-core";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const out = resolve("e2e/out");
mkdirSync(out, { recursive: true });
const nsis = resolve(process.env.SETUP_DIR ?? "target/release/bundle/nsis");
const setup = join(nsis, readdirSync(nsis).find((f) => f.endsWith("-setup.exe")));
const app = join(process.env.LOCALAPPDATA, "ComfyC", "comfyc.exe");
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const pids = () =>
  execFileSync("tasklist", ["/FI", "IMAGENAME eq comfyc.exe", "/FO", "CSV", "/NH"], { encoding: "utf8" })
    .split("\n").filter((l) => l.startsWith('"comfyc')).map((l) => l.split('","')[1]);

// 화면을 로그에도 남겨요. 결과 파일을 내려받지 않아도 볼 수 있어요.
const toLog = (name, jpeg) => {
  const text = jpeg.toString("base64");
  for (let i = 0; i < text.length; i += 4000) console.log(`SHOT ${name} ${text.slice(i, i + 4000)}`);
};
const powershell = (script) => {
  try { return execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim(); } catch (e) { return String(e); }
};
function diagnose() {
  console.log(powershell("Get-CimInstance Win32_Process | ? Name -match 'comfyc|webview2' | % { \"$($_.ProcessId) $($_.ParentProcessId) $($_.CommandLine)\" }").slice(0, 6000));
  console.log(powershell("Get-NetTCPConnection -State Listen | ? LocalPort -in 9222 | Out-String"));
  const file = join(out, "desktop.jpg");
  powershell(`Add-Type -A System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${file}',[Drawing.Imaging.ImageFormat]::Jpeg)`);
  if (existsSync(file)) toLog("desktop", readFileSync(file));
}

// 지금 버전보다 높은 가짜 릴리스예요. 내용은 방금 만든 설치 파일이에요.
const release = join(out, "release.json");
writeFileSync(release, JSON.stringify({
  tag_name: "v99.0.0",
  assets: [{
    name: "ComfyC-setup.exe",
    browser_download_url: pathToFileURL(setup).href,
    digest: `sha256:${createHash("sha256").update(readFileSync(setup)).digest("hex")}`,
  }],
}));

// 예전 이름(CppIDE)으로 쓰던 폴더를 새 폴더로 옮기는지 확인할 표시예요.
const oldData = join(process.env.LOCALAPPDATA, "io.cppide.app");
mkdirSync(oldData, { recursive: true });
writeFileSync(join(oldData, "marker"), "");

console.log("설치:", setup);
execFileSync(setup, ["/S"]);
if (!existsSync(app)) throw new Error(`설치되지 않았어요: ${app}`);

// 관리자 권한으로 켜면(GitHub Actions) WebView2가 환경 변수를 무시해서 레지스트리로 넘겨요. 내 PC에는 남기지 않아요.
if (process.env.CI) {
  execFileSync("reg", ["add", "HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments", "/v", "comfyc.exe", "/d", "--remote-debugging-port=9222", "/f"]);
}
spawn(app, {
  detached: true,
  stdio: "ignore",
  env: {
    ...process.env,
    COMFYC_RELEASE_URL: pathToFileURL(release).href,
  },
}).unref();

let browser;
for (let i = 0; !browser; i++) {
  await wait(1000);
  browser = await chromium.connectOverCDP("http://127.0.0.1:9222").catch((e) => { if (i > 40) { diagnose(); throw e; } });
}
let page;
for (let i = 0; !(page = browser.contexts()[0].pages()[0]); i++) {
  if (i > 30) { diagnose(); throw new Error("화면이 만들어지지 않았어요"); }
  await wait(1000);
}
page.setDefaultTimeout(60_000);
page.on("console", (m) => m.type() === "error" && console.log("[화면]", m.text().slice(0, 300)));
let n = 0;
const shot = async (name) => {
  const jpeg = await page.screenshot({ path: join(out, `${++n}-${name}.jpg`), type: "jpeg", quality: 50 });
  toLog(n, jpeg);
};
const step = async (name, work) => {
  console.log("•", name);
  try { await work(); } catch (e) { await shot("실패").catch(() => {}); throw e; }
  await shot(name.replaceAll(" ", "-"));
};

// 가만히 둔 동안 프로세스별 CPU와 화면이 하는 일을 재요.
const processes = () => {
  const text = powershell("$c=@{}; Get-CimInstance Win32_Process | ? Name -match '^(comfyc|msedgewebview2|clangd|powershell|pwsh|git|conhost)\\.exe$' | % { $c[[int]$_.ProcessId]=$_.CommandLine }; Get-Process -Id @($c.Keys) -ErrorAction SilentlyContinue | % { $t = if ($c[$_.Id] -match '--type=([\\w-]+)') { $matches[1] } else { '' }; \"$($_.Id)|$($_.ProcessName)|$t|$($_.TotalProcessorTime.TotalSeconds)\" }");
  const all = new Map();
  for (const line of text.split(/\r?\n/)) {
    const [id, name, type, seconds] = line.trim().split("|");
    if (seconds) all.set(id, { name: type ? `${name}(${type})` : name, seconds: Number(seconds) });
  }
  return all;
};
const idle = async (label, seconds = 20) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 1000 });
  await wait(3000);
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  await page.evaluate(() => {
    const ipc = window.__TAURI_INTERNALS__;
    if (!ipc.__counted) {
      const original = ipc.invoke.bind(ipc);
      ipc.__counted = true;
      ipc.invoke = async (cmd, ...rest) => {
        const t = performance.now();
        try { return await original(cmd, ...rest); } finally { const c = (window.__calls[cmd] ??= { n: 0, ms: 0 }); c.n++; c.ms += performance.now() - t; }
      };
    }
    window.__calls = {};
  });
  const system = new Promise((done) => execFile("powershell", ["-NoProfile", "-Command", `(Get-Counter '\\Processor(_Total)\\% Processor Time' -SampleInterval ${seconds} -MaxSamples 1).CounterSamples.CookedValue`], (e, o) => done(e ? String(e) : o.trim())));
  const first = processes();
  const m1 = await metrics();
  await cdp.send("Profiler.start");
  const started = Date.now();
  await wait(seconds * 1000);
  const { profile } = await cdp.send("Profiler.stop");
  const elapsed = (Date.now() - started) / 1000;
  const m2 = await metrics();
  const second = processes();
  const cores = Number(powershell("(Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors")) || 1;
  const rows = [...second].map(([id, p]) => ({ ...p, id, used: p.seconds - (first.get(id)?.seconds ?? p.seconds) })).sort((a, b) => b.used - a.used);
  const total = rows.reduce((s, r) => s + r.used, 0);
  console.log(`IDLE ${label}: 전체 ${(total / elapsed / cores * 100).toFixed(1)}% (코어 ${cores}개, ${elapsed.toFixed(0)}초)`);
  for (const r of rows.slice(0, 10)) console.log(`IDLE   ${r.name} ${r.id}: ${(r.used / elapsed / cores * 100).toFixed(1)}%`);
  const d = (k) => (m2[k] ?? 0) - (m1[k] ?? 0);
  console.log(`IDLE   화면: 스크립트 ${d("ScriptDuration").toFixed(2)}s, 스타일 ${d("RecalcStyleDuration").toFixed(2)}s/${d("RecalcStyleCount")}회, 배치 ${d("LayoutDuration").toFixed(2)}s/${d("LayoutCount")}회, 작업 ${d("TaskDuration").toFixed(2)}s`);
  const self = new Map();
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  profile.samples.forEach((id, i) => {
    const f = byId.get(id).callFrame;
    const key = `${f.functionName || "(익명)"} ${f.url.split("/").pop()}:${f.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + (profile.timeDeltas[i] ?? 0));
  });
  for (const [k, us] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`IDLE   js ${(us / 1000).toFixed(0)}ms ${k}`);
  const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").map((a) => {
    const t = a.effect?.target;
    const name = a.animationName ?? a.transitionProperty ?? a.constructor.name;
    return `${name} @ ${t?.tagName?.toLowerCase()}.${String(t?.className?.baseVal ?? t?.className ?? "").split(" ").slice(0, 4).join(".")} (${t?.checkVisibility?.() ? "보임" : "숨김"})`;
  }));
  console.log(`IDLE   움직이는 애니메이션 ${running.length}개`);
  for (const r of [...new Set(running)].slice(0, 20)) console.log(`IDLE     ${r}`);
  console.log(`IDLE   시스템 전체 CPU: ${await system}`);
  const calls = await page.evaluate(() => window.__calls);
  for (const [cmd, c] of Object.entries(calls).sort((a, b) => b[1].ms - a[1].ms)) console.log(`IDLE   호출 ${cmd}: ${c.n}번, ${c.ms.toFixed(0)}ms`);
  console.log(`IDLE   창 포커스: ${await page.evaluate(() => document.hasFocus())}`);
  await cdp.detach();
  return total / elapsed / cores * 100;
};

await step("화면이 뜨고 예제가 열려요", () => page.locator(".view-line", { hasText: "getline" }).waitFor());
await step("예전 폴더를 이어서 써요", async () => {
  if (!existsSync(join(process.env.LOCALAPPDATA, "io.comfyc.app", "marker"))) throw new Error("옮겨지지 않았어요");
});
await step("컴파일러를 내려받아요", () => page.getByText("개발 환경 설치 완료").first().waitFor({ timeout: 600_000 }));
await step("업데이트를 알려줘요", () => page.getByText("새 버전 99.0.0").first().waitFor());
await idle("예제를 연 뒤");
await step("중단점에서 멈춰요", async () => {
  await page.locator(".view-line", { hasText: "안녕하세요" }).click();
  await page.keyboard.press("F9");
  await page.keyboard.press("F5");
  await page.locator(".debug-toolbar").waitFor();
  await wait(8000);
  await page.keyboard.insertText("홍길동");
  await page.keyboard.press("Enter");
  await page.locator(".debug-top-stack-frame-line").first().waitFor();
});
await step("변수 값이 보여요", () => page.locator(".debug-variables", { hasText: "홍길동" }).waitFor());
await step("끝까지 실행돼요", async () => {
  await page.keyboard.press("F10");
  await wait(2000);
  await page.keyboard.press("F5");
  await page.locator(".debug-toolbar").waitFor({ state: "hidden" });
  await wait(1000);
});
await step("터미널이 PowerShell이에요", async () => {
  await page.keyboard.press("Control+Shift+Backquote");
  await wait(8000);
  await page.keyboard.type("stoke --version");
  await page.keyboard.press("Enter");
  await wait(5000);
});
await idle("터미널을 연 뒤");
await step("새 터미널에 안내 문구가 없어요", async () => {
  if (await page.locator(".terminal-initial-hint").count()) throw new Error("안내 문구가 보여요");
});
await step("터미널에 명령 표시 점이 없어요", async () => {
  if (await page.locator(".terminal-command-decoration").count()) throw new Error("명령 표시 점이 보여요");
});
await step("메뉴 이름에 점 세 개가 없어요", async () => {
  await page.locator(".menubar .menubar-menu-button").first().click();
  const file = page.locator(".monaco-menu .action-label", { hasText: /^파일$/ });
  if (await file.count()) await file.first().hover();
  await page.locator(".monaco-menu .action-label", { hasText: "새 프로젝트" }).first().waitFor();
  const labels = await page.locator(".monaco-menu .action-label").allInnerTexts();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const dots = labels.filter((l) => /\.\.\.|…/.test(l));
  if (dots.length) throw new Error(`점 세 개가 남았어요: ${dots.join(", ")}`);
  await page.keyboard.press("F1");
  await page.keyboard.type("ComfyC");
  await wait(1500);
  const commands = await page.locator(".quick-input-list .monaco-list-row").allInnerTexts();
  await page.keyboard.press("Escape");
  if (commands.some((c) => /\.\.\.|…/.test(c))) throw new Error(`명령 이름에 점 세 개가 있어요: ${commands.join(" | ")}`);
});
await step("자동완성이 나와요", async () => {
  await page.locator(".view-line", { hasText: "getline" }).first().click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("name.", { delay: 50 });
  await page.locator(".suggest-widget .monaco-list-row", { hasText: "append" }).first().waitFor();
});
await step("쓰는 동안 오류를 알려줘요", async () => {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Shift+M");
  await page.locator(".markers-panel").getByText("No member named").first().waitFor();
});
await step("저장소를 만들고 커밋해요", async () => {
  await page.keyboard.press("Control+Shift+G");
  await page.getByText("리포지토리 초기화").first().click();
  await page.locator(".scm-view .resource", { hasText: "main.cpp" }).first().waitFor();
  await page.locator(".scm-view .scm-input .monaco-editor").first().click();
  await page.keyboard.type("첫 커밋");
  await page.keyboard.press("Control+Enter");
  await page.locator(".monaco-dialog-box").getByText("모두 커밋", { exact: true }).click();
  for (const answer of ["테스트", "test@example.com"]) {
    await page.locator(".quick-input-box input").first().waitFor();
    await page.keyboard.type(answer);
    await page.keyboard.press("Enter");
    await wait(1500);
  }
  await page.locator(".scm-view .resource").first().waitFor({ state: "detached" });
});
await step("바뀐 내용을 비교해요", async () => {
  await page.locator(".view-line", { hasText: "getline" }).first().click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("// 바뀐 줄");
  await page.keyboard.press("Control+S");
  await page.locator(".scm-view .resource", { hasText: "main.cpp" }).first().click();
  await page.locator(".monaco-diff-editor").first().waitFor();
  const row = await page.locator(".scm-view .resource", { hasText: "main.cpp" }).first().innerText();
  if (/[a-z]:\\/i.test(row)) throw new Error(`전체 경로가 보여요: ${row}`);
  await wait(1000);
});
await step("설정을 바꾸면 저장되고 바로 적용돼요", async () => {
  if (await page.locator(".activitybar [aria-label*='확장'], .activitybar [aria-label*='Extensions']").count()) throw new Error("확장 아이콘이 보여요");
  await page.keyboard.press("Control+Comma");
  const row = (title) => page.locator(".comfyc-settings .row", { has: page.getByText(title, { exact: true }) });
  await row("C++ 표준").locator("select").selectOption({ label: "C++17" });
  await page.locator(".comfyc-settings .row.modified", { has: page.getByText("C++ 표준", { exact: true }) }).waitFor();
  await page.locator(".comfyc-settings main").hover();
  await page.mouse.wheel(0, 800);
  await wait(800);
  if (!(await page.locator(".comfyc-settings main").evaluate((m) => m.scrollTop))) throw new Error("설정 화면이 스크롤되지 않아요");
  await row("색 테마").locator("select").selectOption({ label: "ComfyC Light" });
  await page.locator(".monaco-workbench.vs").waitFor();
  await wait(1000);
});
await step("닫기 버튼에 색이 나와요", async () => {
  await page.locator("#win-close").hover();
  await wait(300);
});

const place = join(process.env.TEMP, "새 위치 테스트");
const openNewProject = async () => {
  await page.keyboard.press("F1");
  await page.keyboard.type("ComfyC: 새 프로젝트");
  await wait(1500);
  await page.keyboard.press("Enter");
  await page.locator(".comfyc-new").waitFor();
};
await step("새 프로젝트 화면이 열려요", async () => {
  await openNewProject();
  await page.locator("#new-name").fill("1번");
  await page.locator(".comfyc-new").getByText("사용할 수 없는 이름입니다", { exact: false }).waitFor();
  await page.locator("#new-name").fill("fmtdemo");
  await page.locator("#new-location").fill(place);
  await page.locator(".comfyc-new .result[data-repo='fmtlib/fmt']").waitFor();
});
await step("없는 리포지토리를 알려줘요", async () => {
  await page.locator("#new-search").fill("dvdsvds/no-such-repo-for-comfyc");
  await page.keyboard.press("Enter");
  await page.locator(".comfyc-new .picker").getByText("리포지토리를 찾을 수 없습니다", { exact: false }).waitFor();
  await page.locator(".comfyc-new .picker").getByText("취소", { exact: true }).click();
});
await step("fmt를 추가해요", async () => {
  await page.locator("#new-search").fill("fmt");
  await page.locator(".comfyc-new .result[data-repo='fmtlib/fmt']").click();
  await page.locator("#new-version option[value='12.1.0']").waitFor({ state: "attached" });
  await page.locator("#new-version").selectOption("12.1.0");
  await page.locator(".comfyc-new .picker").getByText("추가", { exact: true }).click();
  await page.locator(".comfyc-new .library[data-repo='fmtlib/fmt']").waitFor();
});
await step("프로젝트를 만들고 폴더를 열어요", async () => {
  await page.locator(".comfyc-new").getByText("프로젝트 생성", { exact: true }).click();
  await page.locator(".view-line", { hasText: "Hello from stoke" }).waitFor({ timeout: 300_000 });
  if (!readFileSync(join(place, "fmtdemo", "CMakeLists.txt"), "utf8").includes("stoke_add_package(fmtlib/fmt 12.1.0)")) throw new Error("fmt가 추가되지 않았어요");
});
await step("fmt를 쓰고 F5로 실행해요", async () => {
  const project = join(place, "fmtdemo");
  writeFileSync(join(project, "src", "main.cpp"), '#include <fmt/core.h>\nint main() {\n  fmt::print("fmt {}\\n", 12);\n}\n');
  await page.locator(".view-line", { hasText: "fmt::print" }).waitFor();
  await page.locator(".view-line", { hasText: "fmt::print" }).click();
  await page.keyboard.press("F5");
  await page.getByText("fmtdemo 빌드 완료", { exact: false }).first().waitFor({ timeout: 300_000 });
  await wait(10000);
  let errors = 0;
  for (let i = 0; i < 60 && (errors = await page.locator(".squiggly-error").count()); i++) await wait(1000);
  if (errors) {
    const db = join(project, ".stoke", "build", "debug", "compile_commands.json");
    console.log("compile_commands.json:", existsSync(db), existsSync(db) ? readFileSync(db, "utf8").slice(0, 3000) : "");
    const options = { cppStandard: "c++20", cStandard: "gnu17", warnings: "extra", optimization: "O0", compilerOptions: "", linkerOptions: "" };
    const root = await page.evaluate(() => localStorage.getItem("root"));
    console.log("root:", root);
    const commands = await page.evaluate(([root, options]) => window.__TAURI_INTERNALS__.invoke("language_commands", { root, active: `${root}\\src\\main.cpp`, options }).catch(String), [root, options]);
    console.log("language_commands:", JSON.stringify(commands).slice(0, 3000));
    await page.keyboard.press("Control+Shift+M");
    await wait(1000);
    console.log("problems:", JSON.stringify(await page.locator(".markers-panel [role=treeitem]").evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label"))).catch(String)).slice(0, 2000));
    throw new Error("fmt 헤더를 찾지 못했어요");
  }
});
await step("이미 있는 폴더를 알려줘요", async () => {
  await openNewProject();
  if ((await page.locator("#new-location").inputValue()) !== place) throw new Error("마지막 위치를 기억하지 못했어요");
  await page.locator("#new-name").fill("fmtdemo");
  await page.locator(".comfyc-new").getByText("프로젝트 생성", { exact: true }).click();
  await page.locator(".comfyc-new .error", { hasText: "이미 있습니다" }).waitFor();
});

await idle("모든 테스트 뒤");

await step("큰 저장소를 열어요", async () => {
  const big = join(process.env.TEMP, "big");
  execFileSync("git", ["clone", "-q", "--depth", "1", "https://github.com/libsdl-org/SDL", big]);
  for (let d = 0; d < 100; d++) {
    mkdirSync(join(big, "build", `d${d}`), { recursive: true });
    for (let f = 0; f < 150; f++) writeFileSync(join(big, "build", `d${d}`, `f${f}.o`), "x");
  }
  for (const untracked of ["normal", "all"]) {
    const t = Date.now();
    const status = execFileSync("git", ["-c", "core.quotepath=false", "status", "--porcelain=v1", "-z", "-b", `--untracked-files=${untracked}`], { cwd: big, maxBuffer: 1 << 28 });
    console.log(`IDLE git status --untracked-files=${untracked}: ${Date.now() - t}ms, ${status.length}바이트`);
  }
  await page.evaluate((root) => { localStorage.setItem("root", root); location.reload(); }, big);
  await page.waitForLoadState("domcontentloaded");
  await page.locator(".monaco-workbench").waitFor();
  await wait(5000);
  await page.keyboard.press("Control+P");
  await page.keyboard.type("SDL_hints.c");
  await wait(2000);
  await page.keyboard.press("Enter");
  await page.locator(".view-line", { hasText: "SDL_" }).first().waitFor();
  await page.locator(".view-line", { hasText: "SDL_" }).first().click();
  await wait(30000);
});
await idle("큰 저장소를 연 뒤");
console.log("• 업데이트하면 다시 켜져요");
const before = pids();
await page.keyboard.press("F1");
await page.keyboard.type("ComfyC: 업데이트 확인");
await wait(1500);
await page.keyboard.press("Enter");
await page.locator(".notifications-toasts").getByText("업데이트", { exact: true }).last().click();
for (let i = 0; ; i++) {
  await wait(1000);
  const now = pids();
  if (now.length && !now.some((p) => before.includes(p))) break;
  if (i > 120) throw new Error(`다시 켜지지 않았어요 (전: ${before}, 지금: ${now})`);
}
console.log("모두 통과했어요");
process.exit(0);
