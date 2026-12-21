use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, UserAttentionType};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const DEFAULT_HUB_PORT: u16 = 17396;
const CAPABILITIES: [&str; 3] = ["project", "extensions", "network"];

#[derive(Default)]
pub struct CliWatcherState {
    pub dismissed_requests: Mutex<HashSet<String>>,
    pub last_prompted_request: Mutex<Option<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliStatus {
    pub authorized: bool,
    pub capabilities: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliShimStatus {
    pub installed: bool,
    pub command: String,
    pub bin_dir: String,
    pub on_path: bool,
    pub node_available: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CliUpEvent {
    request_id: String,
    since: Option<u64>,
}

#[derive(Debug, Deserialize, Serialize)]
struct DesktopAuthFile {
    approved: bool,
}

fn hidden_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    cmd.stdin(Stdio::null());
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub fn config_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("GANDI_CLI_HOME") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        if !appdata.trim().is_empty() {
            return PathBuf::from(appdata).join("gandi3");
        }
    }
    if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
        if !xdg.trim().is_empty() {
            return PathBuf::from(xdg).join("gandi3");
        }
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home).join(".config").join("gandi3")
}

fn hub_port() -> u16 {
    std::env::var("GANDI_CLI_HUB_PORT")
        .ok()
        .and_then(|v| v.trim().parse::<u16>().ok())
        .filter(|p| *p > 0)
        .unwrap_or(DEFAULT_HUB_PORT)
}

fn pairing_code() -> Option<String> {
    let raw = fs::read_to_string(config_dir().join("cli-pairing.json")).ok()?;
    let json: Value = serde_json::from_str(&raw).ok()?;
    let code = json.get("code")?.as_str()?;
    if code.len() == 48 && code.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(code.to_string())
    } else {
        None
    }
}

fn desktop_auth_path() -> PathBuf {
    config_dir().join("desktop-cli-auth.json")
}

pub fn is_desktop_approved() -> bool {
    let Ok(raw) = fs::read_to_string(desktop_auth_path()) else {
        return false;
    };
    serde_json::from_str::<DesktopAuthFile>(&raw)
        .map(|f| f.approved)
        .unwrap_or(false)
}

pub fn set_desktop_approved(approved: bool) -> Result<(), String> {
    let dir = config_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("failed to create config dir: {e}"))?;
    let body = serde_json::to_string_pretty(&DesktopAuthFile { approved })
        .map_err(|e| format!("failed to serialize desktop auth: {e}"))?;
    fs::write(desktop_auth_path(), body).map_err(|e| format!("failed to write desktop auth: {e}"))
}

fn decode_chunked(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut pos = 0;
    while pos < data.len() {
        let Some(crlf) = data[pos..].windows(2).position(|w| w == b"\r\n") else {
            return Err("invalid chunked response".to_string());
        };
        let size_str = std::str::from_utf8(&data[pos..pos + crlf])
            .map_err(|_| "invalid chunk size utf8".to_string())?
            .split(';')
            .next()
            .unwrap_or("")
            .trim();
        let size = usize::from_str_radix(size_str, 16)
            .map_err(|_| "invalid chunk size hex".to_string())?;
        pos += crlf + 2;
        if size == 0 {
            break;
        }
        if pos + size > data.len() {
            return Err("truncated chunked body".to_string());
        }
        out.extend_from_slice(&data[pos..pos + size]);
        pos += size;
        if data.get(pos..pos + 2) == Some(b"\r\n") {
            pos += 2;
        }
    }
    Ok(out)
}

