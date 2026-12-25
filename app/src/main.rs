#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod fs;

use ide_core::{build, debug, files, git as git_tool, language, project, run, toolchain, update};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
struct Sessions(Mutex<HashMap<String, Arc<run::Session>>>);

#[derive(Default)]
struct Debuggers(Mutex<HashMap<String, Arc<debug::Adapter>>>);

/// 마지막으로 확인한 새 버전이에요.
#[derive(Default)]
struct Updates(Mutex<Option<update::Update>>);

pub(crate) type Res<T> = Result<T, String>;

fn data_dir(app: &AppHandle) -> Res<PathBuf> {
    app.path().app_local_data_dir().map_err(|e| e.to_string())
}

/// 오래 걸리는 일은 별도 스레드에서 해서 화면이 멈추지 않게 해요.
pub(crate) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn default_workspace(app: AppHandle) -> Res<PathBuf> {
    let base = app.path().document_dir().or_else(|_| app.path().home_dir()).map_err(|e| e.to_string())?;
    files::default_workspace(&base)
}

#[tauri::command]
fn project_location(app: AppHandle) -> Res<PathBuf> {
    let base = app.path().document_dir().or_else(|_| app.path().home_dir()).map_err(|e| e.to_string())?;
    Ok(base.join("ComfyC"))
}

#[tauri::command]
async fn project_catalog(app: AppHandle) -> Res<Vec<project::Entry>> {
    let dir = data_dir(&app)?;
    blocking(move || project::catalog(&dir)).await
}

fn need_git(dir: &std::path::Path) -> Res<()> {
    if toolchain::git_ready(dir) { Ok(()) } else { Err("Git 설치가 완료되지 않았습니다. 개발 환경 설치가 완료된 후 다시 시도하세요.".into()) }
}

#[tauri::command]
async fn project_tags(app: AppHandle, repo: String) -> Res<Vec<String>> {
    let dir = data_dir(&app)?;
    need_git(&dir)?;
    blocking(move || project::tags(&repo, &toolchain::env(&dir))).await
}

#[tauri::command]
async fn project_create(
    app: AppHandle,
    location: PathBuf,
    name: String,
    standard: String,
    libraries: Vec<project::Library>,
    progress: Channel<String>,
) -> Result<PathBuf, project::Failure> {
    let dir = data_dir(&app)?;
    if !libraries.is_empty() {
        need_git(&dir)?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        project::create(&location, &name, &standard, &libraries, &toolchain::env(&dir), &|m| {
            let _ = progress.send(m);
        })
    })
    .await
    .map_err(|e| project::Failure::from(e.to_string()))?
}

#[tauri::command]
async fn project_libraries(root: PathBuf, active: Option<PathBuf>) -> Res<project::Listing> {
    blocking(move || project::libraries(&root, active.as_deref())).await
}

#[tauri::command]
async fn project_library_add(app: AppHandle, project: PathBuf, library: project::Library, progress: Channel<String>) -> Result<(), project::Failure> {
    let dir = data_dir(&app)?;
    need_git(&dir)?;
    tauri::async_runtime::spawn_blocking(move || {
        project::add(&project, &library, &toolchain::env(&dir), &|m| {
            let _ = progress.send(m);
        })
    })
    .await
    .map_err(|e| project::Failure::from(e.to_string()))?
}

#[tauri::command]
async fn project_library_remove(app: AppHandle, project: PathBuf, repo: String) -> Res<()> {
    let dir = data_dir(&app)?;
    need_git(&dir)?;
    blocking(move || project::remove(&project, &repo, &toolchain::env(&dir))).await
}

#[tauri::command]
async fn project_library_check(app: AppHandle, project: PathBuf) -> Res<Vec<project::Update>> {
    let dir = data_dir(&app)?;
    need_git(&dir)?;
    blocking(move || project::check(&project, &toolchain::env(&dir))).await
}

#[tauri::command]
async fn project_library_update(app: AppHandle, project: PathBuf, repo: Option<String>) -> Res<()> {
    let dir = data_dir(&app)?;
    need_git(&dir)?;
    blocking(move || project::update(&project, repo.as_deref(), &toolchain::env(&dir))).await
}

