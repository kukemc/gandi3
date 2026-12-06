//! 桌面端自动更新：问发版服务有没有新版本 → 下载安装包（带进度、可取消、校验 sha256）→ 关掉所有窗口后运行安装包。
//!
//! 发版服务的接口：`GET {服务地址}/api/releases/latest?platform=&channel=&current=&arch=`，
//! 回 `{ update_available, forced, latest: { version, changelog, published_at, artifact: { url, size, sha256, file_name } } }`。
//!
//! 服务地址不写在源码里：构建时的环境变量 `GANDI_UPDATE_API`（比如 `https://example.com/api/collab`），
//! 运行时同名环境变量可以覆盖（本机测试用）。都没有就是不带自动更新的构建，界面上写明这一点。
//!
//! 状态只有这里一份，所有窗口（项目管理器、各个编辑器）都看同一份：每次变化发 `gandi://update-state`；
//! 自动检查发现新版本时只给一个窗口发 `gandi://update-notify`（有焦点的那个，没有就项目管理器），免得每个窗口各弹一次。
//!
//! 安装：先记下要装的安装包，再请所有窗口关闭（编辑器有没保存的改动会先问）。最后一个窗口关掉、程序退出时
//! 才启动安装包；有窗口取消了关闭，就撤销这次安装。

use std::{
    cmp::Ordering as CmpOrdering,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, MutexGuard,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

const STATE_EVENT: &str = "gandi://update-state";
const NOTIFY_EVENT: &str = "gandi://update-notify";
const UPDATE_DIR: &str = "Gandi3Update";
const PREFS_FILE: &str = "updater.json";
const MIN_INSTALLER_BYTES: u64 = 1024 * 1024;
const FIRST_CHECK_DELAY: Duration = Duration::from_secs(8);
const CHECK_INTERVAL_MS: u64 = 6 * 60 * 60 * 1000;
const API_ENV: &str = "GANDI_UPDATE_API";
const BUILD_API: Option<&str> = option_env!("GANDI_UPDATE_API");

// ------------------------------------------------------------ 状态

#[derive(Clone, Copy, PartialEq, Eq)]
enum Phase {
    /// 这个构建没配更新服务
    Disabled,
    Idle,
    Checking,
    /// 查过了，已是最新
    Latest,
    Available,
    Downloading,
    /// 安装包下好、校验过了
    Ready,
    /// 正在关窗口，关完就装
    Installing,
    /// 检查失败（之前也没查到过新版本）
    Error,
}

impl Phase {
    fn as_str(self) -> &'static str {
        match self {
            Phase::Disabled => "disabled",
            Phase::Idle => "idle",
            Phase::Checking => "checking",
            Phase::Latest => "latest",
            Phase::Available => "available",
            Phase::Downloading => "downloading",
            Phase::Ready => "ready",
            Phase::Installing => "installing",
            Phase::Error => "error",
        }
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
struct Prefs {
    channel: String,
    auto_check: bool,
    skipped_version: Option<String>,
    last_checked: Option<u64>,
}

impl Default for Prefs {
    fn default() -> Self {
        Self { channel: "stable".into(), auto_check: true, skipped_version: None, last_checked: None }
    }
}

#[derive(Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LatestView {
    version: String,
    changelog: String,
    published_at: Option<String>,
    forced: bool,
    file_name: Option<String>,
    size: Option<u64>,
    /// 安装包的固定下载地址；不能自己装的平台拿它去浏览器里下载
    url: Option<String>,
}

#[derive(Clone)]
struct Latest {
    view: LatestView,
    sha256: Option<String>,
}

/// 发给界面的状态（camelCase，对应编辑器 client/mode.ts 的 HostDesktopUpdateState）。
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateView {
    phase: &'static str,
    current_version: String,
    channel: String,
    auto_check: bool,
    skipped_version: Option<String>,
    last_checked: Option<u64>,
    latest: Option<LatestView>,
    progress: Option<Progress>,
    error: Option<String>,
    /// 这个平台能自己下载安装（目前只有 Windows）；不能的话界面改成「去下载」
    can_install: bool,
}

struct Inner {
    phase: Phase,
    prefs: Prefs,
    latest: Option<Latest>,
    progress: Option<Progress>,
    error: Option<String>,
    installer: Option<PathBuf>,
    /// 这次运行里已经提醒过的版本，自动检查不再重复提醒
    notified: Option<String>,
    last_emit: Option<Instant>,
}

pub struct Updater {
    inner: Mutex<Inner>,
    checking: AtomicBool,
    cancel: AtomicBool,
    install_pending: Mutex<Option<PathBuf>>,
}

impl Default for Updater {
    fn default() -> Self {
        Self {
            inner: Mutex::new(Inner {
                phase: Phase::Idle,
                prefs: Prefs::default(),
                latest: None,
                progress: None,
                error: None,
                installer: None,
                notified: None,
                last_emit: None,
            }),
            checking: AtomicBool::new(false),
            cancel: AtomicBool::new(false),
            install_pending: Mutex::new(None),
        }
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn api_base() -> Option<String> {
    std::env::var(API_ENV)
        .ok()
        .or_else(|| BUILD_API.map(str::to_string))
        .map(|v| v.trim().trim_end_matches('/').to_string())
        .filter(|v| v.starts_with("https://") || v.starts_with("http://"))
}

fn platform() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

fn arch() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "arm64"
    } else if cfg!(target_arch = "x86_64") {
        "x64"
    } else {
        ""
    }
}

const CAN_INSTALL: bool = cfg!(target_os = "windows");

fn current_version(app: &AppHandle) -> String {
    app.package_info().version.to_string()
}

fn view_of(app: &AppHandle, inner: &Inner) -> UpdateView {
    UpdateView {
        phase: inner.phase.as_str(),
        current_version: current_version(app),
        channel: inner.prefs.channel.clone(),
        auto_check: inner.prefs.auto_check,
        skipped_version: inner.prefs.skipped_version.clone(),
        last_checked: inner.prefs.last_checked,
        latest: inner.latest.as_ref().map(|l| l.view.clone()),
        progress: inner.progress,
        error: inner.error.clone(),
        can_install: CAN_INSTALL,
    }
}

fn snapshot(app: &AppHandle) -> UpdateView {
    let updater = app.state::<Updater>();
    let inner = lock(&updater.inner);
    view_of(app, &inner)
}

fn emit(app: &AppHandle) {
    let _ = app.emit(STATE_EVENT, snapshot(app));
}

fn normalize_version(version: &str) -> String {
    version.trim().trim_start_matches(['v', 'V']).to_string()
}

fn release_is_suppressed(
    manual: bool,
    forced: bool,
    skipped_version: Option<&str>,
    version: &str,
) -> bool {
    !manual && !forced && skipped_version == Some(version)
}

fn skip_release(inner: &mut Inner, version: &str) -> Result<(), &'static str> {
    if matches!(inner.phase, Phase::Downloading | Phase::Installing) {
        return Err("此版本正在下载或安装，暂时不能跳过");
    }
    let version = normalize_version(version);
    let latest = inner.latest.as_ref();
    if latest.is_some_and(|latest| latest.view.version == version.as_str() && latest.view.forced) {
        return Err("此版本需要强制更新");
    }
    if latest.is_some_and(|latest| latest.view.version == version.as_str()) {
        inner.latest = None;
        inner.progress = None;
        inner.error = None;
        inner.installer = None;
        inner.phase = Phase::Idle;
    }
    inner.prefs.skipped_version = Some(version);
    Ok(())
}

