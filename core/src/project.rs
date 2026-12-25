use crate::{hidden_command, toolchain};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};

pub const STANDARDS: [&str; 5] = ["c++11", "c++14", "c++17", "c++20", "c++23"];
const RESERVED: [&str; 7] = ["all", "clean", "help", "install", "test", "package", "package_source"];
const CATALOG_URL: &str = "https://raw.githubusercontent.com/dvdsvds/stoke/main/packages/packages.toml";

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
pub struct Library {
    pub repo: String,
    pub tag: String,
    pub target: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Entry {
    pub name: String,
    pub repo: String,
}

#[derive(Serialize, Debug, Clone, Default, PartialEq)]
pub struct Failure {
    pub message: String,
    pub repo: Option<String>,
    pub targets: Vec<String>,
}

impl From<String> for Failure {
    fn from(message: String) -> Self {
        Failure { message, ..Default::default() }
    }
}

fn regex(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).unwrap())
}

pub fn check_name(name: &str) -> Result<(), String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    if name.is_empty() {
        return Err("프로젝트 이름을 입력하세요.".into());
    }
    if !regex(&RE, r"^[A-Za-z][A-Za-z0-9_-]*$").is_match(name) {
        return Err("사용할 수 없는 이름입니다. 영문자로 시작하고 영문, 숫자, -, _만 사용하세요.".into());
    }
    if RESERVED.contains(&name.to_lowercase().as_str()) {
        return Err(format!("{name}은(는) CMake가 사용하는 이름입니다. 다른 이름을 입력하세요."));
    }
    Ok(())
}

pub fn check_repo(repo: &str) -> Result<(), String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    if regex(&RE, r"^[A-Za-z0-9_-][A-Za-z0-9_.-]*/[A-Za-z0-9_-][A-Za-z0-9_.-]*$").is_match(repo) {
        Ok(())
    } else {
        Err(format!("리포지토리 형식이 올바르지 않습니다: {repo}. 소유자/리포지토리 형식으로 입력하세요."))
    }
}

fn check_library(library: &Library) -> Result<(), String> {
    static TAG: OnceLock<Regex> = OnceLock::new();
    static TARGET: OnceLock<Regex> = OnceLock::new();
    check_repo(&library.repo)?;
    if !regex(&TAG, r"^[A-Za-z0-9_][A-Za-z0-9_.+/-]*$").is_match(&library.tag) || library.tag.contains("..") {
        return Err(format!("{}의 버전이 올바르지 않습니다. 버전 목록에서 선택하세요.", library.repo));
    }
    if let Some(target) = &library.target {
        if !regex(&TARGET, r"^[A-Za-z0-9_.+:-]+$").is_match(target) {
            return Err(format!("{}의 라이브러리 이름이 올바르지 않습니다: {target}", library.repo));
        }
    }
    Ok(())
}

fn quiet_git(cmd: &mut Command, env: &[(String, OsString)]) {
    cmd.envs(env.iter().map(|(k, v)| (k, v))).env("GIT_TERMINAL_PROMPT", "0").env("GCM_INTERACTIVE", "never").stdin(Stdio::null());
}

fn stoke(env: &[(String, OsString)]) -> Command {
    let python = toolchain::tools_dir().map(|t| t.join("python").join("python.exe")).filter(|p| cfg!(windows) && p.is_file());
    let mut cmd = match python {
        Some(python) => {
            let mut c = hidden_command(python);
            c.args(["-X", "utf8", "-m", "stoke"]);
            c
        }
        None if cfg!(windows) => {
            let mut c = hidden_command("cmd.exe");
            c.args(["/D", "/C", "stoke"]);
            c
        }
        None => hidden_command("stoke"),
    };
    quiet_git(&mut cmd, env);
    cmd
}

