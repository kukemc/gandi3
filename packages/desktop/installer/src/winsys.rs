//! Windows 上跟系统打交道的部分：HKCU 注册表、快捷方式、占用检测、延时删除。
use crate::{APP_EXE, APP_NAME, PUBLISHER, UNINSTALL_EXE, VERSION};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
use winreg::RegKey;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Gandi3";
const SB3_PROGID: &str = "Gandi3.sb3";

/// 卸载时自己所在的目录删不掉，退出后交给延时脚本。
static PENDING_DELETE: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

fn hidden(program: &str) -> Command {
    let mut cmd = Command::new(program);
    cmd.creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .current_dir(std::env::temp_dir());
    cmd
}

fn hkcu() -> RegKey {
    RegKey::predef(HKEY_CURRENT_USER)
}

/// 已安装的位置和版本（读卸载项）。
pub fn installed() -> (Option<String>, Option<String>) {
    let Ok(key) = hkcu().open_subkey_with_flags(UNINSTALL_KEY, KEY_READ) else {
        return (None, None);
    };
    let dir: Option<String> = key.get_value("InstallLocation").ok();
    let ver: Option<String> = key.get_value("DisplayVersion").ok();
    let dir = dir.filter(|d| Path::new(d).join(APP_EXE).is_file());
    (dir.clone(), dir.and(ver))
}

const LEGACY_UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Gandi 3";

/// 旧版（0.1.0，Tauri 自带的 NSIS 安装包）装在哪。
pub struct LegacyInstall {
    pub dir: PathBuf,
    pub exe: PathBuf,
    pub uninstaller: PathBuf,
    pub version: Option<String>,
}

pub fn legacy_install() -> Option<LegacyInstall> {
    let key = hkcu().open_subkey_with_flags(LEGACY_UNINSTALL_KEY, KEY_READ).ok()?;
    let raw: String = key.get_value("InstallLocation").ok()?;
    let dir = PathBuf::from(raw.trim().trim_matches('"'));
    let uninstaller = dir.join("uninstall.exe");
    if !uninstaller.is_file() {
        return None;
    }
    let main: String = key.get_value("MainBinaryName").unwrap_or_else(|_| "gandi3-desktop.exe".into());
    Some(LegacyInstall {
        exe: dir.join(main.trim().trim_matches('"')),
        uninstaller,
        version: key.get_value("DisplayVersion").ok(),
        dir,
    })
}

/// 静默运行旧版自己的卸载程序（/S 静默模式下不删用户数据）。`_?=` 让它就地运行、等它结束。
pub fn remove_legacy(old: &LegacyInstall) {
    let _ = hidden(&old.uninstaller.to_string_lossy())
        .arg("/S")
        .raw_arg(format!("_?={}", old.dir.display()))
        .status();
    // `_?=` 模式下卸载程序删不掉它自己，目录也因此留着
    let _ = std::fs::remove_file(&old.uninstaller);
    let _ = std::fs::remove_dir(&old.dir);
    let _ = hkcu().delete_subkey_all(LEGACY_UNINSTALL_KEY);
}