fn prefs_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(PREFS_FILE))
}

fn load_prefs(app: &AppHandle) -> Prefs {
    let mut prefs: Prefs = prefs_path(app)
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    if prefs.channel != "beta" {
        prefs.channel = "stable".into();
    }
    prefs
}

fn save_prefs(app: &AppHandle, prefs: &Prefs) {
    let Some(path) = prefs_path(app) else { return };
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string_pretty(prefs) {
        let tmp = path.with_extension("json.tmp");
        if fs::write(&tmp, text).is_ok() {
            let _ = fs::rename(&tmp, &path);
        }
    }
}

// ------------------------------------------------------------ 版本号

/// 点分数字比较；预发布（`1.4.0-beta.1`）排在同号正式版之前。认不出来的返回 None。
pub fn compare_versions(a: &str, b: &str) -> Option<CmpOrdering> {
    fn parse(value: &str) -> Option<(Vec<u64>, Option<String>)> {
        let value = value.trim().trim_start_matches(['v', 'V']);
        let value = value.split('+').next().unwrap_or(value);
        let (core, pre) = match value.split_once('-') {
            Some((core, pre)) if !pre.is_empty() => (core, Some(pre.to_string())),
            Some((core, _)) => (core, None),
            None => (value, None),
        };
        let parts = core.split('.').map(|p| p.parse::<u64>().ok()).collect::<Option<Vec<_>>>()?;
        (!parts.is_empty()).then_some((parts, pre))
    }
    fn cmp_pre(a: &str, b: &str) -> CmpOrdering {
        let (mut x, mut y) = (a.split('.'), b.split('.'));
        loop {
            match (x.next(), y.next()) {
                (None, None) => return CmpOrdering::Equal,
                (None, Some(_)) => return CmpOrdering::Less,
                (Some(_), None) => return CmpOrdering::Greater,
                (Some(p), Some(q)) => {
                    let order = match (p.parse::<u64>(), q.parse::<u64>()) {
                        (Ok(m), Ok(n)) => m.cmp(&n),
                        (Ok(_), Err(_)) => CmpOrdering::Less,
                        (Err(_), Ok(_)) => CmpOrdering::Greater,
                        _ => p.cmp(q),
                    };
                    if order != CmpOrdering::Equal {
                        return order;
                    }
                }
            }
        }
    }
    let (mut a_parts, a_pre) = parse(a)?;
    let (mut b_parts, b_pre) = parse(b)?;
    let len = a_parts.len().max(b_parts.len());
    a_parts.resize(len, 0);
    b_parts.resize(len, 0);
    Some(a_parts.cmp(&b_parts).then_with(|| match (&a_pre, &b_pre) {
        (None, None) => CmpOrdering::Equal,
        (None, Some(_)) => CmpOrdering::Greater,
        (Some(_), None) => CmpOrdering::Less,
        (Some(p), Some(q)) => cmp_pre(p, q),
    }))
}

