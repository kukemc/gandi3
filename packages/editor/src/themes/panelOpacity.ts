/** Personal editor preference; null keeps the opacity chosen by the current theme. */
export const PANEL_OPACITY_MIN = 35;
export const PANEL_OPACITY_MAX = 100;

export const normalizePanelOpacity = (value: unknown): number | null => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return null;
    }
    return Math.round(Math.min(PANEL_OPACITY_MAX, Math.max(PANEL_OPACITY_MIN, value)));
};
