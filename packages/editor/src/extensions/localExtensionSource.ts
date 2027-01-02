import {t} from '@/i18n';

// The VM accepts and persists this existing local-extension format.
export const LOCAL_EXTENSION_PREFIX = 'data:text/javascript;charset=utf-8,';

export const encodeExtensionSource = (source: string): string => {
    if (!source.trim()) {
        throw new Error(t('扩展源码不能为空'));
    }
    try {
        return LOCAL_EXTENSION_PREFIX + encodeURIComponent(source);
    } catch {
        throw new Error(t('扩展源码包含无效的 Unicode 字符'));
    }
};

export const readExtensionFile = async (
    files: ArrayLike<Pick<File, 'name' | 'arrayBuffer'>>
): Promise<string> => {
    if (files.length > 1) {
        throw new Error(t('一次只能安装一个扩展文件'));
    }
    const file = files[0];
    if (!file) {
        throw new Error(t('请选择一个 .js 扩展文件'));
    }
    if (!/\.js$/i.test(file.name)) {
        throw new Error(t('只能读取 .js 扩展文件'));
    }
    let bytes: ArrayBuffer;
    try {
        bytes = await file.arrayBuffer();
    } catch {
        throw new Error(t('无法读取扩展文件'));
    }
    let source: string;
    try {
        source = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    } catch {
        throw new Error(t('扩展文件不是有效的 UTF-8 文本'));
    }
    if (!source.trim()) {
        throw new Error(t('扩展文件为空'));
    }
    return source;
};