// ------------------------------------------------------------ 检查

fn agent(app: &AppHandle) -> ureq::Agent {
    // 只限单次读的时间，不限总时长：慢网速下一百多 MB 的安装包不能下到一半被掐掉
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(30))
        .user_agent(&format!("Gandi3-Desktop/{}", current_version(app)))
        .build()
}

#[derive(Deserialize)]
struct LatestResponse {
    #[serde(default)]
    update_available: bool,
    #[serde(default)]
    forced: bool,
    latest: Option<ReleaseJson>,
}

#[derive(Deserialize)]
struct ReleaseJson {
    version: String,
    #[serde(default)]
    changelog: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    artifact: Option<ArtifactJson>,
}

#[derive(Deserialize)]
struct ArtifactJson {
    #[serde(default)]
    file_name: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    size: Option<u64>,
    #[serde(default)]
    sha256: Option<String>,
}

fn query_encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn fetch_latest(app: &AppHandle, base: &str, channel: &str) -> Result<LatestResponse, String> {
    let url = format!(
        "{base}/api/releases/latest?platform={}&channel={}&current={}&arch={}",
        platform(),
        query_encode(channel),
        query_encode(&current_version(app)),
        arch()
    );
    match agent(app).get(&url).call() {
        Ok(resp) => resp.into_json::<LatestResponse>().map_err(|_| "更新服务返回的内容看不懂".to_string()),
        Err(ureq::Error::Status(code, _)) => Err(format!("更新服务暂时不可用（{code}）")),
        Err(_) => Err("连不上更新服务，请检查网络".to_string()),
    }
}

// A check can start in Ready, then finish after the user starts installing.
// Recheck under the same lock used to apply the reply, including network errors.
fn apply_check_result(
    inner: &mut Inner,
    before: Phase,
    current: &str,
    manual: bool,
    result: Result<LatestResponse, String>,
) -> Option<bool> {
    if matches!(inner.phase, Phase::Downloading | Phase::Installing) {
        return None;
    }
    inner.prefs.last_checked = Some(now_ms());
    let mut notify = false;
    match result {
        Err(message) => {
            inner.error = Some(message);
            inner.phase = match before {
                Phase::Available | Phase::Ready if inner.latest.is_some() => before,
                _ => Phase::Error,
            };
        }
        Ok(resp) => {
            let newer = resp.latest.filter(|r| {
                resp.update_available
                    && compare_versions(&r.version, current) == Some(CmpOrdering::Greater)
            });
            match newer {
                None => {
                    inner.latest = None;
                    inner.installer = None;
                    inner.phase = Phase::Latest;
                }
                Some(release) => {
                    let artifact = release.artifact.unwrap_or(ArtifactJson { file_name: None, url: None, size: None, sha256: None });
                    let url = artifact.url.filter(|u| u.starts_with("https://") || u.starts_with("http://"));
                    let sha256 = artifact
                        .sha256
                        .map(|v| v.trim().to_ascii_lowercase())
                        .filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()));
                    let version = normalize_version(&release.version);
                    let skipped = release_is_suppressed(
                        manual,
                        resp.forced,
                        inner.prefs.skipped_version.as_deref(),
                        &version,
                    );
                    if skipped {
                        inner.latest = None;
                        inner.progress = None;
                        inner.error = None;
                        inner.installer = None;
                        inner.phase = Phase::Idle;
                    } else {
                        let same_as_ready = inner.phase == Phase::Ready
                            && inner.latest.as_ref().map(|l| l.view.version.as_str()) == Some(version.as_str());
                        inner.latest = Some(Latest {
                            view: LatestView {
                                version: version.clone(),
                                changelog: release.changelog.unwrap_or_default(),
                                published_at: release.published_at,
                                forced: resp.forced,
                                file_name: artifact.file_name,
                                size: artifact.size,
                                url,
                            },
                            sha256,
                        });
                        if !same_as_ready {
                            inner.installer = None;
                            inner.phase = Phase::Available;
                        }
                        let already = inner.notified.as_deref() == Some(version.as_str());
                        if !manual && (resp.forced || !already) {
                            inner.notified = Some(version);
                            notify = true;
                        }
                    }
                }
            }
        }
    }
    Some(notify)
}