fn http_loopback_json(
    method: &str,
    path: &str,
    bearer: Option<&str>,
    body: Option<&Value>,
) -> Result<(u16, Value), String> {
    let port = hub_port();
    let addr: SocketAddr = format!("127.0.0.1:{port}")
        .parse()
        .map_err(|e| format!("invalid hub address: {e}"))?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(800))
        .map_err(|e| format!("E_NO_DEVICE_HUB: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(4)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(4)));

    let payload = match body {
        Some(v) => Some(serde_json::to_vec(v).map_err(|e| e.to_string())?),
        None => None,
    };

    let mut req = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAccept: application/json\r\nConnection: close\r\n"
    );
    if let Some(token) = bearer {
        req.push_str(&format!("Authorization: Bearer {token}\r\n"));
    }
    if let Some(bytes) = &payload {
        req.push_str("Content-Type: application/json\r\n");
        req.push_str(&format!("Content-Length: {}\r\n", bytes.len()));
    }
    req.push_str("\r\n");

    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("hub write failed: {e}"))?;
    if let Some(bytes) = &payload {
        stream
            .write_all(bytes)
            .map_err(|e| format!("hub body write failed: {e}"))?;
    }

    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .map_err(|e| format!("hub read failed: {e}"))?;

    let Some(header_end) = raw.windows(4).position(|w| w == b"\r\n\r\n") else {
        return Err("malformed HTTP response from hub".to_string());
    };
    let header_str = std::str::from_utf8(&raw[..header_end])
        .map_err(|_| "invalid HTTP headers from hub".to_string())?;
    let mut lines = header_str.split("\r\n");
    let status_line = lines.next().unwrap_or("");
    let status = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(500);

    let chunked = lines.any(|line| {
        line.to_ascii_lowercase()
            .starts_with("transfer-encoding:")
            && line.to_ascii_lowercase().contains("chunked")
    });

    let body_slice = &raw[header_end + 4..];
    let body_bytes = if chunked {
        decode_chunked(body_slice)?
    } else {
        body_slice.to_vec()
    };

    let json = serde_json::from_slice::<Value>(&body_bytes)
        .unwrap_or_else(|_| json!({ "ok": false, "error": { "code": "E_DEVICE_RESPONSE" } }));
    Ok((status, json))
}

fn resolve_cli_entry(app: &AppHandle) -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        let dev_entry = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("cli")
            .join("bin")
            .join("gandi.mjs");
        if dev_entry.exists() {
            return fs::canonicalize(&dev_entry).ok().or(Some(dev_entry));
        }
    }
    if let Ok(res_dir) = app.path().resource_dir() {
        for rel in ["resources/cli/gandi-cli.mjs", "cli/gandi-cli.mjs"] {
            let candidate = res_dir.join(rel);
            if candidate.exists() {
                return Some(candidate);
            }
        }
    }
    None
}

fn shim_bin_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            if !local.trim().is_empty() {
                return PathBuf::from(local).join("Gandi3").join("bin");
            }
        }
        let home = std::env::var("USERPROFILE").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(home)
            .join("AppData")
            .join("Local")
            .join("Gandi3")
            .join("bin")
    }
    #[cfg(not(windows))]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(home).join(".local").join("bin")
    }
}

fn check_node_available() -> bool {
    let Ok(output) = hidden_command("node").arg("-v").output() else {
        return false;
    };
    if !output.status.success() {
        return false;
    }
    let ver = String::from_utf8_lossy(&output.stdout);
    let major = ver
        .trim()
        .trim_start_matches('v')
        .split('.')
        .next()
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(0);
    major >= 20
}

#[cfg(windows)]
fn path_contains_dir(path_val: &str, dir: &Path) -> bool {
    let target = dir
        .to_string_lossy()
        .trim_end_matches('\\')
        .to_ascii_lowercase();
    path_val.split(';').any(|entry| {
        entry
            .trim()
            .trim_matches('"')
            .trim_end_matches('\\')
            .to_ascii_lowercase()
            == target
    })
}

#[cfg(not(windows))]
fn path_contains_dir(path_val: &str, dir: &Path) -> bool {
    let target = dir.to_string_lossy().trim_end_matches('/').to_string();
    path_val
        .split(':')
        .any(|entry| entry.trim().trim_end_matches('/') == target)
}

