use crate::language::split_command;
use crate::run::{stoke_run, Launch};
use crate::toolchain::Toolchain;
use crate::{files, hidden_command};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashSet};
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Diagnostic {
    pub file: PathBuf,
    pub line: u32,
    pub column: u32,
    pub severity: String,
    pub message: String,
    /// 자주 나오는 오류는 고치는 방법을 한국어로 알려줘요.
    pub hint: Option<String>,
}

#[derive(Serialize, Debug)]
pub struct BuildResult {
    pub ok: bool,
    pub launch: Launch,
    pub sources: Vec<PathBuf>,
    pub diagnostics: Vec<Diagnostic>,
    pub output: String,
}

#[derive(Debug)]
pub struct Plan {
    pub main: PathBuf,
    pub sources: Vec<PathBuf>,
    pub include_dirs: Vec<PathBuf>,
}

/// 설정 화면에서 고르는 빌드 옵션이에요. CMake 프로젝트에는 쓰지 않아요.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    pub cpp_standard: String,
    pub c_standard: String,
    pub warnings: String,
    pub optimization: String,
    pub compiler_options: String,
    pub linker_options: String,
}

impl Default for Options {
    fn default() -> Self {
        let s = String::from;
        Options {
            cpp_standard: s("c++20"),
            c_standard: s("gnu17"),
            warnings: s("extra"),
            optimization: s("O0"),
            compiler_options: s(""),
            linker_options: s(""),
        }
    }
}

fn regex(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).unwrap())
}

fn has_ext(path: &Path, exts: &[&str]) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| exts.contains(&e.to_lowercase().as_str()))
}

pub fn is_source(path: &Path) -> bool {
    has_ext(path, &["cpp", "cc", "cxx", "c"])
}

pub fn is_c(path: &Path) -> bool {
    has_ext(path, &["c"])
}

/// 주석과 문자열을 지워서, 그 안에 적힌 main()을 진짜로 착각하지 않게 해요.
fn strip_comments_and_strings(src: &str) -> String {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = regex(
        &RE,
        r#"(?s)//[^\n]*|/\*.*?\*/|R"\((?:.*?)\)"|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])+'"#,
    );
    re.replace_all(src, |c: &regex::Captures| {
        // 1'000'000 같은 숫자 구분자는 영향이 없도록 공백 하나로만 바꿔요.
        if c[0].starts_with('/') { " " } else { "\"\"" }
    })
    .into_owned()
}

fn has_main(src: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    regex(&RE, r"\b(?:int|auto|void|signed|int32_t)\s+main\s*\([^;{]*\)[^;{]*\{").is_match(&strip_comments_and_strings(src))
}

fn local_includes(src: &str) -> Vec<String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    regex(&RE, r#"(?m)^\s*#\s*include\s*"([^"\n]+)""#)
        .captures_iter(src)
        .map(|c| c[1].replace('\\', "/"))
        .collect()
}

pub struct Project {
    files: Vec<PathBuf>,
    with_main: HashSet<PathBuf>,
}

impl Project {
    pub fn scan(root: &Path) -> Result<Self, String> {
        let files: Vec<PathBuf> = files::list(root)?.into_iter().filter(|e| !e.is_dir).map(|e| e.path).collect();
        let with_main = files
            .iter()
            .filter(|p| is_source(p) && files::read(p).is_ok_and(|f| has_main(&f.text)))
            .cloned()
            .collect();
        Ok(Self { files, with_main })
    }

    /// main 파일 + 같은 폴더의 main 없는 파일 + include한 헤더와 이름이 같은 소스
    pub fn plan(&self, root: &Path, main: &Path) -> Plan {
        let mut sources = BTreeSet::from([main.to_path_buf()]);
        for f in &self.files {
            if is_source(f) && f.parent() == main.parent() && !self.with_main.contains(f) {
                sources.insert(f.clone());
            }
        }
        let mut include_dirs = vec![root.to_path_buf()];
        let mut queue: Vec<PathBuf> = sources.iter().cloned().collect();
        let mut seen: HashSet<PathBuf> = queue.iter().cloned().collect();
        while let Some(file) = queue.pop() {
            let Ok(content) = files::read(&file) else { continue };
            for inc in local_includes(&content.text) {
                let Some((header, dir)) = self.resolve(root, &file, &inc) else { continue };
                if let Some(dir) = dir {
                    if !include_dirs.contains(&dir) {
                        include_dirs.push(dir);
                    }
                }
                let stem = header.file_stem();
                let matching =
                    self.files.iter().filter(|f| is_source(f) && f.file_stem() == stem && !self.with_main.contains(*f));
                for next in matching.cloned().chain([header.clone()]) {
                    if is_source(&next) && next != header {
                        sources.insert(next.clone());
                    }
                    if seen.insert(next.clone()) {
                        queue.push(next);
                    }
                }
            }
        }
        Plan { main: main.into(), sources: sources.into_iter().collect(), include_dirs }
    }