fn run_stoke(cwd: &Path, args: &[&str], env: &[(String, OsString)], line: &(dyn Fn(&str) + Sync)) -> Result<(bool, String), String> {
    let mut child = stoke(env)
        .args(args)
        .current_dir(cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("stoke를 실행할 수 없습니다. ({e})"))?;
    let output = Mutex::new(String::new());
    let read = |mut pipe: Box<dyn Read + Send>| {
        let mut pending = Vec::new();
        let mut buf = [0u8; 4096];
        while let Ok(n) = pipe.read(&mut buf) {
            if n == 0 {
                break;
            }
            for &b in &buf[..n] {
                if b == b'\r' || b == b'\n' {
                    let text = String::from_utf8_lossy(&pending).trim().to_string();
                    pending.clear();
                    if !text.is_empty() {
                        line(&text);
                        let mut all = output.lock().unwrap();
                        all.push_str(&text);
                        all.push('\n');
                    }
                } else {
                    pending.push(b);
                }
            }
        }
        let text = String::from_utf8_lossy(&pending).trim().to_string();
        if !text.is_empty() {
            line(&text);
            output.lock().unwrap().push_str(&text);
        }
    };
    let stdout: Box<dyn Read + Send> = Box::new(child.stdout.take().unwrap());
    let stderr: Box<dyn Read + Send> = Box::new(child.stderr.take().unwrap());
    std::thread::scope(|s| {
        s.spawn(|| read(stdout));
        s.spawn(|| read(stderr));
    });
    let status = child.wait().map_err(|e| e.to_string())?;
    Ok((status.success(), output.into_inner().unwrap()))
}

fn last_error(output: &str) -> String {
    output
        .lines()
        .rev()
        .find(|l| l.starts_with("Error") || l.starts_with("fatal") || l.contains("error"))
        .or_else(|| output.lines().rev().find(|l| !l.trim().is_empty()))
        .unwrap_or_default()
        .trim()
        .to_string()
}

pub fn explain(output: &str, repo: &str) -> Failure {
    static SEVERAL: OnceLock<Regex> = OnceLock::new();
    static NEEDED: OnceLock<Regex> = OnceLock::new();
    static TAG: OnceLock<Regex> = OnceLock::new();
    let has = |s: &str| output.contains(s);
    let mut failure = Failure { repo: Some(repo.into()), ..Default::default() };
    failure.message = if let Some(c) = regex(&SEVERAL, r"has several libraries: ([^\n]+)").captures(output) {
        failure.targets = c[1].split(',').map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect();
        format!("{repo}에 라이브러리가 여러 개 있습니다. 연결할 라이브러리를 선택하세요.")
    } else if let Some(c) = regex(&NEEDED, r"'([^']+)' is needed but not in packages\.toml").captures(output) {
        format!("{repo} 추가에 실패했습니다. 필요한 라이브러리 {}을(를) 목록에서 찾을 수 없습니다. 해당 라이브러리를 소유자/리포지토리로 먼저 추가하세요.", &c[1])
    } else if let Some(c) = regex(&TAG, r"has no tag or branch '([^']+)'").captures(output) {
        format!("{repo}에 {} 버전이 없습니다. 버전 목록에서 선택하세요.", &c[1])
    } else if has("Repository not found") || has("could not read Username") || has("Authentication failed") || has("not found in upstream") {
        format!("{repo} 리포지토리를 찾을 수 없습니다. 소유자/리포지토리 이름을 확인하세요.")
    } else if has("unable to access") || has("Could not resolve host") || has("Failed to connect") || has("timed out") || has("Could not fetch the package list") {
        format!("{repo} 다운로드에 실패했습니다. 인터넷 연결을 확인하세요.")
    } else if has("git not found") {
        "Git이 설치되지 않았습니다. 개발 환경 설치가 완료된 후 다시 시도하세요.".into()
    } else {
        format!("{repo} 추가에 실패했습니다. {}", last_error(output))
    };
    failure
}

fn tag_key(tag: &str) -> (u8, Vec<u64>, bool, String) {
    static RE: OnceLock<Regex> = OnceLock::new();
    match regex(&RE, r"^\D*?(\d+(?:[._]\d+)*)(.*)$").captures(tag) {
        Some(c) => (1, c[1].split(['.', '_']).map(|n| n.parse().unwrap_or(u64::MAX)).collect(), c[2].is_empty(), tag.into()),
        None => (0, vec![], false, tag.into()),
    }
}