/// 等某个进程退出（客户端「重启并安装」把自己的 pid 传进来），最多等 timeout。
pub fn wait_process_exit(pid: u32, timeout: std::time::Duration) {
    let script = format!("Wait-Process -Id {pid} -Timeout {} -ErrorAction SilentlyContinue", timeout.as_secs().max(1));
    let _ = hidden("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &script]).status();
}

/// 正在运行的 exe 映像不能以写方式打开 —— 用它判断「这一份」Gandi 3 是不是开着，不会误伤别处装的。
pub fn is_running(exe: &Path) -> bool {
    if !exe.is_file() {
        return false;
    }
    std::fs::OpenOptions::new().write(true).open(exe).is_err()
}

pub fn register_uninstall(dir: &Path, total_bytes: u64) -> std::io::Result<()> {
    let (key, _) = hkcu().create_subkey(UNINSTALL_KEY)?;
    let exe = dir.join(APP_EXE);
    let uninst = dir.join(UNINSTALL_EXE);
    key.set_value("DisplayName", &APP_NAME)?;
    key.set_value("DisplayVersion", &VERSION)?;
    key.set_value("Publisher", &PUBLISHER)?;
    key.set_value("DisplayIcon", &format!("\"{}\",0", exe.display()))?;
    key.set_value("InstallLocation", &dir.to_string_lossy().to_string())?;
    key.set_value("UninstallString", &format!("\"{}\"", uninst.display()))?;
    key.set_value("QuietUninstallString", &format!("\"{}\" --uninstall", uninst.display()))?;
    key.set_value("EstimatedSize", &((total_bytes / 1024) as u32))?;
    key.set_value("NoModify", &1u32)?;
    key.set_value("NoRepair", &1u32)?;
    Ok(())
}

pub fn associate_sb3(exe: &Path) -> std::io::Result<()> {
    let classes = hkcu().create_subkey(r"Software\Classes")?.0;
    let (ext, _) = classes.create_subkey(".sb3")?;
    ext.set_value("", &SB3_PROGID)?;
    ext.set_value("Content Type", &"application/x.scratch.sb3")?;
    ext.create_subkey("OpenWithProgids")?.0.set_value(SB3_PROGID, &"")?;

    let (prog, _) = classes.create_subkey(SB3_PROGID)?;
    prog.set_value("", &"Gandi 3 Project")?;
    prog.create_subkey("DefaultIcon")?.0.set_value("", &format!("\"{}\",0", exe.display()))?;
    prog.create_subkey(r"shell\open\command")?
        .0
        .set_value("", &format!("\"{}\" \"%1\"", exe.display()))?;
    notify_assoc_changed();
    Ok(())
}

fn notify_assoc_changed() {
    // SHChangeNotify(SHCNE_ASSOCCHANGED)，免得资源管理器里图标要重启才变。
    let _ = hidden("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Add-Type -Namespace W -Name S -MemberDefinition '[DllImport(\"shell32.dll\")] public static extern void SHChangeNotify(int e,int f,System.IntPtr a,System.IntPtr b);'; [W.S]::SHChangeNotify(0x08000000,0,[IntPtr]::Zero,[IntPtr]::Zero)",
        ])
        .spawn();
}

fn special_folder(name: &str) -> PathBuf {
    let out = hidden("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            &format!("[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetFolderPath('{name}')"),
        ])
        .stdout(Stdio::piped())
        .output();
    match out {
        Ok(o) if o.status.success() => PathBuf::from(String::from_utf8_lossy(&o.stdout).trim()),
        _ => PathBuf::new(),
    }
}

pub fn desktop_lnk() -> PathBuf {
    special_folder("Desktop").join(format!("{APP_NAME}.lnk"))
}

pub fn start_menu_lnk() -> PathBuf {
    special_folder("Programs").join(format!("{APP_NAME}.lnk"))
}

pub fn create_shortcut(lnk: &Path, target: &Path) -> std::io::Result<()> {
    if lnk.as_os_str().is_empty() || lnk.parent().map_or(true, |p| p.as_os_str().is_empty()) {
        return Err(std::io::Error::new(std::io::ErrorKind::NotFound, "找不到系统文件夹"));
    }
    if let Some(parent) = lnk.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let script = r#"
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:G3_LNK)
$s.TargetPath = $env:G3_TARGET
$s.WorkingDirectory = $env:G3_WORKDIR
$s.IconLocation = "$($env:G3_TARGET),0"
$s.Description = 'Gandi 3'
$s.Save()
"#;
    let status = hidden("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .env("G3_LNK", lnk)
        .env("G3_TARGET", target)
        .env("G3_WORKDIR", target.parent().unwrap_or(Path::new(".")))
        .status()?;
    if status.success() && lnk.is_file() {
        Ok(())
    } else {
        Err(std::io::Error::other("powershell 没能写出快捷方式"))
    }
}

