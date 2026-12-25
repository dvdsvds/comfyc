//! 실제 컴파일러로 "작성 → 빌드 → 실행"을 확인해요.
use ide_core::{build, files, run, toolchain};
use std::path::PathBuf;
use std::sync::mpsc;
use std::time::Duration;

fn project(list: &[(&str, &str)]) -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    // 한글과 공백이 있는 경로에서도 되어야 해요.
    let root = dir.path().join(std::env::var("COMFYC_TEST_DIR").unwrap_or("내 프로젝트".into()));
    std::fs::create_dir(&root).unwrap();
    for (name, text) in list {
        let mut p = root.clone();
        p.extend(name.split('/'));
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }
    (dir, root)
}

/// 컴파일러가 있는 폴더예요. 없으면 시스템 컴파일러를 써요.
fn data() -> PathBuf {
    std::env::var_os("COMFYC_TEST_DATA").unwrap_or("/nonexistent".into()).into()
}

/// 앱이 처음 켜질 때처럼 실제로 내려받아요: COMFYC_TEST_DATA=<폴더> cargo test -- --ignored downloads
#[test]
#[ignore]
#[cfg(windows)]
fn downloads_real_tools() {
    for item in [&toolchain::COMPILER, &toolchain::GIT] {
        toolchain::install(&data(), item, |_| {}).unwrap();
    }
    assert!(toolchain::find(&data()).is_some() && toolchain::git_ready(&data()));
}

fn tc() -> toolchain::Toolchain {
    toolchain::find(&data()).expect("컴파일러가 필요해요")
}

fn execute(b: &build::BuildResult, input: &str) -> (String, u32) {
    execute_in(&b.launch, &[], input)
}

fn execute_in(launch: &run::Launch, env: &[(String, std::ffi::OsString)], input: &str) -> (String, u32) {
    let (tx, rx) = mpsc::channel();
    let s = run::start(launch, env, 100, 30, move |e| {
        let _ = tx.send(e);
    })
    .unwrap();
    // Windows 터미널은 시작할 때 커서 위치를 물어봐요. 실제 앱에서는 xterm.js가 답해요.
    if cfg!(windows) {
        s.write(b"\x1b[1;1R");
    }
    s.write(input.as_bytes());
    let mut out = Vec::new();
    loop {
        match rx.recv_timeout(Duration::from_secs(60)).expect("프로그램이 끝나지 않았어요") {
            run::Event::Output(d) => {
                s.ack(d.len());
                out.extend(d)
            }
            run::Event::Exit(code) => return (String::from_utf8_lossy(&out).into_owned(), code),
        }
    }
}

const ENTER: &str = if cfg!(windows) { "\r" } else { "\n" };

#[test]
fn hello_with_korean_input_and_exit_code() {
    let (_d, root) = project(&[(
        "main.cpp",
        "#include <bits/stdc++.h>\nusing namespace std;\nint main(){ int a,b; cin>>a>>b; cout<<\"합계: \"<<a+b<<endl; return 7; }",
    )]);
    let b = build::build(&root, &root.join("main.cpp"), &tc(), &Default::default()).unwrap();
    assert!(b.ok, "{}", b.output);
    let (out, code) = execute(&b, &format!("3 4{ENTER}"));
    assert!(out.contains("합계: 7"), "{out:?}");
    assert_eq!(code, 7);
}

#[test]
fn git_sees_sources_but_not_build_results() {
    let (_d, root) = project(&[("한글.cpp", "int main(){}")]);
    let git = |args: &[&str]| ide_core::git::run(&root, &args.iter().map(|a| a.to_string()).collect::<Vec<_>>(), None, &[]);
    assert!(git(&["status"]).is_err());
    git(&["init", "-q", "-b", "main"]).unwrap();
    assert!(build::build(&root, &root.join("한글.cpp"), &tc(), &Default::default()).unwrap().ok);
    assert_eq!(git(&["status", "--porcelain=v1", "-z", "--untracked-files=all"]).unwrap(), "?? 한글.cpp\0");
}