#[derive(Serialize)]
struct Ready {
    compiler: bool,
    git: bool,
}

#[tauri::command]
fn tools_ready(app: AppHandle) -> Res<Ready> {
    let dir = data_dir(&app)?;
    Ok(Ready { compiler: toolchain::find(&dir).is_some(), git: toolchain::git_ready(&dir) })
}

#[tauri::command]
async fn install_tool(app: AppHandle, name: String, progress: Channel<String>) -> Res<()> {
    let dir = data_dir(&app)?;
    let item = if name == "git" { &toolchain::GIT } else { &toolchain::COMPILER };
    blocking(move || {
        toolchain::install(&dir, item, |m| {
            let _ = progress.send(m);
        })
    })
    .await
}

/// 새 버전이 있으면 버전 번호를 돌려줘요.
#[tauri::command]
async fn update_check(app: AppHandle, state: State<'_, Updates>) -> Res<Option<String>> {
    let current = app.package_info().version.to_string();
    let found = blocking(move || update::check(&current)).await?;
    let version = found.as_ref().map(|u| u.version.clone());
    *state.0.lock().unwrap() = found;
    Ok(version)
}

#[tauri::command]
async fn update_install(app: AppHandle, state: State<'_, Updates>, progress: Channel<String>) -> Res<()> {
    let found = state.0.lock().unwrap().clone().ok_or("설치할 새 버전이 없습니다.")?;
    let dir = data_dir(&app)?;
    blocking(move || {
        update::install(&dir, &found, |m| {
            let _ = progress.send(m);
        })
    })
    .await?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn build_project(app: AppHandle, root: PathBuf, active: PathBuf, options: build::Options) -> Res<build::BuildResult> {
    let dir = data_dir(&app)?;
    let tc = toolchain::find(&dir).ok_or("컴파일러가 설치되지 않았습니다.")?;
    blocking(move || match build::stoke_project(&root, &active) {
        Some(project) => build::build_with_stoke(&project, &toolchain::env(&dir)),
        None => build::build(&root, &active, &tc, &options),
    })
    .await
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase", tag = "kind", content = "text")]
enum DebugEvent {
    Message(String),
    Closed(String),
}

fn forward(events: Channel<DebugEvent>) -> impl Fn(debug::Event) + Send + 'static {
    move |event| {
        let _ = events.send(match event {
            debug::Event::Message(m) => DebugEvent::Message(m),
            debug::Event::Closed(e) => DebugEvent::Closed(e),
        });
    }
}

/// 자동완성(clangd)을 시작해요. 메시지는 디버거와 같은 debug_send, debug_stop으로 주고받아요.
#[tauri::command]
async fn language_start(app: AppHandle, state: State<'_, Debuggers>, id: String, events: Channel<DebugEvent>) -> Res<()> {
    let dir = data_dir(&app)?;
    let tc = toolchain::find(&dir).ok_or("컴파일러가 설치되지 않았습니다.")?;
    let (program, args) = language::server(&dir, &tc)?;
    let adapter = debug::Adapter::start("코드 자동 완성 도구", &program, &args, &toolchain::env(&dir), forward(events))?;
    state.0.lock().unwrap().insert(id, adapter);
    Ok(())
}

#[tauri::command]
async fn language_commands(app: AppHandle, root: PathBuf, active: PathBuf, options: build::Options) -> Res<Vec<language::Command>> {
    let dir = data_dir(&app)?;
    let tc = toolchain::find(&dir).ok_or("컴파일러가 설치되지 않았습니다.")?;
    blocking(move || language::commands(&dir, &root, &active, &tc, &options)).await
}

/// 오류 문구마다 한국어 해결 방법을 찾아요.
#[tauri::command]
fn explain(messages: Vec<String>) -> Vec<Option<String>> {
    messages.iter().map(|m| build::explain(m)).collect()
}

#[tauri::command]
async fn format_code(app: AppHandle, file: PathBuf, text: String, lines: Option<(u32, u32)>) -> Res<String> {
    let dir = data_dir(&app)?;
    blocking(move || language::format(&dir, &file, &text, lines)).await
}

#[tauri::command]
async fn git(app: AppHandle, cwd: PathBuf, args: Vec<String>, input: Option<String>) -> Res<String> {
    let env = toolchain::env(&data_dir(&app)?);
    blocking(move || git_tool::run(&cwd, &args, input.as_deref(), &env)).await
}

/// 빌드한 프로그램 중 무엇을 디버깅할지 알려줘요.
#[tauri::command]
async fn debug_target(root: PathBuf, active: PathBuf, launch: run::Launch) -> Res<run::Launch> {
    blocking(move || match build::stoke_project(&root, &active) {
        Some(project) => debug::stoke_target(&project),
        None => Ok(launch),
    })
    .await
}

#[tauri::command]
async fn debug_start(app: AppHandle, state: State<'_, Debuggers>, id: String, events: Channel<DebugEvent>) -> Res<()> {
    let dir = data_dir(&app)?;
    let program = debug::find(&dir).ok_or("디버거(lldb-dap)를 찾을 수 없습니다.")?;
    let adapter = debug::Adapter::start("디버거", &program, &[], &toolchain::env(&dir), forward(events))?;
    state.0.lock().unwrap().insert(id, adapter);
    Ok(())
}

#[tauri::command]
fn debug_send(state: State<Debuggers>, id: String, message: String) -> Res<()> {
    let adapter = state.0.lock().unwrap().get(&id).cloned();
    adapter.ok_or("이미 종료되었습니다.")?.send(&message)
}

#[tauri::command]
async fn debug_stop(state: State<'_, Debuggers>, id: String) -> Res<()> {
    let adapter = state.0.lock().unwrap().remove(&id);
    blocking(move || {
        if let Some(a) = adapter {
            a.stop();
        }
        Ok(())
    })
    .await
}

/// 디버거가 요청한 명령을 터미널에서 실행할 수 있는 형태로 바꿔요.
#[tauri::command]
fn debug_terminal(args: Vec<String>, cwd: PathBuf) -> Option<run::Launch> {
    debug::terminal_launch(&args, &cwd)
}

#[derive(Serialize)]
struct Exit {
    code: u32,
    reason: Option<&'static str>,
}

/// slot은 터미널마다 다른 이름이에요. launch가 없으면 root 폴더에서 셸을 열어요.
/// 채널 형식: 첫 바이트가 0이면 프로그램 출력, 1이면 종료 정보(JSON)예요.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn terminal_start(
    app: AppHandle,
    state: State<'_, Sessions>,
    slot: String,
    launch: Option<run::Launch>,
    root: PathBuf,
    cols: u16,
    rows: u16,
    events: Channel<InvokeResponseBody>,
) -> Res<()> {
    terminal_stop(state.clone(), slot.clone()).await?;
    let env = toolchain::env(&data_dir(&app)?);
    let session = blocking(move || {
        let launch = launch.unwrap_or_else(|| run::shell(&root));
        run::start(&launch, &env, cols, rows, move |event| {
            let frame = match event {
                run::Event::Output(data) => [&[0u8][..], &data].concat(),
                run::Event::Exit(code) => {
                    let exit = Exit { code, reason: run::explain_exit(code) };
                    [&[1u8][..], &serde_json::to_vec(&exit).unwrap_or_default()].concat()
                }
            };
            let _ = events.send(InvokeResponseBody::Raw(frame));
        })
    })
    .await?;
    state.0.lock().unwrap().insert(slot, session);
    Ok(())
}

