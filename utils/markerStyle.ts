import type React from 'react';

// 一般正常純色實心圓形燈號（無白邊、無 3D 反光珠感與外暈，與全系統標準燈號一致）
export const getLedStyle = (color: string): React.CSSProperties => ({
    backgroundColor: color,
    boxShadow: '0 1px 2px rgba(15, 23, 42, 0.22)',
});

export type LabelDirection =
    | 'right'
    | 'left'
    | 'top'
    | 'bottom'
    | 'top-right'
    | 'bottom-right'
    | 'top-left'
    | 'bottom-left';

export interface SmartLabelInput {
    id: string;
    x: number; // 0..100 (%)
    y: number; // 0..100 (%)
    label: string;
    showLabel: boolean;
    dotRadiusPx?: number;
    fontSizePx?: number;
    priority?: number; // 數值越大越優先保留理想方位
}

export interface ExtraLabelObstacle {
    x: number; // 0..100 (%)
    y: number; // 0..100 (%)
    offsetXPx: number; // 相對於點位中心的螢幕像素偏移（中心對齊為 -w/2）
    offsetYPx: number; // 相對於點位中心的螢幕像素偏移
    wPx: number;
    hPx: number;
}

interface Box {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
}

const projectToScreenPx = (
    xPct: number,
    yPct: number,
    mapW: number,
    mapH: number,
    rotationDeg: number
): { sx: number; sy: number; sw: number; sh: number } => {
    const rot = ((rotationDeg % 360) + 360) % 360;
    if (rot === 90) {
        return {
            sx: ((100 - yPct) / 100) * mapH,
            sy: (xPct / 100) * mapW,
            sw: mapH,
            sh: mapW,
        };
    }
    if (rot === 180) {
        return {
            sx: ((100 - xPct) / 100) * mapW,
            sy: ((100 - yPct) / 100) * mapH,
            sw: mapW,
            sh: mapH,
        };
    }
    if (rot === 270) {
        return {
            sx: (yPct / 100) * mapH,
            sy: ((100 - xPct) / 100) * mapW,
            sw: mapH,
            sh: mapW,
        };
    }
    return {
        sx: (xPct / 100) * mapW,
        sy: (yPct / 100) * mapH,
        sw: mapW,
        sh: mapH,
    };
};

const estimateLabelBoxSize = (text: string, fontSizePx: number): { w: number; h: number } => {
    // 估算膠囊微標籤寬高（含左右 3.5px padding + 1px 細框）
    let charUnits = 0;
    for (let i = 0; i < text.length; i++) {
        charUnits += text.charCodeAt(i) > 255 ? 1.05 : 0.62;
    }
    const w = Math.ceil(charUnits * fontSizePx + 8);
    const h = Math.ceil(fontSizePx + 4);
    return { w, h };
};

const buildCandidateBox = (
    dir: LabelDirection,
    sx: number,
    sy: number,
    r: number,
    w: number,
    h: number
): Box => {
    const gap = 3;
    const diag = Math.round(r * 0.65) + 2;
    switch (dir) {
        case 'right':
            return { x1: sx + r + gap, y1: sy - h / 2, x2: sx + r + gap + w, y2: sy + h / 2 };
        case 'left':
            return { x1: sx - r - gap - w, y1: sy - h / 2, x2: sx - r - gap, y2: sy + h / 2 };
        case 'top':
            return { x1: sx - w / 2, y1: sy - r - gap - h, x2: sx + w / 2, y2: sy - r - gap };
        case 'bottom':
            return { x1: sx - w / 2, y1: sy + r + gap, x2: sx + w / 2, y2: sy + r + gap + h };
        case 'top-right':
            return { x1: sx + diag, y1: sy - diag - h, x2: sx + diag + w, y2: sy - diag };
        case 'bottom-right':
            return { x1: sx + diag, y1: sy + diag, x2: sx + diag + w, y2: sy + diag + h };
        case 'top-left':
            return { x1: sx - diag - w, y1: sy - diag - h, x2: sx - diag, y2: sy - diag };
        case 'bottom-left':
            return { x1: sx - diag - w, y1: sy + diag, x2: sx - diag, y2: sy + diag + h };
    }
};