#[test]
fn projects_built_with_another_compiler_are_understood() {
    let (_d, root) = project(&[
        ("CMakeLists.txt", "project(demo)\n"),
        ("main.cpp", ""),
        ("util.c", ""),
        ("gcc/include/gtk.h", ""),
    ]);
    let gcc = root.join("gcc").join("bin").join("g++");
    let entry = |f: &str| serde_json::json!({ "directory": root, "file": root.join(f), "arguments": [gcc, "-Ideps", "-c", root.join(f)] });
    // 빌드가 실패하면 stoke가 프로젝트 폴더로 복사하지 않아서 빌드 폴더에만 있어요.
    let build = root.join(".stoke").join("build").join("debug");
    std::fs::create_dir_all(&build).unwrap();
    std::fs::write(build.join("compile_commands.json"), serde_json::json!([entry("main.cpp"), entry("util.c")]).to_string()).unwrap();
    let data = tempfile::tempdir().unwrap();
    let list = ide_core::language::commands(data.path(), &root, &root.join("main.cpp"), &tc(), &Default::default()).unwrap();
    let args = |i: usize| list[i].args.join(" ");
    assert!(args(0).starts_with(&*tc().cxx.to_string_lossy()), "{}", args(0));
    assert!(args(0).contains("-Ideps"));
    assert!(list[0].args.contains(&root.join("gcc").join("include").display().to_string()), "{}", args(0));
    assert!(!args(0).contains("-x c") && args(1).contains("-x c "), "{}", args(1));
}

/// 실제 Windows gcc로 만든 프로젝트에 잘못된 오류가 안 나오는지 봐요.
#[test]
#[ignore = "clangd가 필요해요"]
fn real_gcc_project_has_no_false_errors() {
    use ide_core::language;
    let Some(gcc) = [r"C:\msys64\ucrt64\bin\g++.exe", r"C:\mingw64\bin\g++.exe", "/usr/bin/g++"].iter().map(PathBuf::from).find(|p| p.exists()) else {
        return println!("gcc가 없어서 건너뛰어요");
    };
    let source = "#include <iostream>\n#include <string>\n#include <vector>\n#include <thread>\n#include <filesystem>\n#include <cmath>\n#ifdef _WIN32\n#include <windows.h>\n#endif\nint main() {\n  std::vector<std::string> v{\"a\"};\n  std::cout << v[0] << std::sqrt(2.0);\n}\n";
    let (_d, root) = project(&[("CMakeLists.txt", "project(demo)\n"), ("src/main.cpp", source)]);
    let main = root.join("src").join("main.cpp");
    let entry = serde_json::json!([{ "directory": root, "file": main, "arguments": [gcc, "-g", "-std=gnu++20", "-o", "main.obj", "-c", main] }]);
    std::fs::write(root.join("compile_commands.json"), entry.to_string()).unwrap();

    let list = language::commands(&data(), &root, &main, &tc(), &Default::default()).unwrap();
    println!("{:?}", list[0].args);
    let ours = tempfile::tempdir().unwrap();
    let entry = serde_json::json!([{ "directory": list[0].cwd, "file": list[0].file, "arguments": list[0].args }]);
    std::fs::write(ours.path().join("compile_commands.json"), entry.to_string()).unwrap();
    let (clangd, _) = language::server(&data(), &tc()).unwrap();
    let out = std::process::Command::new(clangd)
        .arg(format!("--check={}", main.display()))
        .arg(format!("--compile-commands-dir={}", ours.path().display()))
        .arg(format!("--query-driver={}", tc().cxx.to_string_lossy().replace('\\', "/")))
        .args(["--log=error", "--check-lines=1-1"])
        .output()
        .unwrap();
    let log = String::from_utf8_lossy(&out.stderr);
    assert!(!log.contains("not_found") && !log.contains("[undeclared") && !log.contains("[no_member"), "{log}");
}

#[test]
fn build_options_are_applied() {
    let (_d, root) = project(&[("a.cpp", "#include <iostream>\nint main() { int unused; std::cout << __cplusplus << ' ' << NAME; }\n")]);
    let run = |options: build::Options| build::build(&root, &root.join("a.cpp"), &tc(), &options).unwrap();
    let options = build::Options { cpp_standard: "c++17".into(), warnings: "none".into(), optimization: "O2".into(), compiler_options: "-DNAME=7".into(), ..Default::default() };
    let b = run(options.clone());
    assert!(b.ok && b.diagnostics.is_empty(), "{}", b.output);
    let out = std::process::Command::new(&b.launch.program).output().unwrap();
    assert_eq!(String::from_utf8_lossy(&out.stdout), "201703 7");
    assert!(run(build::Options { warnings: "basic".into(), ..options.clone() }).output.contains("unused"));
    assert!(!run(build::Options { linker_options: "-lno_such_library".into(), ..options }).ok);
}

