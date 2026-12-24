# ComfyC

별도 설정 없이 C와 C++ 프로그램을 작성, 빌드, 디버그하는 Windows용 IDE입니다. [stoke](https://github.com/dvdsvds/stoke)를 포함합니다.

## 설치

[릴리스](https://github.com/dvdsvds/comfyc/releases/latest)에서 `ComfyC-setup.exe`를 다운로드하여 설치합니다. 첫 실행 시 컴파일러(LLVM-MinGW)와 Git을 자동으로 설치합니다. 새 버전은 앱에서 바로 업데이트합니다.

## 주요 기능

| 기능 | 사용 방법 |
|---|---|
| 빌드 및 실행 | `F5`. 중지는 `Shift+F5`, 디버깅 없이 실행은 `Ctrl+F5` |
| 디버그 | 줄 번호 왼쪽을 클릭해 중단점을 설정한 후 `F5`. `F10` 한 단계씩 실행, `F11` 함수 안으로 이동 |
| 코드 자동 완성, 실시간 오류 표시 | 입력 중 자동 표시. `F12` 정의로 이동 |
| 코드 서식 | `Shift+Alt+F` |
| 설정 | `Ctrl+,`. C/C++ 표준, 경고, 최적화, 컴파일 옵션, 편집기, 색 테마 |
| 소스 제어 | `Ctrl+Shift+G`. Git 커밋, 푸시, 비교, 브랜치 전환 |
| 새 프로젝트 | 파일 > 새 프로젝트. 이름, 위치, C++ 표준을 지정하고 stoke 라이브러리를 검색하여 추가 |
| 통합 터미널 | `stoke init`, `stoke add` 등 stoke 명령 지원 |

## 빌드 방식

- 열린 파일에서 가장 가까운 `CMakeLists.txt`(`project()` 포함)가 있으면 `stoke build`와 `stoke run`을 실행합니다.
- 없으면 열린 파일의 `main()`을 기준으로, 같은 폴더의 `main()` 없는 소스와 include한 헤더의 짝 소스를 함께 빌드합니다.

다운로드한 도구는 `%LOCALAPPDATA%\io.comfyc.app`에 저장됩니다. 시스템의 PATH와 환경 변수는 변경하지 않습니다.

## 구조

| 위치 | 내용 |
|---|---|
| `core/src/build.rs` | 빌드할 파일 찾기, 컴파일, 오류 분석과 해결 안내 |
| `core/src/run.rs` | 프로그램과 터미널 실행 |
| `core/src/toolchain.rs` | 컴파일러와 Git 다운로드, stoke 환경 변수 |
| `core/src/files.rs` | 파일 읽기와 저장 |
| `app/` | Tauri 앱 (화면과 core 연결) |
| `app/src/fs.rs` | 화면이 쓰는 파일 읽기/쓰기, 감시, 검색 |
| `ui/src/workbench.ts` | VS Code 화면 띄우기, 기본 설정, 폴더 열기, 창 버튼 |
| `ui/src/settings.ts` | 설정 화면 |
| `core/src/project.rs`, `ui/src/newproject.ts` | 새 프로젝트 화면 (stoke init, stoke add, 라이브러리 목록과 버전) |
| `ui/src/look/` | 색 테마(`theme.ts`), 파일 아이콘(`icons.ts`), 코드 색상 규칙과 코드 조각(`languages.ts`) |
| `core/src/debug.rs` | 디버거(lldb-dap) 실행과 메시지 전달 |
| `ui/src/debug.ts` | VS Code 디버그 화면을 디버거에 연결 |
| `core/src/language.rs`, `ui/src/language.ts` | 코드 자동 완성, 실시간 오류(clangd), 코드 서식 |
| `core/src/git.rs`, `ui/src/git.ts` | 소스 제어 화면 |
| `ui/src/build.ts` | F5 빌드와 실행, 오류를 문제 탭에 표시, 도구 설치 |
| `core/src/update.rs`, `ui/src/update.ts` | 새 버전 확인과 설치 |
| `ui/src/terminal.ts` | VS Code 터미널을 Rust 터미널에 연결 |
| `core/support/shell.ps1` | 터미널(PowerShell)의 성공/실패 점 |
| `ui/src/native.ts` | VS Code 탐색기와 검색을 Rust에 연결 |

화면은 VS Code의 오픈소스 코드(MIT, `@codingame/monaco-vscode-api`)를 사용합니다. Microsoft의 제품이 아닙니다.

UI 문구는 [작성 기준](docs/ui-writing.md)을 따릅니다.

## 개발

Rust와 Node.js가 필요합니다.

```bash
scripts/fetch-tools.sh <stoke 소스 폴더>   # Windows 배포용 도구 모으기 (bash, unzip, python3 필요)
npm install
npm run tauri dev
npm run tauri build                        # Windows 설치 파일 만들기
cargo test -p ide-core                     # stoke까지: -- --include-ignored
```

새 버전은 `app/Cargo.toml`의 `version`을 변경한 후 `main`에 푸시하여 배포합니다. GitHub Actions가 Windows에서 테스트(`e2e/windows.mjs`)를 실행하고, 통과하면 릴리스를 생성합니다.