#[tauri::command]
async fn terminal_stop(state: State<'_, Sessions>, slot: String) -> Res<()> {
    let session = state.0.lock().unwrap().remove(&slot);
    if let Some(s) = session {
        blocking(move || {
            s.stop();
            Ok(())
        })
        .await?;
    }
    Ok(())
}

/// 화면이 Windows 터미널의 줄바꿈 방식을 맞추는 데 써요. Windows가 아니면 0이에요.
#[tauri::command]
fn windows_build() -> u32 {
    #[cfg(windows)]
    {
        #[repr(C)]
        struct Version { size: u32, major: u32, minor: u32, build: u32, platform: u32, service_pack: [u16; 128] }
        #[link(name = "ntdll")]
        extern "system" {
            fn RtlGetVersion(version: *mut Version) -> i32;
        }
        let size = std::mem::size_of::<Version>() as u32;
        let mut v = Version { size, major: 0, minor: 0, build: 0, platform: 0, service_pack: [0; 128] };
        // SAFETY: 구조체는 OSVERSIONINFOW와 같은 모양이고, size를 채워서 넘겨요.
        unsafe { RtlGetVersion(&mut v) };
        return v.build;
    }
    #[cfg(not(windows))]
    0
}

/// 화면을 새로 열 때 이전 화면의 프로그램들을 정리해요.
#[tauri::command]
async fn terminal_stop_all(state: State<'_, Sessions>, debuggers: State<'_, Debuggers>) -> Res<()> {
    let sessions = std::mem::take(&mut *state.0.lock().unwrap());
    let adapters = std::mem::take(&mut *debuggers.0.lock().unwrap());
    blocking(move || {
        for a in adapters.into_values() {
            a.stop();
        }
        for s in sessions.into_values() {
            s.stop();
        }
        Ok(())
    })
    .await
}

