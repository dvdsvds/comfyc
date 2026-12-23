use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};

/// 화면이 아직 그리지 못한 출력이 이만큼 쌓이면 읽기를 멈춰요. 무한 출력에도 IDE가 멈추지 않아요.
const MAX_PENDING: usize = 512 * 1024;

#[derive(Default)]
struct Flow {
    state: Mutex<(usize, bool)>, // (화면이 처리하지 않은 바이트, 중지 여부)
    changed: Condvar,
}

pub enum Event {
    Output(Vec<u8>),
    Exit(u32),
}

pub struct Session {
    writer: Mutex<Option<Box<dyn Write + Send>>>,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    flow: Flow,
    done: (Mutex<bool>, Condvar),
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(2), rows: rows.max(2), pixel_width: 0, pixel_height: 0 }
}

/// 터미널에서 실행할 명령이에요.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Launch {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
}

/// Windows의 .cmd 파일(stoke)은 cmd.exe를 거쳐야 실행돼요. 한글이 깨지지 않게 UTF-8로 바꿔요.
pub fn stoke_run(project: &Path) -> Launch {
    let (program, args) = if cfg!(windows) {
        ("cmd.exe", vec!["/D", "/C", "chcp 65001>nul && stoke run"])
    } else {
        ("stoke", vec!["run"])
    };
    Launch { program: program.into(), args: args.into_iter().map(String::from).collect(), cwd: project.into() }
}

/// Windows에서는 VS Code처럼 PowerShell을 열어요. PowerShell 7이 있으면 그걸 먼저 써요.
pub fn shell(cwd: &Path) -> Launch {
    if cfg!(windows) {
        return powershell(find_pwsh().unwrap_or_else(|| "powershell.exe".into()), cwd);
    }
    let program = PathBuf::from(std::env::var_os("SHELL").unwrap_or_else(|| "bash".into()));
    if program.ends_with("pwsh") {
        return powershell(program, cwd);
    }
    Launch { program, args: vec![], cwd: cwd.into() }
}

fn powershell(program: PathBuf, cwd: &Path) -> Launch {
    let script = include_str!("../support/shell.ps1");
    let args = ["-NoLogo", "-NoExit", "-Command", script].map(String::from).to_vec();
    Launch { program, args, cwd: cwd.into() }
}

fn find_pwsh() -> Option<PathBuf> {
    let installed = std::env::var_os("ProgramFiles").map(|p| PathBuf::from(p).join(r"PowerShell\7"));
    let path = std::env::var_os("PATH").unwrap_or_default();
    installed.into_iter().chain(std::env::split_paths(&path)).map(|d| d.join("pwsh.exe")).find(|p| p.is_file())
}

/// 프로그램을 진짜 터미널처럼 실행해요. cin 입력이 되고, 출력도 바로 보여요.
pub fn start(
    launch: &Launch,
    env: &[(String, OsString)],
    cols: u16,
    rows: u16,
    on_event: impl Fn(Event) + Send + Sync + 'static,
) -> Result<Arc<Session>, String> {
    let fail = |e: &dyn std::fmt::Display| format!("프로그램을 실행할 수 없어요: {} ({e})", launch.program.display());
    let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| fail(&e))?;
    let mut cmd = CommandBuilder::new(&launch.program);
    cmd.args(&launch.args);
    cmd.cwd(&launch.cwd);
    for (key, value) in env {
        cmd.env(key, value);
    }
    cmd.env("TERM", "xterm-256color");
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| fail(&e))?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| fail(&e))?;
    let writer = pair.master.take_writer().map_err(|e| fail(&e))?;

    let session = Arc::new(Session {
        writer: Mutex::new(Some(writer)),
        master: Mutex::new(Some(pair.master)),
        killer: Mutex::new(child.clone_killer()),
        flow: Flow::default(),
        done: Default::default(),
    });
    let on_event = Arc::new(on_event);

    let (s, emit) = (session.clone(), on_event.clone());
    let reading = std::thread::spawn(move || {
        let mut buf = [0u8; 16 * 1024];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
                Ok(n) => {
                    let mut state = s.flow.state.lock().unwrap();
                    while state.0 >= MAX_PENDING && !state.1 {
                        state = s.flow.changed.wait(state).unwrap();
                    }
                    if state.1 {
                        continue; // 중지한 뒤 남은 출력은 버려요.
                    }
                    state.0 += n;
                    drop(state);
                    emit(Event::Output(buf[..n].to_vec()));
                }
            }
        }
    });

    let s = session.clone();
    std::thread::spawn(move || {
        let code = child.wait().map_or(1, |status| status.exit_code());
        // Windows에서는 터미널을 닫아야 읽기 쪽이 끝나요. 남은 출력은 닫힐 때 마저 나와요.
        s.writer.lock().unwrap().take();
        let master = s.master.lock().unwrap().take();
        drop(master);
        let _ = reading.join();
        on_event(Event::Exit(code));
        *s.done.0.lock().unwrap() = true;
        s.done.1.notify_all();
    });
    Ok(session)
}

impl Session {
    pub fn write(&self, data: &[u8]) {
        if let Some(w) = self.writer.lock().unwrap().as_mut() {
            let _ = w.write_all(data).and_then(|_| w.flush());
        }
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        if let Some(m) = self.master.lock().unwrap().as_ref() {
            let _ = m.resize(size(cols, rows));
        }
    }

    /// 화면이 출력을 처리했다고 알려줘요.
    pub fn ack(&self, bytes: usize) {
        let mut state = self.flow.state.lock().unwrap();
        state.0 = state.0.saturating_sub(bytes);
        self.flow.changed.notify_all();
    }

    /// 프로그램을 끝내고, 완전히 종료될 때까지 기다려요 (.exe가 잠겨서 빌드가 실패하는 것을 막아요).
    pub fn stop(&self) {
        self.flow.state.lock().unwrap().1 = true;
        self.flow.changed.notify_all();
        let mut done = self.done.0.lock().unwrap();
        if !*done {
            let _ = self.killer.lock().unwrap().kill();
        }
        let limit = std::time::Duration::from_secs(5);
        while !*done {
            let (guard, timeout) = self.done.1.wait_timeout(done, limit).unwrap();
            done = guard;
            if timeout.timed_out() {
                break;
            }
        }
    }
}

/// 종료 코드를 사람이 읽을 수 있는 말로 바꿔요.
pub fn explain_exit(code: u32) -> Option<&'static str> {
    Some(match code {
        0xC000_0005 => "잘못된 메모리에 접근했어요. 배열 범위와 널 포인터를 확인해 주세요.",
        0xC000_00FD => "스택이 가득 찼어요. 끝나지 않는 재귀나 아주 큰 지역 배열을 확인해 주세요.",
        0xC000_0094 => "정수를 0으로 나눴어요. 나누는 값이 0인지 먼저 확인해 주세요.",
        0xC000_0409 | 3 if cfg!(windows) => "프로그램이 비정상 종료됐어요. 처리하지 않은 예외나 abort()를 확인해 주세요.",
        _ => return None,
    })
}
