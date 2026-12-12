use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgressPayload {
    id: String,
    received: u64,
    total: Option<u64>,
    cached: bool,
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("无法打开缓存文件: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf).map_err(|e| format!("读取缓存文件失败: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex_lower(&hasher.finalize()))
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn validate_filename(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
        || name.starts_with('.')
    {
        return Err(format!("非法组件文件名: {name}"));
    }
    Ok(())
}

fn validate_sha256(expected: &str) -> Result<String, String> {
    let lower = expected.trim().to_ascii_lowercase();
    if lower.len() != 64 || !lower.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("无效的组件 SHA-256 校验值".to_string());
    }
    Ok(lower)
}

fn components_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("无法定位缓存目录: {e}"))?;
    Ok(base.join("packager").join("components"))
}

fn settings_file(app: &AppHandle, project_key: &str) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位应用数据目录: {e}"))?;
    let mut hasher = Sha256::new();
    hasher.update(project_key.as_bytes());
    let digest = hex_lower(&hasher.finalize());
    Ok(base
        .join("packager")
        .join("settings")
        .join(format!("{digest}.json")))
}

#[tauri::command]
pub async fn packager_ensure_component(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    url: String,
    filename: String,
    sha256: String,
) -> Result<Vec<u8>, String> {
    validate_filename(&filename)?;
    let expected = validate_sha256(&sha256)?;
    if !url.starts_with("https://") {
        return Err("组件下载地址必须使用 HTTPS".to_string());
    }
    let dir = components_dir(&app)?;
    let target = dir.join(&filename);

    tauri::async_runtime::spawn_blocking(move || {
        fs::create_dir_all(&dir).map_err(|e| format!("创建组件缓存目录失败: {e}"))?;

        if target.is_file() {
            if let Ok(actual) = sha256_file(&target) {
                if actual == expected {
                    let bytes = fs::read(&target).map_err(|e| format!("读取组件缓存失败: {e}"))?;
                    let len = bytes.len() as u64;
                    let _ = window.emit(
                        "gandi://packager-download-progress",
                        DownloadProgressPayload {
                            id: id.clone(),
                            received: len,
                            total: Some(len),
                            cached: true,
                        },
                    );
                    return Ok(bytes);
                }
            }
            let _ = fs::remove_file(&target);
        }

        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(30))
            .timeout_read(Duration::from_secs(120))
            .build();
        let response = agent
            .get(&url)
            .set("User-Agent", "Gandi3-Desktop-Packager/1.0")
            .call()
            .map_err(|e| format!("下载组件 {id} 失败: {e}"))?;

        let total = response
            .header("Content-Length")
            .and_then(|v| v.parse::<u64>().ok());

        let part = dir.join(format!("{filename}.part"));
        let _ = fs::remove_file(&part);
        let mut out = File::create(&part).map_err(|e| format!("创建临时下载文件失败: {e}"))?;
        let mut reader = response.into_reader();
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 64 * 1024];
        let mut received: u64 = 0;
        let mut last_emit = Instant::now();

        let _ = window.emit(
            "gandi://packager-download-progress",
            DownloadProgressPayload {
                id: id.clone(),
                received: 0,
                total,
                cached: false,
            },
        );

        loop {
            let n = reader.read(&mut buf).map_err(|e| {
                let _ = fs::remove_file(&part);
                format!("读取组件 {id} 下载流失败: {e}")
            })?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n]).map_err(|e| {
                let _ = fs::remove_file(&part);
                format!("写入组件临时文件失败: {e}")
            })?;
            hasher.update(&buf[..n]);
            received += n as u64;

            if last_emit.elapsed() >= Duration::from_millis(120) {
                let _ = window.emit(
                    "gandi://packager-download-progress",
                    DownloadProgressPayload {
                        id: id.clone(),
                        received,
                        total,
                        cached: false,
                    },
                );
                last_emit = Instant::now();
            }
        }
        out.flush().map_err(|e| format!("刷新组件文件失败: {e}"))?;
        drop(out);

        let actual = hex_lower(&hasher.finalize());
        if actual != expected {
            let _ = fs::remove_file(&part);
            return Err(format!(
                "组件 {id} SHA-256 校验失败（期望 {expected}，实际 {actual}）"
            ));
        }

        fs::rename(&part, &target).map_err(|e| {
            let _ = fs::remove_file(&part);
            format!("保存组件缓存失败: {e}")
        })?;

        let _ = window.emit(
            "gandi://packager-download-progress",
            DownloadProgressPayload {
                id: id.clone(),
                received,
                total: Some(received),
                cached: false,
            },
        );

        fs::read(&target).map_err(|e| format!("读取已下载组件失败: {e}"))
    })
    .await
    .map_err(|e| format!("组件下载任务异常中止: {e}"))?
}

#[tauri::command]
pub fn packager_load_settings(app: AppHandle, project_key: String) -> Result<Option<String>, String> {
    let file = settings_file(&app, &project_key)?;
    if !file.is_file() {
        return Ok(None);
    }
    let text = fs::read_to_string(&file).map_err(|e| format!("读取打包设置失败: {e}"))?;
    Ok(Some(text))
}

#[tauri::command]
pub fn packager_save_settings(
    app: AppHandle,
    project_key: String,
    data: String,
) -> Result<(), String> {
    let file = settings_file(&app, &project_key)?;
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建打包设置目录失败: {e}"))?;
    }
    let tmp = file.with_extension("json.tmp");
    fs::write(&tmp, data.as_bytes()).map_err(|e| format!("写入打包设置失败: {e}"))?;
    fs::rename(&tmp, &file).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("保存打包设置失败: {e}")
    })?;
    Ok(())
}