fn remove_cli_shim(install_dir: &Path) {
    // 桌面版启动时会在 %LOCALAPPDATA%\Gandi3\bin 放 gandi 命令垫片并把它加进用户 PATH（见 src-tauri/src/cli.rs）。
    // 只有垫片指向这次要删的安装目录时才动它：开发者机器上它常指向源码里的 packages/cli，别误删。
    let Ok(local) = std::env::var("LOCALAPPDATA") else { return };
    let bin = PathBuf::from(local).join("Gandi3").join("bin");
    let want = install_dir.to_string_lossy().trim_end_matches('\\').to_ascii_lowercase();
    let ours = std::fs::read_to_string(bin.join("gandi.cmd"))
        .map(|body| body.to_ascii_lowercase().contains(&want))
        .unwrap_or(false);
    if !ours {
        return;
    }
    let _ = std::fs::remove_file(bin.join("gandi.cmd"));
    let _ = std::fs::remove_file(bin.join("gandi"));
    let _ = std::fs::remove_dir(&bin);
    if let Some(parent) = bin.parent() {
        let _ = std::fs::remove_dir(parent);
    }
    let script = r#"
$norm = { param($p) $p.Trim().Trim('"').TrimEnd('\').ToLowerInvariant() }
$want = & $norm $env:G3_BIN
$cur = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($null -eq $cur) { exit 0 }
$rest = @($cur -split ';' | Where-Object { $_ -ne '' -and (& $norm $_) -ne $want })
$next = $rest -join ';'
if ($next -ne $cur) { [Environment]::SetEnvironmentVariable('Path', $next, 'User') }
"#;
    let _ = hidden("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .env("G3_BIN", &bin)
        .status();
}

fn remove_assoc(exe: &Path) {
    let Ok(classes) = hkcu().open_subkey(r"Software\Classes") else { return };
    let ours = classes
        .open_subkey(format!(r"{SB3_PROGID}\shell\open\command"))
        .and_then(|k| k.get_value::<String, _>(""))
        .map(|cmd| cmd.to_ascii_lowercase().contains(&exe.to_string_lossy().to_ascii_lowercase()))
        .unwrap_or(false);
    if !ours {
        return;
    }
    let _ = classes.delete_subkey_all(SB3_PROGID);
    if let Ok((ext, _)) = classes.create_subkey(".sb3") {
        let _ = ext.open_subkey_with_flags("OpenWithProgids", winreg::enums::KEY_ALL_ACCESS)
            .and_then(|k| k.delete_value(SB3_PROGID));
        if ext.get_value::<String, _>("").map(|v| v == SB3_PROGID).unwrap_or(false) {
            let _ = ext.delete_value("");
        }
    }
    notify_assoc_changed();
}

fn remove_lnk_if_ours(lnk: PathBuf) {
    // 快捷方式名字是我们起的，同名就当是我们的。
    if lnk.is_file() {
        let _ = std::fs::remove_file(lnk);
    }
}

pub fn uninstall(dir: &Path, remove_user_data: bool) -> Result<(), String> {
    let exe = dir.join(APP_EXE);
    if !exe.is_file() && !dir.join(UNINSTALL_EXE).is_file() {
        return Err(format!("在 {} 没找到 Gandi 3", dir.display()));
    }
    remove_lnk_if_ours(desktop_lnk());
    remove_lnk_if_ours(start_menu_lnk());
    remove_assoc(&exe);
    remove_cli_shim(dir);
    let _ = hkcu().delete_subkey_all(UNINSTALL_KEY);

    // 安装目录里除了正在跑的 uninstall.exe 都能当场删；剩下的退出后删。
    let me = std::env::current_exe().ok();
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if me.as_deref().map_or(false, |m| same_file(m, &p)) {
                continue;
            }
            let _ = if p.is_dir() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) };
        }
    }
    let mut pending = PENDING_DELETE.lock().unwrap();
    pending.push(dir.to_path_buf());

    if remove_user_data {
        // 作品文件本身都在用户自己选的地方，不碰；这里只是最近列表、设置和 WebView 缓存。
        for var in ["APPDATA", "LOCALAPPDATA"] {
            if let Ok(base) = std::env::var(var) {
                let p = PathBuf::from(base).join("ink.kuke.gandi3");
                if p.is_dir() && std::fs::remove_dir_all(&p).is_err() {
                    pending.push(p);
                }
            }
        }
    }
    Ok(())
}

fn same_file(a: &Path, b: &Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(x), Ok(y)) => x == y,
        _ => false,
    }
}

/// 进程退出几秒后由隐藏的 cmd 删掉这些目录。
pub fn delete_later(extra: &[PathBuf]) {
    let mut all: Vec<PathBuf> = extra.to_vec();
    all.extend(PENDING_DELETE.lock().unwrap().drain(..));
    let parts: Vec<String> = all
        .iter()
        .filter(|p| p.exists())
        .map(|p| format!("rmdir /s /q \"{}\"", p.display()))
        .collect();
    if parts.is_empty() {
        return;
    }
    let cmdline = format!("ping -n 4 127.0.0.1 >nul & {}", parts.join(" & "));
    let _ = hidden("cmd").arg("/c").raw_arg(&cmdline).spawn();
}