#[test]
fn c_files_are_built_as_c() {
    // class와 new는 C++에서만 예약어라서, C로 컴파일해야만 통과해요.
    let (_d, root) = project(&[
        ("main.c", "#include <stdio.h>\n#include \"calc.h\"\nint main(void){ int class, new; scanf(\"%d %d\", &class, &new); printf(\"합계: %d\\n\", add(class, new)); return 3; }"),
        ("calc.h", "int add(int a, int b);"),
        ("calc.c", "#include \"calc.h\"\nint add(int a, int b){ return a + b; }"),
    ]);
    let b = build::build(&root, &root.join("main.c"), &tc(), &Default::default()).unwrap();
    assert!(b.ok, "{}", b.output);
    assert_eq!(b.sources.len(), 2);
    let (out, code) = execute(&b, &format!("3 4{ENTER}"));
    assert!(out.contains("합계: 7"), "{out:?}");
    assert_eq!(code, 3);

    let (_d, root) = project(&[("a.c", "int main(void){\n  printf(\"hi\");\n}\n")]);
    let b = build::build(&root, &root.join("a.c"), &tc(), &Default::default()).unwrap();
    assert!(b.diagnostics.iter().any(|d| d.line == 2 && d.hint.as_ref().is_some_and(|h| h.contains("stdio.h"))), "{:?}", b.diagnostics);
}

#[test]
fn finds_sources_through_headers_and_skips_other_mains() {
    let (_d, root) = project(&[
        ("src/main.cpp", "#include \"calc.h\"\nint main(){ return add(2,3); }"),
        ("src/other.cpp", "int main(){ this is broken }"),
        ("include/calc.h", "#pragma once\nint add(int,int);"),
        ("lib/calc.cpp", "#include \"calc.h\"\nint add(int a,int b){ return a+b; }"),
        ("lib/unrelated.cpp", "broken code"),
    ]);
    // 헤더의 짝인 calc.cpp를 보고 있어도 빌드돼야 해요.
    for active in ["src/main.cpp", "lib/calc.cpp"] {
        let mut p = root.clone();
        p.extend(active.split('/'));
        let b = build::build(&root, &p, &tc(), &Default::default()).unwrap();
        assert!(b.ok, "{}", b.output);
        assert_eq!(b.sources.len(), 2);
        assert_eq!(execute(&b, "").1, 5);
    }
}

#[test]
fn compile_error_points_to_exact_line() {
    let (_d, root) = project(&[("a.cpp", "int main(){\n  int x = 1\n  return x;\n}\n")]);
    let b = build::build(&root, &root.join("a.cpp"), &tc(), &Default::default()).unwrap();
    assert!(!b.ok);
    let d = &b.diagnostics[0];
    assert_eq!(d.file, root.join("a.cpp"));
    assert!(d.line == 2 || d.line == 3, "{d:?}");
    assert!(d.hint.is_some(), "{d:?}");
}

#[test]
fn link_error_is_reported() {
    let (_d, root) = project(&[("a.cpp", "int f(int);\nint main(){ return f(1); }\n")]);
    let b = build::build(&root, &root.join("a.cpp"), &tc(), &Default::default()).unwrap();
    assert!(!b.ok);
    assert!(b.diagnostics[0].hint.as_ref().unwrap().contains("f(int)"), "{:?}\n{}", b.diagnostics, b.output);
}

#[test]
fn asks_which_main_when_ambiguous() {
    let (_d, root) = project(&[("a/a.cpp", "int main(){}"), ("b/b.cpp", "int main(){}"), ("c/c.cpp", "int f(){return 1;}")]);
    let err = build::plan(&root, &root.join("c").join("c.cpp")).unwrap_err();
    assert!(err.contains("여러 개"));
}

#[test]
fn infinite_output_can_be_stopped() {
    let (_d, root) = project(&[("a.cpp", "#include <cstdio>\nint main(){ for(;;) puts(\"spam\"); }")]);
    let b = build::build(&root, &root.join("a.cpp"), &tc(), &Default::default()).unwrap();
    assert!(b.ok, "{}", b.output);
    let (tx, rx) = mpsc::channel();
    // ack를 보내지 않으면 출력이 한도에서 멈춰야 해요.
    let s = run::start(&b.launch, &[], 80, 24, move |e| {
        let _ = tx.send(e);
    })
    .unwrap();
    if cfg!(windows) {
        s.write(b"\x1b[1;1R");
    }
    std::thread::sleep(Duration::from_secs(1));
    let started = std::time::Instant::now();
    s.stop();
    assert!(started.elapsed() < Duration::from_secs(4));
    let mut total = 0;
    let mut exited = false;
    for e in rx.try_iter() {
        match e {
            run::Event::Output(d) => total += d.len(),
            run::Event::Exit(_) => exited = true,
        }
    }
    assert!(exited);
    assert!(total > 0 && total < 1024 * 1024, "{total}");
}

