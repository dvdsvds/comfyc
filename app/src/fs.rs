//! VS Code 화면이 쓰는 파일 기능이에요 (읽기, 쓰기, 감시, 검색).
use crate::{blocking, Res};
use ide_core::files;
use notify::{event::ModifyKind, EventKind, RecursiveMode, Watcher};
use serde::Serialize;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::ipc::{Channel, InvokeBody, Request, Response};
use tauri::State;

#[derive(Default)]
pub struct Watching(Mutex<Option<notify::RecommendedWatcher>>);

#[derive(Serialize)]
pub struct Stat {
    kind: u8,
    size: u64,
    mtime: u64,
    ctime: u64,
    readonly: bool,
}

/// VS Code의 FileType 값이에요: 1 파일, 2 폴더, 64 링크
fn kind(link: bool, meta: Option<&fs::Metadata>) -> u8 {
    let base = meta.map_or(0, |m| if m.is_dir() { 2 } else { 1 });
    base | if link { 64 } else { 0 }
}

/// 화면 쪽에서 오류 종류를 구분할 수 있게 앞에 이름을 붙여요.
fn fail(e: std::io::Error) -> String {
    let name = match e.kind() {
        ErrorKind::NotFound => "FileNotFound",
        ErrorKind::AlreadyExists => "FileExists",
        ErrorKind::PermissionDenied => "NoPermissions",
        ErrorKind::IsADirectory => "FileIsADirectory",
        ErrorKind::NotADirectory => "FileNotADirectory",
        _ => "Unknown",
    };
    format!("{name}:{e}")
}

#[tauri::command]
pub async fn fs_stat(path: PathBuf) -> Res<Stat> {
    blocking(move || {
        let link = fs::symlink_metadata(&path).map_err(fail)?.file_type().is_symlink();
        let meta = fs::metadata(&path).map_err(fail)?;
        let ms = |t: std::io::Result<std::time::SystemTime>| {
            t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
        };
        Ok(Stat {
            kind: kind(link, Some(&meta)),
            size: meta.len(),
            mtime: ms(meta.modified()),
            ctime: ms(meta.created()),
            readonly: meta.is_file() && meta.permissions().readonly(),
        })
    })
    .await
}

#[tauri::command]
pub async fn fs_readdir(path: PathBuf) -> Res<Vec<(String, u8)>> {
    blocking(move || {
        Ok(fs::read_dir(&path)
            .map_err(fail)?
            .flatten()
            .map(|e| {
                let link = e.file_type().is_ok_and(|t| t.is_symlink());
                (e.file_name().to_string_lossy().into_owned(), kind(link, fs::metadata(e.path()).ok().as_ref()))
            })
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn fs_read(path: PathBuf) -> Res<Response> {
    blocking(move || fs::read(&path).map(Response::new).map_err(fail)).await
}

/// 내용은 바이트 그대로, 경로는 헤더(URL 인코딩)로 받아요. 이미지 같은 파일도 깨지지 않아요.
#[tauri::command]
pub async fn fs_write(request: Request<'_>) -> Res<()> {
    let InvokeBody::Raw(data) = request.body() else { return Err("Unknown:잘못된 요청입니다.".into()) };
    let data = data.clone();
    let path = request.headers().get("path").and_then(|v| v.to_str().ok()).ok_or("Unknown:경로가 지정되지 않았습니다.")?;
    let path = PathBuf::from(percent_encoding::percent_decode_str(path).decode_utf8_lossy().into_owned());
    blocking(move || files::write(&path, &data).map_err(fail)).await
}

/// 휴지통으로 보내서 실수로 지워도 되살릴 수 있어요.
#[tauri::command]
pub async fn fs_delete(path: PathBuf, trash: bool) -> Res<()> {
    blocking(move || {
        if trash {
            return trash::delete(&path).map_err(|e| format!("Unknown:{e}"));
        }
        let meta = fs::symlink_metadata(&path).map_err(fail)?;
        if meta.is_dir() { fs::remove_dir_all(&path) } else { fs::remove_file(&path) }.map_err(fail)
    })
    .await
}

#[tauri::command]
pub async fn fs_mkdir(path: PathBuf) -> Res<()> {
    blocking(move || fs::create_dir_all(&path).map_err(fail)).await
}

#[tauri::command]
pub async fn fs_rename(from: PathBuf, to: PathBuf, overwrite: bool) -> Res<()> {
    blocking(move || {
        // Windows에서 대소문자만 바꾸는 경우는 같은 파일이라 허용해요.
        let same = from.to_string_lossy().to_lowercase() == to.to_string_lossy().to_lowercase();
        if !overwrite && !same && to.exists() {
            return Err("FileExists:같은 이름의 항목이 이미 존재합니다.".into());
        }
        fs::rename(&from, &to).map_err(fail)
    })
    .await
}

#[derive(Serialize, Clone)]
pub struct Change {
    /// VS Code의 FileChangeType 값이에요: 0 바뀜, 1 생김, 2 지워짐
    kind: u8,
    path: PathBuf,
}

/// 폴더 안에서 바뀐 파일을 계속 알려줘요. 빌드 결과물과 .git은 빼요.
#[tauri::command]
pub async fn fs_watch(state: State<'_, Watching>, root: PathBuf, changes: Channel<Vec<Change>>) -> Res<()> {
    let base = root.clone();
    let watcher = blocking(move || {
        let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
            let Ok(event) = event else { return };
            if matches!(event.kind, EventKind::Access(_)) {
                return;
            }
            let list: Vec<Change> = event
                .paths
                .iter()
                .filter(|p| p.strip_prefix(&base).is_ok_and(|r| !ignored(r)))
                .map(|p| {
                    let kind = match event.kind {
                        _ if !p.exists() => 2,
                        EventKind::Create(_) | EventKind::Modify(ModifyKind::Name(_)) => 1,
                        _ => 0,
                    };
                    Change { kind, path: p.clone() }
                })
                .collect();
            if !list.is_empty() {
                let _ = changes.send(list);
            }
        })
        .map_err(|e| e.to_string())?;
        watcher.watch(&root, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
        Ok(watcher)
    })
    .await?;
    *state.0.lock().unwrap() = Some(watcher);
    Ok(())
}

fn ignored(relative: &Path) -> bool {
    relative.components().any(|c| files::SKIP_DIRS.iter().any(|s| c.as_os_str() == *s))
        || relative.to_string_lossy().ends_with(files::TMP_SUFFIX)
}

#[tauri::command]
pub async fn find_files(root: PathBuf) -> Res<Vec<PathBuf>> {
    blocking(move || Ok(files::all_files(&root))).await
}

#[tauri::command]
pub async fn search_text(root: PathBuf, query: files::Query) -> Res<Vec<files::Match>> {
    blocking(move || files::search(&root, &query)).await
}
