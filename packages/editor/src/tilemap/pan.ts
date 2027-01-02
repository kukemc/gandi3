/** 拖动画布：不改地图，不记撤销。 */
export const isPanGesture = (
    button: number, tool: string, spaceHeld: boolean, readOnly: boolean
): boolean => button === 1 || spaceHeld || readOnly || (button === 0 && tool === 'pan');

/** 鼠标往右，画面往右，镜头的舞台 x 变小；鼠标往下，镜头的舞台 y 变大。 */
export const panCamera = (
    startCam: {x: number; y: number},
    startView: {x: number; y: number},
    view: {x: number; y: number},
    zoom: number
): {camX: number; camY: number} => ({
    camX: startCam.x - ((view.x - startView.x) / zoom),
    camY: startCam.y + ((view.y - startView.y) / zoom)
});

export const mapCursor = (tool: string, spaceHeld = false, dragging = false, readOnly = false): string => {
    if (dragging) return 'grabbing';
    if (spaceHeld || readOnly || tool === 'pan') return 'grab';
    return tool === 'select' ? 'default' : 'crosshair';
};
