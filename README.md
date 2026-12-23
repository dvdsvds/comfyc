# ComfyC

설정 없이 C와 C++를 작성하고 F5로 바로 실행하는 Windows용 IDE예요. [stoke](https://github.com/dvdsvds/stoke)가 들어 있어요.

## 사용법

1. [릴리스](https://github.com/dvdsvds/comfyc/releases/latest)에서 `ComfyC-setup.exe`를 받아 설치해요. 처음 켤 때 컴파일러(LLVM-MinGW)와 Git을 자동으로 내려받아요.
   새 버전이 나오면 앱이 알려주고, **업데이트**를 누르면 설치한 뒤 다시 켜져요.
2. 코드를 쓰고 `F5`를 눌러요. 중지는 `Shift+F5`예요. 저장은 자동이에요.
3. 줄 번호 왼쪽을 클릭해 중단점을 만들고 `F5`를 누르면 디버깅해요. `F10` 한 줄 실행, `F11` 함수 안으로, `F5` 계속이에요.
   중단점이 있어도 그냥 실행하려면 `Ctrl+F5`를 눌러요.
4. 쓰는 동안 자동완성과 오류가 바로 나와요. `F12` 정의로 이동, `Shift+Alt+F` 코드 정리예요.
5. 왼쪽 **소스 제어**에서 Git 커밋, 푸시, 비교를 할 수 있어요.
6. **터미널** 탭에서 `stoke init`, `stoke add fmt` 같은 명령을 바로 쓸 수 있어요.

F5가 하는 일은 폴더에 따라 달라요.

- 열린 파일에서 가장 가까운 `CMakeLists.txt`(`project()`가 있는 것)가 있으면 `stoke build` 후 `stoke run`을 실행해요.
- 없으면 지금 열린 파일의 `main()`을 기준으로, 같은 폴더의 `main()` 없는 소스와 include한 헤더의 짝 소스를 함께 빌드해요.

내려받은 도구는 `%LOCALAPPDATA%\io.comfyc.app`에 있어요. PC의 PATH나 환경 변수는 바꾸지 않아요.

## 구조

| 위치 | 내용 |
|---|---|
| `core/src/build.rs` | 빌드할 파일 찾기, 컴파일, 오류 분석과 해결 안내 |
| `core/src/run.rs` | 프로그램과 터미널 실행 |
| `core/src/toolchain.rs` | 컴파일러와 Git 내려받기, stoke 환경 변수 |
| `core/src/files.rs` | 파일 읽기와 저장 |
| `app/` | Tauri 앱 (화면과 core 연결) |
| `app/src/fs.rs` | 화면이 쓰는 파일 읽기/쓰기, 감시, 검색 |
| `ui/src/workbench.ts` | VS Code 화면 띄우기, 기본 설정, 폴더 열기, 창 버튼 |
| `core/src/debug.rs` | 디버거(lldb-dap) 실행과 메시지 전달 |
| `ui/src/debug.ts` | VS Code 디버그 화면을 디버거에 연결 |
| `core/src/language.rs`, `ui/src/language.ts` | 자동완성, 실시간 오류(clangd), 코드 정리 |
| `core/src/git.rs`, `ui/src/git.ts` | 소스 제어 화면 |
| `ui/src/build.ts` | F5 빌드와 실행, 오류를 문제 탭에 표시, 도구 설치 |
| `core/src/update.rs`, `ui/src/update.ts` | 새 버전 확인과 설치 |
| `ui/src/terminal.ts` | VS Code 터미널을 Rust 터미널에 연결 |
| `core/support/shell.ps1` | 터미널(PowerShell)의 성공/실패 점 |
| `ui/src/native.ts` | VS Code 탐색기와 검색을 Rust에 연결 |

화면은 VS Code의 오픈소스 코드(MIT, `@codingame/monaco-vscode-api`)예요. Microsoft의 제품이 아니에요.

## 개발

Rust와 Node.js가 필요해요.

```bash
scripts/fetch-tools.sh <stoke 소스 폴더>   # Windows 배포용 도구 모으기 (bash, unzip, python3 필요)
npm install
npm run tauri dev
npm run tauri build                        # Windows 설치 파일 만들기
cargo test -p ide-core                     # stoke까지: -- --include-ignored
```

새 버전을 내려면 `app/Cargo.toml`의 `version`을 올려서 `main`에 올려요. GitHub Actions가 실제 Windows에서 테스트(`e2e/windows.mjs`)하고, 통과하면 릴리스를 만들어요.