#[tauri::command]
fn new_window() -> Res<()> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    std::process::Command::new(exe).spawn().map(|_| ()).map_err(|e| format!("새 창을 열지 못했습니다. ({e})"))
}

/// 화면에서 난 오류를 개발할 때 콘솔에서 볼 수 있게 해요.
#[tauri::command]
fn log_error(message: String) {
    eprintln!("[화면] {message}");
}

fn with_session(state: &Sessions, slot: &str, f: impl FnOnce(&run::Session)) {
    let session = state.0.lock().unwrap().get(slot).cloned();
    if let Some(s) = session {
        f(&s);
    }
}

#[tauri::command]
fn terminal_input(state: State<Sessions>, slot: String, data: String) {
    with_session(&state, &slot, |s| s.write(data.as_bytes()));
}

#[tauri::command]
fn terminal_ack(state: State<Sessions>, slot: String, bytes: usize) {
    with_session(&state, &slot, |s| s.ack(bytes));
}

#[tauri::command]
fn terminal_resize(state: State<Sessions>, slot: String, cols: u16, rows: u16) {
    with_session(&state, &slot, |s| s.resize(cols, rows));
}

/// 이름을 바꾸기 전(CppIDE)에 받은 컴파일러와 설정을 그대로 이어서 써요.
fn move_old_data() {
    let Some(base) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) else { return };
    let (old, new) = (base.join("io.cppide.app"), base.join("io.comfyc.app"));
    if old.is_dir() && !new.exists() {
        // 예전 앱이 켜져 있으면 실패해요. 그러면 컴파일러를 새로 받아요.
        let _ = std::fs::rename(old, new);
    }
}

fn main() {
    move_old_data();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Sessions::default())
        .manage(Debuggers::default())
        .manage(Updates::default())
        .manage(fs::Watching::default())
        .invoke_handler(tauri::generate_handler![
            default_workspace,
            fs::fs_stat,
            fs::fs_readdir,
            fs::fs_read,
            fs::fs_write,
            fs::fs_delete,
            fs::fs_mkdir,
            fs::fs_rename,
            fs::fs_watch,
            fs::find_files,
            fs::search_text,
            tools_ready,
            project_location,
            project_catalog,
            project_tags,
            project_create,
            project_libraries,
            project_library_add,
            project_library_remove,
            project_library_check,
            project_library_update,
            install_tool,
            update_check,
            update_install,
            build_project,
            debug_target,
            debug_start,
            debug_send,
            debug_stop,
            debug_terminal,
            language_start,
            language_commands,
            explain,
            format_code,
            git,
            terminal_start,
            terminal_stop,
            terminal_stop_all,
            log_error,
            new_window,
            windows_build,
            terminal_input,
            terminal_ack,
            terminal_resize
        ])
        .build(tauri::generate_context!())
        .expect("앱을 시작하지 못했습니다.")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                // IDE를 닫으면 실행 중이던 프로그램도 같이 끝내요.
                for a in std::mem::take(&mut *app.state::<Debuggers>().0.lock().unwrap()).into_values() {
                    a.stop();
                }
                let sessions = std::mem::take(&mut *app.state::<Sessions>().0.lock().unwrap());
                for s in sessions.into_values() {
                    s.stop();
                }
            }
        });
}
