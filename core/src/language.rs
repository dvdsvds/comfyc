//! 자동완성과 실시간 오류 표시예요. LLVM의 clangd에게 파일마다 컴파일 방법을 알려줘요.
use crate::build::{self, compile_flags, Options, Project};
use crate::toolchain::{self, Toolchain};
use crate::{files, hidden_command};
use serde::Serialize;
use std::ffi::OsString;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;

#[derive(Serialize, Debug, Clone)]
pub struct Command {
    pub file: PathBuf,
    pub cwd: PathBuf,
    pub args: Vec<String>,
}

fn find(data_dir: &Path, name: &str, variable: &str) -> Option<PathBuf> {
    std::env::var_os(variable).map(PathBuf::from).or_else(|| toolchain::tool(data_dir, name))
}

/// clangd와 실행 옵션이에요. 분석 결과는 프로젝트가 아니라 사용자 캐시 폴더에 저장돼요.
pub fn server(data_dir: &Path, tc: &Toolchain) -> Result<(PathBuf, Vec<OsString>), String> {
    let program = find(data_dir, "clangd", "COMFYC_CLANGD").ok_or("코드 자동 완성 도구(clangd)를 찾을 수 없습니다.")?;
    // 컴파일 방법은 commands()로 직접 알려주니 빈 폴더를 줘서 프로젝트 안에 .cache를 만들지 않게 해요.
    let empty = data_dir.join("clangd");
    std::fs::create_dir_all(&empty).map_err(|e| e.to_string())?;
    let driver = tc.cxx.to_string_lossy().replace('\\', "/");
    let args = vec![
        format!("--query-driver={driver}").into(),
        [OsString::from("--compile-commands-dir="), empty.into()].into_iter().collect(),
        "--background-index".into(),
        "--completion-style=bundled".into(), // 이름이 같은 함수들은 한 줄로 묶어요.
        "--function-arg-placeholders=0".into(),
        "--log=error".into(),
    ];
    Ok((program, args))
}

fn is_header(path: &Path) -> bool {
    !build::is_source(path)
}

/// active를 분석하는 데 필요한 파일들의 컴파일 방법이에요. F5로 빌드할 때와 같은 옵션을 써요.
pub fn commands(data_dir: &Path, root: &Path, active: &Path, tc: &Toolchain, options: &Options) -> Result<Vec<Command>, String> {
    let support = data_dir.join("support");
    build::write_support(&support)?;
    if let Some(project) = build::stoke_project(root, active) {
        if let Some(mut list) = newest_database(&project).and_then(|path| from_database(&path, active)) {
            list.iter_mut().for_each(|c| use_our_compiler(c, tc, &support));
            return Ok(list);
        }
    }
    let project = Project::scan(root)?;
    let plan = build::plan_in(&project, root, active).unwrap_or_else(|_| project.plan(root, active));
    let mut units = plan.sources;
    if !units.iter().any(|u| u == active) {
        units.push(active.into());
    }
    let only_c = units.iter().filter(|u| !is_header(u)).all(|u| build::is_c(u)) && units.iter().any(|u| build::is_c(u));
    Ok(units
        .into_iter()
        .map(|file| {
            let mut args = vec![tc.cxx.to_string_lossy().into_owned()];
            args.extend(tc.prefix_args.iter().cloned());
            if is_header(&file) {
                let (kind, standard) = if only_c { ("c-header", &options.c_standard) } else { ("c++-header", &options.cpp_standard) };
                args.extend(["-x".into(), kind.into(), format!("-std={standard}")]);
            }
            args.extend(compile_flags(&file, &plan.include_dirs, &support, options).iter().map(|a| a.to_string_lossy().into_owned()));
            args.push(file.to_string_lossy().into_owned());
            Command { file, cwd: root.into(), args }
        })
        .collect())
}

/// stoke는 빌드가 성공해야 compile_commands.json을 프로젝트 폴더로 복사해요.
/// 오류가 있어도 자동완성은 되도록 빌드 폴더에 있는 원본까지 보고 가장 새것을 골라요.
fn newest_database(project: &Path) -> Option<PathBuf> {
    let builds = project.join(".stoke").join("build");
    [project.to_path_buf(), builds.join("debug"), builds.join("release")]
        .into_iter()
        .map(|dir| dir.join("compile_commands.json"))
        .filter_map(|path| Some((std::fs::metadata(&path).ok()?.modified().ok()?, path)))
        .max_by_key(|(time, _)| *time)
        .map(|(_, path)| path)
}

