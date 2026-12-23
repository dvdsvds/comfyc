use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

const MAX_DEPTH: usize = 8;
const MAX_ENTRIES: usize = 5000;
const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub path: PathBuf,
    pub name: String,
    pub depth: usize,
    pub is_dir: bool,
}

#[derive(Serialize, Debug)]
pub struct TextFile {
    pub text: String,
    /// 예전 한글 인코딩(CP949)이라 UTF-8로 바꿔서 읽었으면 true
    pub converted: bool,
}

/// 폴더를 트리 순서(폴더 먼저, 이름순)로 훑어요. 숨김 폴더와 링크는 건너뛰어요.
pub fn list(root: &Path) -> Result<Vec<Entry>, String> {
    let mut out = Vec::new();
    walk(root, 0, &mut out).map_err(|e| format!("폴더를 읽을 수 없습니다: {} ({e})", root.display()))?;
    Ok(out)
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<Entry>) -> std::io::Result<()> {
    let mut items: Vec<(bool, String, PathBuf)> = fs::read_dir(dir)?
        .flatten()
        .filter_map(|e| {
            let kind = e.file_type().ok()?;
            let name = e.file_name().to_string_lossy().into_owned();
            let skip = name.starts_with('.') || name == "node_modules" || kind.is_symlink();
            (!skip).then(|| (kind.is_dir(), name, e.path()))
        })
        .collect();
    items.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase())));
    for (is_dir, name, path) in items {
        if out.len() >= MAX_ENTRIES {
            break;
        }
        out.push(Entry { path: path.clone(), name, depth, is_dir });
        if is_dir && depth < MAX_DEPTH {
            // 권한이 없는 하위 폴더 하나 때문에 전체가 실패하지 않게 해요.
            let _ = walk(&path, depth + 1, out);
        }
    }
    Ok(())
}

pub fn read(path: &Path) -> Result<TextFile, String> {
    let fail = |e: std::io::Error| format!("파일을 열 수 없습니다: {} ({e})", path.display());
    if fs::metadata(path).map_err(fail)?.len() > MAX_FILE_BYTES {
        return Err(format!("파일 크기가 5MB를 초과합니다: {}", path.display()));
    }
    let bytes = fs::read(path).map_err(fail)?;
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
    if bytes.contains(&0) {
        return Err(format!("텍스트 파일이 아닙니다: {}", path.display()));
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return Ok(TextFile { text: text.into(), converted: false });
    }
    let (text, _, had_errors) = encoding_rs::EUC_KR.decode(bytes);
    if had_errors {
        return Err(format!("문자 인코딩을 확인할 수 없습니다: {}", path.display()));
    }
    Ok(TextFile { text: text.into_owned(), converted: true })
}

pub const TMP_SUFFIX: &str = ".comfyc-tmp";
/// 검색과 감시에서 빼는 폴더예요.
pub const SKIP_DIRS: [&str; 4] = [".git", "node_modules", ".build", ".stoke"];

/// 임시 파일에 먼저 쓰고 바꿔치기해서, 저장 중에 꺼져도 원본이 남아요.
pub fn write(path: &Path, data: &[u8]) -> std::io::Result<()> {
    // 링크는 링크가 가리키는 실제 파일에 저장해요.
    let real = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut name = std::ffi::OsString::from(".");
    name.push(real.file_name().unwrap_or_default());
    name.push(TMP_SUFFIX);
    let tmp = real.with_file_name(name);
    let result = fs::write(&tmp, data)
        .and_then(|_| match fs::metadata(&real) {
            Ok(old) => fs::set_permissions(&tmp, old.permissions()),
            Err(_) => Ok(()),
        })
        .and_then(|_| fs::rename(&tmp, &real));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// 검색 대상 파일 전부예요. 폴더가 아주 크면 5만 개에서 멈춰요.
pub fn all_files(root: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut dirs = vec![root.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        let mut items: Vec<_> = fs::read_dir(&dir).into_iter().flatten().flatten().collect();
        items.sort_by_key(|e| e.file_name());
        for e in items {
            let Ok(kind) = e.file_type() else { continue };
            if kind.is_dir() && !SKIP_DIRS.iter().any(|s| e.file_name() == *s) {
                dirs.push(e.path());
            } else if kind.is_file() {
                out.push(e.path());
            }
        }
        if out.len() > 50_000 {
            break;
        }
    }
    out
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Query {
    pub pattern: String,
    pub is_reg_exp: bool,
    pub is_case_sensitive: bool,
    pub is_word_match: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Match {
    pub path: PathBuf,
    /// 0부터 세요. 칸 번호는 화면(JavaScript)과 맞추려고 UTF-16 기준이에요.
    pub line: usize,
    pub start: usize,
    pub end: usize,
    pub text: String,
}

pub fn search(root: &Path, query: &Query) -> Result<Vec<Match>, String> {
    const MAX: usize = 20_000;
    if query.pattern.is_empty() {
        return Ok(vec![]);
    }
    let mut pattern = if query.is_reg_exp { query.pattern.clone() } else { regex::escape(&query.pattern) };
    if query.is_word_match {
        pattern = format!(r"\b(?:{pattern})\b");
    }
    let re = regex::RegexBuilder::new(&pattern)
        .case_insensitive(!query.is_case_sensitive)
        .build()
        .map_err(|e| format!("정규식이 올바르지 않습니다: {e}"))?;
    let mut out = Vec::new();
    for path in all_files(root) {
        let Ok(file) = read(&path) else { continue };
        for (line, text) in file.text.lines().enumerate() {
            for m in re.find_iter(text).filter(|m| !m.is_empty()) {
                let start = text[..m.start()].encode_utf16().count();
                let end = start + m.as_str().encode_utf16().count();
                out.push(Match { path: path.clone(), line, start, end, text: text.into() });
                if out.len() >= MAX {
                    return Ok(out);
                }
            }
        }
    }
    Ok(out)
}

const HELLO: &str = r#"#include <iostream>
#include <string>
using namespace std;

int main() {
    string name;
    cout << "이름을 입력하세요: ";
    getline(cin, name);
    cout << "안녕하세요, " << name << "님!" << endl;
    return 0;
}
"#;

/// 처음 켰을 때 바로 F5를 누를 수 있도록 예제 폴더를 준비해요.
pub fn default_workspace(documents: &Path) -> Result<PathBuf, String> {
    // 이름을 바꾸기 전에 쓰던 폴더가 있으면 그대로 열어요.
    let old = documents.join("CppProjects");
    let root = if old.is_dir() { old } else { documents.join("ComfyC") };
    if !root.exists() {
        fs::create_dir_all(&root).map_err(|e| format!("기본 폴더를 생성하지 못했습니다. ({e})"))?;
        write(&root.join("main.cpp"), HELLO.as_bytes()).map_err(|e| format!("예제 파일을 생성하지 못했습니다. ({e})"))?;
    }
    Ok(root)
}