#[test]
fn files_roundtrip_and_cp949() {
    let (_d, root) = project(&[]);
    let p = root.join("문제1.cpp");
    files::write(&p, "// 안녕".as_bytes()).unwrap();
    files::write(&p, "// 다시".as_bytes()).unwrap();
    assert_eq!(files::read(&p).unwrap().text, "// 다시");
    std::fs::write(&p, b"// \xb0\xa1").unwrap();
    let f = files::read(&p).unwrap();
    assert!(f.converted && f.text == "// 가");
    assert_eq!(files::all_files(&root), [p], "임시 파일이 남으면 안 돼요");
}

#[cfg(unix)]
#[test]
fn installs_toolchain_from_archive() {
    let dir = tempfile::tempdir().unwrap();
    let pkg = dir.path().join("llvm-mingw-x/bin");
    std::fs::create_dir_all(&pkg).unwrap();
    std::fs::write(pkg.join("clang++"), "x").unwrap();
    let archive = dir.path().join("a.tar.gz");
    let st = std::process::Command::new("tar").arg("-czf").arg(&archive).arg("-C").arg(dir.path()).arg("llvm-mingw-x").status();
    assert!(st.unwrap().success());
    let data = dir.path().join("data");
    let url: &'static str = format!("file://{}", archive.display()).leak();
    toolchain::install(&data, &toolchain::Download { url, ..toolchain::COMPILER }, |_| {}).unwrap();
    assert!(data.join("toolchain/bin/clang++").is_file());
    assert!(!data.join("toolchain.download").exists() && !data.join("toolchain.staging").exists());
    assert!(toolchain::install(&data, &toolchain::Download { url: "file:///nope", ..toolchain::COMPILER }, |_| {}).is_err());
    assert!(data.join("toolchain/bin/clang++").is_file(), "실패해도 기존 컴파일러는 남아야 해요");
}

#[test]
fn searches_all_files() {
    let (_d, root) = project(&[("a.cpp", "int x;\n/* 한글 */ Foo food;"), ("sub/b.h", "foo("), (".build/c.cpp", "foo")]);
    let find = |query: files::Query| {
        let found = files::search(&root, &query).unwrap();
        let mut at: Vec<_> =
            found.iter().map(|m| (m.path.file_name().unwrap().to_str().unwrap().to_string(), m.line, m.start, m.end)).collect();
        at.sort();
        at
    };
    let q = |pattern: &str| files::Query { pattern: pattern.into(), ..Default::default() };
    let at = |f: &str, l, s, e| (f.to_string(), l, s, e);
    assert_eq!(find(q("foo")), [at("a.cpp", 1, 9, 12), at("a.cpp", 1, 13, 16), at("b.h", 0, 0, 3)]);
    assert_eq!(find(q("foo(")), [at("b.h", 0, 0, 4)]);
    assert_eq!(find(files::Query { is_word_match: true, is_case_sensitive: true, ..q("Foo") }), [at("a.cpp", 1, 9, 12)]);
    assert_eq!(find(files::Query { is_reg_exp: true, ..q("fo+d") }), [at("a.cpp", 1, 13, 17)]);
    assert!(files::search(&root, &files::Query { is_reg_exp: true, ..q("(") }).is_err());
}

#[test]
fn picks_the_nearest_cmake_project() {
    let (_d, root) = project(&[
        ("CMakeLists.txt", "project(gui-test LANGUAGES CXX)"),
        ("src/main.cpp", ""),
        ("src/CMakeLists.txt", "# project(no)\nadd_library(x x.cpp)"),
        ("demo/CMakeLists.txt", "cmake_minimum_required(VERSION 3.20)\nproject(demo VERSION 0.1.0 LANGUAGES CXX)"),
        ("demo/src/main.cpp", ""),
    ]);
    let find = |parts: &[&str]| {
        let mut p = root.clone();
        p.extend(parts);
        build::stoke_project(&root, &p)
    };
    assert_eq!(find(&["demo", "src", "main.cpp"]), Some(root.join("demo")));
    assert_eq!(find(&["src", "main.cpp"]), Some(root.clone()));
}