/// 查一次。`manual` 是用户点了「检查更新」：会忽略「跳过此版本」，也不发提醒（界面自己会显示结果）。
fn check_blocking(app: &AppHandle, manual: bool) -> UpdateView {
    let updater = app.state::<Updater>();
    let Some(base) = api_base() else {
        lock(&updater.inner).phase = Phase::Disabled;
        emit(app);
        return snapshot(app);
    };
    if updater.checking.swap(true, Ordering::SeqCst) {
        return snapshot(app);
    }
    let (channel, before) = {
        let mut inner = lock(&updater.inner);
        // 下载中、装的时候不查，免得把正在用的结果换掉
        if matches!(inner.phase, Phase::Downloading | Phase::Installing) {
            drop(inner);
            updater.checking.store(false, Ordering::SeqCst);
            return snapshot(app);
        }
        let before = inner.phase;
        if !matches!(inner.phase, Phase::Ready) {
            inner.phase = Phase::Checking;
        }
        inner.error = None;
        (inner.prefs.channel.clone(), before)
    };
    emit(app);

    let result = fetch_latest(app, &base, &channel);
    let current = current_version(app);
    let applied = {
        let mut inner = lock(&updater.inner);
        apply_check_result(&mut inner, before, &current, manual, result)
            .map(|notify| (notify, inner.prefs.clone()))
    };
    let Some((notify, prefs)) = applied else {
        updater.checking.store(false, Ordering::SeqCst);
        return snapshot(app);
    };
    save_prefs(app, &prefs);
    updater.checking.store(false, Ordering::SeqCst);
    emit(app);
    let view = snapshot(app);
    if notify {
        notify_windows(app, &view);
    }
    view
}

/// 提醒发给一个窗口：有焦点的那个，没有就项目管理器，再没有就随便一个编辑器。强制更新发给所有窗口。
fn notify_windows(app: &AppHandle, view: &UpdateView) {
    let forced = view.latest.as_ref().is_some_and(|l| l.forced);
    if forced {
        let _ = app.emit(NOTIFY_EVENT, view.clone());
        return;
    }
    let windows = app.webview_windows();
    let target = windows
        .iter()
        .find(|(_, w)| w.is_focused().unwrap_or(false))
        .map(|(label, _)| label.clone())
        .or_else(|| windows.contains_key("launcher").then(|| "launcher".to_string()))
        .or_else(|| windows.keys().find(|l| l.starts_with("editor-")).cloned());
    if let Some(label) = target {
        let _ = app.emit_to(label.as_str(), NOTIFY_EVENT, view.clone());
    }
}

/// 启动时调：清掉装过的旧安装包，读偏好，起后台定时检查（启动 8 秒后一次，之后每 6 小时）。
pub fn start(app: AppHandle) {
    cleanup_old_installers(&current_version(&app));
    {
        let updater = app.state::<Updater>();
        let mut inner = lock(&updater.inner);
        inner.prefs = load_prefs(&app);
        if api_base().is_none() {
            inner.phase = Phase::Disabled;
        }
    }
    if api_base().is_none() {
        return;
    }
    thread::spawn(move || {
        thread::sleep(FIRST_CHECK_DELAY);
        let mut first = true;
        loop {
            let (auto, last) = {
                let updater = app.state::<Updater>();
                let inner = lock(&updater.inner);
                (inner.prefs.auto_check, inner.prefs.last_checked)
            };
            // 每分钟看一眼到没到点，而不是睡 6 小时：电脑睡眠醒来后也能按时查
            let due = first || last.map_or(true, |t| now_ms().saturating_sub(t) >= CHECK_INTERVAL_MS);
            if auto && due {
                check_blocking(&app, false);
            }
            first = false;
            thread::sleep(Duration::from_secs(60));
        }
    });
}

