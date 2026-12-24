use crate::hidden_command;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

/// 첫 실행 때 자동으로 내려받는 프로그램이에요.
pub struct Download {
    pub label: &'static str,
    /// 데이터 폴더 안에서 설치될 폴더 이름
    pub dir: &'static str,
    /// 이 파일이 있으면 설치된 것으로 봐요 (확장자 제외)
    pub marker: [&'static str; 2],
    pub url: &'static str,
}

/// 버전을 올릴 때는 주소만 바꾸면 돼요.
pub const COMPILER: Download = Download {
    label: "컴파일러",
    dir: "toolchain",
    marker: ["bin", "clang++"],
    url: "https://github.com/mstorsjo/llvm-mingw/releases/download/20261215/llvm-mingw-20261215-ucrt-x86_64.zip",
};
/// stoke add가 라이브러리를 받을 때 필요해요.
pub const GIT: Download = Download {
    label: "Git",
    dir: "git",
    marker: ["cmd", "git"],
    url: "https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip",
};

impl Download {
    fn marker_in(&self, dir: &Path) -> PathBuf {
        dir.join(self.marker[0]).join(exe(self.marker[1]))
    }
}

fn on_path(name: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?).map(|d| d.join(exe(name))).find(|p| p.is_file())
}

/// 컴파일러와 함께 받은 프로그램을 찾아요. Windows가 아니면 시스템에 있는 것도 써요.
pub fn tool(data_dir: &Path, name: &str) -> Option<PathBuf> {
    let bundled = data_dir.join(COMPILER.dir).join("bin").join(exe(name));
    if bundled.is_file() {
        return Some(bundled);
    }
    if cfg!(windows) { None } else { on_path(name) }
}

pub fn git_ready(data_dir: &Path) -> bool {
    GIT.marker_in(&data_dir.join(GIT.dir)).is_file() || on_path("git").is_some()
}

#[derive(Debug, Clone)]
pub struct Toolchain {
    pub cxx: PathBuf,
    pub prefix_args: Vec<String>,
}

fn exe(name: &str) -> String {
    format!("{name}{}", std::env::consts::EXE_SUFFIX)
}

/// 순서: COMFYC_CXX 환경 변수(개발용) → 앱이 내려받은 컴파일러 → (Windows가 아니면) 시스템 컴파일러
pub fn find(data_dir: &Path) -> Option<Toolchain> {
    if let Ok(spec) = std::env::var("COMFYC_CXX") {
        let mut parts = spec.split('|');
        return Some(Toolchain {
            cxx: parts.next()?.into(),
            prefix_args: parts.map(String::from).collect(),
        });
    }
    let installed = COMPILER.marker_in(&data_dir.join(COMPILER.dir));
    if installed.is_file() {
        return Some(Toolchain { cxx: installed, prefix_args: vec![] });
    }
    if cfg!(windows) {
        return None;
    }
    ["g++", "clang++"].iter().find_map(|n| on_path(n)).map(|cxx| Toolchain { cxx, prefix_args: vec![] })
}

/// Windows에 기본으로 들어 있는 curl/tar를 써요. PATH의 다른 프로그램(Git의 tar 등)은 zip을 못 풀 수 있어요.
pub(crate) fn system_tool(name: &str) -> PathBuf {
    if cfg!(windows) {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
        PathBuf::from(root).join("System32").join(exe(name))
    } else {
        name.into()
    }
}

pub fn install(data_dir: &Path, item: &Download, progress: impl Fn(String)) -> Result<(), String> {
    fs::create_dir_all(data_dir).map_err(|e| format!("설치 폴더를 생성하지 못했습니다. ({e})"))?;
    let archive = data_dir.join(format!("{}.download", item.dir));
    let staging = data_dir.join(format!("{}.staging", item.dir));
    let result = install_steps(data_dir, item, &archive, &staging, &progress);
    let _ = fs::remove_file(&archive);
    let _ = fs::remove_dir_all(&staging);
    result
}

