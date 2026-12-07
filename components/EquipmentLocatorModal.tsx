import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
    X,
    Search,
    MapPin,
    Crosshair,
    ZoomIn,
    ZoomOut,
    RotateCcw,
    AlertCircle,
    Building2,
    Eye,
    Loader2
} from 'lucide-react';
import { EquipmentDefinition, EquipmentMap, EquipmentMarker, UserProfile } from '../types';
import { StorageService } from '../services/storageService';

interface EquipmentLocatorModalProps {
    isOpen: boolean;
    onClose: () => void;
    user: UserProfile;
    equipmentList: EquipmentDefinition[];
}

interface LocateMatch {
    map: EquipmentMap;
    marker: EquipmentMarker;
}

const EquipmentLocatorModal: React.FC<EquipmentLocatorModalProps> = ({
    isOpen,
    onClose,
    user,
    equipmentList,
}) => {
    const [maps, setMaps] = useState<EquipmentMap[]>([]);
    const [isLoadingMaps, setIsLoadingMaps] = useState(false);

    const [query, setQuery] = useState('');

    const [locatedEquipment, setLocatedEquipment] = useState<EquipmentDefinition | null>(null);
    const [matches, setMatches] = useState<LocateMatch[]>([]);
    const [activeMatchIdx, setActiveMatchIdx] = useState(0);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    // 地圖平移與縮放狀態
    const [zoom, setZoom] = useState(1);
    const [position, setPosition] = useState({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState(false);
    const dragStartRef = useRef({ x: 0, y: 0 });
    const imageContainerRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);

    // 開啟視窗時載入平面圖清單並自動聚焦輸入框
    useEffect(() => {
        if (!isOpen) return;
        let cancelled = false;
        setIsLoadingMaps(true);
        StorageService.getEquipmentMaps(user.uid, user.currentOrganizationId)
            .then((data) => {
                if (!cancelled) setMaps(data || []);
            })
            .catch((err) => {
                console.error('Failed to load maps for locator:', err);
            })
            .finally(() => {
                if (!cancelled) setIsLoadingMaps(false);
            });

        const t = window.setTimeout(() => inputRef.current?.focus(), 100);
        return () => {
            cancelled = true;
            window.clearTimeout(t);
        };
    }, [isOpen, user.uid, user.currentOrganizationId]);

    // 關閉時清空查詢狀態（下次開更乾淨）
    const handleClose = () => {
        setQuery('');
        setLocatedEquipment(null);
        setMatches([]);
        setActiveMatchIdx(0);
        setErrorMsg(null);
        setPreviewPhotoUrl(null);
        setZoom(1);
        setPosition({ x: 0, y: 0 });
        onClose();
    };

    // 建立「已在地圖標點之設備集合」供狀態列顯示總數
    const mappedKeys = useMemo(() => {
        const set = new Set<string>();
        maps.forEach((m) => {
            (m.markers || []).forEach((mk) => {
                if (mk.equipmentId) set.add(mk.equipmentId.toUpperCase());
            });
        });
        return set;
    }, [maps]);

    const activeMatch = matches[activeMatchIdx] || null;

    // 精準平移放大聚焦到指定座標
    const focusOnMarker = useCallback((marker: EquipmentMarker, mapRotation = 0, targetZoom = 2.3) => {
        const el = imageContainerRef.current;
        if (el && el.clientWidth > 0 && el.clientHeight > 0) {
            const rawDx = ((50 - marker.x) / 100) * el.clientWidth;
            const rawDy = ((50 - marker.y) / 100) * el.clientHeight;
            const rad = (mapRotation * Math.PI) / 180;
            const rotDx = rawDx * Math.cos(rad) - rawDy * Math.sin(rad);
            const rotDy = rawDx * Math.sin(rad) + rawDy * Math.cos(rad);
            setPosition({ x: rotDx * targetZoom, y: rotDy * targetZoom });
        } else {
            setPosition({ x: (50 - marker.x) * 8, y: (50 - marker.y) * 8 });
        }
        setZoom(targetZoom);
    }, []);

    // 當定位結果或切換圖面變動時自動聚焦
    useEffect(() => {
        if (!activeMatch) return;
        const t = window.setTimeout(() => {
            focusOnMarker(activeMatch.marker, activeMatch.map.rotation || 0, 2.3);
        }, 120);
        return () => window.clearTimeout(t);
    }, [activeMatch, focusOnMarker]);

    // 執行查詢定位
    const handleSearch = (rawInput?: string) => {
        const code = (rawInput ?? query).trim().toUpperCase();
        setErrorMsg(null);

        if (!code) {
            setErrorMsg('請輸入設備條碼編號（例如：DN42）');
            return;
        }

        // 1. 先從設備清冊找精準符合，再找模糊符合
        const exactEq = equipmentList.find(
            (eq) => (eq.barcode || '').toUpperCase() === code || eq.id.toUpperCase() === code
        );
        const targetEq =
            exactEq ||
            equipmentList.find((eq) => (eq.barcode || '').toUpperCase().includes(code));

        // 2. 在所有平面圖中搜尋該設備標記
        const foundMatches: LocateMatch[] = [];
        const matchKeys = new Set<string>([code]);
        if (targetEq) {
            if (targetEq.barcode) matchKeys.add(targetEq.barcode.toUpperCase());
            matchKeys.add(targetEq.id.toUpperCase());
        }

        maps.forEach((m) => {
            (m.markers || []).forEach((mk) => {
                if (mk.equipmentId && matchKeys.has(mk.equipmentId.toUpperCase())) {
                    foundMatches.push({ map: m, marker: mk });
                }
            });
        });

        if (foundMatches.length > 0) {
            setQuery(targetEq?.barcode?.toUpperCase() || code);
            setLocatedEquipment(targetEq || null);
            setMatches(foundMatches);
            setActiveMatchIdx(0);
            return;
        }

        // 找不到地圖標記：統一顯示查無此條碼編號提示
        setLocatedEquipment(null);
        setMatches([]);
        setErrorMsg(`查無條碼編號「${code}」之設備，請確認編號是否輸入正確。`);
    };

    // 拖曳平移處理
    const handlePointerDown = (e: React.PointerEvent) => {
        if ((e.target as HTMLElement).closest('button')) return;
        setIsDragging(true);
        dragStartRef.current = { x: e.clientX - position.x, y: e.clientY - position.y };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    };

    const handlePointerMove = (e: React.PointerEvent) => {
        if (!isDragging) return;
        setPosition({
            x: e.clientX - dragStartRef.current.x,
            y: e.clientY - dragStartRef.current.y,
        });
    };

    const handlePointerUp = (e: React.PointerEvent) => {
        if (!isDragging) return;
        setIsDragging(false);
        try {
            (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        } catch {
            // ignore
        }
    };

    if (!isOpen) return null;

    const mapRotation = activeMatch?.map.rotation || 0;

    return (
        <div
            className="fixed inset-0 z-[70] flex items-center justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-sm"
            onClick={(e) => {
                if (e.target === e.currentTarget) handleClose();
            }}
        >
            <div
                className={`w-full ${
                    activeMatch ? 'max-w-5xl h-[88vh]' : 'max-w-lg'
                } bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col transition-all duration-300`}
            >
                {/* 頂部標題與搜尋列 */}
                <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex flex-col gap-3 shrink-0">
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                            <div className="p-2 rounded-xl bg-gradient-to-br from-cyan-400 to-blue-500 text-slate-950 shadow-md">
                                <MapPin className="w-4 h-4" />
                            </div>
                            <div>
                                <h3 className="text-sm sm:text-base font-black tracking-tight">
                                    找尋設備
                                </h3>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={handleClose}
                            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                            title="關閉視窗"
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>

                    {/* 搜尋輸入列 */}
                    <div className="relative flex items-center gap-2">
                        <div className="relative flex-1">
                            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                                ref={inputRef}
                                type="text"
                                value={query}
                                onChange={(e) => {
                                    setQuery(e.target.value.toUpperCase());
                                    setErrorMsg(null);
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleSearch();
                                }}
                                placeholder="輸入條碼編號，例如：DN42、DEMO01..."
                                style={{ textTransform: 'uppercase' }}
                                className="w-full pl-9 pr-8 py-2.5 rounded-xl bg-white text-slate-900 placeholder-slate-400 text-sm font-bold font-mono focus:outline-none focus:ring-2 focus:ring-cyan-400 shadow-inner uppercase"
                            />
                            {query && (
                                <button
                                    type="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => {
                                        setQuery('');
                                        inputRef.current?.focus();
                                    }}
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                                >
                                    <X className="w-3.5 h-3.5" />
                                </button>
                            )}
                        </div>

                        <button
                            type="button"
                            disabled={isLoadingMaps}
                            onClick={() => handleSearch()}
                            className="px-4 py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 active:scale-95 text-slate-950 font-black text-sm shadow-md transition-all flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                        >
                            {isLoadingMaps ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                                <Crosshair className="w-4 h-4" />
                            )}
                            <span>查詢定位</span>
                        </button>
                    </div>
                </div>

                {/* 狀態提示區 */}
                {errorMsg && (
                    <div className="m-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-2.5 text-sm font-bold">
                        <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                        <span>{errorMsg}</span>
                    </div>
                )}

                {/* 尚未查詢時的引導空白區 */}
                {!activeMatch && !errorMsg && (
                    <div className="p-6 text-center text-slate-500 text-xs space-y-1.5">
                        {isLoadingMaps ? (
                            <div className="flex items-center justify-center gap-2 text-slate-600 font-bold">
                                <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                                <span>正在載入樓層平面圖資...</span>
                            </div>
                        ) : (
                            <>
                                <p className="font-bold text-slate-700">
                                    目前已載入 {maps.length} 張平面圖、共 {mappedKeys.size} 個已標記點位
                                </p>
                                <p>請在上方輸入條碼編號，按 Enter 立即開啟樓層平面圖定位。</p>
                            </>
                        )}
                    </div>
                )}

                {/* 定位成功：樓層平面圖檢視區 */}
                {activeMatch && (
                    <>
                        {/* 設備與圖面資訊條 */}
                        <div className="px-4 py-2.5 bg-blue-50/90 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
                            <div className="flex items-center gap-3 min-w-0">
                                {locatedEquipment?.photoUrl && (
                                    <button
                                        type="button"
                                        onClick={() => setPreviewPhotoUrl(locatedEquipment.photoUrl!)}
                                        className="relative group shrink-0 cursor-pointer"
                                        title="點擊放大設備實景照"
                                    >
                                        <img
                                            src={locatedEquipment.photoUrl}
                                            alt={locatedEquipment.name}
                                            className="w-11 h-11 object-cover rounded-xl border-2 border-white shadow-sm"
                                        />
                                        <span className="absolute inset-0 bg-slate-900/35 rounded-xl opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                            <Eye className="w-3.5 h-3.5 text-white" />
                                        </span>
                                    </button>
                                )}
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-mono font-black text-xs text-white bg-red-600 px-2 py-0.5 rounded-md shadow-xs">
                                            {locatedEquipment?.barcode || activeMatch.marker.equipmentId}
                                        </span>
                                        <span className="font-black text-sm sm:text-base text-slate-900 truncate">
                                            {locatedEquipment?.name || '已標記設備'}
                                        </span>
                                        <span className="text-xs font-bold text-blue-800 bg-white px-2 py-0.5 rounded-full border border-blue-200">
                                            🗺️ {activeMatch.map.name}
                                        </span>
                                    </div>
                                    {locatedEquipment?.buildingName && (
                                        <div className="text-[11px] font-semibold text-slate-600 mt-0.5">
                                            {locatedEquipment.siteName ? `${locatedEquipment.siteName} ／ ` : ''}
                                            {locatedEquipment.buildingName}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* 若多張平面圖皆標到此設備，提供切換按鈕 */}
                            <div className="flex items-center gap-1.5 shrink-0">
                                {matches.length > 1 && (
                                    <div className="flex items-center gap-1 bg-white px-2 py-1 rounded-lg border border-blue-200 text-xs font-bold text-slate-700">
                                        <span>圖面：</span>
                                        {matches.map((m, idx) => (
                                            <button
                                                key={`${m.map.id}-${idx}`}
                                                type="button"
                                                onClick={() => setActiveMatchIdx(idx)}
                                                className={`px-2 py-0.5 rounded cursor-pointer ${
                                                    idx === activeMatchIdx
                                                        ? 'bg-blue-600 text-white'
                                                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                                }`}
                                            >
                                                {idx + 1}
                                            </button>
                                        ))}
                                    </div>
                                )}
                                <button
                                    type="button"
                                    onClick={() => focusOnMarker(activeMatch.marker, mapRotation, 2.3)}
                                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold flex items-center gap-1 shadow-sm cursor-pointer"
                                >
                                    <Crosshair className="w-3.5 h-3.5" />
                                    <span>重新聚焦</span>
                                </button>
                            </div>
                        </div>

                        {/* 互動式平面圖畫布 */}
                        <div
                            className="relative flex-1 bg-slate-800 overflow-hidden flex items-center justify-center select-none cursor-grab active:cursor-grabbing touch-none"
                            onPointerDown={handlePointerDown}
                            onPointerMove={handlePointerMove}
                            onPointerUp={handlePointerUp}
                            onWheel={(e) => {
                                e.preventDefault();
                                const delta = e.deltaY < 0 ? 0.25 : -0.25;
                                setZoom((z) => Math.min(4, Math.max(0.6, Number((z + delta).toFixed(2)))));
                            }}
                        >
                            <div
                                ref={imageContainerRef}
                                className="relative transition-transform duration-300 ease-out"
                                style={{
                                    transform: `translate(${position.x}px, ${position.y}px) scale(${zoom}) rotate(${mapRotation}deg)`,
                                    transformOrigin: 'center center',
                                }}
                            >
                                <img
                                    src={activeMatch.map.imageUrl}
                                    alt={activeMatch.map.name}
                                    draggable={false}
                                    onLoad={() => focusOnMarker(activeMatch.marker, mapRotation, 2.3)}
                                    className="max-w-[92vw] sm:max-w-[780px] max-h-[64vh] w-auto h-auto block rounded-lg shadow-2xl bg-white"
                                />

                                {/* 其他設備淡化參考點 */}
                                {(activeMatch.map.markers || []).map((mk) => {
                                    const isTarget = mk.id === activeMatch.marker.id;
                                    if (isTarget) return null;
                                    return (
                                        <div
                                            key={mk.id}
                                            className="absolute pointer-events-none"
                                            style={{
                                                left: `${mk.x}%`,
                                                top: `${mk.y}%`,
                                                transform: `translate(-50%, -50%) rotate(${-mapRotation}deg) scale(${1 / zoom})`,
                                            }}
                                        >
                                            <div className="px-1.5 py-0.5 rounded-full bg-white/75 border border-slate-400/70 text-[9px] font-bold text-slate-500 shadow-xs whitespace-nowrap">
                                                {mk.equipmentId}
                                            </div>
                                        </div>
                                    );
                                })}

                                {/* 目標設備高亮度雷達定位標記 */}
                                <div
                                    className="absolute pointer-events-none z-30"
                                    style={{
                                        left: `${activeMatch.marker.x}%`,
                                        top: `${activeMatch.marker.y}%`,
                                        transform: `translate(-50%, -50%) rotate(${-mapRotation}deg) scale(${1 / zoom})`,
                                    }}
                                >
                                    {/* 脈衝雷達波紋 */}
                                    <span className="absolute inset-0 -m-4 rounded-full bg-red-500/40 animate-ping" />
                                    <span className="absolute inset-0 -m-2.5 rounded-full border-2 border-red-500/80 animate-pulse" />

                                    {/* 頭頂氣泡標籤 */}
                                    <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-3 py-1 rounded-full bg-slate-950 text-amber-300 text-xs font-black shadow-xl whitespace-nowrap border-2 border-amber-400 flex items-center gap-1">
                                        <MapPin className="w-3.5 h-3.5 text-red-400 shrink-0" />
                                        <span>
                                            {locatedEquipment?.barcode || activeMatch.marker.equipmentId}
                                            {locatedEquipment?.name ? `｜${locatedEquipment.name}` : ''}
                                        </span>
                                    </div>

                                    {/* 中心實心紅點 */}
                                    <div className="relative w-5 h-5 rounded-full bg-red-600 border-2 border-white shadow-lg flex items-center justify-center">
                                        <div className="w-2 h-2 rounded-full bg-white" />
                                    </div>
                                </div>
                            </div>

                            {/* 底部浮動縮放工具列 */}
                            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-40 bg-white/95 backdrop-blur-md rounded-full px-3 py-1.5 shadow-xl border border-slate-200 flex items-center gap-2 text-xs font-bold text-slate-700">
                                <button
                                    type="button"
                                    onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.3).toFixed(2))))}
                                    className="p-1 hover:bg-slate-100 rounded-full cursor-pointer"
                                    title="縮小"
                                >
                                    <ZoomOut className="w-4 h-4" />
                                </button>
                                <span className="font-mono w-12 text-center tabular-nums">
                                    {Math.round(zoom * 100)}%
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setZoom((z) => Math.min(4, Number((z + 0.3).toFixed(2))))}
                                    className="p-1 hover:bg-slate-100 rounded-full cursor-pointer"
                                    title="放大"
                                >
                                    <ZoomIn className="w-4 h-4" />
                                </button>
                                <div className="w-px h-4 bg-slate-200" />
                                <button
                                    type="button"
                                    onClick={() => {
                                        setZoom(1);
                                        setPosition({ x: 0, y: 0 });
                                    }}
                                    className="px-2 py-0.5 hover:bg-slate-100 rounded-full flex items-center gap-1 cursor-pointer"
                                    title="檢視全圖"
                                >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>全圖</span>
                                </button>
                            </div>
                        </div>
                    </>
                )}
            </div>

            {/* 設備實景照放大預覽 */}
            {previewPhotoUrl && (
                <div
                    className="fixed inset-0 z-[80] bg-black/85 flex items-center justify-center p-4"
                    onClick={() => setPreviewPhotoUrl(null)}
                >
                    <img
                        src={previewPhotoUrl}
                        alt="設備實景照片"
                        className="max-w-full max-h-[85vh] rounded-2xl shadow-2xl border-2 border-white/20"
                    />
                </div>
            )}
        </div>
    );
};

export default EquipmentLocatorModal;
