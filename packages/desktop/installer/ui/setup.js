// Gandi 3 安装 / 卸载界面逻辑。不走打包器：纯脚本，靠 withGlobalTauri 注入的 window.__TAURI__。
(function () {
    'use strict';
    const T = window.__TAURI__;
    const invoke = T.core.invoke;
    const win = T.window.getCurrentWindow();
    const $ = (id) => document.getElementById(id);

    let info = null;
    let busy = false;
    let launchPath = '';

    const fmtSize = (n) => {
        if (!n) return '';
        if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
        return (n / 1024 / 1024).toFixed(n < 100 * 1024 * 1024 ? 1 : 0) + ' MB';
    };

    function show(step) {
        document.querySelectorAll('.step').forEach((el) => {
            el.hidden = el.dataset.step !== step;
        });
    }

    function setBusy(on) {
        busy = on;
        $('app').classList.toggle('is-busy', on);
        $('btn-close').disabled = on;
    }

    function setTitle(title, sub) {
        $('title').textContent = title;
        $('subtitle').textContent = sub;
    }

    // ---------- 窗口 ----------
    $('btn-min').addEventListener('click', () => win.minimize());
    $('btn-close').addEventListener('click', () => { if (!busy) invoke('quit'); });
    $('btn-done-close').addEventListener('click', () => invoke('quit'));
    $('btn-error-close').addEventListener('click', () => invoke('quit'));
    $('btn-uninstall-cancel').addEventListener('click', () => invoke('quit'));
    document.addEventListener('contextmenu', (e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'F5' || (e.ctrlKey && (e.key === 'r' || e.key === 'R'))) e.preventDefault();
    });

    // ---------- 安装位置 ----------
    let checkTimer = 0;
    async function validateDir() {
        const dir = $('dir').value.trim();
        const hint = $('dir-hint');
        try {
            await invoke('check_dir', {dir});
            $('dir').parentElement.classList.remove('is-bad');
            hint.classList.remove('is-bad');
            const same = info.installedDir && info.installedDir.toLowerCase() === dir.toLowerCase();
            hint.textContent = same
                ? `已装有 ${info.installedVersion || '旧版本'}，会原地覆盖升级，作品和设置都保留`
                : `需要约 ${fmtSize(info.installBytes)} 空间 · 只为当前用户安装，不需要管理员权限`;
            return true;
        } catch (err) {
            $('dir').parentElement.classList.add('is-bad');
            hint.classList.add('is-bad');
            hint.textContent = String(err);
            return false;
        }
    }
    $('dir').addEventListener('input', () => {
        clearTimeout(checkTimer);
        checkTimer = setTimeout(validateDir, 160);
    });
    $('btn-browse').addEventListener('click', async () => {
        const picked = await invoke('plugin:dialog|open', {
            options: {directory: true, title: '选择安装位置', defaultPath: $('dir').value || undefined}
        }).catch(() => null);
        if (!picked) return;
        const p = String(picked).replace(/[\\/]+$/, '');
        // 选了个现成的文件夹（比如 D:\Apps）就在里面建 Gandi 3，和常见安装器一样。
        $('dir').value = /[\\/]gandi 3$/i.test(p) ? p : p + '\\Gandi 3';
        validateDir();
    });

    // ---------- 许可协议 ----------
    $('link-license').addEventListener('click', (e) => {
        e.preventDefault();
        show('license');
    });
    $('btn-license-back').addEventListener('click', () => show('options'));

    // ---------- 进度 ----------
    T.event.listen('setup://progress', (ev) => {
        const {done, total, file} = ev.payload;
        const pct = total ? Math.min(100, Math.floor((done / total) * 100)) : 0;
        $('bar').style.width = pct + '%';
        $('progress-pct').textContent = pct + '%';
        if (file) $('progress-file').textContent = file;
    });

    function fail(err, retry) {
        setBusy(false);
        setTitle(info.mode === 'install' ? '没装上' : '没卸载干净', '');
        $('error-text').textContent = String(err);
        $('btn-retry').onclick = retry;
        show('error');
    }

    // ---------- 安装 ----------
    async function doInstall() {
        if (!(await validateDir())) {
            show('options');
            return;
        }
        setBusy(true);
        setTitle(info.update ? '正在更新 Gandi 3' : '正在安装 Gandi 3', '马上就好，别关窗口');
        $('progress-label').textContent = '正在写入文件…';
        $('bar').style.width = '0%';
        $('progress-pct').textContent = '0%';
        show('progress');
        try {
            launchPath = await invoke('install', {
                options: {
                    dir: $('dir').value.trim(),
                    desktopShortcut: $('opt-desktop').checked,
                    startMenu: $('opt-start').checked,
                    associateSb3: $('opt-sb3').checked,
                    update: Boolean(info.update)
                }
            });
            setBusy(false);
            // 客户端「重启并安装」：装完直接打开 Gandi 3，安装程序自己退出
            if (info.relaunch) {
                setTitle('更新好了', '正在打开 Gandi 3…');
                show('done');
                try {
                    await invoke('launch', {path: launchPath});
                    setTimeout(() => invoke('quit'), 600);
                    return;
                } catch (err) {
                    fail(err, () => show('done'));
                    return;
                }
            }
            setTitle('装好了', '去做点好玩的东西吧');
            show('done');
            $('btn-launch').focus();
        } catch (err) {
            // 更新失败「再试一次」直接重装；普通安装回到选项页
            fail(err, info.update ? doInstall : () => {
                setTitle('安装 Gandi 3', '按游戏引擎的样子重排的 Scratch 编辑器');
                show('options');
            });
        }
    }
    $('btn-install').addEventListener('click', doInstall);
    $('btn-launch').addEventListener('click', async () => {
        try {
            await invoke('launch', {path: launchPath});
            invoke('quit');
        } catch (err) {
            fail(err, () => show('done'));
        }
    });

    // ---------- 卸载 ----------
    async function doUninstall() {
        setBusy(true);
        setTitle('正在卸载 Gandi 3', '');
        $('progress-label').textContent = '正在删除文件…';
        $('bar').style.width = '35%';
        $('progress-pct').textContent = '';
        $('progress-file').textContent = info.defaultDir;
        show('progress');
        try {
            await invoke('uninstall', {removeUserData: $('opt-userdata').checked});
            $('bar').style.width = '100%';
            setBusy(false);
            setTitle('已卸载', '谢谢你用过 Gandi 3');
            $('btn-launch').hidden = true;
            $('btn-done-close').className = 'btn is-main is-big';
            show('done');
        } catch (err) {
            fail(err, () => {
                setTitle('卸载 Gandi 3', '');
                show('uninstall');
            });
        }
    }
    $('btn-uninstall').addEventListener('click', doUninstall);

    // ---------- 启动 ----------
    invoke('setup_info').then((i) => {
        info = i;
        $('license-text').textContent = i.license;
        $('foot').innerHTML = '';
        const left = document.createElement('span');
        left.textContent = `Gandi 3 · v${i.version}`;
        const right = document.createElement('span');
        right.textContent = i.mode === 'install' ? `安装包 ${fmtSize(i.payloadBytes)}` : '';
        $('foot').append(left, right);

        if (i.mode === 'uninstall') {
            document.title = '卸载 Gandi 3';
            setTitle('卸载 Gandi 3', '确定要和它说再见吗？');
            $('uninstall-dir').textContent = i.defaultDir;
            show('uninstall');
        } else {
            $('dir').value = i.defaultDir;
            if (i.installedDir) {
                setTitle(
                    i.installedVersion === i.version ? '重新安装 Gandi 3' : '升级 Gandi 3',
                    `已装有 ${i.installedVersion || '旧版本'} → 这次是 ${i.version}`
                );
                $('btn-install').textContent = i.installedVersion === i.version ? '重新安装' : '升级';
            }
            if (i.update) {
                // 更新模式：不问选项，装到已安装的位置（快捷方式、关联保持原样）
                setTitle('正在更新 Gandi 3', `${i.installedVersion || '旧版本'} → ${i.version}`);
                requestAnimationFrame(() => win.show().then(() => win.setFocus()));
                doInstall();
                return;
            }
            show('options');
            validateDir();
        }
        requestAnimationFrame(() => win.show().then(() => win.setFocus()));
    }).catch((err) => {
        document.body.textContent = String(err);
        win.show();
    });
})();