pub fn sort_tags(listing: &str) -> Vec<String> {
    let mut tags: Vec<String> = listing
        .lines()
        .filter_map(|l| l.split('\t').nth(1)?.strip_prefix("refs/tags/"))
        .map(|t| t.trim_end_matches("^{}").to_string())
        .collect();
    tags.sort_by_key(|t| std::cmp::Reverse(tag_key(t)));
    tags.dedup();
    tags
}

fn git_base() -> String {
    std::env::var("STOKE_GIT_BASE").unwrap_or_else(|_| "https://github.com".into()).trim_end_matches('/').to_string()
}

pub fn tags(repo: &str, env: &[(String, OsString)]) -> Result<Vec<String>, String> {
    check_repo(repo)?;
    let mut cmd = hidden_command("git");
    cmd.args(["ls-remote", "--tags", "--refs"]).arg(format!("{}/{repo}", git_base()));
    quiet_git(&mut cmd, env);
    let out = cmd.output().map_err(|e| format!("Git을 실행할 수 없습니다. 개발 환경 설치가 완료된 후 다시 시도하세요. ({e})"))?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    if !out.status.success() {
        let error = String::from_utf8_lossy(&out.stderr).into_owned();
        let message = explain(&error, repo).message;
        return Err(if message.contains("추가에 실패") { format!("{repo} 버전 목록을 가져오지 못했습니다. {}", last_error(&error)) } else { message });
    }
    let list = sort_tags(&text);
    if list.is_empty() {
        return Err(format!("{repo}에 버전(태그)이 없습니다. 태그가 있는 리포지토리를 선택하세요."));
    }
    Ok(list)
}

pub fn parse_catalog(text: &str) -> Vec<Entry> {
    static RE: OnceLock<Regex> = OnceLock::new();
    regex(&RE, r#"(?m)^[ \t]*([A-Za-z0-9_.+-]+)[ \t]*=[ \t]*(?:"([^"]+)"|\{[^}\n]*?repo[ \t]*=[ \t]*"([^"]+)")"#)
        .captures_iter(text)
        .filter_map(|c| {
            let repo = c.get(2).or(c.get(3))?.as_str().to_string();
            check_repo(&repo).ok()?;
            Some(Entry { name: c[1].to_string(), repo })
        })
        .collect()
}

pub fn catalog(data_dir: &Path) -> Result<Vec<Entry>, String> {
    if let Some(path) = std::env::var_os("STOKE_PACKAGES") {
        return Ok(parse_catalog(&fs::read_to_string(path).map_err(|e| e.to_string())?));
    }
    let cached = data_dir.join("packages.toml");
    let fetched = hidden_command(toolchain::system_tool("curl"))
        .args(["--fail", "--location", "--silent", "--show-error", "--max-time", "20", CATALOG_URL])
        .stdin(Stdio::null())
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .filter(|t| !parse_catalog(t).is_empty());
    let text = match fetched {
        Some(text) => {
            let _ = fs::create_dir_all(data_dir).and_then(|_| fs::write(&cached, &text));
            text
        }
        None => fs::read_to_string(&cached).map_err(|_| "라이브러리 목록을 다운로드하지 못했습니다. 인터넷 연결을 확인하세요. 소유자/리포지토리를 직접 입력할 수 있습니다.".to_string())?,
    };
    Ok(parse_catalog(&text))
}

fn long_path(path: &Path) -> PathBuf {
    let Ok(real) = fs::canonicalize(path) else { return path.into() };
    let text = real.to_string_lossy().into_owned();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.starts_with("UNC\\") => PathBuf::from(format!(r"\\{}", &rest[4..])),
        Some(rest) => PathBuf::from(rest),
        None => real,
    }
}

fn is_empty_dir(dir: &Path) -> bool {
    fs::read_dir(dir).is_ok_and(|mut d| d.next().is_none())
}

fn clear_readonly(path: &Path) {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.is_dir() {
            for entry in fs::read_dir(path).into_iter().flatten().flatten() {
                clear_readonly(&entry.path());
            }
        }
        let mut perms = meta.permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        perms.set_readonly(false);
        let _ = fs::set_permissions(path, perms);
    }
}

fn remove_all(dir: &Path) -> std::io::Result<()> {
    fs::remove_dir_all(dir).or_else(|_| {
        clear_readonly(dir);
        fs::remove_dir_all(dir)
    })
}