// ------------------------------------------------------------ 下载

fn update_dir() -> PathBuf {
    std::env::temp_dir().join(UPDATE_DIR)
}

fn installer_path(version: &str) -> PathBuf {
    let safe: String = version
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
        .collect();
    update_dir().join(format!("Gandi3-{safe}-setup.exe"))
}

fn looks_like_installer(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else { return false };
    if meta.len() < MIN_INSTALLER_BYTES {
        return false;
    }
    let mut magic = [0u8; 2];
    fs::File::open(path).and_then(|mut f| f.read_exact(&mut magic)).is_ok() && &magic == b"MZ"
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn file_sha256(path: &Path) -> Option<String> {
    let mut file = fs::File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buffer).ok()?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    Some(hex(hasher.finalize().as_slice()))
}

fn set_progress(app: &AppHandle, progress: Progress, force: bool) {
    let updater = app.state::<Updater>();
    let should_emit = {
        let mut inner = lock(&updater.inner);
        inner.progress = Some(progress);
        let due = inner.last_emit.map_or(true, |t| t.elapsed() >= Duration::from_millis(100));
        if due || force {
            inner.last_emit = Some(Instant::now());
        }
        due || force
    };
    if should_emit {
        emit(app);
    }
}

fn download_blocking(
    app: &AppHandle,
    url: &str,
    version: &str,
    sha256: Option<&str>,
    expected_size: Option<u64>,
) -> Result<PathBuf, String> {
    let cancel = &app.state::<Updater>().cancel;
    let target = installer_path(version);
    if looks_like_installer(&target) {
        // 之前下好的（比如上次点了「以后再说」）：有 sha256 就重新核一遍，旧的或被改过的不能装
        match sha256 {
            Some(expected) if file_sha256(&target).as_deref() != Some(expected) => {
                let _ = fs::remove_file(&target);
            }
            _ => return Ok(target),
        }
    }
    fs::create_dir_all(update_dir()).map_err(|e| format!("无法创建更新目录：{e}"))?;
    let partial = target.with_extension("download");
    let _ = fs::remove_file(&partial);

    let response = match agent(app).get(url).call() {
        Ok(r) => r,
        Err(ureq::Error::Status(code, _)) => return Err(format!("下载失败（{code}）")),
        Err(_) => return Err("下载失败，请检查网络".to_string()),
    };
    let total = response.header("Content-Length").and_then(|v| v.parse::<u64>().ok()).or(expected_size);
    let mut reader = response.into_reader();
    let mut file = fs::File::create(&partial).map_err(|e| format!("无法写入安装包：{e}"))?;
    let mut buffer = vec![0u8; 64 * 1024];
    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    let fail = |message: String| {
        let _ = fs::remove_file(&partial);
        Err(message)
    };
    set_progress(app, Progress { downloaded, total }, true);
    loop {
        if cancel.load(Ordering::SeqCst) {
            drop(file);
            return fail("已取消下载".to_string());
        }
        let n = match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(n) => n,
            Err(_) => {
                drop(file);
                return fail("下载中断了，请重试".to_string());
            }
        };
        if let Err(e) = file.write_all(&buffer[..n]) {
            drop(file);
            return fail(format!("保存安装包失败：{e}"));
        }
        hasher.update(&buffer[..n]);
        downloaded += n as u64;
        set_progress(app, Progress { downloaded, total }, false);
    }
    set_progress(app, Progress { downloaded, total }, true);
    if let Err(e) = file.flush() {
        drop(file);
        return fail(format!("保存安装包失败：{e}"));
    }
    drop(file);

    if total.is_some_and(|t| t != downloaded) || expected_size.is_some_and(|t| t != downloaded) {
        return fail("安装包没下载完整，请重试".to_string());
    }
    if let Some(expected) = sha256 {
        if hex(hasher.finalize().as_slice()) != expected {
            return fail("安装包校验失败，请重新下载".to_string());
        }
    }
    if !looks_like_installer(&partial) {
        return fail("下载到的不是有效的安装包".to_string());
    }
    let _ = fs::remove_file(&target);
    fs::rename(&partial, &target).map_err(|e| format!("准备安装包失败：{e}"))?;
    Ok(target)
}

