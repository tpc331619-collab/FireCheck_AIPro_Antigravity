import type React from 'react';

// 仿真消防受信總機 LED 指示燈：立體球面高光 + 同色發光光暈（完全無白邊）
export const getLedStyle = (color: string): React.CSSProperties => ({
    background: `radial-gradient(circle at 34% 30%, rgba(255,255,255,0.92) 0%, rgba(255,255,255,0.38) 18%, ${color} 45%, color-mix(in srgb, ${color} 58%, #000) 100%)`,
    boxShadow: `0 0 3px 1px color-mix(in srgb, ${color} 82%, transparent), 0 0 8px 2px color-mix(in srgb, ${color} 42%, transparent)`,
});

// 編號文字無框線懸浮於燈號旁，以細緻白暈描邊確保壓在建築牆線上依然清晰
export const LABEL_HALO_STYLE: React.CSSProperties = {
    textShadow:
        '0 0 2px #fff, 0 0 2px #fff, 0 0 3px #fff, 1px 1px 0 #fff, -1px -1px 0 #fff, 1px -1px 0 #fff, -1px 1px 0 #fff',
};
