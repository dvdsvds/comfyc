//! GitHub 릴리스에서 새 버전을 찾아 설치해요.
use crate::hidden_command;
use crate::toolchain::{fetch, system_tool};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::process::{Command, Stdio};

const LATEST: &str = "https://api.github.com/repos/dvdsvds/comfyc/releases/latest";

#[derive(Debug, Clone, PartialEq)]
pub struct Update {
    pub version: String,
    url: String,
    sha256: String,
}

fn number(version: &str) -> Option<[u32; 3]> {
    let mut parts = version.trim_start_matches('v').split('.').map(|p| p.parse().ok());
    let found = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(found)
}

fn parse(release: &str, current: &str) -> Result<Option<Update>, String> {
    let release: serde_json::Value = serde_json::from_str(release).map_err(|e| format!("업데이트 정보를 읽지 못했습니다. ({e})"))?;
    let tag = release["tag_name"].as_str().unwrap_or_default();
    if number(tag).is_none() || number(tag) <= number(current) {
        return Ok(None);
    }
    let assets = release["assets"].as_array().map(Vec::as_slice).unwrap_or_default();
    // 새 버전을 올리는 중이면 설치 파일이 아직 없을 수 있어요. 다음에 다시 확인해요.
    Ok(assets.iter().find_map(|a| {
        a["name"].as_str().filter(|n| n.ends_with("-setup.exe"))?;
        Some(Update {
            version: tag.trim_start_matches('v').into(),
            url: a["browser_download_url"].as_str()?.into(),
            sha256: a["digest"].as_str()?.strip_prefix("sha256:")?.to_lowercase(),
        })
    }))
}

/// 새 버전이 있으면 알려줘요. COMFYC_RELEASE_URL은 테스트할 때만 써요.
pub fn check(current: &str) -> Result<Option<Update>, String> {
    let url = std::env::var("COMFYC_RELEASE_URL").unwrap_or(LATEST.into());
    let out = hidden_command(system_tool("curl"))
        .args(["--fail", "--location", "--silent", "--show-error", "--max-time", "20"])
        .arg(url)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("curl을 실행할 수 없습니다. ({e})"))?;
    if !out.status.success() {
        return Err(format!("업데이트를 확인하지 못했습니다. {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    parse(&String::from_utf8_lossy(&out.stdout), current)
}

/// 설치 파일을 받아서 검사하고 실행해요. 설치가 끝나면 앱이 다시 켜져요.
pub fn install(data_dir: &Path, update: &Update, progress: impl Fn(String)) -> Result<(), String> {
    std::fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    let setup = data_dir.join("update-setup.exe");
    fetch(&update.url, &setup, "새 버전", &progress)?;
    let bytes = std::fs::read(&setup).map_err(|e| e.to_string())?;
    let sha256: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
    if sha256 != update.sha256 {
        let _ = std::fs::remove_file(&setup);
        return Err("다운로드한 파일이 원본과 일치하지 않아 설치를 중단했습니다. 다시 시도하세요.".into());
    }
    // /P: 진행 표시만 보여요, /R: 끝나면 앱을 켜요.
    Command::new(&setup).args(["/P", "/R", "/UPDATE"]).spawn().map_err(|e| format!("설치를 시작하지 못했습니다. ({e})"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offers_only_newer_versions() {
        let release = |tag: &str| {
            format!(r#"{{"tag_name":"{tag}","assets":[{{"name":"notes.txt"}},{{"name":"ComfyC_x64-setup.exe","browser_download_url":"https://x/y","digest":"sha256:AB"}}]}}"#)
        };
        let version = |tag: &str| parse(&release(tag), "0.9.1").unwrap().map(|u| u.version);
        assert_eq!(version("v0.10.0").as_deref(), Some("0.10.0"));
        assert_eq!(version("v0.9.1"), None);
        assert_eq!(version("v0.9.0"), None);
        assert_eq!(version("nightly"), None);
        assert_eq!(parse(r#"{"tag_name":"v1.0.0","assets":[]}"#, "0.9.1").unwrap(), None);
    }

    #[test]
    fn refuses_a_changed_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.exe");
        std::fs::write(&file, "x").unwrap();
        let path = file.display().to_string().replace('\\', "/");
        let url = format!("file://{}{path}", if path.starts_with('/') { "" } else { "/" });
        let update = Update { version: "1.0.0".into(), url, sha256: "00".into() };
        assert!(install(dir.path(), &update, |_| {}).unwrap_err().contains("원본과 일치하지 않아"));
        assert!(!dir.path().join("update-setup.exe").exists());
    }
}