/// 装过的旧安装包（版本不比当前新）留着没用，启动时删掉。
fn cleanup_old_installers(current: &str) {
    let Ok(entries) = fs::read_dir(update_dir()) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(version) = name
            .strip_prefix("Gandi3-")
            .and_then(|rest| rest.strip_suffix("-setup.exe").or_else(|| rest.strip_suffix("-setup.download")))
        else {
            continue;
        };
        if compare_versions(version, current).is_some_and(|o| o != CmpOrdering::Greater) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

// ------------------------------------------------------------ 安装

/// 程序退出时（`RunEvent::Exit`）调：有等着装的安装包就启动它。
pub fn on_exit(app: &AppHandle) {
    let pending = lock(&app.state::<Updater>().install_pending).take();
    if let Some(path) = pending {
        let _ = launch_after_exit(&path, std::process::id());
    }
}

#[cfg(target_os = "windows")]
fn launch_after_exit(installer: &Path, pid: u32) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // PowerShell 单引号字符串里只有 ' 要转义（写成 ''）。
    // 安装包参数：/UPDATE 更新模式（不问选项、装到原位置、不重建快捷方式），/R 装完重新打开 Gandi 3，/P 只显示进度。
    // 定制安装器（installer/）把 /UPDATE、/R 当作 --update、--relaunch，/P 忽略；旧的 NSIS 安装包也认这三个，
    // 所以新旧安装包都能这样调用。
    let quoted = installer.to_string_lossy().replace('\'', "''");
    let script = format!(
        "$ErrorActionPreference='SilentlyContinue'; Wait-Process -Id {pid} -Timeout 30; Start-Process -FilePath '{quoted}' -ArgumentList '/P','/R','/UPDATE'"
    );
    Command::new("powershell")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("启动安装程序失败：{e}"))?;
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn launch_after_exit(_installer: &Path, _pid: u32) -> Result<(), String> {
    Err("这个系统上还不能自动安装".to_string())
}

// ------------------------------------------------------------ 命令

#[tauri::command]
pub fn update_get_state(app: AppHandle) -> UpdateView {
    snapshot(&app)
}

#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<UpdateView, String> {
    tauri::async_runtime::spawn_blocking(move || check_blocking(&app, true))
        .await
        .map_err(|e| format!("检查更新失败：{e}"))
}

#[tauri::command]
pub async fn update_download(app: AppHandle) -> Result<UpdateView, String> {
    if !CAN_INSTALL {
        return Err("这个系统上还不能自动安装，请到官网下载新版本".to_string());
    }
    let (url, version, sha256, size) = {
        let updater = app.state::<Updater>();
        let mut inner = lock(&updater.inner);
        match inner.phase {
            Phase::Ready | Phase::Downloading | Phase::Installing => {
                drop(inner);
                return Ok(snapshot(&app));
            }
            Phase::Available => {}
            _ => return Err("现在没有可以下载的新版本".to_string()),
        }
        let Some(latest) = inner.latest.clone() else {
            return Err("现在没有可以下载的新版本".to_string());
        };
        let Some(url) = latest.view.url.clone() else {
            return Err("这个版本还没有安装包".to_string());
        };
        inner.phase = Phase::Downloading;
        inner.progress = None;
        inner.error = None;
        updater.cancel.store(false, Ordering::SeqCst);
        (url, latest.view.version.clone(), latest.sha256.clone(), latest.view.size)
    };
    emit(&app);
    let worker = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        download_blocking(&worker, &url, &version, sha256.as_deref(), size)
    })
    .await
    .map_err(|e| format!("下载失败：{e}"))
    .and_then(|r| r);
    {
        let updater = app.state::<Updater>();
        let mut inner = lock(&updater.inner);
        inner.progress = None;
        match result {
            Ok(path) => {
                inner.installer = Some(path);
                inner.phase = Phase::Ready;
            }
            Err(message) => {
                inner.phase = Phase::Available;
                // 用户自己取消的不算出错
                inner.error = (!updater.cancel.load(Ordering::SeqCst)).then_some(message);
            }
        }
    }
    emit(&app);
    Ok(snapshot(&app))
}

#[tauri::command]
pub fn update_cancel(app: AppHandle) {
    app.state::<Updater>().cancel.store(true, Ordering::SeqCst);
}