#[cfg(windows)]
fn ensure_dir_on_user_path(dir: &Path) -> bool {
    let dir_str = dir.to_string_lossy().to_string();
    // 放在用户 PATH 的最前面：机器上常有一份更早用 npm i -g 装的 gandi（在 nodejs 目录里），
    // 排在它后面的话终端里跑的是那份旧的，它不会告诉桌面版「gandi up 在等编辑器」，连接弹窗就不出来。
    // 已经在 PATH 里但不在最前面时，挪到最前面。
    let script = r#"
$target = $env:GANDI_SHIM_DIR
$norm = { param($p) $p.Trim().Trim('"').TrimEnd('\').ToLowerInvariant() }
$current = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($null -eq $current) { $current = '' }
$entries = @($current -split ';' | Where-Object { $_ -ne '' })
$want = & $norm $target
if ($entries.Count -gt 0 -and (& $norm $entries[0]) -eq $want) { Write-Output 'OK'; exit 0 }
$rest = @($entries | Where-Object { (& $norm $_) -ne $want })
$next = (@($target) + $rest) -join ';'
[Environment]::SetEnvironmentVariable('Path', $next, 'User')
Write-Output 'OK'
"#;
    hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .env("GANDI_SHIM_DIR", &dir_str)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(not(windows))]
fn ensure_dir_on_user_path(dir: &Path) -> bool {
    let current = std::env::var("PATH").unwrap_or_default();
    path_contains_dir(&current, dir)
}

pub fn shim_status(app: &AppHandle) -> CliShimStatus {
    let bin_dir = shim_bin_dir();
    #[cfg(windows)]
    let shim_file = bin_dir.join("gandi.cmd");
    #[cfg(not(windows))]
    let shim_file = bin_dir.join("gandi");

    let installed = shim_file.exists() && resolve_cli_entry(app).is_some();
    let current_path = std::env::var("PATH").unwrap_or_default();
    let on_path = path_contains_dir(&current_path, &bin_dir);
    CliShimStatus {
        installed,
        command: "gandi".to_string(),
        bin_dir: bin_dir.to_string_lossy().to_string(),
        on_path,
        node_available: check_node_available(),
    }
}

pub fn ensure_cli_shim(app: &AppHandle, _force: bool) -> Result<CliShimStatus, String> {
    let entry = resolve_cli_entry(app)
        .ok_or_else(|| "bundled gandi-cli entry was not found".to_string())?;
    let bin_dir = shim_bin_dir();
    fs::create_dir_all(&bin_dir).map_err(|e| format!("failed to create shim bin dir: {e}"))?;

    let entry_str = entry.to_string_lossy().to_string();
    // Strip Windows \\?\ extended path prefix so cmd.exe and Git Bash handle it cleanly.
    let clean_entry = entry_str.strip_prefix(r"\\?\").unwrap_or(&entry_str);

    #[cfg(windows)]
    {
        let cmd_body = format!("@echo off\r\nnode \"{clean_entry}\" %*\r\n");
        fs::write(bin_dir.join("gandi.cmd"), cmd_body)
            .map_err(|e| format!("failed to write gandi.cmd: {e}"))?;

        let unix_entry = clean_entry.replace('\\', "/");
        let sh_body = format!("#!/usr/bin/env sh\nexec node \"{unix_entry}\" \"$@\"\n");
        fs::write(bin_dir.join("gandi"), sh_body)
            .map_err(|e| format!("failed to write gandi shell shim: {e}"))?;
    }

    #[cfg(not(windows))]
    {
        use std::os::unix::fs::PermissionsExt;
        let sh_path = bin_dir.join("gandi");
        let sh_body = format!("#!/usr/bin/env sh\nexec node \"{clean_entry}\" \"$@\"\n");
        fs::write(&sh_path, sh_body).map_err(|e| format!("failed to write gandi shim: {e}"))?;
        let mut perms = fs::metadata(&sh_path)
            .map_err(|e| e.to_string())?
            .permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&sh_path, perms).map_err(|e| e.to_string())?;
    }

    let on_path = ensure_dir_on_user_path(&bin_dir);
    Ok(CliShimStatus {
        installed: true,
        command: "gandi".to_string(),
        bin_dir: bin_dir.to_string_lossy().to_string(),
        on_path,
        node_available: check_node_available(),
    })
}

fn launch_bundled_hub(app: &AppHandle) -> Result<(), String> {
    let entry = resolve_cli_entry(app)
        .ok_or_else(|| "E_NO_DEVICE_HUB: bundled CLI entry not found".to_string())?;
    let entry_str = entry.to_string_lossy().to_string();
    let clean_entry = entry_str.strip_prefix(r"\\?\").unwrap_or(&entry_str);
    let output = hidden_command("node")
        .args([clean_entry, "start"])
        .output()
        .map_err(|e| format!("E_NO_DEVICE_HUB: failed to launch bundled CLI: {e}"))?;
    if !output.status.success() {
        return Err("E_NO_DEVICE_HUB: bundled CLI hub failed to start".to_string());
    }
    Ok(())
}

fn start_bundled_hub_if_needed(app: &AppHandle) -> Result<(), String> {
    if http_loopback_json("GET", "/info", None, None).is_ok() {
        return Ok(());
    }
    launch_bundled_hub(app)
}

/**
 * 17396 上可能已有另一个版本的 CLI 起的 hub（例如网页版用的全局 @kukemc/gandi-cli）。
 * 它同样会应答 /info，但没有 /desktop/connect 路由（返回 404 E_ROUTE），于是桌面版
 * 点「连接 CLI」必然失败。这里先礼貌地停掉它，再用桌面版内置的 CLI 起一个兼容的 hub。
 */
fn stop_running_hub() {
    if let Some(code) = pairing_code() {
        // service/stop 要求空 body；http_loopback_json 传 Some({}) 会带 "{}"，被拒。
        // 这里走原始 TCP，发一个真正的空 body 请求。
        let port = hub_port();
        if let Ok(mut stream) = TcpStream::connect_timeout(
            &format!("127.0.0.1:{port}").parse().unwrap(),
            Duration::from_millis(800),
        ) {
            let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
            let req = format!(
                "POST /service/stop HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {code}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            let _ = stream.write_all(req.as_bytes());
            let mut buf = [0u8; 256];
            let _ = stream.read(&mut buf);
        }
    }
}

/// service/stop 是异步关闭：旧 hub 进程退出后监听 socket 才会释放。
/// 轮询探测端口，连不上即视为已释放；超过 timeout 仍未释放则返回 Err。
/// 比固定 sleep 更可靠：既不会因关闭太快而浪费等待，也不会因关闭太慢而抢端口失败。
fn wait_for_port_release(port: u16, timeout: Duration) -> Result<(), String> {
    let addr: SocketAddr = format!("127.0.0.1:{port}")
        .parse()
        .map_err(|e| format!("invalid hub address: {e}"))?;
    let deadline = Instant::now() + timeout;
    loop {
        // 能连上说明旧 hub 仍在监听；连接被拒（或超时）说明端口已释放。
        if TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_err() {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(format!(
                "E_NO_DEVICE_HUB: hub port {port} did not release within {}ms",
                timeout.as_millis()
            ));
        }
        thread::sleep(Duration::from_millis(50));
    }
}

/// 停掉不兼容的旧 hub，然后用内置 CLI 重启一个支持桌面通道的 hub。
fn replace_hub_with_bundled_cli(app: &AppHandle) -> Result<(), String> {
    stop_running_hub();
    // 轮询等待端口真正释放（最多 8 秒），取代原来的固定 400ms 等待。
    // 实测 hub 进程退出 + OS 回收监听 socket 约需 2~7 秒，5 秒偏紧会误报。
    wait_for_port_release(hub_port(), Duration::from_secs(8))?;
    launch_bundled_hub(app)
}

/// 发起一次桌面连接请求，返回 (status, 响应 JSON)。
fn post_desktop_connect(code: &str, body: &Value) -> Result<(u16, Value), String> {
    http_loopback_json("POST", "/desktop/connect", Some(code), Some(body))
}

pub fn connect_desktop(
    app: &AppHandle,
    editor_id: String,
    title: String,
    previous: Option<String>,
    editor_origin: String,
    explicit_approve: bool,
) -> Result<Value, String> {
    if !explicit_approve && !is_desktop_approved() {
        return Err("E_DEVICE_AUTH_REQUIRED".to_string());
    }
    if explicit_approve {
        set_desktop_approved(true)?;
        // 用户主动点「连接 CLI」且 hub 未运行时，用内置 CLI 自动拉起 hub
        let _ = start_bundled_hub_if_needed(app);
    }

    let code = pairing_code().ok_or_else(|| "E_NO_DEVICE_HUB: missing CLI pairing code".to_string())?;
    let mut body = json!({
        "editorId": editor_id,
        "title": title,
        "editorOrigin": editor_origin,
    });
    if let Some(prev) = previous {
        if !prev.is_empty() {
            body["previous"] = Value::String(prev);
        }
    }

    let (status, resp) = post_desktop_connect(&code, &body)?;
    let err_code = resp
        .get("error")
        .and_then(|e| e.get("code"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    // 17396 上可能是另一个版本的 hub（如网页版用的全局 CLI）：它应答 /info，
    // 但没有 /desktop/connect 路由，返回 404 E_ROUTE。停掉它、用内置 CLI 重启后重试一次。
    if err_code == "E_ROUTE" {
        // 替换 hub 失败（如端口迟迟不释放、内置 CLI 启动失败）必须显式返回，
        // 不能吞掉后用旧 code 盲重试——那样只会再次撞上不兼容 hub，报错仍被误判。
        replace_hub_with_bundled_cli(app)?;
        let (status2, resp2) = post_desktop_connect(&code, &body)?;
        let err2 = resp2
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if status2 == 200 && resp2.get("ok").and_then(Value::as_bool) == Some(true) {
            let mut result = resp2
                .get("result")
                .cloned()
                .ok_or_else(|| "E_DEVICE_RESPONSE".to_string())?;
            result["capabilities"] = json!(CAPABILITIES);
            return Ok(result);
        }
        return Err(if err2.is_empty() { "E_DEVICE_RESPONSE".to_string() } else { err2 });
    }

    if status != 200 || resp.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(if err_code.is_empty() { "E_DEVICE_RESPONSE".to_string() } else { err_code });
    }

    let mut result = resp
        .get("result")
        .cloned()
        .ok_or_else(|| "E_DEVICE_RESPONSE".to_string())?;
    result["capabilities"] = json!(CAPABILITIES);
    Ok(result)
}

pub fn revoke_desktop() -> Result<(), String> {
    set_desktop_approved(false)?;
    if let Some(code) = pairing_code() {
        let _ = http_loopback_json("POST", "/device/revoke", Some(&code), None);
    }
    Ok(())
}

pub fn get_status() -> CliStatus {
    let approved = is_desktop_approved();
    CliStatus {
        authorized: approved,
        capabilities: if approved {
            CAPABILITIES.iter().map(|s| s.to_string()).collect()
        } else {
            Vec::new()
        },
    }
}

pub fn start_up_watcher(app: AppHandle, state: Arc<CliWatcherState>) {
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_millis(1200));
            let Ok((200, resp)) = http_loopback_json("GET", "/info", None, None) else {
                continue;
            };
            let waiting = resp
                .get("result")
                .and_then(|r| r.get("waitingForEditor"));
            let active = waiting
                .and_then(|w| w.get("active"))
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if !active {
                if let Ok(mut last) = state.last_prompted_request.lock() {
                    *last = None;
                }
                continue;
            }
            let Some(request_id) = waiting
                .and_then(|w| w.get("requestId"))
                .and_then(Value::as_str)
                .map(|s| s.to_string())
            else {
                continue;
            };
            let since = waiting.and_then(|w| w.get("since")).and_then(Value::as_u64);

            let already_handled = {
                let dismissed = state
                    .dismissed_requests
                    .lock()
                    .map(|set| set.contains(&request_id))
                    .unwrap_or(false);
                let prompted = state
                    .last_prompted_request
                    .lock()
                    .map(|last| last.as_deref() == Some(request_id.as_str()))
                    .unwrap_or(false);
                dismissed || prompted
            };
            if already_handled {
                continue;
            }

            if let Ok(mut last) = state.last_prompted_request.lock() {
                *last = Some(request_id.clone());
            }

            // 优先发送到当前聚焦或存活的编辑器窗口（而不是 launcher 首页窗口）
            let target_window = app
                .webview_windows()
                .into_iter()
                .filter(|(label, _)| label.starts_with("editor") || label == "main")
                .max_by_key(|(_, win)| win.is_focused().unwrap_or(false))
                .map(|(_, win)| win);
            if let Some(window) = target_window {
                let _ = window.request_user_attention(Some(UserAttentionType::Informational));
                let _ = window.emit(
                    "gandi://cli-up-request",
                    CliUpEvent { request_id, since },
                );
            }
        }
    });
}