    /// 헤더 위치와, 컴파일러에 따로 알려줘야 하는 include 폴더를 찾아요.
    fn resolve(&self, root: &Path, from: &Path, inc: &str) -> Option<(PathBuf, Option<PathBuf>)> {
        for base in [from.parent()?, root] {
            let mut p = base.to_path_buf();
            for part in inc.split('/') {
                match part {
                    "." => {}
                    ".." => {
                        p.pop();
                    }
                    other => p.push(other),
                }
            }
            if self.files.contains(&p) {
                return Some((p, None));
            }
        }
        let found = self.files.iter().find(|f| f.ends_with(inc))?;
        let dir = found.ancestors().nth(Path::new(inc).components().count())?;
        Some((found.clone(), Some(dir.into())))
    }
}

/// 지금 보고 있는 파일을 기준으로 무엇을 컴파일할지 정해요.
pub fn plan(root: &Path, active: &Path) -> Result<Plan, String> {
    plan_in(&Project::scan(root)?, root, active)
}

pub fn plan_in(project: &Project, root: &Path, active: &Path) -> Result<Plan, String> {
    if project.with_main.contains(active) {
        return Ok(project.plan(root, active));
    }
    let mut mains: Vec<&PathBuf> = project.with_main.iter().collect();
    mains.sort();
    let mut plans: Vec<Plan> = mains.iter().map(|m| project.plan(root, m)).collect();
    if plans.len() > 1 {
        plans.retain(|p| p.sources.iter().any(|s| s == active));
    }
    match plans.len() {
        1 => Ok(plans.remove(0)),
        0 if mains.is_empty() => Err("main() 함수가 있는 소스 파일을 찾을 수 없습니다. int main() { }을 추가하세요.".into()),
        _ => Err("main() 함수가 있는 파일이 여러 개입니다. 실행할 파일을 연 후 F5를 누르세요.".into()),
    }
}

/// clang의 표준 라이브러리(libc++)에는 bits/stdc++.h가 없어서 직접 넣어줘요.
const BITS_STDCPP: &str = include_str!("../support/bits_stdc++.h");
/// Windows 콘솔에서 한글이 깨지지 않게 하는 코드예요. 실행 파일에 같이 들어가요.
const UTF8_CONSOLE: &str = include_str!("../support/utf8_console.cpp");

/// 표준 라이브러리에 없는 헤더를 준비해요.
pub fn write_support(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir.join("bits"))
        .and_then(|_| fs::write(dir.join("bits").join("stdc++.h"), BITS_STDCPP))
        .map_err(|e| format!("빌드 폴더를 생성하지 못했습니다. ({e})"))
}

/// 빌드와 자동완성이 함께 쓰는 컴파일 옵션이에요. 언어 옵션은 소스 파일에만 붙어요.
pub fn compile_flags(unit: &Path, include_dirs: &[PathBuf], support: &Path, options: &Options) -> Vec<OsString> {
    // clang++와 g++ 모두 -x c 를 주면 C++이 아니라 C로 컴파일해요.
    let mut args: Vec<OsString> = match (is_source(unit), is_c(unit)) {
        (_, true) => vec!["-x".into(), "c".into(), format!("-std={}", options.c_standard).into()],
        (true, _) => vec![format!("-std={}", options.cpp_standard).into()],
        _ => vec![],
    };
    args.extend(["-g".into(), format!("-{}", options.optimization).into()]);
    let warnings: &[&str] = match options.warnings.as_str() {
        "none" => &["-w"],
        "basic" => &["-Wall"],
        "strict" => &["-Wall", "-Wextra", "-Wpedantic", "-Wshadow", "-Wconversion"],
        _ => &["-Wall", "-Wextra"],
    };
    args.extend(warnings.iter().map(Into::into));
    args.extend(split_command(&options.compiler_options, cfg!(windows)).into_iter().map(Into::into));
    for dir in include_dirs {
        args.push("-I".into());
        args.push(dir.into());
    }
    args.push("-idirafter".into());
    args.push(support.into());
    args
}

