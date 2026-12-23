//! 소스 제어 화면이 쓰는 git 실행이에요.
use crate::hidden_command;
use std::ffi::OsString;
use std::io::Write;
use std::path::Path;
use std::process::Stdio;

/// git 명령 하나를 실행하고 출력을 돌려줘요. 실패하면 git이 남긴 오류 문구를 돌려줘요.
pub fn run(cwd: &Path, args: &[String], input: Option<&str>, env: &[(String, OsString)]) -> Result<String, String> {
    let mut child = hidden_command("git")
        .args(["-c", "core.quotepath=false"])
        .args(args)
        .current_dir(cwd)
        .envs(env.iter().map(|(k, v)| (k, v)))
        // 화면이 없는 곳에서 비밀번호를 기다리며 멈추지 않게 해요. 로그인 창은 Git Credential Manager가 띄워요.
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        // 상태 확인이 터미널에서 쓰는 git을 방해하지 않게 해요.
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Git을 실행할 수 없습니다. ({e})"))?;
    if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
        stdin.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
    }
    let error = String::from_utf8_lossy(&out.stderr).trim().to_string();
    Err(if error.is_empty() { String::from_utf8_lossy(&out.stdout).trim().to_string() } else { error })
}
