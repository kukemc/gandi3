//! Gandi 3 桌面版安装 / 卸载程序。
//!
//! 一个 exe 两种身份：
//! - 编进了 payload（scripts/build-installer.mjs 打出来的那份）→ 安装模式；
//! - payload 是空的（装进安装目录里的 uninstall.exe）或带 `--uninstall` → 卸载模式。
//!
//! 按「当前用户」安装（%LOCALAPPDATA%\Programs\Gandi 3），不要管理员权限；
//! 注册表只写 HKCU：卸载项、.sb3 关联。界面在 ui/，样式照项目管理器首页。
//!
//! 命令行（客户端自动更新用，见 src-tauri/src/updater.rs）：
//! - `--update`：更新模式。不问任何选项，装到已安装的位置（没装过就装默认位置），只显示进度；
//!   不动快捷方式和 .sb3 关联（用户当初怎么选的就怎么留）。
//! - `--relaunch`：装完自动打开 Gandi 3 并退出安装程序。
//! - `--wait-pid <pid>`：先等这个进程退出（最多 30 秒）再装，免得旧版还占着 exe。
//! - 兼容旧版（0.1.0，NSIS 安装包）客户端的自动更新参数：`/UPDATE` 同 `--update`，`/R` 同 `--relaunch`，`/P` 忽略。
//!
//! 从旧的 NSIS 安装迁移：装好之后静默运行旧卸载程序（只删旧程序文件、旧快捷方式和旧关联，不碰作品和设置），
//! 再按新安装器的方式建快捷方式、关联 .sb3。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod payload;
#[cfg(windows)]
mod winsys;

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const APP_NAME: &str = "Gandi 3";
pub const APP_EXE: &str = "Gandi 3.exe";
pub const UNINSTALL_EXE: &str = "uninstall.exe";
pub const PUBLISHER: &str = "KukeMC";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

static PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/payload.bin"));
static BUSY: AtomicBool = AtomicBool::new(false);

fn has_flag(flag: &str) -> bool {
    let alias = match flag {
        "--update" => Some("/UPDATE"),
        "--relaunch" => Some("/R"),
        _ => None,
    };
    std::env::args()
        .skip(1)
        .any(|a| a.eq_ignore_ascii_case(flag) || alias.is_some_and(|al| a.eq_ignore_ascii_case(al)))
}

fn is_uninstall_mode() -> bool {
    PAYLOAD.is_empty() || has_flag("--uninstall")
}

fn is_update_mode() -> bool {
    !is_uninstall_mode() && has_flag("--update")
}

fn wait_pid_arg() -> Option<u32> {
    let args: Vec<String> = std::env::args().collect();
    args.iter()
        .position(|a| a.eq_ignore_ascii_case("--wait-pid"))
        .and_then(|i| args.get(i + 1))
        .and_then(|v| v.parse().ok())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetupInfo {
    mode: &'static str,
    /// 更新模式：界面直接开始安装，不显示选项
    update: bool,
    /// 装完自动启动
    relaunch: bool,
    version: &'static str,
    default_dir: String,
    installed_dir: Option<String>,
    installed_version: Option<String>,
    payload_bytes: u64,
    install_bytes: u64,
    license: &'static str,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    done: u64,
    total: u64,
    file: String,
}

fn default_install_dir() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(r"C:\Program Files"));
    base.join("Programs").join(APP_NAME)
}

fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."))
}

#[tauri::command]
fn setup_info() -> SetupInfo {
    let uninstall = is_uninstall_mode();
    #[cfg(windows)]
    let (installed_dir, installed_version) = winsys::installed();
    #[cfg(not(windows))]
    let (installed_dir, installed_version): (Option<String>, Option<String>) = (None, None);

    // 只装过旧的 NSIS 版：当作升级，装到新安装器的默认位置，装完再清掉旧的
    #[cfg(windows)]
    let installed_version = if installed_dir.is_none() && !uninstall {
        winsys::legacy_install().and_then(|old| old.version)
    } else {
        installed_version
    };
    let default_dir = if uninstall {
        exe_dir().to_string_lossy().to_string()
    } else {
        installed_dir
            .clone()
            .unwrap_or_else(|| default_install_dir().to_string_lossy().to_string())
    };
    SetupInfo {
        mode: if uninstall { "uninstall" } else { "install" },
        update: is_update_mode(),
        relaunch: has_flag("--relaunch"),
        version: VERSION,
        default_dir,
        installed_dir,
        installed_version,
        payload_bytes: PAYLOAD.len() as u64,
        install_bytes: payload::total_size(PAYLOAD).unwrap_or(0),
        license: include_str!("../../../../LICENSE"),
    }
}

