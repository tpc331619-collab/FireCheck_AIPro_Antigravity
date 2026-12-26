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
    Loader2,
    List,
    Tag,
    ChevronDown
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

    // 清空目前定位狀態並回到完整設備選擇清單
    const resetToEquipmentList = () => {
        setQuery('');
        setLocatedEquipment(null);
        setMatches([]);
        setActiveMatchIdx(0);
        setErrorMsg(null);
        setZoom(1);
        setPosition({ x: 0, y: 0 });
        window.setTimeout(() => inputRef.current?.focus(), 40);
    };

    // 關閉時清空查詢狀態（下次開更乾淨）
    const [isLocatorTagsOpen, setIsLocatorTagsOpen] = useState(false);

    const handleClose = () => {
        setQuery('');
        setIsLocatorTagsOpen(false);
        setLocatedEquipment(null);
        setMatches([]);
        setActiveMatchIdx(0);
        setErrorMsg(null);
        setPreviewPhotoUrl(null);
        setZoom(1);
        setPosition({ x: 0, y: 0 });
        onClose();
    };

    // 建立「所有已在地圖標記點位之清單」，依條碼字母＋數字自然排序（A→Z, 1→10）並附帶自定義標籤
    const mappedEntries = useMemo(() => {
        const entryMap = new Map<
            string,
            { code: string; name: string; mapName: string; buildingName?: string; tags: string[] }
        >();

        maps.forEach((m) => {
            (m.markers || []).forEach((mk) => {
                if (!mk.equipmentId) return;
                const key = mk.equipmentId.toUpperCase();
                if (entryMap.has(key)) return;
                const eq = equipmentList.find(
                    (e) => (e.barcode || '').toUpperCase() === key || e.id.toUpperCase() === key
                );
                const cleanTags = (eq?.tags || [])
                    .map((t) => (t || '').replace(/^#+/, '').trim())
                    .filter(Boolean);
                entryMap.set(key, {
                    code: (eq?.barcode || mk.equipmentId).toUpperCase(),
                    name: eq?.name || '已標記設備',
                    mapName: m.name,
                    buildingName: eq?.buildingName,
                    tags: Array.from(new Set(cleanTags)),
                });
            });
        });

        return Array.from(entryMap.values()).sort((a, b) =>
            a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: 'base' })
        );
    }, [maps, equipmentList]);

    const availableLocatorTags = useMemo(() => {
        const counts = new Map<string, number>();
        mappedEntries.forEach((item) => {
            item.tags.forEach((t) => counts.set(t, (counts.get(t) || 0) + 1));
        });
        return Array.from(counts.entries())
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    }, [mappedEntries]);

    // 依輸入關鍵字（含編號、名稱、圖面、自定義標籤）即時過濾下方字母排序清單
    const filteredMappedEntries = useMemo(() => {
        const q = query.trim().toUpperCase();
        const cleanTagQ = q.replace(/^#+/, '');
        if (!q) return mappedEntries;
        return mappedEntries.filter(
            (item) =>
                item.code.includes(q) ||
                item.name.toUpperCase().includes(q) ||
                item.mapName.toUpperCase().includes(q) ||
                (cleanTagQ && item.tags.some((t) => t.toUpperCase().includes(cleanTagQ)))
        );
    }, [query, mappedEntries]);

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
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-sm">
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
                                    const nextVal = e.target.value.toUpperCase();
                                    setQuery(nextVal);
                                    setErrorMsg(null);
                                    // 若已在平面圖檢視中改字或刪空文字，自動退回即時篩選清單方便挑選其他設備
                                    if (matches.length > 0) {
                                        setMatches([]);
                                        setLocatedEquipment(null);
                                        setActiveMatchIdx(0);
                                    }
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleSearch();
                                }}
                                placeholder="輸入條碼編號或關鍵字篩選，例如：DN42..."
                                style={{ textTransform: 'uppercase' }}
                                className="w-full pl-9 pr-8 py-2.5 rounded-xl bg-white text-slate-900 placeholder-slate-400 text-sm font-bold font-mono focus:outline-none focus:ring-2 focus:ring-cyan-400 shadow-inner uppercase"
                            />
                            {(query || activeMatch) && (
                                <button
                                    type="button"
                                    title="清除並返回設備清單"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={resetToEquipmentList}
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            )}
                        </div>

                        {activeMatch ? (
                            <button
                                type="button"
                                onClick={resetToEquipmentList}
                                className="px-4 py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 active:scale-95 text-slate-950 font-black text-sm shadow-md transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
                            >
                                <List className="w-4 h-4" />
                                <span>返回清單</span>
                            </button>
                        ) : (
                            <button
                                type="button"
                                disabled={isLoadingMaps || !query.trim()}
                                onClick={() => handleSearch()}
                                className="px-4 py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 active:scale-95 text-slate-950 font-black text-sm shadow-md transition-all flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                {isLoadingMaps ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                    <Crosshair className="w-4 h-4" />
                                )}
                                <span>查詢定位</span>
                            </button>
                        )}
                    </div>
                </div>

                {/* 狀態提示區 */}
                {errorMsg && (
                    <div className="m-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-2.5 text-sm font-bold">
                        <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                        <span>{errorMsg}</span>
                    </div>
                )}

                {/* 尚未定位時的字母排序設備清單（點選任一項立即開啟平面圖定位） */}
                {!activeMatch && (
                    <div className="flex flex-col flex-1 min-h-0">
                        <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600 shrink-0">
                            {isLoadingMaps ? (
                                <span className="flex items-center gap-1.5 font-bold">
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                                    正在載入樓層平面圖資...
                                </span>
                            ) : (
                                <>
                                    <span className="font-bold text-slate-700">
                                        已載入 {maps.length} 張平面圖・共 {mappedEntries.length} 個已標記點位（依編號 A→Z 排列）
                                    </span>
                                    {query.trim() && (
                                        <span className="font-bold text-blue-600">
                                            符合 {filteredMappedEntries.length} 筆
                                        </span>
                                    )}
                                </>
                            )}
                        </div>

                        {!isLoadingMaps && availableLocatorTags.length > 0 && (
                            <div className="px-4 py-2 bg-white border-b border-slate-100 shrink-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                    <button
                                        type="button"
                                        onClick={() => setIsLocatorTagsOpen((prev) => !prev)}
                                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-extrabold border transition-all cursor-pointer ${
                                            isLocatorTagsOpen || query.trim().startsWith('#')
                                                ? 'bg-teal-50 text-teal-800 border-teal-200'
                                                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                                        }`}
                                    >
                                        <Tag className="w-3 h-3 text-teal-600" />
                                        <span>標籤快篩 ({availableLocatorTags.length})</span>
                                        <ChevronDown
                                            className={`w-3 h-3 transition-transform duration-200 ${
                                                isLocatorTagsOpen ? 'rotate-180' : ''
                                            }`}
                                        />
                                    </button>
                                    {query.trim().startsWith('#') && (
                                        <button
                                            type="button"
                                            onClick={() => setQuery('')}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-teal-600 text-white border border-teal-700 hover:bg-teal-700 transition-colors cursor-pointer"
                                        >
                                            <span>{query.trim()}</span>
                                            <X className="w-3 h-3" />
                                        </button>
                                    )}
                                </div>

                                {isLocatorTagsOpen && (
                                    <div className="mt-2 p-2 bg-slate-50/90 border border-slate-200/80 rounded-xl max-h-24 sm:max-h-32 overflow-y-auto flex items-center gap-1.5 flex-wrap">
                                        {availableLocatorTags.map(({ name, count }) => {
                                            const active = query.trim().replace(/^#+/, '').toUpperCase() === name.toUpperCase();
                                            return (
                                                <button
                                                    key={name}
                                                    type="button"
                                                    onClick={() => {
                                                        setQuery(active ? '' : `#${name}`);
                                                        if (!active) setIsLocatorTagsOpen(false);
                                                    }}
                                                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                                                        active
                                                            ? 'bg-teal-600 text-white border-teal-700'
                                                            : 'bg-white text-teal-800 border-teal-200 hover:bg-teal-50'
                                                    }`}
                                                >
                                                    #{name} ({count})
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        )}

                        {!isLoadingMaps && (
                            <div className="max-h-[48vh] overflow-y-auto divide-y divide-slate-100">
                                {filteredMappedEntries.length > 0 ? (
                                    filteredMappedEntries.map((item) => (
                                        <button
                                            key={item.code}
                                            type="button"
                                            onClick={() => handleSearch(item.code)}
                                            className="w-full px-4 py-2.5 text-left hover:bg-blue-50 active:bg-blue-100/70 flex items-center justify-between gap-3 transition-colors cursor-pointer group"
                                        >
                                            <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                                <span className="font-mono font-black text-xs text-blue-700 bg-blue-50 group-hover:bg-blue-600 group-hover:text-white px-2 py-0.5 rounded-md border border-blue-200 transition-colors shrink-0">
                                                    {item.code}
                                                </span>
                                                <span className="text-sm font-bold text-slate-800 truncate">
                                                    {item.name}
                                                </span>
                                                {item.tags.map((tg) => (
                                                    <span
                                                        key={tg}
                                                        className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200 text-[10px] font-extrabold leading-none shrink-0"
                                                    >
                                                        #{tg}
                                                    </span>
                                                ))}
                                            </div>
                                            <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full shrink-0 max-w-[45%] truncate">
                                                🗺️ {item.mapName}
                                            </span>
                                        </button>
                                    ))
                                ) : (
                                    <div className="py-8 text-center text-xs text-slate-400 font-medium">
                                        無符合「{query.trim()}」的已標記設備點位
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {/* 定位成功：樓層平面圖檢視區 */}
                {activeMatch && (
                    <>
                        {/* 設備資訊與視角控制列（移除多餘圖檔名、放大位置字體並針對手機寬度最佳化排版） */}
                        {(() => {
                            const locationText = [locatedEquipment?.siteName, locatedEquipment?.buildingName]
                                .filter(Boolean)
                                .join(' ／ ');
                            return (
                                <div className="px-3 sm:px-4 py-2.5 bg-blue-50/90 border-b border-blue-200 shrink-0">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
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
                                                        className="w-10 h-10 sm:w-11 sm:h-11 object-cover rounded-xl border-2 border-white shadow-sm"
                                                    />
                                                    <span className="absolute inset-0 bg-slate-900/35 rounded-xl opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                                        <Eye className="w-3.5 h-3.5 text-white" />
                                                    </span>
                                                </button>
                                            )}
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                                                    <span className="font-mono font-black text-xs text-white bg-red-600 px-2 py-0.5 rounded-md shadow-xs shrink-0">
                                                        {locatedEquipment?.barcode || activeMatch.marker.equipmentId}
                                                    </span>
                                                    <span className="font-black text-sm sm:text-base text-slate-900 truncate">
                                                        {locatedEquipment?.name || '已標記設備'}
                                                    </span>
                                                </div>
                                                {/* 桌機／平板直接顯示於名稱下方 */}
                                                {locationText && (
                                                    <div className="hidden sm:block text-sm font-semibold text-slate-600 mt-0.5 truncate">
                                                        位置：<strong className="font-extrabold text-slate-800">{locationText}</strong>
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* 右側按鈕區（手機與桌機皆固定不換行擠壓） */}
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            {matches.length > 1 && (
                                                <div className="flex items-center gap-1 bg-white px-2 py-1 rounded-lg border border-blue-200 text-xs font-bold text-slate-700">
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
                                                onClick={() => {
                                                    setZoom(1);
                                                    setPosition({ x: 0, y: 0 });
                                                }}
                                                className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-800 active:scale-95 text-white text-xs font-extrabold flex items-center gap-1 shadow-sm transition-all cursor-pointer"
                                                title="檢視全圖"
                                            >
                                                <RotateCcw className="w-3.5 h-3.5 text-slate-200 shrink-0" />
                                                <span>全圖</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => focusOnMarker(activeMatch.marker, mapRotation, 2.3)}
                                                className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-xs font-extrabold flex items-center gap-1 shadow-sm transition-all cursor-pointer"
                                            >
                                                <Crosshair className="w-3.5 h-3.5 shrink-0" />
                                                <span>聚焦</span>
                                            </button>
                                        </div>
                                    </div>

                                    {/* 手機版專屬滿寬位置列：字體加大且不受右側按鈕擠壓截斷 */}
                                    {locationText && (
                                        <div className="sm:hidden mt-1.5 pt-1.5 border-t border-blue-200/60 text-[13px] font-semibold text-slate-600 leading-snug">
                                            位置：<strong className="font-extrabold text-slate-800">{locationText}</strong>
                                        </div>
                                    )}
                                </div>
                            );
                        })()}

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