/// 파일을 내려받으면서 진행 상황을 알려줘요.
pub(crate) fn fetch(url: &str, dest: &Path, label: &str, progress: &impl Fn(String)) -> Result<(), String> {
    progress(format!("{label} 다운로드 중"));
    let mut curl = hidden_command(system_tool("curl"))
        .args(["--fail", "--location", "--silent", "--show-error", "--retry", "3", "--output"])
        .arg(dest)
        .arg(url)
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("curl을 실행할 수 없습니다. ({e})"))?;
    while curl.try_wait().map_err(|e| e.to_string())?.is_none() {
        std::thread::sleep(Duration::from_millis(300));
        if let Ok(meta) = fs::metadata(dest) {
            progress(format!("{label} 다운로드 중 ({}MB)", meta.len() / 1_000_000));
        }
    }
    let out = curl.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!(
            "{label} 다운로드에 실패했습니다. 인터넷 연결을 확인하세요.\n{}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(())
}

fn install_steps(
    data_dir: &Path,
    item: &Download,
    archive: &Path,
    staging: &Path,
    progress: &impl Fn(String),
) -> Result<(), String> {
    let label = item.label;
    let _ = fs::remove_dir_all(staging);
    fetch(item.url, archive, label, progress)?;

    progress(format!("{label} 압축 해제 중"));
    fs::create_dir_all(staging).map_err(|e| e.to_string())?;
    let out = hidden_command(system_tool("tar"))
        .arg("-xf")
        .arg(archive)
        .arg("-C")
        .arg(staging)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("tar를 실행할 수 없습니다. ({e})"))?;
    if !out.status.success() {
        return Err(format!("압축을 해제하지 못했습니다.\n{}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    let unpacked = fs::read_dir(staging)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .chain([staging.to_path_buf()]) // 최상위 폴더 없이 압축된 파일도 있어요.
        .find(|p| item.marker_in(p).is_file())
        .ok_or_else(|| format!("다운로드한 파일에서 {label} 실행 파일을 찾을 수 없습니다."))?;

    let target = data_dir.join(item.dir);
    if target.exists() {
        fs::remove_dir_all(&target).map_err(|e| format!("이전 {label} 폴더를 삭제하지 못했습니다. ({e})"))?;
    }
    // 백신이 새 파일을 검사하는 동안에는 이름 변경이 잠깐 막힐 수 있어요.
    let mut last = None;
    for _ in 0..20 {
        match fs::rename(&unpacked, &target) {
            Ok(()) => return Ok(()),
            Err(e) => last = Some(e),
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    Err(format!("{label} 설치에 실패했습니다. ({})", last.unwrap()))
}

/// 앱과 함께 배포하는 도구(stoke, CMake, Ninja) 폴더예요.
pub(crate) fn tools_dir() -> Option<PathBuf> {
    std::env::var_os("COMFYC_TOOLS")
        .map(PathBuf::from)
        .or_else(|| Some(std::env::current_exe().ok()?.parent()?.join("tools")))
}

/// 터미널과 stoke에 넘길 환경 변수예요. PC 설정은 바꾸지 않고 IDE 안에서만 적용돼요.
pub fn env(data_dir: &Path) -> Vec<(String, OsString)> {
    let tools = tools_dir().unwrap_or_default();
    let compiler = data_dir.join(COMPILER.dir).join("bin");
    let has_compiler = COMPILER.marker_in(&data_dir.join(COMPILER.dir)).is_file();
    let ours = [tools.join("bin"), tools.join("cmake").join("bin"), compiler, data_dir.join(GIT.dir).join("cmd")];
    let current = std::env::var_os("PATH").unwrap_or_default();
    let dirs = ours.into_iter().filter(|d| d.is_dir()).chain(std::env::split_paths(&current));

    let mut vars = vec![("PYTHONUTF8".to_string(), OsString::from("1"))];
    if let Ok(path) = std::env::join_paths(dirs) {
        vars.push(("PATH".into(), path));
    }
    if cfg!(windows) {
        vars.push(("CMAKE_GENERATOR".into(), "Ninja".into()));
        if has_compiler {
            vars.push(("CC".into(), "clang".into()));
            vars.push(("CXX".into(), "clang++".into()));
        }
    }
    vars
}