/// 目录要么不存在、要么是空的、要么里面已经装过 Gandi 3，免得把文件撒进用户随手选的「桌面」「文档」里。
#[tauri::command]
fn check_dir(dir: String) -> Result<(), String> {
    let path = PathBuf::from(dir.trim());
    if !path.is_absolute() {
        return Err("请选一个完整的路径".into());
    }
    if path.parent().is_none() {
        return Err("不能直接装在磁盘根目录".into());
    }
    if path.is_file() {
        return Err("这个路径是一个文件".into());
    }
    if path.is_dir() {
        let has_app = path.join(APP_EXE).is_file();
        let empty = std::fs::read_dir(&path).map(|mut d| d.next().is_none()).unwrap_or(false);
        if !has_app && !empty {
            return Err("这个文件夹里已经有别的东西了，换个空文件夹，或在后面加上 \\Gandi 3".into());
        }
    }
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct InstallOptions {
    dir: String,
    desktop_shortcut: bool,
    start_menu: bool,
    associate_sb3: bool,
    /// 更新：只换文件、刷新卸载项，不重建快捷方式和关联
    #[serde(default)]
    update: bool,
}

#[tauri::command]
async fn install(app: AppHandle, options: InstallOptions) -> Result<String, String> {
    if PAYLOAD.is_empty() {
        return Err("安装包不完整：里面没有程序文件".into());
    }
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err("正在安装".into());
    }
    let result = tauri::async_runtime::spawn_blocking(move || do_install(&app, options))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    BUSY.store(false, Ordering::SeqCst);
    result
}

fn do_install(app: &AppHandle, mut options: InstallOptions) -> Result<String, String> {
    check_dir(options.dir.clone())?;
    let dir = PathBuf::from(options.dir.trim());
    let exe = dir.join(APP_EXE);

    #[cfg(windows)]
    if winsys::is_running(&exe) {
        // 客户端「重启并安装」时旧进程可能还在收尾：更新模式多等一会儿
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(if options.update { 20 } else { 0 });
        while winsys::is_running(&exe) && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(300));
        }
        if winsys::is_running(&exe) {
            return Err("Gandi 3 还开着。先保存作品、关掉所有 Gandi 3 窗口，再点一次安装。".into());
        }
    }

    #[cfg(windows)]
    let legacy = winsys::legacy_install();
    #[cfg(windows)]
    if let Some(old) = &legacy {
        if winsys::is_running(&old.exe) {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(if options.update { 20 } else { 0 });
            while winsys::is_running(&old.exe) && std::time::Instant::now() < deadline {
                std::thread::sleep(std::time::Duration::from_millis(300));
            }
            if winsys::is_running(&old.exe) {
                return Err("Gandi 3 还开着。先保存作品、关掉所有 Gandi 3 窗口，再点一次安装。".into());
            }
        }
    }

    std::fs::create_dir_all(&dir).map_err(|e| format!("建不了安装目录：{e}"))?;
    let total = payload::total_size(PAYLOAD).map_err(|e| format!("安装包损坏：{e}"))?;
    let mut last_emit = std::time::Instant::now();
    payload::extract(PAYLOAD, &dir, |done, file| {
        if last_emit.elapsed().as_millis() >= 30 || done == total {
            last_emit = std::time::Instant::now();
            let _ = app.emit("setup://progress", Progress { done, total, file: file.to_string() });
        }
    })
    .map_err(|e| format!("写文件失败：{e}"))?;

    #[cfg(windows)]
    {
        winsys::register_uninstall(&dir, total).map_err(|e| format!("写卸载信息失败：{e}"))?;
        // 旧 NSIS 版：先让它自己的卸载程序把旧文件、旧快捷方式、旧关联清掉，再建新的（免得新建的同名快捷方式被它删掉）
        if let Some(old) = &legacy {
            let had_desktop = winsys::desktop_lnk().is_file();
            winsys::remove_legacy(old);
            if options.update {
                // 更新时用户没选过选项：开始菜单和 .sb3 关联照旧给，桌面快捷方式原来有才建
                options.update = false;
                options.start_menu = true;
                options.associate_sb3 = true;
                options.desktop_shortcut = had_desktop;
            }
        }
        if options.update {
            return Ok(exe.to_string_lossy().to_string());
        }
        if options.associate_sb3 {
            winsys::associate_sb3(&exe).map_err(|e| format!("关联 .sb3 失败：{e}"))?;
        }
        if options.start_menu {
            winsys::create_shortcut(&winsys::start_menu_lnk(), &exe)
                .map_err(|e| format!("创建开始菜单快捷方式失败：{e}"))?;
        }
        if options.desktop_shortcut {
            winsys::create_shortcut(&winsys::desktop_lnk(), &exe)
                .map_err(|e| format!("创建桌面快捷方式失败：{e}"))?;
        }
    }
    let _ = (options.desktop_shortcut, options.start_menu, options.associate_sb3);
    Ok(exe.to_string_lossy().to_string())
}

