import {createRoot} from 'react-dom/client';
import type {HostExport} from '@/client/mode';
import {engine} from '@/vm/engine';
import {readProjectSettings} from '@/vm/projectSettings';
import {showUnappliedSaveNotice} from '@/codemode/saveNotice';
import ExportDialog from './ExportDialog';
import {allowTakeOut} from '@/client/sourcePolicy';

/**
 * 在 React 树外面打开导出对话框（挂到 body 上，关掉就拆）。
 * 一次只开一个；返回的 Promise 在对话框关掉时落定：打包完成 {canceled:false}，其余 {canceled:true}。
 */
let open = false;

export const openExportDialog = (host: HostExport, project: {
    title: string;
    snapshot: () => Promise<Blob>;
    cover?: () => string | null;
}): Promise<{canceled: boolean}> => new Promise(resolve => {
    if (open || !allowTakeOut()) {
        resolve({canceled: true});
        return;
    }
    open = true;
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const root = createRoot(mount);
    let done = false;
    const finish = (canceled: boolean): void => {
        if (done) return;
        done = true;
        setTimeout(() => {
            root.unmount();
            mount.remove();
            open = false;
        }, 0);
        resolve({canceled});
    };
    // 打包成功：对话框自己 toast 并 onClose；这里记下结果，关闭时按它回报（不是取消）。
    let completed = false;
    const wrapped: HostExport = {
        ...host,
        run: async data => {
            const result = await host.run(data);
            completed = !result.canceled;
            if (completed) showUnappliedSaveNotice();
            return result;
        }
    };
    const projectSettings = readProjectSettings();
    const warpTimer = Boolean((engine.vm as {runtime?: {compilerOptions?: {warpTimer?: boolean}}}).runtime?.compilerOptions?.warpTimer);
    root.render(
        <ExportDialog
            host={wrapped}
            title={project.title}
            stage={{width: engine.stageWidth, height: engine.stageHeight}}
            projectSettings={{
                framerate: projectSettings.framerate,
                turbo: projectSettings.turbo,
                interpolation: projectSettings.interpolation,
                highQualityPen: projectSettings.hq,
                maxClones: projectSettings.maxClones,
                fencing: projectSettings.fencing,
                compiled: projectSettings.compiled,
                warpTimer
            }}
            introPreviews={host.introPreviews}
            snapshot={async () => {
                const blob = await project.snapshot();
                return {sb3: await blob.arrayBuffer(), cover: project.cover?.() ?? null};
            }}
            onClose={() => finish(!completed)}
        />
    );
});