fn undo(root: &Path, existed: bool, mut failure: Failure) -> Failure {
    let result = if existed {
        fs::read_dir(root).into_iter().flatten().flatten().try_for_each(|e| {
            let p = e.path();
            if p.is_dir() { remove_all(&p) } else { fs::remove_file(&p) }
        })
    } else {
        remove_all(root)
    };
    if result.is_err() {
        failure.message += &format!(" 생성 중이던 폴더를 삭제하지 못했습니다: {}", root.display());
    }
    failure
}

fn is_added(root: &Path, repo: &str) -> bool {
    fs::read_to_string(root.join("CMakeLists.txt")).is_ok_and(|t| {
        t.lines().any(|l| {
            let l = l.trim().to_lowercase();
            l.starts_with("stoke_add_package(") && l["stoke_add_package(".len()..].split_whitespace().next() == Some(&repo.to_lowercase())
        })
    })
}

fn reporter<'a>(repo: &'a str, progress: &'a (dyn Fn(String) + Sync)) -> impl Fn(&str) + Sync + 'a {
    move |text: &str| {
        static PERCENT: OnceLock<Regex> = OnceLock::new();
        if let Some(c) = regex(&PERCENT, r"^Receiving objects:\s+(\d+)%").captures(text) {
            progress(format!("{repo} 다운로드 중 ({}%)", &c[1]));
        } else if text.starts_with("Configuring") {
            progress(format!("{repo} 구성 중"));
        } else if let Some(other) = text.strip_prefix("Downloading ").and_then(|t| t.split_whitespace().next()) {
            progress(format!("{other} 다운로드 중"));
        }
    }
}