#[tauri::command]
async fn uninstall(remove_user_data: bool) -> Result<(), String> {
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err("正在卸载".into());
    }
    let result = tauri::async_runtime::spawn_blocking(move || do_uninstall(remove_user_data))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    BUSY.store(false, Ordering::SeqCst);
    result
}

fn do_uninstall(remove_user_data: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        let dir = winsys::installed().0.map(PathBuf::from).unwrap_or_else(exe_dir);
        if winsys::is_running(&dir.join(APP_EXE)) {
            return Err("Gandi 3 还开着。先保存作品、关掉所有 Gandi 3 窗口，再卸载。".into());
        }
        winsys::uninstall(&dir, remove_user_data)
    }
    #[cfg(not(windows))]
    {
        let _ = remove_user_data;
        Err("只支持 Windows".into())
    }
}

#[tauri::command]
fn launch(path: String) -> Result<(), String> {
    let exe = PathBuf::from(path);
    std::process::Command::new(&exe)
        .current_dir(exe.parent().unwrap_or(Path::new(".")))
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("启动失败：{e}"))
}

#[tauri::command]
fn quit(app: AppHandle) {
    if BUSY.load(Ordering::SeqCst) {
        return;
    }
    app.exit(0);
}

fn webview_data_dir() -> PathBuf {
    std::env::temp_dir().join(format!("gandi3-setup-{}", std::process::id()))
}

fn main() {
    if let Some(pid) = wait_pid_arg() {
        #[cfg(windows)]
        winsys::wait_process_exit(pid, std::time::Duration::from_secs(30));
        #[cfg(not(windows))]
        let _ = pid;
    }
    let data_dir = webview_data_dir();
    let data_dir_for_setup = data_dir.clone();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![setup_info, check_dir, install, uninstall, launch, quit])
        .setup(move |app| {
            let title = if is_uninstall_mode() {
                "卸载 Gandi 3"
            } else if is_update_mode() {
                "更新 Gandi 3"
            } else {
                "安装 Gandi 3"
            };
            WebviewWindowBuilder::new(app, "setup", WebviewUrl::App("index.html".into()))
                .title(title)
                .inner_size(760.0, 500.0)
                .resizable(false)
                .maximizable(false)
                .decorations(false)
                .shadow(true)
                .center()
                .visible(false)
                .data_directory(data_dir_for_setup.clone())
                .build()?;
            // 页面脚本加载完会自己 show（避免白屏闪一下）；万一脚本出错，兜底也要把窗口露出来。
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(2500));
                if let Some(w) = handle.get_webview_window("setup") {
                    if !w.is_visible().unwrap_or(true) {
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to start Gandi 3 setup");

    app.run(move |_handle, event| {
        if let tauri::RunEvent::Exit = event {
            // WebView2 进程退出后才删得掉它的缓存目录，交给一个延时的隐藏 cmd 去删。
            #[cfg(windows)]
            winsys::delete_later(&[data_dir.clone()]);
        }
    });
}
