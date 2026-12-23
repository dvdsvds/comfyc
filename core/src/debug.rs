//! 디버거예요. LLVM의 lldb-dap을 실행하고, VS Code 화면과 메시지(DAP)를 주고받아요.
use crate::run::Launch;
use crate::{files, hidden_command, toolchain};
use serde_json::Value;
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::{Arc, Mutex};

pub enum Event {
    /// 디버거가 보낸 JSON 메시지 하나
    Message(String),
    /// 디버거가 끝났어요. 남긴 오류 문구가 있으면 같이 와요.
    Closed(String),
}

pub struct Adapter {
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Child>,
    label: &'static str,
}

impl Adapter {
    /// label은 오류 문구에 쓰는 이름이에요. 같은 형식을 쓰는 clangd도 이걸로 실행해요.
    pub fn start(
        label: &'static str,
        program: &Path,
        args: &[OsString],
        env: &[(String, OsString)],
        on_event: impl Fn(Event) + Send + 'static,
    ) -> Result<Arc<Self>, String> {
        let mut child = hidden_command(program)
            .args(args)
            .envs(env.iter().map(|(k, v)| (k, v)))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("{label} 실행에 실패했습니다: {} ({e})", program.display()))?;
        let stdin = child.stdin.take();
        let mut stdout = BufReader::new(child.stdout.take().ok_or("프로그램에 연결하지 못했습니다.")?);
        let mut stderr = child.stderr.take().ok_or("프로그램에 연결하지 못했습니다.")?;
        let errors = std::thread::spawn(move || {
            let mut text = Vec::new();
            let _ = stderr.read_to_end(&mut text);
            String::from_utf8_lossy(&text).trim().to_string()
        });
        std::thread::spawn(move || {
            while let Some(message) = read_message(&mut stdout) {
                on_event(Event::Message(message));
            }
            on_event(Event::Closed(errors.join().unwrap_or_default()));
        });
        Ok(Arc::new(Self { stdin: Mutex::new(stdin), child: Mutex::new(child), label }))
    }

    pub fn send(&self, message: &str) -> Result<(), String> {
        let mut stdin = self.stdin.lock().unwrap();
        let pipe = stdin.as_mut().ok_or_else(|| format!("{}: 이미 종료되었습니다.", self.label))?;
        write!(pipe, "Content-Length: {}\r\n\r\n{message}", message.len())
            .and_then(|_| pipe.flush())
            .map_err(|e| format!("{}: 연결이 끊어졌습니다. ({e})", self.label))
    }

    pub fn stop(&self) {
        self.stdin.lock().unwrap().take();
        let mut child = self.child.lock().unwrap();
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn read_message(input: &mut impl BufRead) -> Option<String> {
    let mut length = None;
    loop {
        let mut line = String::new();
        if input.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let line = line.trim();
        if line.is_empty() {
            // 헤더가 아닌 빈 줄은 건너뛰어요.
            let Some(length) = length else { continue };
            let mut body = vec![0; length];
            input.read_exact(&mut body).ok()?;
            return Some(String::from_utf8_lossy(&body).into_owned());
        }
        if let Some(n) = line.strip_prefix("Content-Length:") {
            length = n.trim().parse().ok();
        }
    }
}

/// stoke(CMake)가 만든 실행 파일을 찾아요. `stoke run`과 같은 규칙이에요.
pub fn stoke_target(project: &Path) -> Result<Launch, String> {
    let directory = project.join(".stoke").join("build").join("debug");
    let reply = directory.join(".cmake").join("api").join("v1").join("reply");
    let unknown = || "실행 파일을 찾을 수 없습니다. 터미널에서 stoke build를 실행하세요.".to_string();
    let json = |name: &str| -> Option<Value> { serde_json::from_slice(&std::fs::read(reply.join(name)).ok()?).ok() };

    let mut indexes: Vec<String> = std::fs::read_dir(&reply)
        .map_err(|_| unknown())?
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with("index-") && n.ends_with(".json"))
        .collect();
    indexes.sort();
    let index = indexes.last().and_then(|n| json(n)).ok_or_else(unknown)?;
    let model = index["objects"]
        .as_array()
        .and_then(|all| all.iter().find(|o| o["kind"] == "codemodel"))
        .and_then(|o| json(o["jsonFile"].as_str()?))
        .ok_or_else(unknown)?;
    let configurations = model["configurations"].as_array().ok_or_else(unknown)?;
    let configuration =
        configurations.iter().find(|c| c["name"] == "Debug").or(configurations.first()).ok_or_else(unknown)?;

    let mut found: Vec<(String, PathBuf)> = Vec::new();
    for entry in configuration["targets"].as_array().into_iter().flatten() {
        let Some(target) = entry["jsonFile"].as_str().and_then(json) else { continue };
        let Some(path) = target["artifacts"][0]["path"].as_str() else { continue };
        let path: PathBuf = directory.join(path).components().collect();
        if target["type"] == "EXECUTABLE" {
            found.push((target["name"].as_str().unwrap_or_default().into(), path));
        }
    }
    let name = files::read(&project.join("CMakeLists.txt")).ok().and_then(|f| project_name(&f.text));
    let program = match found.iter().find(|(n, _)| Some(n) == name.as_ref()) {
        Some((_, path)) => path.clone(),
        None => {
            found.retain(|(n, _)| !n.to_lowercase().contains("test"));
            match found.as_slice() {
                [(_, path)] => path.clone(),
                [] => return Err(unknown()),
                many => {
                    let names: Vec<&str> = many.iter().map(|(n, _)| n.as_str()).collect();
                    return Err(format!("실행 파일이 여러 개이므로 디버그 대상을 결정할 수 없습니다: {}", names.join(", ")));
                }
            }
        }
    };
    Ok(Launch { program, args: vec![], cwd: project.into() })
}