// 아래 세 테스트는 stoke가 필요해요: cargo test -- --include-ignored
#[test]
#[ignore]
fn stoke_command_works_in_terminal() {
    let (_d, root) = project(&[]);
    let env = toolchain::env(&data());
    let input = format!("stoke --version{ENTER}stoke init demo{ENTER}exit{ENTER}");
    let (out, _) = execute_in(&run::shell(&root), &env, &input);
    assert!(out.contains("stoke 1."), "{out}");
    assert!(root.join("demo").join("CMakeLists.txt").is_file(), "{out}");
}

#[test]
#[ignore]
fn stoke_project_builds_with_f5() {
    let (_d, root) = project(&[]);
    let env = toolchain::env(&data());
    let (program, args) = if cfg!(windows) { ("cmd.exe", vec!["/D", "/C", "stoke init demo"]) } else { ("stoke", vec!["init", "demo"]) };
    let init = std::process::Command::new(program)
        .args(args)
        .current_dir(&root)
        .envs(env.iter().map(|(k, v)| (k, v)))
        .output()
        .unwrap();
    assert!(init.status.success(), "{init:?}");

    let mut main = root.clone();
    main.extend(["demo", "src", "main.cpp"]);
    let demo = build::stoke_project(&root, &main).unwrap();
    assert_eq!(demo, root.join("demo"));

    std::fs::write(&main, "#include <iostream>\nint main() { std::cout << \"안녕 stoke\" << std::endl; return 3; }\n").unwrap();
    let b = build::build_with_stoke(&demo, &env).unwrap();
    assert!(b.ok, "{}", b.output);
    let (out, code) = execute_in(&b.launch, &env, "");
    assert_eq!(code, 3, "{out}");
    if !cfg!(windows) {
        assert!(out.contains("안녕 stoke"), "{out}");
    }

    std::fs::write(&main, "int main() {\n  return x;\n}\n").unwrap();
    let b = build::build_with_stoke(&demo, &env).unwrap();
    assert!(!b.ok);
    let d = b.diagnostics.first().unwrap_or_else(|| panic!("{}", b.output));
    // Windows는 같은 폴더를 RUNNER~1 같은 짧은 이름으로도 적어서, 실제 파일로 비교해요.
    assert_eq!((d.file.canonicalize().unwrap(), d.line), (main.canonicalize().unwrap(), 2), "{}", b.output);
}