/// gcc 등 다른 컴파일러로 빌드한 프로젝트는 clangd가 그 컴파일러의 기본 헤더를 몰라요.
/// 폴더를 열기만 했는데 그 안의 프로그램이 실행되면 위험해서, 물어보는 대신 우리 컴파일러의 헤더로 분석해요.
fn use_our_compiler(command: &mut Command, tc: &Toolchain, support: &Path) {
    let Some(first) = command.args.first() else { return };
    let theirs: PathBuf = Path::new(first).components().collect();
    let Some(bin) = theirs.parent().filter(|bin| Some(*bin) != tc.cxx.parent()) else { return };
    let mut start = vec![tc.cxx.to_string_lossy().into_owned()];
    start.extend(tc.prefix_args.iter().cloned());
    if build::is_c(&command.file) {
        start.extend(["-x".into(), "c".into()]);
    }
    // 그 컴파일러 폴더에 따로 설치한 라이브러리(MSYS2 등)는 마지막에 찾아봐요.
    let installed = bin.parent().map(|d| d.join("include")).filter(|d| d.is_dir() && d != Path::new("/usr/include"));
    for dir in installed.iter().map(PathBuf::as_path).chain([support]) {
        start.extend(["-idirafter".into(), dir.to_string_lossy().into_owned()]);
    }
    command.args.splice(0..1, start);
}

/// CMake가 만든 compile_commands.json을 읽어요. 헤더는 목록에 없어서 소스 하나의 옵션을 빌려 써요.
fn from_database(path: &Path, active: &Path) -> Option<Vec<Command>> {
    let entries: Vec<serde_json::Value> = serde_json::from_str(&files::read(path).ok()?.text).ok()?;
    let normal = |p: &str| -> PathBuf { Path::new(p).components().collect() };
    let mut list: Vec<Command> = entries
        .iter()
        .filter_map(|e| {
            let cwd = normal(e["directory"].as_str()?);
            let args = match e["arguments"].as_array() {
                Some(a) => a.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
                None => split_command(e["command"].as_str()?, cfg!(windows)),
            };
            Some(Command { file: cwd.join(normal(e["file"].as_str()?)), cwd, args })
        })
        .collect();
    if !list.iter().any(|c| c.file == active) {
        let near = list.iter().max_by_key(|c| {
            c.file.components().zip(active.components()).take_while(|(a, b)| a == b).count()
        })?;
        let mut copy = near.clone();
        copy.args.retain(|a| normal(a) != near.file);
        if is_header(active) {
            copy.args.splice(1..1, ["-x".to_string(), if build::is_c(&near.file) { "c-header" } else { "c++-header" }.into()]);
        }
        copy.args.push(active.to_string_lossy().into_owned());
        copy.file = active.into();
        list.push(copy);
    }
    Some(list)
}

/// 명령 한 줄을 인자로 나눠요. Windows에서는 \ 가 경로 구분자라서 따옴표 앞에서만 특별해요.
pub(crate) fn split_command(line: &str, windows: bool) -> Vec<String> {
    let (mut args, mut current, mut open, mut started) = (vec![], String::new(), false, false);
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' if chars.peek().is_some_and(|n| !windows || *n == '"') => {
                current.extend(chars.next());
                started = true;
            }
            '"' => {
                open = !open;
                started = true;
            }
            c if c.is_whitespace() && !open => {
                if std::mem::take(&mut started) {
                    args.push(std::mem::take(&mut current));
                }
            }
            c => {
                current.push(c);
                started = true;
            }
        }
    }
    if started {
        args.push(current);
    }
    args
}

/// 코드를 정리해요. .clang-format 파일이 있으면 그 규칙을, 없으면 4칸 들여쓰기를 써요.
/// lines는 정리할 줄 범위(1부터, 끝 포함)예요.
pub fn format(data_dir: &Path, file: &Path, text: &str, lines: Option<(u32, u32)>) -> Result<String, String> {
    let program = find(data_dir, "clang-format", "COMFYC_CLANG_FORMAT").ok_or("코드 서식 도구(clang-format)를 찾을 수 없습니다.")?;
    let has_style = file.ancestors().skip(1).any(|d| d.join(".clang-format").is_file() || d.join("_clang-format").is_file());
    let style = if has_style { "file" } else { "{BasedOnStyle: LLVM, IndentWidth: 4, AccessModifierOffset: -4}" };
    let mut cmd = hidden_command(program);
    cmd.arg(format!("--style={style}")).arg(format!("--assume-filename={}", file.display()));
    if let Some((first, last)) = lines {
        cmd.arg(format!("--lines={first}:{last}"));
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("코드 서식을 적용하지 못했습니다. ({e})"))?;
    child.stdin.take().unwrap().write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!("코드 서식을 적용하지 못했습니다. {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    String::from_utf8(out.stdout).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_commands() {
        assert_eq!(
            split_command(r#"C:\a\clang++.exe  -DX=\"y\" -I"C:\내 폴더\inc" -c C:\b.cpp"#, true),
            [r"C:\a\clang++.exe", r#"-DX="y""#, r"-IC:\내 폴더\inc", "-c", r"C:\b.cpp"]
        );
        assert_eq!(split_command(r#"/usr/bin/c++ /a\ b/c.cpp "" "#, false), ["/usr/bin/c++", "/a b/c.cpp", ""]);
    }
}