/// 关掉所有窗口后安装。编辑器有没保存的改动会先问；有人点了取消，前端调 `update_abort_install`。
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    let path = {
        let updater = app.state::<Updater>();
        let mut inner = lock(&updater.inner);
        if inner.phase != Phase::Ready {
            return Err("安装包还没准备好".to_string());
        }
        let Some(path) = inner.installer.clone() else {
            return Err("安装包还没准备好".to_string());
        };
        // 只运行这里下载、放在更新目录里的文件
        let dir = fs::canonicalize(update_dir()).map_err(|_| "安装包不见了，请重新下载".to_string())?;
        let file = fs::canonicalize(&path).map_err(|_| "安装包不见了，请重新下载".to_string())?;
        if file.parent() != Some(dir.as_path()) || !looks_like_installer(&file) {
            inner.installer = None;
            inner.phase = Phase::Available;
            drop(inner);
            emit(&app);
            return Err("安装包无效，请重新下载".to_string());
        }
        inner.phase = Phase::Installing;
        file
    };
    *lock(&app.state::<Updater>().install_pending) = Some(path);
    emit(&app);
    for (_, win) in app.webview_windows() {
        let _ = win.close();
    }
    Ok(())
}

#[tauri::command]
pub fn update_abort_install(app: AppHandle) {
    let had = lock(&app.state::<Updater>().install_pending).take().is_some();
    if had {
        {
            let updater = app.state::<Updater>();
            let mut inner = lock(&updater.inner);
            if inner.phase == Phase::Installing {
                inner.phase = Phase::Ready;
            }
        }
        emit(&app);
    }
}

#[tauri::command]
pub fn update_skip(app: AppHandle, version: String) -> Result<(), String> {
    {
        let updater = app.state::<Updater>();
        let mut inner = lock(&updater.inner);
        skip_release(&mut inner, &version).map_err(str::to_string)?;
        let prefs = inner.prefs.clone();
        drop(inner);
        save_prefs(&app, &prefs);
    }
    emit(&app);
    Ok(())
}

#[tauri::command]
pub fn update_set_auto_check(app: AppHandle, on: bool) {
    {
        let updater = app.state::<Updater>();
        let mut inner = lock(&updater.inner);
        inner.prefs.auto_check = on;
        let prefs = inner.prefs.clone();
        drop(inner);
        save_prefs(&app, &prefs);
    }
    emit(&app);
}

/// 换渠道（正式版 / 测试版）后立刻按新渠道查一次。
#[tauri::command]
pub async fn update_set_channel(app: AppHandle, channel: String) -> Result<UpdateView, String> {
    let channel = if channel == "beta" { "beta" } else { "stable" }.to_string();
    {
        let updater = app.state::<Updater>();
        let mut inner = lock(&updater.inner);
        if matches!(inner.phase, Phase::Downloading | Phase::Installing) {
            return Err("正在更新，稍后再换".to_string());
        }
        inner.prefs.channel = channel;
        if inner.phase != Phase::Disabled {
            inner.phase = Phase::Idle;
        }
        inner.latest = None;
        inner.installer = None;
        inner.error = None;
        let prefs = inner.prefs.clone();
        drop(inner);
        save_prefs(&app, &prefs);
    }
    emit(&app);
    update_check(app).await
}

#[cfg(test)]
mod tests {
    use super::{
        apply_check_result, compare_versions, release_is_suppressed, skip_release, Latest, LatestResponse,
        LatestView, Phase, Progress, ReleaseJson, Updater,
    };
    use std::{cmp::Ordering::*, path::PathBuf};

    #[test]
    fn compares_versions() {
        assert_eq!(compare_versions("1.3.2", "1.3.1"), Some(Greater));
        assert_eq!(compare_versions("1.3.1", "1.3.2"), Some(Less));
        assert_eq!(compare_versions("v1.3.2", "1.3.2"), Some(Equal));
        assert_eq!(compare_versions("1.10.0", "1.9.9"), Some(Greater));
        assert_eq!(compare_versions("1.4", "1.4.0"), Some(Equal));
        assert_eq!(compare_versions("1.4.0-beta.1", "1.4.0"), Some(Less));
        assert_eq!(compare_versions("1.4.0", "1.4.0-beta.1"), Some(Greater));
        assert_eq!(compare_versions("1.4.0-beta.2", "1.4.0-beta.10"), Some(Less));
        assert_eq!(compare_versions("1.4.0-alpha", "1.4.0-beta"), Some(Less));
        assert_eq!(compare_versions("0.2.0", "0.1.0"), Some(Greater));
        assert_eq!(compare_versions("abc", "1.0.0"), None);
    }

    #[test]
    fn skipped_release_is_hidden_only_for_automatic_checks() {
        assert!(release_is_suppressed(false, false, Some("1.2.0"), "1.2.0"));
        assert!(!release_is_suppressed(true, false, Some("1.2.0"), "1.2.0"));
        assert!(!release_is_suppressed(false, true, Some("1.2.0"), "1.2.0"));
        assert!(!release_is_suppressed(false, false, Some("1.2.0"), "1.3.0"));
    }