#[test]
#[ignore]
fn new_project_with_library_builds_and_runs() {
    use ide_core::project::{self, Library};
    let (_d, root) = project(&[]);
    let env = toolchain::env(&data());
    let location = root.join("새 위치");
    let fmt = Library { repo: "fmtlib/fmt".into(), tag: "12.1.0".into(), target: None };
    let steps = std::sync::Mutex::new(Vec::new());
    let demo = project::create(&location, "demo", "c++17", &[fmt.clone()], &env, &|m| steps.lock().unwrap().push(m)).unwrap();
    assert_eq!(demo.canonicalize().unwrap(), location.join("demo").canonicalize().unwrap());
    if cfg!(windows) {
        assert!(!demo.to_string_lossy().contains('~') && !demo.to_string_lossy().starts_with(r"\\?\"), "{}", demo.display());
    }
    assert!(steps.lock().unwrap().iter().any(|m| m.starts_with("fmtlib/fmt 다운로드 중")), "{:?}", steps.lock().unwrap());
    let cmake = std::fs::read_to_string(demo.join("CMakeLists.txt")).unwrap();
    assert!(cmake.contains("stoke_add_package(fmtlib/fmt 12.1.0)") && cmake.contains("CMAKE_CXX_STANDARD 17"), "{cmake}");

    let mut main = demo.clone();
    main.extend(["src", "main.cpp"]);
    std::fs::write(&main, "#include <fmt/core.h>\nint main() { fmt::print(\"fmt {}\\n\", 12); return 3; }\n").unwrap();
    let list = ide_core::language::commands(&data(), &demo, &main, &tc(), &Default::default()).unwrap();
    assert!(list[0].args.iter().any(|a| a.contains("fmtlib") && a.ends_with("include")), "{:?}", list[0].args);
    let b = build::build_with_stoke(&demo, &env).unwrap();
    assert!(b.ok, "{}", b.output);
    let (out, code) = execute_in(&b.launch, &env, "");
    assert_eq!(code, 3, "{out}");
    assert!(out.contains("fmt 12"), "{out}");

    let again = project::create(&location, "demo", "c++20", &[], &env, &|_| {}).unwrap_err();
    assert!(again.message.contains("이미 있습니다"), "{again:?}");
    assert!(project::create(&location, "데모", "c++20", &[], &env, &|_| {}).unwrap_err().message.contains("영문자로 시작"));

    assert!(project::tags("fmtlib/fmt", &env).unwrap().contains(&"12.1.0".to_string()));
    let missing = project::tags("dvdsvds/no-such-repo-for-comfyc", &env).unwrap_err();
    assert!(missing.contains("찾을 수 없습니다"), "{missing}");

    let wrong = Library { tag: "99.99".into(), ..fmt };
    let failed = project::create(&location, "broken", "c++20", &[wrong], &env, &|_| {}).unwrap_err();
    assert!(failed.message.contains("99.99 버전이 없습니다"), "{failed:?}");
    assert!(!location.join("broken").exists(), "실패하면 만든 폴더를 지워야 해요");
}

/// lldb-dap이 있어야 해요: COMFYC_LLDB_DAP=<경로> cargo test -- --ignored debugger
#[test]
#[ignore]
fn debugger_stops_at_breakpoint_and_reads_input() {
    use ide_core::debug;
    use serde_json::{json, Value};
    use std::sync::mpsc;
    use std::time::Duration;

    let source = "#include <iostream>\n#include <string>\nint main() {\n  std::string name;\n  std::getline(std::cin, name);\n  std::cout << name << std::endl;\n  return 0;\n}\n";
    let (_d, root) = project(&[("main.cpp", source)]);
    let main = root.join("main.cpp");
    let built = build::build(&root, &main, &toolchain::find(&data()).unwrap(), &Default::default()).unwrap();
    assert!(built.ok, "{}", built.output);

    let (tx, rx) = mpsc::channel();
    let dap = debug::find(&data()).expect("lldb-dap");
    let adapter = debug::Adapter::start("디버거", &dap, &[], &[], move |e| {
        let _ = tx.send(match e {
            debug::Event::Message(m) => serde_json::from_str::<Value>(&m).unwrap(),
            debug::Event::Closed(e) => json!({ "closed": e }),
        });
    })
    .unwrap();
    let mut seq = 0;
    let mut request = |command: &str, arguments: Value| {
        seq += 1;
        adapter.send(&json!({ "seq": seq, "type": "request", "command": command, "arguments": arguments }).to_string()).unwrap();
    };
    let next = |wanted: &str| loop {
        let m = rx.recv_timeout(Duration::from_secs(20)).unwrap_or_else(|_| panic!("{wanted}이(가) 오지 않았어요"));
        eprintln!("{}", m.to_string().chars().take(300).collect::<String>());
        assert!(m.get("closed").is_none(), "{m}");
        assert!(m["success"] != false, "{m}");
        if m["command"] == wanted || m["event"] == wanted {
            return m;
        }
    };

    request("initialize", json!({ "adapterID": "comfyc", "supportsRunInTerminalRequest": true, "linesStartAt1": true, "columnsStartAt1": true, "pathFormat": "path" }));
    next("initialize");
    request("launch", json!({ "program": built.launch.program, "cwd": root, "runInTerminal": true }));
    let run = next("runInTerminal");
    let args: Vec<String> = serde_json::from_value(run["arguments"]["args"].clone()).unwrap();
    let launch = debug::terminal_launch(&args, &root).unwrap();
    let (out_tx, out) = mpsc::channel();
    let terminal = run::start(&launch, &[], 80, 24, move |e| {
        let _ = out_tx.send(match e {
            run::Event::Output(data) => String::from_utf8_lossy(&data).into_owned(),
            run::Event::Exit(code) => format!("[exit {code}]"),
        });
    })
    .unwrap();
    if cfg!(windows) {
        terminal.write(b"\x1b[1;1R");
    }
    adapter.send(&json!({ "seq": 100, "type": "response", "request_seq": run["seq"], "command": "runInTerminal", "success": true, "body": {} }).to_string()).unwrap();
    next("initialized");
    request("setBreakpoints", json!({ "source": { "path": main }, "breakpoints": [{ "line": 6 }] }));
    next("setBreakpoints");
    request("configurationDone", json!({}));
    terminal.write(format!("홍길동{ENTER}").as_bytes());
    let stopped = next("stopped");
    request("stackTrace", json!({ "threadId": stopped["body"]["threadId"], "levels": 1 }));
    let frame = next("stackTrace")["body"]["stackFrames"][0].clone();
    assert_eq!(frame["line"], 6, "{frame}");
    request("scopes", json!({ "frameId": frame["id"] }));
    let locals = next("scopes")["body"]["scopes"][0]["variablesReference"].clone();
    request("variables", json!({ "variablesReference": locals }));
    assert!(next("variables").to_string().contains("홍길동"));
    request("continue", json!({ "threadId": stopped["body"]["threadId"] }));
    next("terminated");
    adapter.stop();
    let mut text = String::new();
    while !text.contains("[exit") {
        text += &out.recv_timeout(Duration::from_secs(10)).unwrap();
    }
    assert!(text.contains("[exit 0]"), "{text}");
}

/// clangd가 F5와 같은 옵션으로 코드를 분석하는지 봐요: COMFYC_CLANGD=<경로> cargo test -- --ignored completion
#[test]
#[ignore]
fn completion_and_live_errors_work() {
    use ide_core::{debug, language};
    use serde_json::{json, Value};

    let source = "#include <bits/stdc++.h>\n#include \"calc.h\"\nint main() {\n  std::vector<int> v;\n  v.\n}\n";
    let (_d, root) = project(&[
        ("src/main.cpp", source),
        ("include/calc.h", "#pragma once\nint add(int a, int b);\n"),
        ("src/calc.cpp", "#include \"calc.h\"\nint add(int a, int b) { return a + b + oops; }\n"),
        ("c/main.c", "#include <stdio.h>\nint main(void) { int class = 1; printf(\"%d\", class); return 0; }\n"),
    ]);
    let (clangd, args) = language::server(&data(), &tc()).unwrap();
    let path = |parts: &[&str]| -> PathBuf { [root.clone()].into_iter().chain(parts.iter().map(PathBuf::from)).collect() };

    let (tx, rx) = mpsc::channel();
    let server = debug::Adapter::start("clangd", &clangd, &args, &[], move |e| {
        let _ = tx.send(match e {
            debug::Event::Message(m) => serde_json::from_str::<Value>(&m).unwrap(),
            debug::Event::Closed(e) => json!({ "closed": e }),
        });
    })
    .unwrap();
    let send = |m: Value| server.send(&m.to_string()).unwrap();
    let wait = |found: &dyn Fn(&Value) -> bool| loop {
        let m = rx.recv_timeout(Duration::from_secs(60)).expect("clangd가 답하지 않았어요");
        assert!(m.get("closed").is_none(), "{m}");
        if found(&m) {
            return m;
        }
    };
    let uri = |p: &PathBuf| {
        let p = p.display().to_string().replace('\\', "/");
        format!("file://{}{p}", if p.starts_with('/') { "" } else { "/" })
    };
    let open = |p: &PathBuf, language: &str| {
        let changes: serde_json::Map<String, Value> = language::commands(&data(), &root, p, &tc(), &Default::default())
            .unwrap()
            .into_iter()
            .map(|c| (c.file.display().to_string(), json!({ "workingDirectory": c.cwd, "compilationCommand": c.args })))
            .collect();
        send(json!({ "jsonrpc": "2.0", "method": "workspace/didChangeConfiguration", "params": { "settings": { "compilationDatabaseChanges": changes } } }));
        let text = std::fs::read_to_string(p).unwrap();
        send(json!({ "jsonrpc": "2.0", "method": "textDocument/didOpen", "params": { "textDocument": { "uri": uri(p), "languageId": language, "version": 1, "text": text } } }));
    };
    let diagnostics = |name: &str| {
        let m = wait(&|m| m["method"] == "textDocument/publishDiagnostics" && m["params"]["uri"].as_str().unwrap().ends_with(name));
        m["params"]["diagnostics"].as_array().unwrap().iter().map(|d| d["message"].as_str().unwrap().to_string()).collect::<Vec<_>>()
    };

    send(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "processId": null, "rootUri": null, "capabilities": {} } }));
    wait(&|m| m["id"] == 1);
    send(json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} }));

    let calc = path(&["src", "calc.cpp"]);
    open(&calc, "cpp");
    let errors = diagnostics("calc.cpp");
    assert!(errors.len() == 1 && errors[0].contains("oops"), "{errors:?}");
    assert!(build::explain(&errors[0]).is_some());

    let main_c = path(&["c", "main.c"]);
    open(&main_c, "c");
    assert_eq!(diagnostics("main.c"), Vec::<String>::new());

    let header = path(&["include", "calc.h"]);
    open(&header, "cpp");
    assert_eq!(diagnostics("calc.h"), Vec::<String>::new());

    let main = path(&["src", "main.cpp"]);
    open(&main, "cpp");
    let errors = diagnostics("main.cpp");
    assert!(!errors.iter().any(|e| e.contains("not found")), "{errors:?}");
    send(json!({ "jsonrpc": "2.0", "id": 2, "method": "textDocument/completion", "params": { "textDocument": { "uri": uri(&main) }, "position": { "line": 4, "character": 4 } } }));
    let list = wait(&|m| m["id"] == 2).to_string();
    assert!(list.contains("push_back"), "{}", list.chars().take(500).collect::<String>());
    server.stop();

    let tidy = language::format(&data(), &main, "int main(){int a=1;\nif(a){a=2;}}\n", None).unwrap();
    assert!(tidy.contains("\n    int a = 1;"), "{tidy}");
}