pub fn build(root: &Path, active: &Path, tc: &Toolchain, options: &Options) -> Result<BuildResult, String> {
    let plan = plan(root, active)?;
    let out_dir = root.join(".build");
    let obj_dir = out_dir.join("obj");
    let support = out_dir.join("support");
    let io = |e: std::io::Error| format!("빌드 폴더를 생성하지 못했습니다. ({e})");
    fs::create_dir_all(&obj_dir).map_err(io)?;
    fs::write(out_dir.join(".gitignore"), "*\n").map_err(io)?; // 빌드 결과가 Git에 올라가지 않게 해요.
    write_support(&support)?;

    let mut units = plan.sources.clone();
    if cfg!(windows) {
        let shim = support.join("utf8_console.cpp");
        fs::write(&shim, UTF8_CONSOLE).map_err(io)?;
        units.push(shim);
    }
    let objects: Vec<PathBuf> = (0..units.len()).map(|i| obj_dir.join(format!("{i}.o"))).collect();

    let next = AtomicUsize::new(0);
    let results: Mutex<Vec<(usize, bool, String)>> = Mutex::new(Vec::new());
    let workers = std::thread::available_parallelism().map_or(2, |n| n.get()).min(units.len());
    std::thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                let Some(unit) = units.get(i) else { break };
                let mut args = compile_flags(unit, &plan.include_dirs, &support, options);
                args.extend(["-fdiagnostics-color=never", "-c"].map(OsString::from));
                args.push(unit.into());
                args.push("-o".into());
                args.push((&objects[i]).into());
                let (ok, text) = compile(tc, &args, root);
                results.lock().unwrap().push((i, ok, text));
            });
        }
    });
    let mut results = results.into_inner().unwrap();
    results.sort_by_key(|r| r.0);
    let mut ok = results.iter().all(|r| r.1);
    let mut output: String = results.into_iter().map(|r| r.2).collect();

    let stem = plan.main.file_stem().unwrap_or_default().to_string_lossy();
    let exe = out_dir.join(format!("{stem}{}", std::env::consts::EXE_SUFFIX));
    if ok {
        let mut args: Vec<OsString> = objects.iter().map(Into::into).collect();
        args.push("-o".into());
        args.push((&exe).into());
        if cfg!(windows) {
            // DLL 없이 .exe 하나만으로 실행되게 해요.
            args.push("-static".into());
        } else {
            args.push("-pthread".into());
        }
        args.extend(split_command(&options.linker_options, cfg!(windows)).into_iter().map(Into::into));
        let (linked, text) = compile(tc, &args, root);
        ok = linked;
        output += &text;
    }
    let mut diagnostics = parse_diagnostics(&output, root);
    if !ok && !diagnostics.iter().any(|d| d.severity == "error") {
        diagnostics.extend(link_error(&output, &plan.main));
    }
    Ok(BuildResult {
        ok,
        launch: Launch { program: exe, args: vec![], cwd: plan.main.parent().unwrap_or(root).into() },
        sources: plan.sources,
        diagnostics,
        output,
    })
}

/// 열린 폴더 안에서 active와 가장 가까운 CMake 프로젝트예요. 있으면 stoke로 빌드해요.
/// stoke의 find_root와 같은 규칙이라 프로젝트 안에 다른 프로젝트가 있어도 맞게 골라요.
pub fn stoke_project(root: &Path, active: &Path) -> Option<PathBuf> {
    active
        .ancestors()
        .skip(1)
        .take_while(|d| d.starts_with(root))
        .find(|d| files::read(&d.join("CMakeLists.txt")).is_ok_and(|f| declares_project(&f.text)))
        .map(Into::into)
}

fn declares_project(cmake: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    regex(&RE, r"(?mi)^[ \t]*project[ \t]*\([^)]*\)").is_match(cmake)
}