fn project_name(cmake: &str) -> Option<String> {
    let re = regex::Regex::new(r#"(?mi)^[ \t]*project[ \t]*\([ \t\r\n]*"?([^\s")]+)"#).ok()?;
    Some(re.captures(cmake)?[1].to_string())
}

/// 디버거가 터미널에서 실행해 달라고 한 명령이에요. Windows에서는 한글이 깨지지 않게 콘솔을 UTF-8로 바꾸고 실행해요.
pub fn terminal_launch(args: &[String], cwd: &Path) -> Option<Launch> {
    let (program, rest) = args.split_first()?;
    if !cfg!(windows) {
        return Some(Launch { program: program.into(), args: rest.to_vec(), cwd: cwd.into() });
    }
    Some(Launch {
        program: "powershell.exe".into(),
        args: ["-NoLogo", "-NoProfile", "-Command", &powershell_script(args)].map(String::from).to_vec(),
        cwd: cwd.into(),
    })
}

fn powershell_script(args: &[String]) -> String {
    let quoted: Vec<String> = args.iter().map(|a| format!("'{}'", a.replace('\'', "''"))).collect();
    format!(
        "$u = [Text.UTF8Encoding]::new($false); [Console]::InputEncoding = $u; [Console]::OutputEncoding = $u; & {}; exit $LASTEXITCODE",
        quoted.join(" ")
    )
}

/// 순서: COMFYC_LLDB_DAP 환경 변수(개발용) → 컴파일러와 함께 받은 것 → (Windows가 아니면) 시스템에 있는 것
pub fn find(data_dir: &Path) -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("COMFYC_LLDB_DAP") {
        return Some(path.into());
    }
    toolchain::tool(data_dir, "lldb-dap")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_framed_messages() {
        let mut input = "Content-Length: 8\r\n\r\n{\"a\":\"\"}Content-Length: 5\r\nX: y\r\n\r\n\"한\"".as_bytes();
        assert_eq!(read_message(&mut input).as_deref(), Some("{\"a\":\"\"}"));
        assert_eq!(read_message(&mut input).as_deref(), Some("\"한\""));
        assert_eq!(read_message(&mut input), None);
    }

    #[test]
    fn quotes_paths_for_powershell() {
        let script = powershell_script(&["C:\\it's\\lldb-dap.exe".into(), "--launch-target".into(), "C:\\내 폴더\\a.exe".into()]);
        assert!(script.contains("& 'C:\\it''s\\lldb-dap.exe' '--launch-target' 'C:\\내 폴더\\a.exe';"), "{script}");
        assert!(!script.contains('"'), "큰따옴표는 명령줄에서 깨질 수 있어요");
    }

    #[test]
    fn finds_project_name() {
        assert_eq!(project_name("cmake_minimum_required(VERSION 3)\nproject(gui-test LANGUAGES CXX)").as_deref(), Some("gui-test"));
        assert_eq!(project_name("  Project (\n \"demo\" CXX)").as_deref(), Some("demo"));
    }
}