#[test]
#[ignore]
fn libraries_change_in_an_open_project() {
    use ide_core::project::{self, Library};
    let (_d, root) = project(&[]);
    let env = toolchain::env(&data());
    let demo = project::create(&root, "libs", "c++20", &[], &env, &|_| {}).unwrap();
    let main = demo.join("src").join("main.cpp");
    let listing = project::libraries(&demo, Some(&main)).unwrap();
    assert_eq!(listing.project.canonicalize().unwrap(), demo.canonicalize().unwrap());
    assert!(listing.libraries.is_empty());

    let fmt = Library { repo: "fmtlib/fmt".into(), tag: "12.1.0".into(), target: None };
    let steps = std::sync::Mutex::new(Vec::new());
    project::add(&demo, &fmt, &env, &|m| steps.lock().unwrap().push(m)).unwrap();
    assert!(steps.lock().unwrap().iter().any(|m| m.starts_with("fmtlib/fmt")), "{:?}", steps.lock().unwrap());
    let listed = project::libraries(&demo, None).unwrap().libraries;
    assert_eq!(listed.iter().map(|l| (l.repo.as_str(), l.tag.as_str())).collect::<Vec<_>>(), [("fmtlib/fmt", "12.1.0")]);
    assert!(project::add(&demo, &fmt, &env, &|_| {}).unwrap_err().message.contains("이미 추가"));

    let before = std::fs::read_to_string(demo.join("CMakeLists.txt")).unwrap();
    let wrong = Library { repo: "dvdsvds/no-such-repo-for-comfyc".into(), tag: "1.0".into(), target: None };
    let failed = project::add(&demo, &wrong, &env, &|_| {}).unwrap_err();
    assert!(failed.message.contains("찾을 수 없습니다"), "{failed:?}");
    assert_eq!(std::fs::read_to_string(demo.join("CMakeLists.txt")).unwrap(), before, "실패하면 CMakeLists.txt를 되돌려야 해요");

    let updates = project::check(&demo, &env).unwrap();
    let newest = project::tags("fmtlib/fmt", &env).unwrap()[0].clone();
    assert_eq!(updates.iter().map(|u| (u.repo.as_str(), u.old.as_str(), u.new.as_str())).collect::<Vec<_>>(), [("fmtlib/fmt", "12.1.0", newest.as_str())]);
    project::update(&demo, Some("fmtlib/fmt"), &env).unwrap();
    assert_eq!(project::libraries(&demo, None).unwrap().libraries[0].tag, newest);
    assert!(project::check(&demo, &env).unwrap().is_empty());

    project::remove(&demo, "fmtlib/fmt", &env).unwrap();
    assert!(project::libraries(&demo, None).unwrap().libraries.is_empty());
    assert!(!std::fs::read_to_string(demo.join("CMakeLists.txt")).unwrap().contains("fmtlib/fmt"));
    assert!(project::remove(&demo, "fmtlib/fmt", &env).is_err());
    let b = build::build_with_stoke(&demo, &env).unwrap();
    assert!(b.ok, "{}", b.output);
}