const overlapArea = (a: Box, b: Box, padX = 0, padY = 0): number => {
    const ox = Math.min(a.x2 + padX, b.x2) - Math.max(a.x1 - padX, b.x1);
    if (ox <= 0) return 0;
    const oy = Math.min(a.y2 + padY, b.y2) - Math.max(a.y1 - padY, b.y1);
    if (oy <= 0) return 0;
    return ox * oy;
};

const CANDIDATE_DIRS: Array<{ dir: LabelDirection; baseCost: number }> = [
    { dir: 'right', baseCost: 0 },
    { dir: 'left', baseCost: 4 },
    { dir: 'top', baseCost: 9 },
    { dir: 'bottom', baseCost: 10 },
    { dir: 'top-right', baseCost: 15 },
    { dir: 'bottom-right', baseCost: 16 },
    { dir: 'top-left', baseCost: 18 },
    { dir: 'bottom-left', baseCost: 19 },
];

/**
 * 智慧 8 方位防重疊編號排版：
 * - 所有圓點燈號與導引膠囊（目前所在／下一站）皆視為不可壓蓋障礙物
 * - 預設優先放右側；若右側會撞到鄰近燈號、邊界或其他編號，自動翻轉至左／上／下／斜角最乾淨的位置
 */
export const computeSmartLabelPlacements = (
    items: SmartLabelInput[],
    mapWidthPx: number,
    mapHeightPx: number,
    rotationDeg = 0,
    extraObstacles: ExtraLabelObstacle[] = []
): Record<string, LabelDirection> => {
    const result: Record<string, LabelDirection> = {};
    if (!items.length) return result;

    const safeW = Math.max(240, mapWidthPx || 900);
    const safeH = Math.max(180, mapHeightPx || 650);

    const projected = items.map((item) => {
        const { sx, sy, sw, sh } = projectToScreenPx(item.x, item.y, safeW, safeH, rotationDeg);
        const r = item.dotRadiusPx ?? 6;
        const fontSize = item.fontSizePx ?? 10;
        const { w, h } = estimateLabelBoxSize(item.label || '', fontSize);
        return {
            ...item,
            sx,
            sy,
            sw,
            sh,
            r,
            w,
            h,
            // 燈號障礙框外擴 4.5px 緩衝，避免左側點位的文字緊貼右側鄰點燈號（如 PN02D 貼到 PN02U）
            dotKeepOut: {
                x1: sx - (r + 4.5),
                y1: sy - (r + 3.5),
                x2: sx + (r + 4.5),
                y2: sy + (r + 3.5),
            } as Box,
            dotHard: {
                x1: sx - (r + 1),
                y1: sy - (r + 1),
                x2: sx + (r + 1),
                y2: sy + (r + 1),
            } as Box,
        };
    });

    const fixedObstacles: Box[] = extraObstacles.map((obs) => {
        const { sx, sy } = projectToScreenPx(obs.x, obs.y, safeW, safeH, rotationDeg);
        return {
            x1: sx + obs.offsetXPx,
            y1: sy + obs.offsetYPx,
            x2: sx + obs.offsetXPx + obs.wPx,
            y2: sy + obs.offsetYPx + obs.hPx,
        };
    });

    const labelTargets = projected.filter((p) => p.showLabel && p.label);

    // 判斷預設右側是否直接撞到其他燈號或超出圖面右緣：未受阻點位先固定在右側，受阻點位再自動避讓，避免骨牌連鎖翻轉
    const withRightBlocked = labelTargets.map((t) => {
        const rightBox = buildCandidateBox('right', t.sx, t.sy, t.r, t.w, t.h);
        let rightHitsObstacle = rightBox.x2 > t.sw - 2;
        if (!rightHitsObstacle) {
            for (const other of projected) {
                if (other.id === t.id) continue;
                if (overlapArea(rightBox, other.dotKeepOut) > 0) {
                    rightHitsObstacle = true;
                    break;
                }
            }
        }
        if (!rightHitsObstacle) {
            for (const obs of fixedObstacles) {
                if (overlapArea(rightBox, obs, 2, 2) > 0) {
                    rightHitsObstacle = true;
                    break;
                }
            }
        }
        return { ...t, rightHitsObstacle };
    });

    withRightBlocked.sort((a, b) => {
        const pa = a.priority ?? 0;
        const pb = b.priority ?? 0;
        if (pa !== pb) return pb - pa;
        if (a.rightHitsObstacle !== b.rightHitsObstacle) {
            return a.rightHitsObstacle ? 1 : -1;
        }
        if (Math.abs(a.sy - b.sy) > 6) return a.sy - b.sy;
        return a.sx - b.sx;
    });

    const placedLabels: Box[] = [];

    for (const item of withRightBlocked) {
        let bestDir: LabelDirection = 'right';
        let bestScore = Infinity;
        let bestBox: Box = buildCandidateBox('right', item.sx, item.sy, item.r, item.w, item.h);

        for (const { dir, baseCost } of CANDIDATE_DIRS) {
            const box = buildCandidateBox(dir, item.sx, item.sy, item.r, item.w, item.h);
            let score = baseCost;

            // 1. 超出圖面邊界懲罰
            const outLeft = Math.max(0, 2 - box.x1);
            const outRight = Math.max(0, box.x2 - (item.sw - 2));
            const outTop = Math.max(0, 2 - box.y1);
            const outBottom = Math.max(0, box.y2 - (item.sh - 2));
            score += (outLeft + outRight + outTop + outBottom) * 35;

            // 2. 壓蓋其他點位燈號懲罰（硬碰撞重罰 + 緩衝區輕罰）
            for (const other of projected) {
                if (other.id === item.id) continue;
                const hardHit = overlapArea(box, other.dotHard);
                if (hardHit > 0) {
                    score += 5000 + hardHit * 60;
                } else {
                    const softHit = overlapArea(box, other.dotKeepOut);
                    if (softHit > 0) {
                        score += 320 + softHit * 12;
                    }
                }
            }

            // 3. 壓蓋導引膠囊（目前所在／下一站）懲罰
            for (const obs of fixedObstacles) {
                const hit = overlapArea(box, obs, 2, 2);
                if (hit > 0) {
                    score += 4000 + hit * 40;
                }
            }

            // 4. 與已放置編號標籤重疊懲罰（含水平 2px、垂直 1px 呼吸間距）
            for (const placed of placedLabels) {
                const hit = overlapArea(box, placed, 2, 1);
                if (hit > 0) {
                    score += 1800 + hit * 35;
                }
            }

            if (score < bestScore) {
                bestScore = score;
                bestDir = dir;
                bestBox = box;
                if (score === 0) break; // 右側完全無碰撞，直接採用
            }
        }

        result[item.id] = bestDir;
        placedLabels.push(bestBox);
    }

    return result;
};

