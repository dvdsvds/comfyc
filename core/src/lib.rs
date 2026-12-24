//! IDE의 핵심 기능이에요. 화면(Tauri)과 분리되어 있어서 따로 테스트할 수 있어요.
pub mod build;
pub mod debug;
pub mod files;
pub mod git;
pub mod language;
pub mod project;
pub mod run;
pub mod toolchain;
pub mod update;

use std::ffi::OsStr;
use std::process::Command;

/// 콘솔 창이 깜빡이지 않도록 숨긴 상태로 프로그램을 실행해요.
pub(crate) fn hidden_command(program: impl AsRef<OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}