pub fn build_with_stoke(project: &Path, env: &[(String, OsString)]) -> Result<BuildResult, String> {
    let mut cmd = if cfg!(windows) {
        let mut c = hidden_command("cmd.exe");
        c.args(["/D", "/C", "stoke", "build"]);
        c
    } else {
        let mut c = hidden_command("stoke");
        c.arg("build");
        c
    };
    let out = cmd
        .current_dir(project)
        .envs(env.iter().map(|(k, v)| (k, v)))
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("stoke를 실행할 수 없습니다. ({e})"))?;
    let output = (String::from_utf8_lossy(&out.stdout) + String::from_utf8_lossy(&out.stderr)).replace("\r\n", "\n");
    let ok = out.status.success();
    let mut diagnostics = parse_diagnostics(&output, project);
    let failed_to_link = output.contains("undefined") || output.contains("cannot open output file");
    if !ok && failed_to_link && !diagnostics.iter().any(|d| d.severity == "error") {
        diagnostics.extend(link_error(&output, &project.join("CMakeLists.txt")));
    }
    Ok(BuildResult { ok, launch: stoke_run(project), sources: vec![], diagnostics, output })
}

fn compile(tc: &Toolchain, args: &[OsString], cwd: &Path) -> (bool, String) {
    let result = hidden_command(&tc.cxx)
        .args(&tc.prefix_args)
        .args(args)
        .current_dir(cwd)
        .env("LC_ALL", "C.UTF-8")
        .stdin(Stdio::null())
        .output();
    match result {
        Ok(out) => {
            let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
            text += &String::from_utf8_lossy(&out.stderr);
            (out.status.success(), text.replace("\r\n", "\n"))
        }
        Err(e) => (false, format!("컴파일러를 실행할 수 없습니다: {} ({e})\n", tc.cxx.display())),
    }
}

pub fn parse_diagnostics(output: &str, root: &Path) -> Vec<Diagnostic> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = regex(&RE, r"(?m)^(.+?):(\d+):(\d+): (fatal error|error|warning): (.*)$");
    let mut seen = HashSet::new();
    re.captures_iter(output)
        .filter(|c| seen.insert(c[0].to_string()))
        .map(|c| Diagnostic {
            // components()로 다시 모으면 Windows에서 / 와 \ 가 통일돼요.
            file: root.join(&c[1]).components().collect(),
            line: c[2].parse().unwrap_or(1),
            column: c[3].parse().unwrap_or(1),
            severity: if &c[4] == "warning" { "warning" } else { "error" }.into(),
            message: c[5].to_string(),
            hint: hint(&c[5]),
        })
        .collect()
}

fn link_error(output: &str, main: &Path) -> Option<Diagnostic> {
    static UNDEFINED: OnceLock<Regex> = OnceLock::new();
    let undefined = regex(&UNDEFINED, r"undefined (?:symbol: |reference to [`'])([^\n']+)");
    static LOCKED: OnceLock<Regex> = OnceLock::new();
    let locked = regex(&LOCKED, r"(?mi)^.*cannot open output file (.+?): permission denied.*$");
    if let Some(c) = locked.captures(output) {
        let name = c[1].rsplit(['/', '\\']).next().unwrap_or_default();
        return Some(Diagnostic {
            file: main.into(),
            line: 1,
            column: 1,
            severity: "error".into(),
            message: c[0].trim().into(),
            hint: Some(format!("{name} 파일이 사용 중입니다. 실행 중인 프로그램을 종료한 후 다시 빌드하세요.")),
        });
    }
    let line = output
        .lines()
        .find(|l| l.contains("undefined") || l.contains("multiple definition") || l.contains("duplicate symbol"))
        .or_else(|| output.lines().find(|l| l.contains("error") || l.contains("컴파일러")))?;
    let hint = if let Some(c) = undefined.captures(output) {
        Some(format!("{}의 정의를 찾을 수 없습니다. 함수 본문, 이름, 매개변수를 확인하세요.", c[1].trim()))
    } else if line.contains("multiple definition") || line.contains("duplicate symbol") {
        Some("동일한 함수 또는 변수가 여러 파일에 정의되어 있습니다. 중복된 정의를 제거하거나 이름을 변경하세요.".into())
    } else {
        None
    };
    Some(Diagnostic {
        file: main.into(),
        line: 1,
        column: 1,
        severity: "error".into(),
        message: line.trim().into(),
        hint,
    })
}

/// clangd가 보낸 오류 문구에도 같은 해결 방법을 붙여요. clangd는 첫 글자를 대문자로 써요.
pub fn explain(message: &str) -> Option<String> {
    let mut chars = message.chars();
    let first = chars.next()?.to_lowercase();
    hint(&first.chain(chars).collect::<String>())
}