pub fn create(
    location: &Path,
    name: &str,
    standard: &str,
    libraries: &[Library],
    env: &[(String, OsString)],
    progress: &(dyn Fn(String) + Sync),
) -> Result<PathBuf, Failure> {
    check_name(name)?;
    if !STANDARDS.contains(&standard) {
        return Err(format!("지원하지 않는 C++ 표준입니다: {standard}").into());
    }
    for (i, library) in libraries.iter().enumerate() {
        check_library(library)?;
        if libraries[..i].iter().any(|l| l.repo.eq_ignore_ascii_case(&library.repo)) {
            return Err(format!("{}이(가) 두 번 추가되었습니다. 하나를 제거하세요.", library.repo).into());
        }
    }
    if !location.is_absolute() {
        return Err("위치가 올바르지 않습니다. 찾아보기로 폴더를 선택하세요.".to_string().into());
    }
    fs::create_dir_all(location).map_err(|e| format!("위치에 폴더를 생성하지 못했습니다: {}. 위치를 확인하세요. ({e})", location.display()))?;
    let location = &long_path(location);
    let root = location.join(name);
    if root.is_file() {
        return Err(format!("같은 이름의 파일이 있습니다: {}. 다른 이름을 입력하세요.", root.display()).into());
    }
    let existed = root.is_dir();
    if existed && !is_empty_dir(&root) {
        return Err(format!("{name} 폴더가 이미 있습니다: {}. 다른 이름을 입력하거나 다른 위치를 선택하세요.", root.display()).into());
    }

    progress("프로젝트 생성 중".into());
    let (ok, output) = run_stoke(location, &["init", name, standard], env, &|_| {}).map_err(Failure::from)?;
    if !ok || !root.join("CMakeLists.txt").is_file() {
        let failure = Failure::from(format!("프로젝트를 생성하지 못했습니다. {}", last_error(&output)));
        return Err(undo(&root, existed, failure));
    }

    for library in libraries {
        let repo = library.repo.as_str();
        progress(format!("{repo} 다운로드 중"));
        let spec = format!("{repo}@{}", library.tag);
        let mut args = vec!["add", spec.as_str()];
        if let Some(target) = &library.target {
            args.extend(["--target", target.as_str()]);
        }
        let report = reporter(repo, progress);
        let (ok, output) = match run_stoke(&root, &args, env, &report) {
            Ok(result) => result,
            Err(message) => return Err(undo(&root, existed, message.into())),
        };
        if !ok || !is_added(&root, repo) {
            return Err(undo(&root, existed, explain(&output, repo)));
        }
    }
    Ok(root)
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Installed {
    pub repo: String,
    pub tag: String,
    pub targets: Vec<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Listing {
    pub project: PathBuf,
    pub name: String,
    pub libraries: Vec<Installed>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Update {
    pub repo: String,
    pub old: String,
    pub new: String,
}

fn without_comments(text: &str) -> String {
    static BRACKET: OnceLock<Regex> = OnceLock::new();
    static LINE: OnceLock<Regex> = OnceLock::new();
    let text = regex(&BRACKET, r"(?s)#\[\[.*?\]\]|#\[=\[.*?\]=\]|#\[==\[.*?\]==\]|#\[===\[.*?\]===\]").replace_all(text, "");
    regex(&LINE, r"(?m)^[ \t]*#.*$").replace_all(&text, "").into_owned()
}

pub fn parse_installed(cmake: &str) -> Vec<Installed> {
    static CALL: OnceLock<Regex> = OnceLock::new();
    static WORD: OnceLock<Regex> = OnceLock::new();
    let text = without_comments(cmake);
    let mut found: Vec<Installed> = Vec::new();
    for c in regex(&CALL, r#"(?m)^[ \t]*stoke_add_package[ \t]*\(((?:[^()#"]|"[^"\n]*")*)\)"#).captures_iter(&text) {
        let words: Vec<String> = regex(&WORD, r#""([^"]*)"|([^\s"]+)"#)
            .captures_iter(&c[1])
            .filter_map(|w| w.get(1).or(w.get(2)).map(|m| m.as_str().to_string()))
            .collect();
        let (Some(repo), Some(tag)) = (words.first(), words.get(1)) else { continue };
        let mut targets = Vec::new();
        let mut keyword = "";
        for word in &words[2..] {
            match word.as_str() {
                "OPTIONS" | "TARGETS" | "PROVIDES" => keyword = word,
                _ if keyword == "TARGETS" => targets.push(word.clone()),
                _ => {}
            }
        }
        if !found.iter().any(|l| l.repo.eq_ignore_ascii_case(repo)) {
            found.push(Installed { repo: repo.clone(), tag: tag.clone(), targets });
        }
    }
    found
}

fn has_project(dir: &Path) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    fs::read_to_string(dir.join("CMakeLists.txt")).is_ok_and(|t| regex(&RE, r"(?mi)^[ \t]*project[ \t]*\(").is_match(&without_comments(&t)))
}

pub fn find(root: &Path, active: Option<&Path>) -> Option<PathBuf> {
    active
        .filter(|a| a.starts_with(root))
        .and_then(|a| a.ancestors().skip(1).take_while(|d| d.starts_with(root)).find(|d| has_project(d)).map(Into::into))
        .or_else(|| has_project(root).then(|| root.into()))
}

fn check_project(project: &Path) -> Result<(), String> {
    if project.is_absolute() && has_project(project) {
        Ok(())
    } else {
        Err(format!("CMake 프로젝트를 찾을 수 없습니다: {}", project.display()))
    }
}

pub fn libraries(root: &Path, active: Option<&Path>) -> Result<Listing, String> {
    let project = find(root, active).ok_or("열린 폴더에 CMake 프로젝트가 없습니다. 새 프로젝트를 만들거나 CMakeLists.txt가 있는 폴더를 여세요.")?;
    let text = fs::read_to_string(project.join("CMakeLists.txt")).map_err(|e| format!("CMakeLists.txt를 읽지 못했습니다. ({e})"))?;
    let name = project.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(Listing { libraries: parse_installed(&text), name, project })
}

struct Backup(Vec<(PathBuf, Option<Vec<u8>>)>);

impl Backup {
    fn take(project: &Path) -> Self {
        Backup(["CMakeLists.txt", "stoke.lock"].iter().map(|n| (project.join(n), fs::read(project.join(n)).ok())).collect())
    }

    fn restore(&self, mut failure: Failure) -> Failure {
        for (path, content) in &self.0 {
            let result = match content {
                Some(bytes) => fs::write(path, bytes),
                None if path.exists() => fs::remove_file(path),
                None => Ok(()),
            };
            if result.is_err() {
                failure.message += &format!(" {}을(를) 원래대로 되돌리지 못했습니다.", path.display());
            }
        }
        failure
    }
}

pub fn add(project: &Path, library: &Library, env: &[(String, OsString)], progress: &(dyn Fn(String) + Sync)) -> Result<(), Failure> {
    check_project(project)?;
    check_library(library)?;
    let repo = library.repo.as_str();
    if is_added(project, repo) {
        return Err(format!("{repo}은(는) 이미 추가되어 있습니다.").into());
    }
    let backup = Backup::take(project);
    progress(format!("{repo} 다운로드 중"));
    let spec = format!("{repo}@{}", library.tag);
    let mut args = vec!["add", spec.as_str()];
    if let Some(target) = &library.target {
        args.extend(["--target", target.as_str()]);
    }
    let (ok, output) = match run_stoke(project, &args, env, &reporter(repo, progress)) {
        Ok(result) => result,
        Err(message) => return Err(backup.restore(message.into())),
    };
    if !ok || !is_added(project, repo) {
        return Err(backup.restore(explain(&output, repo)));
    }
    Ok(())
}

pub fn remove(project: &Path, repo: &str, env: &[(String, OsString)]) -> Result<(), String> {
    check_project(project)?;
    check_repo(repo)?;
    let backup = Backup::take(project);
    let (ok, output) = run_stoke(project, &["remove", repo], env, &|_| {})?;
    if !ok || is_added(project, repo) {
        return Err(backup.restore(Failure::from(format!("{repo}을(를) 제거하지 못했습니다. {}", last_error(&output)))).message);
    }
    Ok(())
}

fn network_failed(output: &str) -> bool {
    ["unable to access", "Could not resolve host", "Failed to connect", "timed out"].iter().any(|s| output.contains(s))
}

pub fn parse_updates(output: &str) -> Vec<Update> {
    static RE: OnceLock<Regex> = OnceLock::new();
    output
        .lines()
        .filter_map(|l| regex(&RE, r"^\s*([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)\s+(.+?)\s+->\s+(.+?)\s*$").captures(l))
        .map(|c| Update { repo: c[1].into(), old: c[2].into(), new: c[3].into() })
        .collect()
}

pub fn check(project: &Path, env: &[(String, OsString)]) -> Result<Vec<Update>, String> {
    check_project(project)?;
    let (ok, output) = run_stoke(project, &["check"], env, &|_| {})?;
    if !ok {
        return Err(if network_failed(&output) {
            "업데이트를 확인하지 못했습니다. 인터넷 연결을 확인하세요.".into()
        } else {
            format!("업데이트를 확인하지 못했습니다. {}", last_error(&output))
        });
    }
    Ok(parse_updates(&output))
}

pub fn update(project: &Path, repo: Option<&str>, env: &[(String, OsString)]) -> Result<(), String> {
    check_project(project)?;
    let mut args = vec!["update"];
    if let Some(repo) = repo {
        check_repo(repo)?;
        args.push(repo);
    }
    let backup = Backup::take(project);
    let (ok, output) = run_stoke(project, &args, env, &|_| {})?;
    if !ok {
        let message = if network_failed(&output) {
            "업데이트하지 못했습니다. 인터넷 연결을 확인하세요.".to_string()
        } else {
            format!("업데이트하지 못했습니다. {}", last_error(&output))
        };
        return Err(backup.restore(message.into()).message);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_names_like_stoke() {
        assert!(check_name("demo-app_2").is_ok());
        for bad in ["", "2demo", "데모", "my app", "a&b", "a|b", "a%b", "a\"b", "Test", "package_source"] {
            assert!(check_name(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn rejects_shell_characters() {
        let lib = |repo: &str, tag: &str, target: Option<&str>| Library { repo: repo.into(), tag: tag.into(), target: target.map(Into::into) };
        assert!(check_library(&lib("fmtlib/fmt", "12.1.0", None)).is_ok());
        assert!(check_library(&lib("google/googletest", "v1.17.0", Some("gtest_main"))).is_ok());
        for bad in [lib("fmtlib/fmt&calc", "1", None), lib("fmt", "1", None), lib("a/b", "1|x", None), lib("a/b", "%PATH%", None), lib("a/b", "../x", None), lib("a/b", "1", Some("x\"y"))] {
            assert!(check_library(&bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn sorts_tags_newest_first() {
        let listing = "a\trefs/tags/9.1.0\nb\trefs/tags/10.0.0\nc\trefs/tags/10.0.0-rc1\nd\trefs/tags/v2.0\ne\trefs/tags/12.1.0\n";
        assert_eq!(sort_tags(listing), ["12.1.0", "10.0.0", "10.0.0-rc1", "9.1.0", "v2.0"]);
    }

    #[test]
    fn reads_catalog() {
        let text = "# list\nfmt = \"fmtlib/fmt\"\nGTest = { repo = \"google/googletest\", targets = [\"gtest\"] }\nbad = \"x&y/z\"\n";
        let names: Vec<_> = parse_catalog(text).into_iter().map(|e| (e.name, e.repo)).collect();
        assert_eq!(names, [("fmt".into(), "fmtlib/fmt".into()), ("GTest".into(), "google/googletest".into())]);
    }

    #[test]
    fn explains_stoke_errors() {
        let f = explain("Added a/b 1\nError: a/b has several libraries: core, extra\n  Choose one: stoke add a/b --target <name>\n", "a/b");
        assert_eq!(f.targets, ["core", "extra"]);
        assert!(explain("Error: git ls-remote failed:\nfatal: could not read Username for 'https://github.com': terminal prompts disabled", "x/y").message.contains("찾을 수 없습니다"));
        assert!(explain("fatal: unable to access 'https://github.com/x/y/': Could not resolve host: github.com", "x/y").message.contains("인터넷 연결"));
        assert!(explain("Error: fmtlib/fmt has no tag or branch '99.99'", "fmtlib/fmt").message.contains("99.99 버전이 없습니다"));
    }
    #[test]
    fn reads_installed_libraries() {
        let text = "cmake_minimum_required(VERSION 3.20)\nproject(demo CXX)\n# stoke_add_package(old/one 1.0)\n#[[\nstoke_add_package(old/two 2.0)\n]]\nstoke_add_package(fmtlib/fmt 12.1.0)\n  stoke_add_package(google/googletest v1.17.0 TARGETS gtest_main OPTIONS gtest_force_shared_crt=ON)\nstoke_add_package(libsdl-org/SDL release-3.2.0 PROVIDES SDL3 TARGETS SDL3::SDL3)\n";
        let found = parse_installed(text);
        assert_eq!(found.iter().map(|l| (l.repo.as_str(), l.tag.as_str())).collect::<Vec<_>>(), [("fmtlib/fmt", "12.1.0"), ("google/googletest", "v1.17.0"), ("libsdl-org/SDL", "release-3.2.0")]);
        assert_eq!(found[1].targets, ["gtest_main"]);
        assert_eq!(found[2].targets, ["SDL3::SDL3"]);
    }

    #[test]
    fn reads_updates() {
        let output = "Updates available:\n  fmtlib/fmt         12.1.0 -> 12.2.1\n  nlohmann/json      main (1234567) -> main (89abcde)\n\nApply them with 'stoke update', or one with 'stoke update <name>'.\n";
        assert_eq!(parse_updates(output), [
            Update { repo: "fmtlib/fmt".into(), old: "12.1.0".into(), new: "12.2.1".into() },
            Update { repo: "nlohmann/json".into(), old: "main (1234567)".into(), new: "main (89abcde)".into() },
        ]);
        assert!(parse_updates("All libraries are up to date.\n").is_empty());
    }

    #[test]
    fn finds_the_project_of_the_active_file() {
        let dir = std::env::temp_dir().join(format!("comfyc-find-{}", std::process::id()));
        let inner = dir.join("tools").join("inner");
        fs::create_dir_all(inner.join("src")).unwrap();
        fs::write(dir.join("CMakeLists.txt"), "project(outer)\n").unwrap();
        fs::write(inner.join("CMakeLists.txt"), "project(inner)\n").unwrap();
        assert_eq!(find(&dir, None), Some(dir.clone()));
        assert_eq!(find(&dir, Some(&inner.join("src").join("main.cpp"))), Some(inner.clone()));
        assert_eq!(find(&inner, Some(&dir.join("x.cpp"))), Some(inner.clone()));
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(find(&dir, None), None);
    }
}