/**
 * 以 0x0 錨點為基準的無 translate(-50%) 清晰像素對齊定位（避免 Windows Chrome 次像素字體模糊）
 */
export const getLabelWrapperProps = (
    dir: LabelDirection,
    dotRadiusPx = 6
): { className: string; style: React.CSSProperties } => {
    const offset = dotRadiusPx + 3;
    const diag = Math.round(dotRadiusPx * 0.65) + 2;

    switch (dir) {
        case 'right':
            return {
                className: 'absolute pointer-events-none flex items-center',
                style: { left: `${offset}px`, top: '-12px', height: '24px' },
            };
        case 'left':
            return {
                className: 'absolute pointer-events-none flex items-center justify-end',
                style: { right: `${offset}px`, top: '-12px', height: '24px' },
            };
        case 'top':
            return {
                className: 'absolute pointer-events-none flex justify-center items-end',
                style: { bottom: `${offset}px`, left: '-64px', width: '128px' },
            };
        case 'bottom':
            return {
                className: 'absolute pointer-events-none flex justify-center items-start',
                style: { top: `${offset}px`, left: '-64px', width: '128px' },
            };
        case 'top-right':
            return {
                className: 'absolute pointer-events-none flex items-end',
                style: { left: `${diag}px`, bottom: `${diag}px` },
            };
        case 'bottom-right':
            return {
                className: 'absolute pointer-events-none flex items-start',
                style: { left: `${diag}px`, top: `${diag}px` },
            };
        case 'top-left':
            return {
                className: 'absolute pointer-events-none flex justify-end items-end',
                style: { right: `${diag}px`, bottom: `${diag}px` },
            };
        case 'bottom-left':
            return {
                className: 'absolute pointer-events-none flex justify-end items-start',
                style: { right: `${diag}px`, top: `${diag}px` },
            };
    }
};