    #[test]
    fn skipping_visible_release_clears_the_update_state() {
        let updater = Updater::default();
        let mut inner = updater.inner.lock().unwrap();
        inner.phase = Phase::Available;
        inner.progress = None;
        inner.latest = Some(Latest {
            view: LatestView {
                version: "1.2.0".to_string(),
                changelog: String::new(),
                published_at: None,
                forced: false,
                file_name: None,
                size: None,
                url: None,
            },
            sha256: None,
        });

        skip_release(&mut inner, "v1.2.0").unwrap();

        assert!(inner.latest.is_none());
        assert!(inner.installer.is_none());
        assert!(inner.phase == Phase::Idle);
        assert_eq!(inner.prefs.skipped_version.as_deref(), Some("1.2.0"));
    }

    #[test]
    fn late_skip_cannot_hide_a_forced_update() {
        let updater = Updater::default();
        let mut inner = updater.inner.lock().unwrap();
        inner.phase = Phase::Available;
        inner.latest = Some(Latest {
            view: LatestView {
                version: "1.2.0".to_string(),
                changelog: String::new(),
                published_at: None,
                forced: true,
                file_name: None,
                size: None,
                url: None,
            },
            sha256: None,
        });

        assert!(skip_release(&mut inner, "v1.2.0").is_err());
        assert!(inner.latest.is_some());
        assert!(inner.phase == Phase::Available);
        assert!(inner.prefs.skipped_version.is_none());
    }

    #[test]
    fn skip_is_rejected_while_downloading_or_installing() {
        for phase in [Phase::Downloading, Phase::Installing] {
            let updater = Updater::default();
            let mut inner = updater.inner.lock().unwrap();
            inner.phase = phase;
            inner.latest = Some(Latest {
                view: LatestView {
                    version: "1.2.0".to_string(),
                    changelog: String::new(),
                    published_at: None,
                    forced: false,
                    file_name: None,
                    size: None,
                    url: None,
                },
                sha256: None,
            });

            assert!(skip_release(&mut inner, "v1.2.0").is_err());
            assert!(inner.latest.is_some());
            assert!(inner.phase == phase);
            assert!(inner.prefs.skipped_version.is_none());
        }
    }

    #[test]
    fn late_check_leaves_a_running_download_or_install_alone() {
        for phase in [Phase::Downloading, Phase::Installing] {
            let updater = Updater::default();
            let mut inner = updater.inner.lock().unwrap();
            inner.phase = phase;
            inner.latest = Some(Latest {
                view: LatestView {
                    version: "1.2.0".into(),
                    changelog: String::new(),
                    published_at: None,
                    forced: false,
                    file_name: None,
                    size: None,
                    url: None,
                },
                sha256: None,
            });
            let installer = PathBuf::from("Gandi3-1.2.0-setup.exe");
            if phase == Phase::Installing {
                inner.installer = Some(installer.clone());
                *updater.install_pending.lock().unwrap() = Some(installer.clone());
            } else {
                inner.progress = Some(Progress { downloaded: 42, total: Some(100) });
            }
            // The user skipped this version earlier, then found it through a manual check.
            inner.prefs.skipped_version = Some("1.2.0".into());
            inner.prefs.last_checked = Some(1);
            let reply = LatestResponse {
                update_available: true,
                forced: false,
                latest: Some(ReleaseJson {
                    version: "1.2.0".into(),
                    changelog: None,
                    published_at: None,
                    artifact: None,
                }),
            };
            let before = if phase == Phase::Installing { Phase::Ready } else { Phase::Available };
            assert_eq!(apply_check_result(&mut inner, before, "1.0.0", false, Ok(reply)), None);
            assert_eq!(apply_check_result(&mut inner, before, "1.0.0", false, Err("offline".into())), None);
            assert!(inner.phase == phase);
            assert_eq!(inner.latest.as_ref().map(|l| l.view.version.as_str()), Some("1.2.0"));
            assert_eq!(inner.prefs.last_checked, Some(1));
            assert!(inner.error.is_none());
            if phase == Phase::Installing {
                assert_eq!(inner.installer.as_ref(), Some(&installer));
                assert_eq!(updater.install_pending.lock().unwrap().as_ref(), Some(&installer));
            } else {
                assert_eq!(inner.progress.map(|p| p.downloaded), Some(42));
            }
        }
    }
}
