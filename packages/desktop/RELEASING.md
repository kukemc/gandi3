# 桌面版发版与自动更新

## 自动更新怎么工作

- 客户端启动 8 秒后问一次更新服务 `GET {GANDI_UPDATE_API}/api/releases/latest?platform=windows&channel=stable&current=<当前版本>&arch=x64`，
  之后每 6 小时一次（电脑睡眠醒来到点也会查）。用户可以在设置「客户端设置 → 版本更新」里关掉自动检查、切换正式版 / 测试版，
  项目管理器页脚的版本号点一下也是「检查更新」。
- 有新版本时只在一个窗口里弹窗（有焦点的那个，没有就项目管理器）。「跳过此版本」之后自动检查不再提醒这个版本，手动检查照样能看到。
- 服务器标了最低支持版本、当前版本比它旧时（`forced`），弹窗不能关、不能跳过。
- 下载走安装包的固定地址（会 302 到对象存储），边下边算 sha256，大小或 sha256 对不上就删掉重下；文件头不是 `MZ` 的也不装。
  安装包放在系统临时目录的 `Gandi3Update\`，装过的旧包下次启动时删掉。
- 「重启并安装」先关掉所有窗口（有没保存的作品会先问，点了取消就撤销这次安装），程序退出后用 `/P /R /UPDATE` 运行安装包：
  只显示进度、装到原来的位置（快捷方式和 .sb3 关联照旧）、装完重新打开 Gandi 3。
- 安装包是定制安装器（`installer/`，`pnpm build:installer` 打），不是 Tauri 自带的 NSIS。它也认 `--update` / `--relaunch` /
  `--wait-pid <pid>`；遇到 0.1.0 留下的 NSIS 安装会先静默运行旧卸载程序（不删作品和设置），再装到新位置。
- 更新服务地址在**构建时**给：环境变量 `GANDI_UPDATE_API`（比如 `https://gandi.kuke.ink/api/collab`）。不给就是不带自动更新的构建，
  设置里写明「这个版本没有配置更新服务」。运行时设同名环境变量可以覆盖（本机测试用）。
- 目前只有 Windows 能自己装；别的系统上检查到新版本时按钮是「前往下载」。

代码：原生 `src-tauri/src/updater.rs`，前端桥 `src/updateBridge.ts`，项目管理器 `src/launcher/LauncherUpdate.tsx`，
编辑器 `packages/editor/src/ui/DesktopUpdateDialog.tsx`（接口类型在 `packages/editor/src/client/mode.ts` 的 `HostDesktopUpdate`）。

## 发一个版本

1. 改版本号：`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`package.json` 三处一致。预发布写成 `0.2.0-beta.1`，自动发到测试版渠道。
2. 写更新日志 `release-notes/<版本>.md`。惯例：第一行「x.y.z 更新内容包括：」，下面每条「- 一句话」。
3. 提交后打 tag 推上去：

   ```
   git tag desktop-v0.2.0
   git push origin desktop-v0.2.0
   ```

   `.github/workflows/desktop-release.yml` 会打 Windows 安装包，建 GitHub Release `desktop-v0.2.0` 并上传，
   再用 `scripts/publish-release.mjs` 发到更新服务。也可以在 Actions 页手动跑（不勾「发布」就只打包，安装包在这次运行的 Artifacts 里）。

仓库要配的（Settings → Secrets and variables → Actions）：

| 名字 | 类型 | 说明 |
| --- | --- | --- |
| `GANDI_UPDATE_API` | variable | 编进客户端的更新服务地址。不配 = 打出来的客户端没有自动更新 |
| `GANDI_RELEASE_API` | variable | 发版接口地址，一般和上面一样。不配就只发 GitHub |
| `GANDI_RELEASE_TOKEN` | secret | 发版令牌（服务器上的 `RELEASES_TOKEN`） |
| `VITE_GANDI_*`、`VITE_COLLAB_URL` | variable | 编辑器连的站点服务，可选，含义见 `packages/editor/.env.example` |

本机手动发（比如补一个包）：

```
node packages/desktop/scripts/publish-release.mjs --api <服务地址> --platform windows --version 0.2.0 \
  --changelog packages/desktop/release-notes/0.2.0.md --artifact <安装包> --arch x64            # 预检，不改任何东西
  … --publish                                                                                   # 发布
node packages/desktop/scripts/publish-release.mjs --api <服务地址> --list                        # 看已有版本
node packages/desktop/scripts/publish-release.mjs --api <服务地址> --unpublish <id>              # 撤回
```

令牌放环境变量 `GANDI_RELEASE_TOKEN`，或 `packages/desktop/scripts/release-token.txt`（已被 git 忽略）。

## 本机测试更新流程

1. 用一个旧版本号构建并安装（比如把版本改成 `0.0.9`，`GANDI_UPDATE_API` 指向测试用的更新服务）。
2. 在更新服务上发一个更新的版本（`--channel beta` 可以不影响正式版用户）。
3. 打开客户端，设置里切到测试版，点「检查更新」。