fn hint(message: &str) -> Option<String> {
    static QUOTED: OnceLock<Regex> = OnceLock::new();
    let name = regex(&QUOTED, r"['‘]([^'’]+)['’]").captures(message).map(|c| c[1].to_string()).unwrap_or_default();
    let has = |s: &str| message.contains(s);
    let text = if has("expected ';'") || has("expected ‘;’") || has("expected ‘,’ or ‘;’") || has("expected ',' or ';'") || has("expected initializer before") {
        "표시된 위치 또는 윗줄 끝에 세미콜론(;)을 추가하세요.".into()
    } else if has("expected '}'") || has("expected ‘}’") {
        "중괄호가 닫히지 않았습니다. {와 }의 짝을 확인하세요.".into()
    } else if has("undeclared library function") || has("undeclared function") || has("implicit declaration of function") {
        format!("{name} 함수를 찾을 수 없습니다. 철자와 #include를 확인하세요. printf와 scanf에는 #include <stdio.h>가 필요합니다.")
    } else if has("undeclared identifier") || has("was not declared") {
        format!("선언되지 않은 식별자입니다: {name}. 철자, 선언, #include를 확인하세요. 표준 라이브러리는 std:: 또는 using namespace std;가 필요합니다.")
    } else if has("file not found") || has("No such file") {
        "헤더 파일을 찾을 수 없습니다. 파일 이름과 경로를 확인하세요. stoke add로 추가한 라이브러리는 빌드 후 인식됩니다.".into()
    } else if has("no member named") || has("has no member") {
        format!("존재하지 않는 멤버입니다: {name}. 철자와 윗줄 끝의 . 또는 ->를 확인하세요.")
    } else if has("no matching function") {
        "인수와 일치하는 함수가 없습니다. 인수의 개수와 자료형을 확인하세요.".into()
    } else if has("redefinition of") {
        format!("이미 정의된 이름입니다: {name}. 이름을 변경하거나 중복된 정의를 제거하세요.")
    } else if has("unused variable") {
        format!("사용되지 않는 변수입니다: {name}.")
    } else if has("uninitialized") {
        format!("초기화되지 않은 변수입니다: {name}. 선언 시 초깃값을 지정하세요.")
    } else if has("using the result of an assignment") || has("suggest parentheses around assignment") {
        "조건식에 대입 연산자(=)가 사용되었습니다. 비교에는 ==를 사용하세요.".into()
    } else if has("comparison of integers of different signs") || has("comparison of integer expressions of different signedness") {
        "부호가 다른 정수를 비교합니다. size_t를 사용하거나 형 변환하세요.".into()
    } else {
        return None;
    };
    Some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn main_detection_ignores_comments_strings_and_declarations() {
        assert!(has_main("int main() { return 0; }"));
        assert!(has_main("signed main(int argc, char** argv)\n{\n}"));
        assert!(has_main("int x = 1'000; char c = '\"';\nint main(){}"));
        assert!(!has_main("// int main() { }\nint add();"));
        assert!(!has_main("/* int main() {} */ const char* s = \"int main() {}\";"));
        assert!(!has_main("int main();"));
        assert!(!has_main("int domain() { return 1; }"));
    }

    #[test]
    fn explains_locked_program() {
        let output = "[100%] Linking CXX executable gui-test.exe\nC:/msys64/ucrt64/bin/ld.exe: cannot open output file gui-test.exe: Permission denied\ncollect2.exe: error: ld returned 1 exit status\n";
        let d = link_error(output, Path::new("CMakeLists.txt")).unwrap();
        assert!(d.hint.unwrap().starts_with("gui-test.exe 파일이 사용 중"));
    }

    #[test]
    fn explains_live_errors() {
        assert!(explain("No member named 'cout' in 'std::string'").unwrap().contains("멤버입니다: cout."));
        assert!(explain("Expected ';' after expression (fix available)").unwrap().contains("세미콜론"));
        assert!(explain("").is_none());
    }

    #[test]
    fn parses_windows_paths() {
        let d = parse_diagnostics("C:\\한글 폴더\\a.cpp:12:5: error: expected ';' after expression\n", Path::new("/w"));
        assert_eq!((d[0].line, d[0].column), (12, 5));
        assert!(d[0].file.to_string_lossy().ends_with("C:\\한글 폴더\\a.cpp"));
        assert!(d[0].hint.as_ref().unwrap().contains("세미콜론"));
    }
}
