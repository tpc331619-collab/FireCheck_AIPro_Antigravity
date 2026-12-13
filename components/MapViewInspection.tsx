import React, { useState, useEffect, useRef, useMemo } from 'react';
import { X, ArrowLeft, ZoomIn, ZoomOut, RotateCw, CheckCircle, AlertTriangle, Save, Upload, Camera, Trash2, Tag, Plus, ClipboardCheck, Gauge, Eye, EyeOff, QrCode, SkipForward, Image as ImageIcon, Navigation, Compass, Crosshair, MapPin, Sliders, RotateCcw, ArrowUp, ArrowRight, ArrowDown, Footprints, Activity, ChevronUp, ChevronDown, FileText } from 'lucide-react';
import { UserProfile, EquipmentMap, EquipmentMarker, EquipmentDefinition, InspectionReport, InspectionItem, InspectionStatus, CustomCheckItem, LightSettings } from '../types';
import { StorageService } from '../services/storageService';
import BarcodeInputModal from './BarcodeInputModal';
import { getFrequencyStatus, getNextInspectionDate } from '../utils/inspectionUtils';
import { useLanguage } from '../contexts/LanguageContext';
import { useLightSettings, useAbnormalRecords, HISTORY_KEYS, EQUIPMENT_KEYS } from '../hooks/useSystemData';
import CustomAlertModal from './CustomAlertModal';
import { useQueryClient } from '@tanstack/react-query';

interface MapViewInspectionProps {
    user: UserProfile;
    isOpen: boolean;
    onClose: () => void;
}

const MapViewInspection: React.FC<MapViewInspectionProps> = ({ user, isOpen, onClose }) => {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const isAdmin = user.role === 'admin' || user.email?.toLowerCase() === 'b28803078@gmail.com';
    // Map Selection State
    const [maps, setMaps] = useState<EquipmentMap[]>([]);
    const [currentMap, setCurrentMap] = useState<EquipmentMap | null>(null);
    const [viewMode, setViewMode] = useState<'SELECT' | 'INSPECT'>('SELECT');

    // Inspection State
    const [selectedMarker, setSelectedMarker] = useState<EquipmentMarker | null>(null);
    const [isScanningBarcode, setIsScanningBarcode] = useState(false);
    const [isFreeScanMode, setIsFreeScanMode] = useState(false);
    const [dimCompletedMarkers, setDimCompletedMarkers] = useState(false);
    const [allEquipment, setAllEquipment] = useState<EquipmentDefinition[]>([]);
    const [currentEquipment, setCurrentEquipment] = useState<EquipmentDefinition | null>(null);
    const { data: lightSettings } = useLightSettings(user);
    const { data: abnormalRecords = [] } = useAbnormalRecords(user);
    const [reports, setReports] = useState<InspectionReport[]>([]);

    // Check Items State
    const [checkResults, setCheckResults] = useState<Record<string, any>>({});
    const [notes, setNotes] = useState('');
    const [inspectingTags, setInspectingTags] = useState<string[]>([]);
    const [tagInput, setTagInput] = useState('');
    const [showTagInput, setShowTagInput] = useState(false);
    const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);
    const [abnormalPhotoUrl, setAbnormalPhotoUrl] = useState<string | null>(null);
    const [isUploadingAbnormalPhoto, setIsUploadingAbnormalPhoto] = useState(false);
    const abnormalSectionRef = useRef<HTMLDivElement>(null);

    const handleAbnormalPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setIsUploadingAbnormalPhoto(true);
        try {
            const url = await StorageService.uploadInspectionPhoto(
                file,
                user.uid,
                user.currentOrganizationId,
                'abnormal',
                currentEquipment?.barcode
            );
            setAbnormalPhotoUrl(url);
        } catch (err) {
            console.error('Failed to upload abnormal photo:', err);
            showAlert('照片上傳失敗，請重試');
        } finally {
            setIsUploadingAbnormalPhoto(false);
            e.target.value = '';
        }
    };

    const handleAddTag = (inputVal?: string) => {
        const val = (inputVal || tagInput).trim();
        if (val) {
            const newTags = val.split(/[,，;\s]+/).map(t => t.trim()).filter(t => t !== '' && !inspectingTags.includes(t));
            if (newTags.length > 0) {
                setInspectingTags(prev => [...prev, ...newTags]);
            }
            setTagInput('');
        }
    };

    const [isSubmitting, setIsSubmitting] = useState(false);
    const [toastMsg, setToastMsg] = useState<{ text: string, type: 'success' | 'error' } | null>(null);

    const showToast = (text: string, type: 'success' | 'error' = 'success') => {
        setToastMsg({ text, type });
        setTimeout(() => setToastMsg(null), 3000);
    };

    // Modal State
    const [alertConfig, setAlertConfig] = useState<{
        isOpen: boolean;
        title?: string;
        message: string;
        type?: 'alert' | 'confirm' | 'success';
        onConfirm: () => void;
        onCancel?: () => void;
        secondaryText?: string;
        onSecondary?: () => void;
        confirmText?: string;
        cancelText?: string;
    }>({
        isOpen: false,
        message: '',
        onConfirm: () => { }
    });

    // 未到期提前強制檢查：記錄當下原本的到期日 (null = 一般檢查)
    const [forcedDueDate, setForcedDueDate] = useState<number | null>(null);

    const showAlert = (message: string, title?: string, type: 'alert' | 'success' = 'alert') => {
        setAlertConfig({
            isOpen: true,
            title,
            message,
            type,
            onConfirm: () => setAlertConfig(prev => ({ ...prev, isOpen: false }))
        });
    };

    const [inspectedOverrides, setInspectedOverrides] = useState<Record<string, number>>({});
    const [renderKey, setRenderKey] = useState(0);

    // 巡檢導引狀態：記錄目前位置與是否開啟導引 HUD
    const [isNavActive, setIsNavActive] = useState(true);
    const [isHudCollapsed, setIsHudCollapsed] = useState(false);
    const [hudOffset, setHudOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const hudDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
    const [showFullRoute, setShowFullRoute] = useState(false); // 預設關閉全路徑，只顯示「目前所在 ➔ 下一站」，需要時可手動開啟全路徑

    const handleHudPointerDown = (e: React.PointerEvent, allowOnButton = false) => {
        if (!allowOnButton && (e.target as HTMLElement).closest('button')) return;
        e.stopPropagation();
        hudDragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origX: hudOffset.x,
            origY: hudOffset.y,
            moved: false,
        };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    };

    const handleHudPointerMove = (e: React.PointerEvent) => {
        if (!hudDragRef.current) return;
        const dx = e.clientX - hudDragRef.current.startX;
        const dy = e.clientY - hudDragRef.current.startY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
            hudDragRef.current.moved = true;
        }
        setHudOffset({
            x: hudDragRef.current.origX + dx,
            y: hudDragRef.current.origY + dy,
        });
    };

    const handleHudPointerUp = (e: React.PointerEvent, onClickWhenNotDragged?: () => void) => {
        if (!hudDragRef.current) return;
        const wasMoved = hudDragRef.current.moved;
        hudDragRef.current = null;
        try {
            (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        } catch {
            // ignore
        }
        if (!wasMoved && onClickWhenNotDragged) {
            onClickWhenNotDragged();
        }
    };
    const [routeStepIndex, setRouteStepIndex] = useState(0); // 當前預覽站點索引
    const [userLocation, setUserLocation] = useState<{
        x: number;
        y: number;
        markerId?: string;
        name: string;
        barcode: string;
    } | null>(null);

    // 當目前所在變動時，重設導引預覽為第 1 站
    useEffect(() => {
        setRouteStepIndex(0);
    }, [userLocation]);

    // 到達設備或點選標記時更新當前所在
    const snapToCheckpoint = (marker: EquipmentMarker, equipment: EquipmentDefinition) => {
        setUserLocation({
            x: marker.x,
            y: marker.y,
            markerId: marker.id,
            name: equipment.name,
            barcode: equipment.barcode
        });
    };

    // Transform State
    const [zoom, setZoom] = useState(1);
    const [rotation, setRotation] = useState(0);
    const [position, setPosition] = useState({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState(false);
    const [focusedMarkerKey, setFocusedMarkerKey] = useState<string | null>(null);
    const preFocusViewRef = useRef<{ zoom: number; position: { x: number; y: number } } | null>(null);
    const dragStartRef = useRef({ x: 0, y: 0 });
    const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
    const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);

    const mapViewportRef = useRef<HTMLDivElement>(null);
    const imageContainerRef = useRef<HTMLDivElement>(null);
    const mapImageBoxRef = useRef<HTMLDivElement>(null);
    const [imgNaturalSize, setImgNaturalSize] = useState<{ w: number; h: number } | null>(null);
    const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

    useEffect(() => {
        setImgNaturalSize(null);
    }, [currentMap?.id, currentMap?.imageUrl]);

    useEffect(() => {
        if (!isOpen || viewMode !== 'INSPECT') return;
        const el = mapViewportRef.current;
        if (!el) return;
        const updateSize = () => {
            setViewportSize({ w: el.clientWidth, h: el.clientHeight });
        };
        updateSize();
        const ro = new ResizeObserver(updateSize);
        ro.observe(el);
        return () => ro.disconnect();
    }, [isOpen, viewMode, currentMap?.id]);

    // 計算 100% 基準適配尺寸，縮放時直接改變圖面實體像素寬高（不使用 CSS scale 拉伸點陣貼圖），讓底圖與標記文字在 400% 下依然 100% 銳利清晰
    const baseMapSize = useMemo(() => {
        if (!imgNaturalSize || viewportSize.w <= 0 || viewportSize.h <= 0) return null;
        const maxW = viewportSize.w * 0.94;
        const maxH = viewportSize.h * 0.88;
        const fit = Math.min(maxW / imgNaturalSize.w, maxH / imgNaturalSize.h);
        return {
            w: Math.max(120, Math.round(imgNaturalSize.w * fit)),
            h: Math.max(120, Math.round(imgNaturalSize.h * fit))
        };
    }, [imgNaturalSize, viewportSize]);

    // 支援電腦滑鼠滾輪縮放（非被動監聽以攔截預設網頁捲動，並以 rAF 合幀避免連續滾輪造成主執行緒同步重排卡頓）
    const wheelDeltaAccumRef = useRef(0);
    const wheelRafRef = useRef<number | null>(null);
    const pointerMoveRafRef = useRef<number | null>(null);
    const pendingPanPosRef = useRef<{ x: number; y: number } | null>(null);
    const pendingPinchZoomRef = useRef<number | null>(null);

    useEffect(() => {
        return () => {
            if (wheelRafRef.current !== null) cancelAnimationFrame(wheelRafRef.current);
            if (pointerMoveRafRef.current !== null) cancelAnimationFrame(pointerMoveRafRef.current);
        };
    }, []);

    useEffect(() => {
        if (!isOpen || viewMode !== 'INSPECT') return;
        const el = mapViewportRef.current;
        if (!el) return;
        const onWheel = (e: WheelEvent) => {
            if ((e.target as HTMLElement)?.closest('[data-hud-overlay]')) return;
            e.preventDefault();
            wheelDeltaAccumRef.current += e.deltaY < 0 ? 0.18 : -0.18;
            if (wheelRafRef.current === null) {
                wheelRafRef.current = requestAnimationFrame(() => {
                    const delta = wheelDeltaAccumRef.current;
                    wheelDeltaAccumRef.current = 0;
                    wheelRafRef.current = null;
                    if (delta !== 0) {
                        setZoom(z => Math.min(4, Math.max(0.5, Number((z + delta).toFixed(2)))));
                    }
                });
            }
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [isOpen, viewMode, currentMap?.id]);

    // Load maps and equipment on mount (優先沿用首頁 React Query 已快取的設備清單，省去一次雲端查詢)
    useEffect(() => {
        if (isOpen) {
            loadData();
        }
    }, [isOpen, user.uid, user.currentOrganizationId]);

    const loadData = async () => {
        try {
            const cachedEq = queryClient.getQueryData<EquipmentDefinition[]>(
                EQUIPMENT_KEYS.all(user.uid, user.currentOrganizationId)
            );
            const [mapsData, equipmentData, reportsData] = await Promise.all([
                StorageService.getEquipmentMaps(user.uid, user.currentOrganizationId),
                cachedEq && cachedEq.length > 0
                    ? Promise.resolve(cachedEq)
                    : StorageService.getEquipmentDefinitions(user.uid, user.currentOrganizationId),
                StorageService.getTodayReports(user.uid, user.currentOrganizationId)
            ]);
            setMaps(mapsData);
            setAllEquipment(equipmentData);
            setReports(reportsData);
        } catch (error) {
            console.error('Failed to load data:', error);
            showAlert('載入資料失敗，請重試');
        }
    };

    const handleMapSelect = (map: EquipmentMap) => {
        setCurrentMap(map);
        setViewMode('INSPECT');
        setRotation(map.rotation || 0);

        // 初始化導航定位：若地圖有標註點，設定預設所在位置
        if (map.markers && map.markers.length > 0) {
            const firstMarker = map.markers.find(m => m.equipmentId) || map.markers[0];
            if (firstMarker) {
                const eq = allEquipment.find(e => e.barcode === firstMarker.equipmentId || e.id === firstMarker.equipmentId);
                setUserLocation({
                    x: firstMarker.x,
                    y: firstMarker.y,
                    markerId: firstMarker.id,
                    name: eq?.name || firstMarker.equipmentId || '初始起點',
                    barcode: eq?.barcode || firstMarker.equipmentId || ''
                });
            }
        }
    };

    // O(1) 設備索引與最新異常狀態快取，供導引路線、樓層統計與每幀標記渲染共用
    const equipmentByBarcode = useMemo(() => {
        const map = new Map<string, EquipmentDefinition>();
        allEquipment.forEach(e => {
            if (e.barcode) map.set(e.barcode, e);
        });
        return map;
    }, [allEquipment]);

    const abnormalEquipmentIds = useMemo(() => {
        const abnormal = new Set<string>();
        // 以「待處理異常 (abnormalRecords)」為準，一旦於異常複檢修復結案即同步解除橘燈
        abnormalRecords.forEach(r => {
            if (r.status === 'pending' && !r.fixedDate && r.equipmentId) {
                abnormal.add(r.equipmentId);
            }
        });
        return abnormal;
    }, [abnormalRecords]);

    // 各張平面圖即時燈號統計（待檢紅燈 / 異常橘燈 / 可檢黃燈 / 完成綠燈）
    const mapStatsById = useMemo(() => {
        const result: Record<string, { pending: number; abnormal: number; canInspect: number; done: number }> = {};
        const now = Date.now();
        maps.forEach(mp => {
            const counts = { pending: 0, abnormal: 0, canInspect: 0, done: 0 };
            (mp.markers || []).forEach(m => {
                if (!m.equipmentId) return;
                const eq = equipmentByBarcode.get(m.equipmentId) || allEquipment.find(e => e.id === m.equipmentId);
                if (!eq) return;
                if (abnormalEquipmentIds.has(eq.id)) {
                    counts.abnormal++;
                    return;
                }
                const overrideTime = inspectedOverrides[m.equipmentId] || inspectedOverrides[eq.id];
                if (overrideTime && now - overrideTime < 24 * 60 * 60 * 1000) {
                    counts.done++;
                    return;
                }
                const st = getFrequencyStatus(eq, lightSettings);
                if (st === 'PENDING') counts.pending++;
                else if (st === 'CAN_INSPECT') counts.canInspect++;
                else counts.done++;
            });
            result[mp.id] = counts;
        });
        return result;
    }, [maps, equipmentByBarcode, allEquipment, abnormalEquipmentIds, inspectedOverrides, lightSettings]);

    // 智能巡檢路線規劃：從當前位置出發，使用 Nearest-Neighbor 最佳化演算法產生全場最佳動線路徑圖
    const inspectionRoute = useMemo(() => {
        if (!userLocation || !currentMap?.markers || currentMap.markers.length === 0) return [];

        const today = new Date().setHours(0, 0, 0, 0);

        // 收集今日未巡檢且非綠燈（不需檢查）的設備標記（注意：若起點本身尚未檢查，保留在清單中作為第 1 站，避免起點漏檢）
        const candidates = currentMap.markers
            .filter(m => m.equipmentId)
            .map(m => {
                const eq = equipmentByBarcode.get(m.equipmentId!) || allEquipment.find(e => e.id === m.equipmentId);
                return { marker: m, eq };
            })
            .filter((item): item is { marker: EquipmentMarker; eq: EquipmentDefinition } => {
                if (!item.eq) return false;
                const isDoneToday = reports.some(r =>
                    r.date >= today && (r.items || []).some((i: any) => i.equipmentId === item.eq!.id)
                ) || !!inspectedOverrides[item.marker.equipmentId] || !!inspectedOverrides[item.eq.id];
                if (isDoneToday) return false;

                // 排除正處於「異常待複檢」的橘燈設備（與首頁「開始檢查」待檢數量一致）
                if (abnormalEquipmentIds.has(item.eq.id)) return false;

                // 排除「不需檢查 (綠燈)」與「已完成」
                const freqStatus = getFrequencyStatus(item.eq, lightSettings);
                if (freqStatus === 'UNNECESSARY' || freqStatus === 'COMPLETED') return false;
                return true;
            });

        // 若場內有「紅燈（需檢查）」，優先僅導引紅燈設備；全部紅燈檢完後再導引「黃燈（可提前檢查）」
        const pendingRed = candidates.filter(
            item => getFrequencyStatus(item.eq, lightSettings) === 'PENDING'
        );
        let unvisited = pendingRed.length > 0 ? pendingRed : candidates;

        if (unvisited.length === 0) return [];

        const route: { marker: EquipmentMarker; eq: EquipmentDefinition; dist: number; step: number }[] = [];
        let currentPos = { x: userLocation.x, y: userLocation.y };
        let stepCount = 1;

        while (unvisited.length > 0) {
            let bestIndex = 0;
            let minDist = Infinity;

            for (let i = 0; i < unvisited.length; i++) {
                const d = Math.hypot(unvisited[i].marker.x - currentPos.x, unvisited[i].marker.y - currentPos.y);
                if (d < minDist) {
                    minDist = d;
                    bestIndex = i;
                }
            }

            const chosen = unvisited[bestIndex];
            route.push({
                marker: chosen.marker,
                eq: chosen.eq,
                dist: minDist,
                step: stepCount++
            });

            currentPos = { x: chosen.marker.x, y: chosen.marker.y };
            unvisited.splice(bestIndex, 1);
        }

        return route;
    }, [userLocation, currentMap, allEquipment, equipmentByBarcode, abnormalEquipmentIds, reports, inspectedOverrides, lightSettings]);

    const nextTarget = inspectionRoute.length > 0 ? inspectionRoute[0] : null;
    const activeTarget = inspectionRoute[routeStepIndex] || nextTarget;

    const focusMarker = (targetX: number, targetY: number, markerKey?: string) => {
        const key = markerKey || `${targetX},${targetY}`;
        // 若目前正處於該目標的聚焦特寫狀態，再按一次即恢復原本大小與位置
        if (focusedMarkerKey === key && zoom > 1.8) {
            const prev = preFocusViewRef.current || { zoom: 1, position: { x: 0, y: 0 } };
            setZoom(prev.zoom);
            setPosition(prev.position);
            setFocusedMarkerKey(null);
            preFocusViewRef.current = null;
            return;
        }

        // 首次聚焦前先記住原本視角
        if (!focusedMarkerKey) {
            preFocusViewRef.current = { zoom, position };
        }

        const targetZoom = 2.4;
        const rawW = baseMapSize?.w || (mapImageBoxRef.current ? mapImageBoxRef.current.clientWidth / zoom : 0);
        const rawH = baseMapSize?.h || (mapImageBoxRef.current ? mapImageBoxRef.current.clientHeight / zoom : 0);
        if (rawW > 0 && rawH > 0) {
            const zoomedW = rawW * targetZoom;
            const zoomedH = rawH * targetZoom;
            // 依據放大後圖面實體寬高與旋轉角度換算目標點相對於圖面中心的偏移量，精準平移到畫面正中央
            const rawDx = ((50 - targetX) / 100) * zoomedW;
            const rawDy = ((50 - targetY) / 100) * zoomedH;
            const rad = (rotation * Math.PI) / 180;
            const rotDx = rawDx * Math.cos(rad) - rawDy * Math.sin(rad);
            const rotDy = rawDx * Math.sin(rad) + rawDy * Math.cos(rad);
            setPosition({ x: rotDx, y: rotDy });
        } else {
            setPosition({ x: (50 - targetX) * 6, y: (50 - targetY) * 6 });
        }
        setZoom(targetZoom);
        setFocusedMarkerKey(key);
    };

    const handleMarkerClick = (marker: EquipmentMarker) => {
        if (!marker.equipmentId) {
            showAlert('此標註點尚未綁定設備');
            return;
        }

        const equipment = allEquipment.find(e => e.barcode === marker.equipmentId || e.id === marker.equipmentId);
        if (!equipment) {
            showAlert(`找不到設備編號或代碼 ${marker.equipmentId}`);
            return;
        }

        // 點擊標註點時自動校準歸零導航定位
        snapToCheckpoint(marker, equipment);

        // 1. 檢查是否已檢查過 (Override、報表中已存在或 COMPLETED)
        const overrideTime = inspectedOverrides[marker.equipmentId] || inspectedOverrides[equipment.id];
        const isOverridden = overrideTime && (Date.now() - overrideTime < 24 * 60 * 60 * 1000);
        const freqStatus = getFrequencyStatus(equipment, lightSettings);

        const today = new Date().setHours(0, 0, 0, 0);
        const targetBuildingName = equipment.buildingName || currentMap?.name;
        const todayReport = reports.find(r => r.buildingName === targetBuildingName && r.date >= today);
        const inspectionItem = (todayReport?.items || []).find((i: any) => i.equipmentId === equipment.id);

        if (isOverridden || freqStatus === 'COMPLETED' || inspectionItem) {
            const timeStr = inspectionItem?.timestamp
                ? new Date(inspectionItem.timestamp).toLocaleString()
                : overrideTime
                    ? new Date(overrideTime).toLocaleString()
                    : (equipment.lastInspectedDate ? new Date(equipment.lastInspectedDate).toLocaleString() : '已完成');

            if (isAdmin) {
                setAlertConfig({
                    isOpen: true,
                    title: '修改今日檢查紀錄',
                    message: `設備「${equipment.name}」今日已完成檢查\n\n檢查時間: ${timeStr}\n\n您具有【管理員權限】，可重新開啟填寫表單並覆蓋修正今日紀錄。`,
                    type: 'confirm',
                    confirmText: '✏️ 重新填寫並覆蓋',
                    cancelText: '取消',
                    onConfirm: () => {
                        setAlertConfig(prev => ({ ...prev, isOpen: false }));
                        setForcedDueDate(inspectionItem?.forcedFromDueDate || null);
                        setSelectedMarker(marker);
                        setIsScanningBarcode(true);
                    },
                    onCancel: () => setAlertConfig(prev => ({ ...prev, isOpen: false }))
                });
                return;
            }

            showAlert(
                `設備「${equipment.name}」今日已完成檢查\n\n檢查時間: ${timeStr}\n\n今日巡檢已建檔完成，不需重複檢查。`,
                '無法檢查'
            );
            return;
        }

        // 2. 檢查是否不需檢查 (未到期綠燈 -> 提供強制檢查按鈕)
        if (freqStatus === 'UNNECESSARY') {
            const dueDate = getNextInspectionDate(equipment);
            setAlertConfig({
                isOpen: true,
                title: '不需檢查',
                message: `設備「${equipment.name}」目前不需要檢查\n\n下次檢查日期: ${new Date(dueDate).toLocaleDateString()}\n\n⚠️ 強制檢查後，下次到期日將從今天重新起算。`,
                type: 'alert',
                secondaryText: '⚡ 強制檢查此設備',
                onSecondary: () => {
                    setAlertConfig(prev => ({ ...prev, isOpen: false }));
                    setForcedDueDate(dueDate);
                    setSelectedMarker(marker);
                    setIsScanningBarcode(true);
                },
                onConfirm: () => setAlertConfig(prev => ({ ...prev, isOpen: false }))
            });
            return;
        }

        // 3. 正常需檢查 / 可檢查
        setForcedDueDate(null);
        setIsFreeScanMode(false);
        setSelectedMarker(marker);
        setIsScanningBarcode(true);
    };

    const openEquipmentChecklist = (equipment: EquipmentDefinition, targetMarker: EquipmentMarker) => {
        setSelectedMarker(targetMarker);
        snapToCheckpoint(targetMarker, equipment);
        setCurrentEquipment(equipment);

        const initialResults: Record<string, any> = {};
        equipment.checkItems.forEach(item => {
            if (item.inputType === 'boolean') {
                initialResults[item.id] = true; // Default to normal
            }
        });
        setCheckResults(initialResults);
        setNotes('');
        setInspectingTags(equipment.tags || []);
        setTagInput('');
        setShowTagInput(false);
        setAbnormalPhotoUrl(null);
    };

    const handleBarcodeValidated = async (barcode: string) => {
        const cleanCode = barcode.trim().toUpperCase();
        const wasFreeScan = isFreeScanMode;
        setIsScanningBarcode(false);
        setIsFreeScanMode(false);

        // Find equipment by barcode (case-insensitive)
        const equipment = allEquipment.find(e => e.barcode?.toUpperCase() === cleanCode);
        if (!equipment) {
            showAlert(`找不到設備編號「${barcode}」`);
            setSelectedMarker(null);
            return;
        }

        // 定位點位：優先查當前平面圖，若是「自由掃碼點檢」且點位在別張平面圖，自動切換過去
        let activeMapRef = currentMap;
        let targetMarker = (!wasFreeScan ? selectedMarker : null)
            || currentMap?.markers.find(m => m.equipmentId?.toUpperCase() === cleanCode || m.equipmentId === equipment.id)
            || null;

        if (!targetMarker && wasFreeScan) {
            const matchedMap = maps.find(mp =>
                mp.id !== currentMap?.id &&
                (mp.markers || []).some(m => m.equipmentId?.toUpperCase() === cleanCode || m.equipmentId === equipment.id)
            );
            if (matchedMap) {
                activeMapRef = matchedMap;
                setCurrentMap(matchedMap);
                setRotation(matchedMap.rotation || 0);
                targetMarker = matchedMap.markers.find(m => m.equipmentId?.toUpperCase() === cleanCode || m.equipmentId === equipment.id) || null;
                showToast(`📍 已自動切換至「${matchedMap.name}」`);
            }
        }

        const resolvedMarker: EquipmentMarker = targetMarker || {
            id: `virtual_${equipment.id}`,
            equipmentId: equipment.barcode,
            x: userLocation?.x ?? 50,
            y: userLocation?.y ?? 50
        };

        if (targetMarker) {
            snapToCheckpoint(targetMarker, equipment);
            if (wasFreeScan) {
                focusMarker(targetMarker.x, targetMarker.y, targetMarker.id);
            }
        }

        // 若是自由掃碼模式，掃完直接補齊「今日已檢 / 未到期綠燈」防呆判斷，通過即直接開啟表單免二次掃碼
        if (wasFreeScan) {
            const overrideTime = inspectedOverrides[resolvedMarker.equipmentId] || inspectedOverrides[equipment.id];
            const isOverridden = overrideTime && (Date.now() - overrideTime < 24 * 60 * 60 * 1000);
            const freqStatus = getFrequencyStatus(equipment, lightSettings);
            const today = new Date().setHours(0, 0, 0, 0);
            const targetBuildingName = equipment.buildingName || activeMapRef?.name;
            const todayReport = reports.find(r => r.buildingName === targetBuildingName && r.date >= today);
            const inspectionItem = (todayReport?.items || []).find((i: any) => i.equipmentId === equipment.id);

            if (isOverridden || freqStatus === 'COMPLETED' || inspectionItem) {
                const timeStr = inspectionItem?.timestamp
                    ? new Date(inspectionItem.timestamp).toLocaleString()
                    : overrideTime
                        ? new Date(overrideTime).toLocaleString()
                        : (equipment.lastInspectedDate ? new Date(equipment.lastInspectedDate).toLocaleString() : '已完成');

                if (isAdmin) {
                    setAlertConfig({
                        isOpen: true,
                        title: '修改今日檢查紀錄',
                        message: `設備「${equipment.name} (${equipment.barcode})」今日已完成檢查\n\n檢查時間: ${timeStr}\n\n您具有【管理員權限】，可重新開啟填寫表單並覆蓋修正今日紀錄。`,
                        type: 'confirm',
                        confirmText: '✏️ 重新填寫並覆蓋',
                        cancelText: '取消',
                        onConfirm: () => {
                            setAlertConfig(prev => ({ ...prev, isOpen: false }));
                            setForcedDueDate(inspectionItem?.forcedFromDueDate || null);
                            openEquipmentChecklist(equipment, resolvedMarker);
                        },
                        onCancel: () => setAlertConfig(prev => ({ ...prev, isOpen: false }))
                    });
                    return;
                }

                showAlert(
                    `設備「${equipment.name} (${equipment.barcode})」今日已完成檢查\n\n檢查時間: ${timeStr}\n\n今日巡檢已建檔完成，不需重複檢查。`,
                    '無法檢查'
                );
                return;
            }

            if (freqStatus === 'UNNECESSARY') {
                const dueDate = getNextInspectionDate(equipment);
                setAlertConfig({
                    isOpen: true,
                    title: '不需檢查',
                    message: `設備「${equipment.name} (${equipment.barcode})」目前不需要檢查\n\n下次檢查日期: ${new Date(dueDate).toLocaleDateString()}\n\n⚠️ 強制檢查後，下次到期日將從今天重新起算。`,
                    type: 'alert',
                    secondaryText: '⚡ 強制檢查此設備',
                    onSecondary: () => {
                        setAlertConfig(prev => ({ ...prev, isOpen: false }));
                        setForcedDueDate(dueDate);
                        openEquipmentChecklist(equipment, resolvedMarker);
                    },
                    onConfirm: () => setAlertConfig(prev => ({ ...prev, isOpen: false }))
                });
                return;
            }

            setForcedDueDate(null);
        }

        openEquipmentChecklist(equipment, resolvedMarker);
    };

    const handleCheckItemChange = (itemId: string, value: any) => {
        setCheckResults(prev => ({ ...prev, [itemId]: value }));
    };

    // 當縮放比例回到 <= 100% 全圖時，自動鎖定並歸回正中央；放大狀態下自動套用邊界保護防止白圖脫離視野
    const clampPanPosition = (rawX: number, rawY: number, targetZoom = zoom, rotDeg = rotation) => {
        if (targetZoom <= 1) {
            return { x: 0, y: 0 };
        }
        const bw = baseMapSize?.w || 600;
        const bh = baseMapSize?.h || 450;
        const vw = viewportSize.w || 800;
        const vh = viewportSize.h || 600;
        const isRot90 = Math.abs(rotDeg % 180) === 90;
        const effW = (isRot90 ? bh : bw) * targetZoom;
        const effH = (isRot90 ? bw : bh) * targetZoom;

        // 允許將圖面四邊角落完整拉進視野中央（含導引卡與工具列緩衝），但禁止整張白圖被拖出畫面外
        const maxX = Math.max(90, (effW - vw) / 2 + Math.min(vw * 0.35, 220));
        const maxY = Math.max(90, (effH - vh) / 2 + Math.min(vh * 0.35, 180));
        return {
            x: Math.min(maxX, Math.max(-maxX, rawX)),
            y: Math.min(maxY, Math.max(-maxY, rawY)),
        };
    };

    useEffect(() => {
        if (zoom <= 1) {
            if (position.x !== 0 || position.y !== 0) {
                setPosition({ x: 0, y: 0 });
            }
            if (focusedMarkerKey) {
                setFocusedMarkerKey(null);
                preFocusViewRef.current = null;
            }
        } else {
            setPosition(prev => {
                const clamped = clampPanPosition(prev.x, prev.y, zoom, rotation);
                return (clamped.x === prev.x && clamped.y === prev.y) ? prev : clamped;
            });
        }
    }, [zoom, rotation, baseMapSize?.w, baseMapSize?.h]);

    // --- Drag, Pan & Multi-Touch Pinch-to-Zoom Handlers ---
    const handlePointerDown = (e: React.PointerEvent) => {
        const targetEl = e.target as HTMLElement;
        if (targetEl.closest('button') || targetEl.closest('[data-hud-overlay]')) return;

        activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
            // ignore
        }

        // 雙指捏合縮放在任何比例（含 <= 100%）皆可使用
        if (activePointersRef.current.size === 2) {
            const pts = Array.from(activePointersRef.current.values());
            const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
            pinchStartRef.current = { dist: Math.max(dist, 10), zoom };
            setIsDragging(false);
            return;
        }

        // 單指/滑鼠平移僅在放大（> 100%）時啟用；全圖（<= 100%）鎖定置中防誤觸亂跑
        if (activePointersRef.current.size === 1 && zoom > 1) {
            setIsDragging(true);
            dragStartRef.current = {
                x: e.clientX - position.x,
                y: e.clientY - position.y
            };
        }
    };

    const schedulePointerFrame = () => {
        if (pointerMoveRafRef.current !== null) return;
        pointerMoveRafRef.current = requestAnimationFrame(() => {
            pointerMoveRafRef.current = null;
            if (pendingPinchZoomRef.current !== null) {
                const nextZ = pendingPinchZoomRef.current;
                pendingPinchZoomRef.current = null;
                setZoom(prev => (prev === nextZ ? prev : nextZ));
            }
            if (pendingPanPosRef.current !== null) {
                const nextP = pendingPanPosRef.current;
                pendingPanPosRef.current = null;
                setPosition(prev => (prev.x === nextP.x && prev.y === nextP.y ? prev : nextP));
            }
        });
    };

    const handlePointerMove = (e: React.PointerEvent) => {
        if (activePointersRef.current.has(e.pointerId)) {
            activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }

        if (activePointersRef.current.size === 2 && pinchStartRef.current) {
            const pts = Array.from(activePointersRef.current.values());
            const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
            pendingPinchZoomRef.current = Math.min(4, Math.max(0.5, Number((pinchStartRef.current.zoom * (dist / pinchStartRef.current.dist)).toFixed(2))));
            schedulePointerFrame();
            return;
        }

        if (!isDragging || activePointersRef.current.size > 1 || zoom <= 1) return;
        pendingPanPosRef.current = clampPanPosition(
            e.clientX - dragStartRef.current.x,
            e.clientY - dragStartRef.current.y,
            zoom,
            rotation
        );
        schedulePointerFrame();
    };

    const handlePointerUp = (e: React.PointerEvent) => {
        activePointersRef.current.delete(e.pointerId);
        if (activePointersRef.current.size < 2) {
            pinchStartRef.current = null;
        }
        if (activePointersRef.current.size === 0) {
            setIsDragging(false);
        } else if (activePointersRef.current.size === 1 && zoom > 1) {
            const [remaining] = Array.from(activePointersRef.current.values());
            dragStartRef.current = {
                x: remaining.x - position.x,
                y: remaining.y - position.y
            };
            setIsDragging(true);
        } else {
            setIsDragging(false);
        }
        try {
            (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        } catch {
            // ignore
        }
    };

    const handleResetView = () => {
        setZoom(1);
        setPosition({ x: 0, y: 0 });
        setRotation(currentMap?.rotation || 0);
        setFocusedMarkerKey(null);
        preFocusViewRef.current = null;
        setHudOffset({ x: 0, y: 0 });
    };



    const determineStatus = (): InspectionStatus => {
        if (!currentEquipment) return InspectionStatus.Normal;

        let hasAbnormal = false;

        currentEquipment.checkItems.forEach(item => {
            const value = checkResults[item.id];

            if (item.inputType === 'boolean') {
                if (value === false) hasAbnormal = true;
            } else if (item.inputType === 'number') {
                const num = parseFloat(String(value));
                if (!isNaN(num) && item.thresholdMode) {
                    if (item.thresholdMode === 'range') {
                        if (num < (item.val1 || 0) || num > (item.val2 || 0)) hasAbnormal = true;
                    } else if (item.thresholdMode === 'gt' && num <= (item.val1 || 0)) hasAbnormal = true;
                    else if (item.thresholdMode === 'gte' && num < (item.val1 || 0)) hasAbnormal = true;
                    else if (item.thresholdMode === 'lt' && num >= (item.val1 || 0)) hasAbnormal = true;
                    else if (item.thresholdMode === 'lte' && num > (item.val1 || 0)) hasAbnormal = true;
                }
            }
        });

        return hasAbnormal ? InspectionStatus.Abnormal : InspectionStatus.Normal;
    };

    const handleSubmit = async () => {
        if (!currentEquipment || !selectedMarker || !currentMap) return;

        // Validate numeric items
        const missingNumeric = currentEquipment.checkItems.find(item =>
            item.inputType === 'number' &&
            (checkResults[item.id] === undefined || checkResults[item.id] === '')
        );

        if (missingNumeric) {
            showAlert(`請填寫「${missingNumeric.name}」的數值！`);
            return;
        }

        const status = determineStatus();

        // Validate abnormal notes and photo
        if (status === InspectionStatus.Abnormal) {
            if (!notes.trim()) {
                showAlert('檢查結果異常，請務必填寫異常說明！');
                abnormalSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            if (!abnormalPhotoUrl) {
                showAlert('檢查結果異常，請務必拍攝或上傳異常現場照片！');
                abnormalSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
        }

        setIsSubmitting(true);

        try {
            const now = Date.now();

            // 1. Prepare Snapshot Data
            // Build check results snapshot
            const checkResultsSnapshot = currentEquipment.checkItems.map(item => {
                const rawVal = checkResults[item.id];
                const result: any = {
                    name: item.name || '',
                    value: item.inputType === 'number' && rawVal !== undefined && rawVal !== '' ? Number(rawVal) : (rawVal ?? '')
                };

                if (item.inputType === 'number') {
                    if (item.thresholdMode === 'range') {
                        result.threshold = `${item.val1}~${item.val2}`;
                    } else if (item.thresholdMode) {
                        result.threshold = `${item.thresholdMode} ${item.val1}`;
                    }
                    if (item.unit) {
                        result.unit = item.unit;
                    }
                }
                return result;
            });

            // 2. Prepare Inspection Item (Raw)
            const rawInspectionItem: InspectionItem = {
                id: `item_${now}`,
                equipmentId: currentEquipment.id,
                type: currentEquipment.equipmentType || 'Custom',
                name: currentEquipment.name || '',
                barcode: currentEquipment.barcode || '',
                checkFrequency: currentEquipment.checkFrequency || '',
                location: `${currentEquipment.siteName || ''} - ${currentEquipment.buildingName || ''}`,
                status: status,
                checkPoints: JSON.parse(JSON.stringify(checkResults)), // Remove undefineds
                checkResults: JSON.parse(JSON.stringify(checkResultsSnapshot)), // Remove undefineds
                notes: notes || '',
                tags: inspectingTags, // Snapshot tags
                ...(status === InspectionStatus.Abnormal && abnormalPhotoUrl ? { abnormalPhotoUrl, photoUrl: abnormalPhotoUrl } : {}),
                lastUpdated: now,
                ...(forcedDueDate ? { isForced: true, forcedFromDueDate: forcedDueDate } : {})
            };

            // 3. Deep Sanitation (Crucial for Firebase)
            const inspectionItem = JSON.parse(JSON.stringify(rawInspectionItem));

            console.log('[handleSubmit] Sanitized Item:', inspectionItem);

            // 4. OPTIMISTIC UI UPDATE (The "Different Method")
            // A. Force Override State (Guaranteed Update - Multi-Key)
            const barcodeKey = (currentEquipment.barcode || 'UNKNOWN').trim();
            const idKey = currentEquipment.id;
            console.log('[handleSubmit] Setting Override for:', barcodeKey, idKey, 'Time:', now);
            setInspectedOverrides(prev => ({
                ...prev,
                [barcodeKey]: now,
                [idKey]: now
            }));

            // B. Update local equipment state (Standard)
            setAllEquipment(prev => prev.map(e =>
                e.id === currentEquipment.id
                    ? { ...e, lastInspectedDate: now, updatedAt: now }
                    : e
            ));

            // Immediately update reports state locally
            setReports(prev => {
                const today = new Date().setHours(0, 0, 0, 0);
                // Use equipment's building name, fallback to map name
                const targetBuildingName = currentEquipment?.buildingName || currentMap.name;

                const existingReportIndex = prev.findIndex(r =>
                    r.buildingName === targetBuildingName && r.date >= today
                );

                if (existingReportIndex >= 0) {
                    const newReports = [...prev];
                    const report = { ...newReports[existingReportIndex] };
                    const items = [...(report.items || [])];
                    const itemIndex = items.findIndex(i => i.equipmentId === currentEquipment.id);

                    if (itemIndex >= 0) {
                        items[itemIndex] = inspectionItem;
                    } else {
                        items.push(inspectionItem);
                    }

                    report.items = items;
                    newReports[existingReportIndex] = report;
                    return newReports;
                } else {
                    return [...prev, {
                        id: `temp_report_${now}`,
                        buildingName: targetBuildingName,
                        inspectorName: user.displayName || 'Guest',
                        date: now,
                        items: [inspectionItem],
                        overallStatus: 'In Progress'
                    } as InspectionReport];
                }
            });

            // Force Re-render Immediately
            // This ensures the green light appears instantly
            setTimeout(() => {
                setRenderKey(prev => prev + 1);
                console.log('[handleSubmit] Optimistic Render Triggered');
            }, 0);

            if (user.isGuest) {
                showToast('✅ 提交成功！');
                return;
            }

            // 5. ASYNC SAVING (Firebase)
            // Find or create actual report for storage
            const targetBuildingName = currentEquipment?.buildingName || currentMap.name;
            let report = reports.find(r => r.buildingName === targetBuildingName && r.date >= new Date().setHours(0, 0, 0, 0));
            if (!report) {
                report = {
                    id: `report_${now}`,
                    userId: user.uid,
                    buildingName: targetBuildingName,
                    inspectorName: user.displayName || 'Guest',
                    date: now,
                    items: [],
                    overallStatus: 'In Progress'
                };
            }

            // Sync item to target report object (Ensure items array exists)
            if (!report.items) report.items = [];
            const itemIndex = report.items.findIndex(i => i.equipmentId === currentEquipment.id);
            if (itemIndex >= 0) {
                report.items[itemIndex] = inspectionItem;
            } else {
                report.items.push(inspectionItem);
            }

            // 6. ASYNC SAVING (Firebase)
            if (report.id.startsWith('temp_report_') || report.id.startsWith('report_')) {
                // If it's a temp ID or a new report ID, use saveReport
                const newId = await StorageService.saveReport(report, user.uid, user.currentOrganizationId);
                report.id = newId;
                // Invalidate history queries to update Dashboard stats
                queryClient.invalidateQueries({ queryKey: HISTORY_KEYS.all(user.uid, user.currentOrganizationId, new Date().getFullYear()) });
            } else {
                await StorageService.updateReport(report);
                // Invalidate history queries to update Dashboard stats
                queryClient.invalidateQueries({ queryKey: HISTORY_KEYS.all(user.uid, user.currentOrganizationId, new Date().getFullYear()) });
            }

            // Final tag check: Capture what is in the input box if not empty
            let finalTags = [...inspectingTags];
            const currentTagInput = tagInput.trim();
            if (currentTagInput) {
                const newTags = currentTagInput.split(/[,，;\s]+/).map(t => t.trim()).filter(t => t !== '' && !finalTags.includes(t));
                if (newTags.length > 0) {
                    finalTags = [...finalTags, ...newTags];
                }
            }

            // Update equipment definition in Firebase (Do this first for reliability)
            await StorageService.updateEquipmentDefinition({
                id: currentEquipment.id,
                tags: finalTags, // Persist tags
                lastInspectedDate: now,
                updatedAt: now
            });
            // Invalidate equipment query to ensure consistency
            queryClient.invalidateQueries({ queryKey: EQUIPMENT_KEYS.all(user.uid, user.currentOrganizationId) });

            // Handle Abnormal Records
            if (status === InspectionStatus.Abnormal) {
                const abnormalItems: string[] = [];
                const abnormalValues: string[] = [];
                const thresholdModes: string[] = [];

                currentEquipment.checkItems.forEach(item => {
                    const value = checkResults[item.id];
                    if (item.inputType === 'boolean' && value === false) {
                        abnormalItems.push(item.name);
                        abnormalValues.push(t('abnormal'));
                    } else if (item.inputType === 'number') {
                        const num = parseFloat(String(value));
                        if (!isNaN(num) && item.thresholdMode) {
                            let f = false;
                            if (item.thresholdMode === 'range') f = (num < (item.val1 || 0) || num > (item.val2 || 0));
                            else if (item.thresholdMode === 'gt') f = (num <= (item.val1 || 0));
                            else if (item.thresholdMode === 'gte') f = (num < (item.val1 || 0));
                            else if (item.thresholdMode === 'lt') f = (num >= (item.val1 || 0));
                            else if (item.thresholdMode === 'lte') f = (num > (item.val1 || 0));

                            if (f) {
                                abnormalItems.push(item.name);
                                abnormalValues.push(`${num} ${item.unit || ''}`);
                                thresholdModes.push(item.thresholdMode);
                            }
                        }
                    }
                });

                await StorageService.saveAbnormalRecord({
                    userId: user.uid,
                    equipmentId: currentEquipment.id,
                    equipmentName: currentEquipment.name,
                    barcode: currentEquipment.barcode,
                    siteName: currentEquipment.siteName,
                    buildingName: currentEquipment.buildingName,
                    inspectionDate: now,
                    abnormalItems: abnormalItems.length > 0 ? abnormalItems : ['未指定項目'],
                    abnormalValue: abnormalValues.length > 0 ? abnormalValues.join(', ') : null,
                    thresholdMode: thresholdModes.length > 0 ? thresholdModes.join(', ') : null,
                    abnormalReason: notes,
                    ...(abnormalPhotoUrl ? { abnormalPhotoUrl, photoUrl: abnormalPhotoUrl } : {}),
                    status: 'pending',
                    tags: finalTags,
                    createdAt: now,
                    updatedAt: now
                }, user.uid, user.currentOrganizationId);
            }

            console.log('[handleSubmit] Save Complete');

            // Sync local equipment data immediately (reports state was already optimistically updated above)
            setAllEquipment(prev => prev.map(e =>
                e.id === currentEquipment.id ? { ...e, tags: finalTags, lastInspectedDate: now } : e
            ));

            // Background refresh from cache-backed storage without blocking UI toast/close
            StorageService.getTodayReports(user.uid, user.currentOrganizationId)
                .then(setReports)
                .catch(console.error);

            showToast('✅ 提交成功！');

        } catch (error) {
            console.error('[handleSubmit] Error:', error);
            showAlert(`提交失敗: ${error instanceof Error ? error.message : '未知錯誤'}`);
            // Note: We deliberately do NOT revert optimistic updates here to avoid UI flickering, 
            // unless users manually refresh, assuming retry might be possible or it's a transient network issue.
            // But realistically, user will just try again.
        } finally {
            setTimeout(() => {
                setForcedDueDate(null);
                setCurrentEquipment(null);
                setSelectedMarker(null);
                setCheckResults({});
                setNotes('');
                setInspectingTags([]);
                setTagInput('');
                setIsSubmitting(false);
            }, 100);
        }
    };

    const getMarkerColor = (marker: EquipmentMarker): string => {
        if (!marker.equipmentId) return 'bg-slate-400';

        const equipment = equipmentByBarcode.get(marker.equipmentId);
        if (!equipment) return 'bg-slate-400';

        // Check if abnormal in LATEST report only (O(1))
        if (abnormalEquipmentIds.has(equipment.id)) {
            return lightSettings?.abnormal?.color ? '' : 'bg-orange-500';
        }

        // Check frequency status
        // 1. Check Override first (Robust Multi-Key)
        const overrideTime = inspectedOverrides[marker.equipmentId] || inspectedOverrides[equipment.id];
        if (overrideTime && Date.now() - overrideTime < 24 * 60 * 60 * 1000) {
            return 'bg-emerald-500';
        }

        const status = getFrequencyStatus(equipment, lightSettings);
        switch (status) {
            case 'PENDING': return 'bg-red-500';
            case 'CAN_INSPECT': return 'bg-yellow-400';
            case 'UNNECESSARY': return 'bg-emerald-500';
            case 'COMPLETED': return 'bg-emerald-500';
            default: return 'bg-slate-400';
        }
    };

    const getMarkerStyle = (marker: EquipmentMarker): React.CSSProperties => {
        if (!marker.equipmentId) return {};

        const equipment = equipmentByBarcode.get(marker.equipmentId);
        if (equipment && abnormalEquipmentIds.has(equipment.id)) {
            if (lightSettings?.abnormal?.color) return { backgroundColor: lightSettings.abnormal.color };
            return { backgroundColor: '#f97316' };
        }

        // Check Override (Robust Multi-Key)
        const overrideTime = inspectedOverrides[marker.equipmentId] || (equipment && inspectedOverrides[equipment.id]);
        if (overrideTime && Date.now() - overrideTime < 24 * 60 * 60 * 1000) {
            return {
                backgroundColor: lightSettings?.green?.color || '#10b981'
            };
        }

        if (!equipment) return {};

        const status = getFrequencyStatus(equipment, lightSettings);
        if (status === 'PENDING' && lightSettings?.red?.color) return { backgroundColor: lightSettings.red.color };
        if (status === 'CAN_INSPECT' && lightSettings?.yellow?.color) return { backgroundColor: lightSettings.yellow.color };
        if (status === 'UNNECESSARY' && lightSettings?.green?.color) return { backgroundColor: lightSettings.green.color };
        if (status === 'COMPLETED' && lightSettings?.green?.color) return { backgroundColor: lightSettings.green.color };

        return {};
    };

    // 以 0.2 為階梯量化防重疊推開距離，避免雙指連續縮放 (0.01 步進) 每幀重跑 8 × M² 碰撞迴圈
    const collisionZoomBucket = Math.max(0.5, Math.round(zoom * 5) / 5);

    // Display-only collision avoidance for closely placed markers (scales down as user zooms in)
    const markerDisplayPos = React.useMemo(() => {
        const map: Record<string, { x: number; y: number }> = {};
        const list = currentMap?.markers || [];
        if (list.length === 0) return map;

        const pts = list.map(m => ({ id: m.id, x: m.x, y: m.y }));
        const isRot90 = Math.abs(rotation % 180) === 90;
        const minX = (isRot90 ? 4.0 : 8.8) / collisionZoomBucket;
        const minY = (isRot90 ? 8.8 : 4.0) / collisionZoomBucket;

        for (let iter = 0; iter < 8; iter++) {
            for (let i = 0; i < pts.length; i++) {
                for (let j = i + 1; j < pts.length; j++) {
                    const dx = pts[j].x - pts[i].x;
                    const dy = pts[j].y - pts[i].y;
                    const adx = Math.abs(dx);
                    const ady = Math.abs(dy);
                    if (adx < minX && ady < minY) {
                        const overlapX = minX - adx;
                        const overlapY = minY - ady;
                        // Prefer separating along the axis with smaller overlap (or Y when stacked/identical)
                        if (overlapY <= overlapX || (adx < 0.01 && ady < 0.01)) {
                            const dir = dy >= 0 ? 1 : -1;
                            const push = overlapY * 0.6;
                            pts[i].y = Math.max(1.5, Math.min(98.5, pts[i].y - dir * push));
                            pts[j].y = Math.max(1.5, Math.min(98.5, pts[j].y + dir * push));
                        } else {
                            const dir = dx >= 0 ? 1 : -1;
                            const push = overlapX * 0.6;
                            pts[i].x = Math.max(1.5, Math.min(98.5, pts[i].x - dir * push));
                            pts[j].x = Math.max(1.5, Math.min(98.5, pts[j].x + dir * push));
                        }
                    }
                }
            }
        }

        pts.forEach(p => {
            map[p.id] = { x: p.x, y: p.y };
        });
        return map;
    }, [currentMap?.markers, collisionZoomBucket, rotation]);

    const getPos = (marker?: EquipmentMarker | null) =>
        (marker && markerDisplayPos[marker.id]) || (marker ? { x: marker.x, y: marker.y } : { x: 0, y: 0 });

    const renderedMapW = (baseMapSize?.w || 360) * zoom;
    const mapSizeTier: 'compact' | 'normal' | 'large' =
        renderedMapW < 540 ? 'compact' : renderedMapW < 1050 ? 'normal' : 'large';

    // 將圖面內所有標記點位、SVG 導引路線與站點徽章獨立 Memo 化，與外層平移 (position) 及導引框拖曳 (hudOffset) 解耦，實現拖曳平移 0 重繪
    const renderedMapOverlays = useMemo(() => {
        if (!currentMap) return null;
        const isCompactMap = mapSizeTier === 'compact';
        const badgeOffsetY = isCompactMap ? 18 : 24;

        return (
            <>
                {/* Markers（1:1 原生解析度渲染，依實際渲染圖寬動態調整精巧尺寸與 1px 細緻邊框） */}
                {currentMap.markers.map(marker => {
                    const isInteractable = !!marker.equipmentId;
                    const isNextTarget = isNavActive && activeTarget?.marker.id === marker.id;
                    const isCurrentPos = isNavActive && !!userLocation && (userLocation.markerId === marker.id || (Math.abs(userLocation.x - marker.x) < 0.01 && Math.abs(userLocation.y - marker.y) < 0.01));
                    const pos = getPos(marker);
                    const dotColorClass = getMarkerColor(marker);
                    const isGreenDone = dotColorClass === 'bg-emerald-500';
                    const shouldDim = dimCompletedMarkers && isGreenDone && !isNextTarget && !isCurrentPos;

                    return (
                        <button
                            key={`${marker.id}-${renderKey}`}
                            onClick={() => handleMarkerClick(marker)}
                            disabled={!isInteractable}
                            className={`absolute z-20 rounded-full flex items-center justify-center bg-white/95 text-slate-800 leading-none tracking-tight whitespace-nowrap border border-slate-400/90 shadow-xs transition-opacity pointer-events-auto
                                ${mapSizeTier === 'compact'
                                    ? 'h-3.5 px-1 gap-0.5 text-[7px] font-bold'
                                    : mapSizeTier === 'normal'
                                        ? 'h-[18px] px-1.5 gap-1 text-[9.5px] font-extrabold'
                                        : 'h-5 px-2 gap-1 text-[11px] font-extrabold'}
                                ${isInteractable ? 'hover:ring-2 hover:ring-blue-500 hover:border-blue-500 hover:opacity-100 hover:z-50 cursor-pointer' : 'cursor-default opacity-80'}
                                ${shouldDim ? 'opacity-25' : ''}
                            `}
                            style={{
                                left: `${pos.x}%`,
                                top: `${pos.y}%`,
                                transform: `translate(-50%, -50%) rotate(${-rotation}deg)`,
                                WebkitTextSizeAdjust: 'none',
                            }}
                        >
                            {isCurrentPos && (
                                <span className="pointer-events-none absolute -inset-1 rounded-full border-[1.5px] border-red-600 shadow-[0_0_6px_rgba(220,38,38,0.8)] animate-pulse" />
                            )}
                            {isNextTarget && (
                                <span className="pointer-events-none absolute -inset-1 rounded-full border-[1.5px] border-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)] animate-pulse" />
                            )}
                            <span
                                className={`${mapSizeTier === 'large' ? 'w-2 h-2' : 'w-1.5 h-1.5'} rounded-full shrink-0 ${dotColorClass}`}
                                style={getMarkerStyle(marker)}
                            />
                            <span>{marker.equipmentId}</span>
                        </button>
                    );
                })}

                {/* 智能巡檢引導路徑圖 (SVG 向量動態折線與前進箭頭) */}
                {isNavActive && userLocation && inspectionRoute.length > 0 && (
                    <svg className="absolute inset-0 w-full h-full pointer-events-none z-10 overflow-visible">
                        <defs>
                            <marker
                                id="route-arrow-primary"
                                viewBox="0 0 10 10"
                                refX="7.5"
                                refY="5"
                                markerWidth="4.5"
                                markerHeight="4.5"
                                orient="auto-start-reverse"
                            >
                                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#2563eb" />
                            </marker>
                            <marker
                                id="route-arrow-secondary"
                                viewBox="0 0 10 10"
                                refX="7.5"
                                refY="5"
                                markerWidth="4"
                                markerHeight="4"
                                orient="auto-start-reverse"
                            >
                                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#0284c7" fillOpacity="0.9" />
                            </marker>
                        </defs>

                        {activeTarget && activeTarget.marker.id !== userLocation.markerId && (() => {
                            const uPos = (userLocation.markerId && markerDisplayPos[userLocation.markerId]) || userLocation;
                            const tPos = getPos(activeTarget.marker);
                            return (
                                <line
                                    x1={`${uPos.x}%`}
                                    y1={`${uPos.y}%`}
                                    x2={`${tPos.x}%`}
                                    y2={`${tPos.y}%`}
                                    stroke="#2563eb"
                                    strokeWidth={2.4}
                                    strokeDasharray="6 4"
                                    strokeLinecap="round"
                                    markerEnd="url(#route-arrow-primary)"
                                    className="drop-shadow-[0_0_2px_rgba(255,255,255,0.95)]"
                                />
                            );
                        })()}

                        {showFullRoute && inspectionRoute.map((item, idx) => {
                            if (idx === 0) return null;
                            const prevPos = getPos(inspectionRoute[idx - 1].marker);
                            const currPos = getPos(item.marker);
                            return (
                                <line
                                    key={`route-seg-${idx}`}
                                    x1={`${prevPos.x}%`}
                                    y1={`${prevPos.y}%`}
                                    x2={`${currPos.x}%`}
                                    y2={`${currPos.y}%`}
                                    stroke="#0284c7"
                                    strokeWidth={1.8}
                                    strokeDasharray="5 3.5"
                                    strokeOpacity="0.85"
                                    strokeLinecap="round"
                                    markerEnd="url(#route-arrow-secondary)"
                                    className="drop-shadow-[0_0_1.5px_rgba(255,255,255,0.9)]"
                                />
                            );
                        })}
                    </svg>
                )}

                {/* 站點順序編號徽章 */}
                {isNavActive && (
                    showFullRoute ? (
                        inspectionRoute.map((item) => {
                            const rPos = getPos(item.marker);
                            return (
                                <div
                                    key={`route-badge-${item.marker.id}`}
                                    className="absolute pointer-events-none z-30"
                                    style={{
                                        left: `${rPos.x}%`,
                                        top: `${rPos.y}%`,
                                        transform: `translate(-50%, -50%) rotate(${-rotation}deg) translateY(-${badgeOffsetY}px)`
                                    }}
                                >
                                    <div className={`px-1.5 py-0.5 rounded-full ${isCompactMap ? 'text-[9px]' : 'text-[10.5px]'} font-black flex items-center justify-center shadow-md border ${
                                        activeTarget?.marker.id === item.marker.id
                                            ? 'bg-blue-600 text-white border-white ring-1 ring-blue-400'
                                            : 'bg-slate-900/95 text-amber-300 border-slate-700'
                                    }`}>
                                        <span>第{item.step}站</span>
                                    </div>
                                </div>
                            );
                        })
                    ) : (
                        activeTarget && (() => {
                            const tPos = getPos(activeTarget.marker);
                            const isAtCurrentSpot = activeTarget.marker.id === userLocation?.markerId;
                            return (
                                <div
                                    key={`route-badge-next-${activeTarget.marker.id}`}
                                    className="absolute pointer-events-none z-30"
                                    style={{
                                        left: `${tPos.x}%`,
                                        top: `${tPos.y}%`,
                                        transform: `translate(-50%, -50%) rotate(${-rotation}deg) translateY(-${badgeOffsetY}px)`
                                    }}
                                >
                                    <div className={`px-1.5 py-0.5 rounded-full ${isCompactMap ? 'text-[9px]' : 'text-[10.5px]'} font-black flex items-center justify-center shadow-md bg-black text-amber-300 whitespace-nowrap`}>
                                        <span>{isAtCurrentSpot ? '當前待檢' : '下一站'}</span>
                                    </div>
                                    <div className="w-0 h-0 mx-auto border-x-[3px] border-x-transparent border-t-[3px] border-t-black" />
                                </div>
                            );
                        })()
                    )
                )}

                {/* 當前巡檢位置「目前所在」膠囊指標 */}
                {isNavActive && userLocation && (() => {
                    const uPos = (userLocation.markerId && markerDisplayPos[userLocation.markerId]) || userLocation;
                    return (
                        <div
                            className="absolute pointer-events-none z-30"
                            style={{
                                left: `${uPos.x}%`,
                                top: `${uPos.y}%`,
                                transform: `translate(-50%, -50%) rotate(${-rotation}deg) translateY(${badgeOffsetY}px)`
                            }}
                        >
                            <div className="w-0 h-0 mx-auto border-x-[3px] border-x-transparent border-b-[3px] border-b-red-600" />
                            <div className={`px-1.5 py-0.5 rounded-full ${isCompactMap ? 'text-[9px]' : 'text-[10.5px]'} font-black flex items-center justify-center shadow-md bg-red-600 text-white border border-white/80 whitespace-nowrap`}>
                                <span>目前所在</span>
                            </div>
                        </div>
                    );
                })()}
            </>
        );
    }, [
        currentMap,
        mapSizeTier,
        isNavActive,
        activeTarget,
        userLocation,
        markerDisplayPos,
        dimCompletedMarkers,
        renderKey,
        rotation,
        showFullRoute,
        inspectionRoute,
        equipmentByBarcode,
        abnormalEquipmentIds,
        lightSettings,
        inspectedOverrides,
    ]);

    if (!isOpen) return null;

    // Map Selection View
    if (viewMode === 'SELECT') {
        return (
            <div className="fixed inset-0 bg-slate-900 z-50 flex flex-col">
                {/* Header */}
                <div className="bg-white border-b p-4 flex items-center justify-between">
                    <button onClick={onClose} className="p-2 hover:bg-slate-100 rounded-full transition-colors text-slate-600">
                        <ArrowLeft className="w-6 h-6" />
                    </button>
                    <h2 className="text-lg font-bold text-slate-900">{t('selectMap')}</h2>
                    <div className="w-10" /> {/* Spacer */}
                </div>

                {/* Maps Grid */}
                <div className="flex-1 overflow-y-auto p-4">
                    {maps.length === 0 ? (
                        <div className="text-center py-12 text-slate-400">
                            <p>{t('noMapsAvailable')}</p>
                            <p className="text-sm mt-2">{t('createMapInEditorFirst')}</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 max-w-6xl mx-auto">
                            {maps.map(map => {
                                const st = mapStatsById[map.id] || { pending: 0, abnormal: 0, canInspect: 0, done: 0 };
                                return (
                                    <button
                                        key={map.id}
                                        onClick={() => handleMapSelect(map)}
                                        className="group relative bg-white rounded-lg border border-slate-300/90 overflow-hidden hover:border-blue-500 hover:shadow-md transition-all active:scale-[0.99] text-left"
                                    >
                                        <div className={`absolute inset-y-0 left-0 w-1.5 z-10 ${st.pending > 0 ? 'bg-red-500' : st.abnormal > 0 ? 'bg-orange-500' : st.canInspect > 0 ? 'bg-amber-400' : 'bg-emerald-500'}`} />
                                        <div className="aspect-video bg-slate-100 relative border-b border-slate-200">
                                            <img
                                                src={map.imageUrl}
                                                alt={map.name}
                                                className="w-full h-full object-contain"
                                            />
                                            <div className="absolute top-2 right-2 bg-slate-900/90 text-white px-2 py-0.5 rounded text-[11px] font-bold font-mono tabular-nums border border-slate-700">
                                                {map.markers.length}{t('markersCountSuffix')}
                                            </div>
                                        </div>
                                        <div className="p-3.5 pl-5 space-y-2">
                                            <div className="flex items-center justify-between gap-2">
                                                <h3 className="font-extrabold text-slate-900 tracking-tight group-hover:text-blue-700 transition-colors truncate">{map.name}</h3>
                                                <span className="text-[11px] font-semibold text-slate-400 shrink-0 tabular-nums">
                                                    {new Date(map.updatedAt).toLocaleDateString()}
                                                </span>
                                            </div>
                                            <div className="flex items-center flex-wrap gap-1.5 text-[11px] font-extrabold tabular-nums">
                                                {st.pending > 0 && (
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                                                        待檢 {st.pending}
                                                    </span>
                                                )}
                                                {st.abnormal > 0 && (
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
                                                        異常 {st.abnormal}
                                                    </span>
                                                )}
                                                {st.canInspect > 0 && (
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                                                        可檢 {st.canInspect}
                                                    </span>
                                                )}
                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                                    不需檢查 {st.done}
                                                </span>
                                            </div>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        );
    }

    const currentMapStats = currentMap ? (mapStatsById[currentMap.id] || { pending: 0, abnormal: 0, canInspect: 0, done: 0 }) : { pending: 0, abnormal: 0, canInspect: 0, done: 0 };

    // Inspection View
    return (
        <div className="fixed inset-0 bg-slate-900 z-50 flex flex-col">
            {/* Header */}
            <div className="bg-white border-b px-3 py-2.5 sm:px-4 sm:py-3 flex items-center justify-between gap-2 z-20 relative shadow-sm shrink-0">
                <button onClick={() => setViewMode('SELECT')} className="px-2.5 py-1.5 hover:bg-slate-100 rounded-full transition-colors font-bold text-slate-600 flex items-center gap-1.5 shrink-0 cursor-pointer">
                    <ArrowLeft className="w-5 h-5" />
                    <span className="text-xs sm:text-sm">{t('backToList')}</span>
                </button>
                <h2 className="text-base sm:text-lg font-extrabold truncate max-w-[160px] sm:max-w-[280px] text-slate-900">{currentMap?.name}</h2>
                <div className="flex items-center gap-1 sm:gap-1.5 text-[11px] font-extrabold tabular-nums shrink-0">
                    {currentMapStats.pending > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200" title="待檢查（紅燈）">
                            <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                            <span className="hidden sm:inline">待檢</span> {currentMapStats.pending}
                        </span>
                    )}
                    {currentMapStats.abnormal > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200" title="異常待複檢（橘燈）">
                            <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
                            <span className="hidden sm:inline">異常</span> {currentMapStats.abnormal}
                        </span>
                    )}
                    {currentMapStats.canInspect > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200" title="可提前檢查（黃燈）">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                            <span className="hidden sm:inline">可檢</span> {currentMapStats.canInspect}
                        </span>
                    )}
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200" title="不需檢查（綠燈）">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        <span className="hidden sm:inline">不需檢查</span> {currentMapStats.done}
                    </span>
                </div>
            </div>

            <CustomAlertModal
                isOpen={alertConfig.isOpen}
                title={alertConfig.title}
                message={alertConfig.message}
                type={alertConfig.type}
                confirmText={alertConfig.confirmText}
                cancelText={alertConfig.cancelText}
                onConfirm={alertConfig.onConfirm}
                secondaryText={alertConfig.secondaryText}
                onSecondary={alertConfig.onSecondary}
                onCancel={alertConfig.onCancel || (() => setAlertConfig(prev => ({ ...prev, isOpen: false })))}
            />

            {/* Map Container（全圖 <= 100% 時鎖定置中一般游標；放大 > 100% 時顯示手掌拖曳游標並限制邊界） */}
            <div
                ref={mapViewportRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className={`flex-1 overflow-hidden relative bg-slate-800 touch-none select-none ${
                    zoom > 1 ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-default'
                }`}
            >
                <div
                    ref={imageContainerRef}
                    className="absolute inset-0 flex items-center justify-center pointer-events-none"
                    style={{
                        transform: `translate(${position.x}px, ${position.y}px) rotate(${rotation}deg)`,
                        transition: isDragging ? 'none' : 'transform 0.16s ease-out',
                    }}
                >
                    {currentMap && (
                        <div
                            ref={mapImageBoxRef}
                            className="relative shadow-2xl inline-block shrink-0 pointer-events-none"
                            style={
                                baseMapSize
                                    ? {
                                          width: `${Math.round(baseMapSize.w * zoom)}px`,
                                          height: `${Math.round(baseMapSize.h * zoom)}px`,
                                      }
                                    : undefined
                            }
                        >
                            {/* Re-enable pointer events for markers so they can be clicked */}
                            <img
                                src={currentMap.imageUrl}
                                alt={currentMap.name}
                                onLoad={(e) => {
                                    const el = e.currentTarget;
                                    setImgNaturalSize({
                                        w: el.naturalWidth || el.width || 1200,
                                        h: el.naturalHeight || el.height || 850,
                                    });
                                }}
                                className={
                                    baseMapSize
                                        ? 'w-full h-full object-contain pointer-events-auto block'
                                        : 'max-w-[94vw] max-h-[86vh] w-auto h-auto object-contain pointer-events-auto block'
                                }
                                draggable={false}
                                onDragStart={(e) => e.preventDefault()}
                            />

                            {renderedMapOverlays}
                        </div>
                    )}
                </div>

                {/* 巡檢導引資訊卡 (HUD) — 手機版頂部左右置中對稱滿版，桌機版錨定右上角 */}
                {isNavActive && userLocation && (
                    isHudCollapsed ? (
                        <div
                            data-hud-overlay
                            onPointerDown={(e) => handleHudPointerDown(e, true)}
                            onPointerMove={handleHudPointerMove}
                            onPointerUp={(e) => handleHudPointerUp(e, () => setIsHudCollapsed(false))}
                            style={{ transform: `translate(${hudOffset.x}px, ${hudOffset.y}px)` }}
                            title="拖曳可移動位置；點擊可展開"
                            className="absolute top-2.5 left-2.5 right-2.5 sm:top-4 sm:left-auto sm:right-4 z-40 bg-white/95 backdrop-blur-xl text-slate-900 rounded-xl py-1.5 px-2.5 shadow-xl border border-slate-200/90 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing touch-none select-none"
                        >
                            <div className="flex items-center gap-1.5 min-w-0">
                                <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse shrink-0" />
                                {activeTarget ? (
                                    <>
                                        <span className="text-[11px] font-mono font-extrabold text-white bg-slate-800 px-1.5 py-0.5 rounded shrink-0">
                                            {activeTarget.eq.barcode}
                                        </span>
                                        <span className="text-xs font-black text-slate-900 truncate">
                                            {activeTarget.eq.name}
                                        </span>
                                        <span className="text-[10px] font-black text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded-full shrink-0 tabular-nums">
                                            {activeTarget.step}/{inspectionRoute.length}
                                        </span>
                                    </>
                                ) : (
                                    <span className="text-xs font-extrabold text-emerald-700 truncate">待檢設備皆已完成</span>
                                )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleResetView();
                                    }}
                                    className="text-[11px] font-extrabold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 px-2 py-0.5 rounded-md flex items-center gap-1 transition-colors cursor-pointer"
                                    title="重置地圖縮放與視角"
                                >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>{t('resetView')}</span>
                                </button>
                                <span className="text-[11px] text-white font-bold flex items-center gap-0.5 bg-blue-600 px-2 py-0.5 rounded-md shadow-xs">
                                    展開 <ChevronDown className="w-3 h-3" />
                                </span>
                            </div>
                        </div>
                    ) : (
                        <div
                            data-hud-overlay
                            style={{ transform: `translate(${hudOffset.x}px, ${hudOffset.y}px)` }}
                            className="absolute top-2.5 left-2.5 right-2.5 sm:top-4 sm:left-auto sm:right-4 sm:w-[336px] z-40 bg-white/95 backdrop-blur-xl text-slate-900 rounded-2xl p-2 sm:p-2.5 shadow-xl border border-slate-200/90 select-none"
                        >
                            {/* 頂部標題列（按住可拖曳移動位置，雙擊歸位） */}
                            <div
                                onPointerDown={(e) => handleHudPointerDown(e)}
                                onPointerMove={handleHudPointerMove}
                                onPointerUp={(e) => handleHudPointerUp(e)}
                                onDoubleClick={() => setHudOffset({ x: 0, y: 0 })}
                                title="按住拖曳可移動導引視窗（雙擊歸回右上角）"
                                className="flex items-center justify-between gap-1.5 pb-2 border-b border-slate-200/90 mb-2 cursor-grab active:cursor-grabbing touch-none"
                            >
                                <div className="flex items-center gap-1.5 min-w-0">
                                    <div className="p-1 rounded-md bg-blue-600 text-white shrink-0 shadow-xs">
                                        <Crosshair className="w-3.5 h-3.5" />
                                    </div>
                                    <span className="font-black text-xs sm:text-[13px] text-slate-900 tracking-tight shrink-0">巡檢路徑導引</span>
                                    {inspectionRoute.length > 0 && (
                                        <span className="text-[10px] font-black text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded-full shrink-0 tabular-nums">
                                            剩餘 {inspectionRoute.length} 站
                                        </span>
                                    )}
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                    <button
                                        type="button"
                                        onClick={handleResetView}
                                        className="px-2 py-1 bg-slate-100 hover:bg-slate-200 active:scale-95 border border-slate-300 rounded-lg text-[11px] font-extrabold text-slate-700 flex items-center gap-1 transition-all cursor-pointer"
                                        title="重置地圖縮放、旋轉與導引框位置"
                                    >
                                        <RotateCcw className="w-3 h-3 text-slate-600 shrink-0" />
                                        <span>{t('resetView')}</span>
                                    </button>
                                    <button
                                        onClick={() => setIsHudCollapsed(true)}
                                        className="text-slate-400 hover:text-slate-800 p-1 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                                        title="收合卡片"
                                    >
                                        <ChevronUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                        onClick={() => setIsNavActive(false)}
                                        className="text-slate-400 hover:text-slate-800 p-1 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                                        title="關閉導引卡"
                                    >
                                        <X className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            </div>

                            {/* 下一個目標推薦卡片（緊湊清晰，點檢與略過移至底部工具列方便單手操作） */}
                            {activeTarget ? (
                                <div className="p-2.5 bg-blue-50/75 border border-blue-200 rounded-xl space-y-2">
                                    <div className="flex items-center justify-between gap-1.5">
                                        <span className="text-[11px] font-extrabold text-blue-800">
                                            {activeTarget.marker.id === userLocation.markerId ? '📍 原地待檢' : '👉 推薦下一站'}
                                        </span>
                                        <span className="bg-blue-600 text-white text-[10px] px-2 py-0.5 rounded-full font-black tabular-nums">
                                            第 {activeTarget.step} / {inspectionRoute.length} 站
                                        </span>
                                    </div>

                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 min-w-0 flex-1">
                                            {activeTarget.eq.photoUrl ? (
                                                <div
                                                    onClick={() => setPreviewPhotoUrl(activeTarget.eq.photoUrl!)}
                                                    className="relative group cursor-pointer shrink-0"
                                                    title="點擊放大查看設備實體照片"
                                                >
                                                    <img
                                                        src={activeTarget.eq.photoUrl}
                                                        alt={activeTarget.eq.name}
                                                        className="w-10 h-10 object-cover rounded-lg border border-white shadow-sm group-hover:scale-105 transition-all"
                                                    />
                                                    <div className="absolute inset-0 bg-slate-900/35 rounded-lg opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                                        <Eye className="w-3.5 h-3.5 text-white" />
                                                    </div>
                                                </div>
                                            ) : (
                                                <div
                                                    className="w-10 h-10 rounded-lg bg-white border border-slate-200 flex flex-col items-center justify-center text-slate-400 shrink-0"
                                                    title="此設備暫無現場照片"
                                                >
                                                    <ImageIcon className="w-3.5 h-3.5 text-slate-400" />
                                                    <span className="text-[9px] text-slate-500 font-bold leading-none mt-0.5">無圖</span>
                                                </div>
                                            )}

                                            <div className="min-w-0 flex-1">
                                                <div className="font-black text-slate-900 text-xs sm:text-sm leading-tight truncate">
                                                    {activeTarget.eq.name}
                                                </div>
                                                <span className="inline-block mt-0.5 text-[10px] font-mono font-extrabold text-white bg-slate-800 px-1.5 py-0.5 rounded">
                                                    {activeTarget.eq.barcode}
                                                </span>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => setShowFullRoute(prev => !prev)}
                                                className={`px-2.5 py-1.5 active:scale-95 font-extrabold rounded-lg text-xs flex items-center justify-center gap-1 transition-all cursor-pointer shrink-0 border ${
                                                    showFullRoute
                                                        ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600 shadow-sm'
                                                        : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300 shadow-xs'
                                                }`}
                                                title="開關圖面上的完整待檢巡檢引導路徑"
                                            >
                                                <Navigation className={`w-3 h-3 shrink-0 ${showFullRoute ? 'text-white' : 'text-slate-500'}`} />
                                                <span>{showFullRoute ? '引導:開' : '引導:關'}</span>
                                            </button>

                                            <button
                                                onClick={() => focusMarker(activeTarget.marker.x, activeTarget.marker.y, activeTarget.marker.id)}
                                                className={`px-2.5 py-1.5 active:scale-95 text-white font-extrabold rounded-lg text-xs flex items-center justify-center gap-1 shadow-sm transition-all cursor-pointer shrink-0 ${
                                                    focusedMarkerKey === activeTarget.marker.id && zoom > 1.8
                                                        ? 'bg-slate-700 hover:bg-slate-800'
                                                        : 'bg-blue-600 hover:bg-blue-700'
                                                }`}
                                                title={focusedMarkerKey === activeTarget.marker.id && zoom > 1.8 ? '再次點擊恢復原本大小' : '地圖平移並聚焦此設備'}
                                            >
                                                <Crosshair className="w-3 h-3 shrink-0" />
                                                <span>{focusedMarkerKey === activeTarget.marker.id && zoom > 1.8 ? '全圖' : '聚焦'}</span>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 font-extrabold flex items-center gap-1.5 text-xs">
                                    <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    <span>🎉 待檢設備皆已完成！</span>
                                </div>
                            )}
                        </div>
                    )
                )}

                {/* Floating Controls Toolbar (RWD Optimized — 手機螢幕一屏完整容納所有按鈕不切邊) */}
                <div
                    data-hud-overlay
                    className="absolute bottom-4 sm:bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-1 sm:gap-2 bg-white/95 backdrop-blur shadow-2xl rounded-full px-2.5 py-1.5 sm:px-4 sm:py-2 border border-slate-200 z-40 max-w-[96vw] overflow-x-auto no-scrollbar [&::-webkit-scrollbar]:hidden cursor-default"
                >
                    {activeTarget && (
                        <>
                            <button
                                onClick={() => handleMarkerClick(activeTarget.marker)}
                                className="px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-extrabold transition-all active:scale-95 flex items-center justify-center shrink-0 cursor-pointer bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm shadow-emerald-600/25"
                                title={`直接掃碼驗證並點檢目前推薦目標（${activeTarget.eq.barcode}）`}
                            >
                                <span>點檢</span>
                            </button>
                            {inspectionRoute.length > 1 && (
                                <button
                                    type="button"
                                    onClick={() => setRouteStepIndex(prev => (prev + 1) % inspectionRoute.length)}
                                    className="px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-bold transition-all active:scale-95 flex items-center gap-0.5 sm:gap-1 shrink-0 cursor-pointer bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300"
                                    title="現場若有障礙物阻擋，先略過切換下一站"
                                >
                                    <span>略過</span>
                                    <SkipForward className="hidden sm:inline w-3.5 h-3.5" />
                                </button>
                            )}
                            <div className="hidden sm:block w-px h-4 bg-slate-300 mx-0.5 shrink-0"></div>
                        </>
                    )}
                    <button
                        onClick={() => {
                            setIsNavActive(prev => {
                                const next = !prev;
                                if (next) {
                                    setIsHudCollapsed(false);
                                    setHudOffset({ x: 0, y: 0 });
                                }
                                return next;
                            });
                        }}
                        className={`px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-bold transition-all active:scale-90 flex items-center gap-1 shrink-0 cursor-pointer ${
                            isNavActive
                                ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/30'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                        }`}
                        title="切換巡檢導引卡與路徑顯示"
                    >
                        <Crosshair className="hidden sm:inline w-3.5 h-3.5" />
                        <span>導引</span>
                    </button>
                    <button
                        onClick={() => setDimCompletedMarkers(prev => !prev)}
                        className={`px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-bold transition-all active:scale-90 flex items-center gap-1 shrink-0 cursor-pointer ${
                            dimCompletedMarkers
                                ? 'bg-amber-500 text-white shadow-sm shadow-amber-500/30'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                        }`}
                        title="淡化已完成/不需檢的綠燈點位，突顯待檢與異常設備"
                    >
                        {dimCompletedMarkers ? <EyeOff className="hidden sm:inline w-3.5 h-3.5" /> : <Eye className="hidden sm:inline w-3.5 h-3.5" />}
                        <span className="sm:hidden">需檢</span>
                        <span className="hidden sm:inline">只看需檢</span>
                    </button>
                    <div className="hidden sm:block w-px h-4 bg-slate-300 mx-0.5 shrink-0"></div>
                    <button
                        onClick={() => setZoom(z => Math.max(0.5, z - 0.25))}
                        className="p-1 sm:p-1.5 hover:bg-slate-100 rounded-full text-slate-600 transition-colors active:scale-90 cursor-pointer shrink-0"
                        title={t('zoomOut')}
                    >
                        <ZoomOut className="w-4 h-4 sm:w-5 sm:h-5" />
                    </button>
                    <button
                        type="button"
                        onClick={handleResetView}
                        className="text-[11px] sm:text-xs font-bold text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded px-1 py-0.5 min-w-[2.2rem] sm:min-w-[2.8rem] text-center select-none shrink-0 tabular-nums transition-colors cursor-pointer"
                        title="點擊可重置為 100% 預設視角"
                    >
                        {Math.round(zoom * 100)}%
                    </button>
                    <button
                        onClick={() => setZoom(z => Math.min(4, z + 0.25))}
                        className="p-1 sm:p-1.5 hover:bg-slate-100 rounded-full text-slate-600 transition-colors active:scale-90 cursor-pointer shrink-0"
                        title={t('zoomIn')}
                    >
                        <ZoomIn className="w-4 h-4 sm:w-5 sm:h-5" />
                    </button>
                    <div className="hidden sm:block w-px h-4 bg-slate-300 mx-0.5 shrink-0"></div>
                    <button
                        onClick={() => setRotation(r => (r + 90) % 360)}
                        className="p-1 sm:p-1.5 hover:bg-slate-100 rounded-full text-slate-600 transition-colors active:scale-90 cursor-pointer shrink-0"
                        title={t('rotate')}
                    >
                        <RotateCw className="w-4 h-4 sm:w-5 sm:h-5" />
                    </button>
                </div>
            </div>

            {/* Barcode Input Modal */}
            <BarcodeInputModal
                isOpen={isScanningBarcode}
                expectedBarcode={isFreeScanMode ? '' : (selectedMarker?.equipmentId || '')}
                onScan={handleBarcodeValidated}
                onCancel={() => {
                    setIsScanningBarcode(false);
                    setIsFreeScanMode(false);
                    setSelectedMarker(null);
                }}
            />

            {/* Check Items Modal（與清單檢查統一採用精緻卡片式 UI） */}
            {currentEquipment && (() => {
                const currentStatus = determineStatus();
                const isFormAbnormal = currentStatus === InspectionStatus.Abnormal;
                const missingNumericItems = currentEquipment.checkItems.filter(ci =>
                    ci.inputType === 'number' &&
                    (checkResults[ci.id] === undefined || checkResults[ci.id] === '' || Number.isNaN(Number(checkResults[ci.id])))
                );

                return (
                    <div className="fixed inset-0 bg-slate-900/75 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-200">
                        <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-200">
                            {/* Modal Header */}
                            <div className="px-5 py-4 border-b border-slate-100 flex justify-between items-center bg-white rounded-t-2xl shrink-0">
                                <div>
                                    <h3 className="font-extrabold text-lg text-slate-800">檢查: {currentEquipment.name}</h3>
                                    <p className="text-xs font-mono font-semibold text-slate-500 mt-0.5">{currentEquipment.barcode}</p>
                                </div>
                                <button
                                    onClick={() => {
                                        setCurrentEquipment(null);
                                        setSelectedMarker(null);
                                    }}
                                    className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                                >
                                    <X className="w-5 h-5" />
                                </button>
                            </div>

                            {/* Modal Content */}
                            <div className="p-5 overflow-y-auto space-y-5 custom-scrollbar">
                                {/* Top Row: Tag Management + Equipment Photo Thumbnail */}
                                <div className="flex items-start justify-between gap-4">
                                    <div className="flex-1 space-y-2.5">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-slate-500 uppercase flex items-center">
                                                <Tag className="w-3.5 h-3.5 mr-1.5" /> 設備標籤
                                            </label>
                                            <button
                                                type="button"
                                                onClick={() => setShowTagInput(!showTagInput)}
                                                className={`p-1 rounded-full transition-all cursor-pointer ${showTagInput ? 'bg-blue-100 text-blue-600' : 'bg-slate-100 text-slate-400 hover:text-blue-600 hover:bg-blue-50'}`}
                                                title="新增標籤"
                                            >
                                                <Plus className={`w-3.5 h-3.5 transition-transform duration-300 ${showTagInput ? 'rotate-45' : ''}`} />
                                            </button>
                                        </div>
                                        <div className="flex flex-wrap gap-1.5 min-h-[26px]">
                                            {inspectingTags.map((tag, idx) => (
                                                <span
                                                    key={idx}
                                                    className="inline-flex items-center px-2 py-0.5 rounded-lg bg-blue-50 text-blue-700 text-xs font-bold border border-blue-100 transition-all hover:bg-blue-100"
                                                >
                                                    #{tag}
                                                    <button
                                                        type="button"
                                                        onClick={() => setInspectingTags(prev => prev.filter((_, i) => i !== idx))}
                                                        className="ml-1.5 p-0.5 rounded-full hover:bg-blue-200 text-blue-400 hover:text-blue-600 transition-colors cursor-pointer"
                                                    >
                                                        <X className="w-3 h-3" />
                                                    </button>
                                                </span>
                                            ))}
                                            {inspectingTags.length === 0 && !showTagInput && (
                                                <span className="text-xs text-slate-400 italic">{t('noTags')}</span>
                                            )}
                                        </div>
                                        {showTagInput && (
                                            <div className="relative animate-in slide-in-from-top-2 duration-200">
                                                <input
                                                    type="text"
                                                    value={tagInput}
                                                    autoFocus
                                                    onChange={(e) => setTagInput(e.target.value)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') {
                                                            e.preventDefault();
                                                            handleAddTag();
                                                        }
                                                        if (e.key === 'Escape') {
                                                            setShowTagInput(false);
                                                        }
                                                    }}
                                                    onBlur={() => {
                                                        if (tagInput.trim()) {
                                                            handleAddTag();
                                                        }
                                                    }}
                                                    placeholder={t('addTagPlaceholder')}
                                                    className="w-full text-sm p-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all shadow-xs"
                                                />
                                                <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1 pointer-events-none">
                                                    <span className="text-[10px] font-bold text-slate-300">{t('enterToSubmit')}</span>
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    {currentEquipment.photoUrl && (
                                        <div className="shrink-0 flex flex-col items-center">
                                            <div
                                                onClick={() => setPreviewPhotoUrl(currentEquipment.photoUrl!)}
                                                className="relative group cursor-pointer w-20 h-20 rounded-xl overflow-hidden border-2 border-slate-200 hover:border-blue-500 shadow-sm transition-all bg-slate-100"
                                                title="點擊放大查看設備照片"
                                            >
                                                <img
                                                    src={currentEquipment.photoUrl}
                                                    alt={currentEquipment.name}
                                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                                                />
                                                <div className="absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white text-xs font-bold gap-1">
                                                    <Eye className="w-4 h-4 text-white" />
                                                </div>
                                            </div>
                                            <span className="text-[10px] text-slate-400 mt-1 font-medium">點選放大</span>
                                        </div>
                                    )}
                                </div>

                                {/* Check Items Cards */}
                                <div className="space-y-3.5">
                                    <label className="text-xs font-bold text-slate-500 uppercase flex items-center">
                                        <ClipboardCheck className="w-4 h-4 mr-1.5" /> {t('checkItemsList')}
                                    </label>
                                    {currentEquipment.checkItems.map(ci => {
                                        const val = checkResults[ci.id];
                                        const isNum = ci.inputType === 'number';

                                        let hint = '';
                                        if (isNum && ci.thresholdMode) {
                                            if (ci.thresholdMode === 'range') hint = `${ci.val1} ~ ${ci.val2}`;
                                            else if (ci.thresholdMode === 'gt') hint = `> ${ci.val1}`;
                                            else if (ci.thresholdMode === 'gte') hint = `≥ ${ci.val1}`;
                                            else if (ci.thresholdMode === 'lt') hint = `< ${ci.val1}`;
                                            else if (ci.thresholdMode === 'lte') hint = `≤ ${ci.val1}`;
                                            if (ci.unit) hint += ` ${ci.unit}`;
                                        }

                                        let itemFailed = false;
                                        if (isNum) {
                                            const num = parseFloat(String(val));
                                            if (val !== undefined && val !== '' && !Number.isNaN(num) && ci.thresholdMode) {
                                                if (ci.thresholdMode === 'range' && (num < (ci.val1 || 0) || num > (ci.val2 || 0))) itemFailed = true;
                                                else if (ci.thresholdMode === 'gt' && num <= (ci.val1 || 0)) itemFailed = true;
                                                else if (ci.thresholdMode === 'gte' && num < (ci.val1 || 0)) itemFailed = true;
                                                else if (ci.thresholdMode === 'lt' && num >= (ci.val1 || 0)) itemFailed = true;
                                                else if (ci.thresholdMode === 'lte' && num > (ci.val1 || 0)) itemFailed = true;
                                            }
                                        } else if (val === false) {
                                            itemFailed = true;
                                        }

                                        return (
                                            <div
                                                key={ci.id}
                                                className={`p-4 border rounded-xl bg-white transition-all ${
                                                    itemFailed
                                                        ? 'border-red-300 bg-red-50/20 shadow-xs'
                                                        : 'border-slate-200 hover:border-blue-300'
                                                }`}
                                            >
                                                <div className="flex items-center justify-between gap-2 mb-3">
                                                    <span className="font-bold text-slate-700 text-sm sm:text-[15px]">{ci.name}</span>
                                                    {hint && (
                                                        <span className="text-xs text-slate-500 font-mono bg-slate-100 px-2 py-0.5 rounded border border-slate-200 shrink-0">
                                                            {hint}
                                                        </span>
                                                    )}
                                                </div>

                                                {isNum ? (
                                                    <div className="space-y-2">
                                                        {(ci.val1 !== undefined || ci.val2 !== undefined) && (
                                                            <div className="bg-blue-50 border border-blue-200 rounded-lg p-2 flex items-center gap-2">
                                                                <Gauge className="w-4 h-4 text-blue-600 shrink-0" />
                                                                <div className="text-xs text-blue-700 font-medium">
                                                                    <span className="font-bold">{t('specRange')}</span>
                                                                    {ci.thresholdMode === 'range' && ci.val1 !== undefined && ci.val2 !== undefined && (
                                                                        <span>{ci.val1} ~ {ci.val2} {ci.unit || ''}</span>
                                                                    )}
                                                                    {ci.thresholdMode === 'gte' && ci.val1 !== undefined && (
                                                                        <span>≥ {ci.val1} {ci.unit || ''}</span>
                                                                    )}
                                                                    {ci.thresholdMode === 'gt' && ci.val1 !== undefined && (
                                                                        <span>&gt; {ci.val1} {ci.unit || ''}</span>
                                                                    )}
                                                                    {ci.thresholdMode === 'lte' && ci.val1 !== undefined && (
                                                                        <span>≤ {ci.val1} {ci.unit || ''}</span>
                                                                    )}
                                                                    {ci.thresholdMode === 'lt' && ci.val1 !== undefined && (
                                                                        <span>&lt; {ci.val1} {ci.unit || ''}</span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        )}

                                                        <div className="relative">
                                                            <input
                                                                type="number"
                                                                step="0.01"
                                                                value={val === undefined ? '' : val}
                                                                onChange={(e) => handleCheckItemChange(ci.id, e.target.value)}
                                                                placeholder="輸入數值"
                                                                className={`w-full p-2.5 pr-14 bg-slate-50 border rounded-lg text-sm text-slate-900 focus:outline-none transition-colors ${
                                                                    itemFailed
                                                                        ? 'border-red-400 focus:border-red-500 bg-red-50/30'
                                                                        : 'border-slate-200 focus:border-blue-500 focus:bg-white'
                                                                }`}
                                                            />
                                                            {ci.unit && (
                                                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold pointer-events-none">
                                                                    {ci.unit}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="flex bg-slate-100 p-1 rounded-lg">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleCheckItemChange(ci.id, true)}
                                                            className={`flex-1 py-2 text-sm font-bold rounded-md transition-all flex items-center justify-center gap-2 cursor-pointer ${
                                                                val !== false
                                                                    ? 'bg-white text-green-700 shadow ring-1 ring-green-200'
                                                                    : 'text-slate-500 hover:bg-slate-200/70'
                                                            }`}
                                                        >
                                                            <CheckCircle className="w-4 h-4" /> 正常
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleCheckItemChange(ci.id, false)}
                                                            className={`flex-1 py-2 text-sm font-bold rounded-md transition-all flex items-center justify-center gap-2 cursor-pointer ${
                                                                val === false
                                                                    ? 'bg-white text-red-700 shadow ring-1 ring-red-200'
                                                                    : 'text-slate-500 hover:bg-slate-200/70'
                                                            }`}
                                                        >
                                                            <AlertTriangle className="w-4 h-4" /> 異常
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>

                                {/* Notes & Abnormal Photo */}
                                {isFormAbnormal ? (
                                    <div
                                        ref={abnormalSectionRef}
                                        className="p-3.5 bg-red-50/70 border-2 border-red-200 rounded-2xl space-y-2.5 animate-in fade-in duration-200"
                                    >
                                        <div className="flex items-center justify-between">
                                            <span className="text-xs font-extrabold text-red-700 flex items-center gap-1.5">
                                                <AlertTriangle className="w-4 h-4 text-red-600" />
                                                異常回報專區（說明與照片皆為必填）
                                            </span>
                                        </div>

                                        <div className="flex gap-3 items-stretch">
                                            <div className="flex-1 flex flex-col">
                                                <label className="text-[11px] font-extrabold text-slate-700 mb-1 flex items-center">
                                                    <FileText className="w-3.5 h-3.5 mr-1 text-red-600" />
                                                    異常說明 <span className="text-red-600 ml-0.5">*</span>
                                                </label>
                                                <textarea
                                                    value={notes}
                                                    onChange={(e) => setNotes(e.target.value)}
                                                    placeholder="請詳細描述異常原因..."
                                                    className={`w-full flex-1 p-2.5 border rounded-xl text-sm focus:outline-none min-h-[104px] resize-none transition-colors text-slate-900 bg-white ${
                                                        !notes.trim()
                                                            ? 'border-red-300 focus:border-red-500 placeholder:text-red-300'
                                                            : 'border-emerald-300 focus:border-emerald-500'
                                                    }`}
                                                />
                                            </div>

                                            <div className="w-32 sm:w-36 shrink-0 flex flex-col">
                                                <label className="text-[11px] font-extrabold text-slate-700 mb-1 flex items-center">
                                                    <Camera className="w-3.5 h-3.5 mr-1 text-red-600" />
                                                    異常照片 <span className="text-red-600 ml-0.5">*</span>
                                                </label>

                                                {abnormalPhotoUrl ? (
                                                    <div className="relative flex-1 min-h-[104px] rounded-xl overflow-hidden border-2 border-emerald-400 bg-white shadow-xs group">
                                                        <img
                                                            src={abnormalPhotoUrl}
                                                            alt="異常現場照片"
                                                            onClick={() => setPreviewPhotoUrl(abnormalPhotoUrl)}
                                                            className="w-full h-[104px] object-cover cursor-pointer hover:opacity-90 transition-opacity"
                                                            title="點擊放大檢視"
                                                        />
                                                        <button
                                                            type="button"
                                                            onClick={() => setAbnormalPhotoUrl(null)}
                                                            className="absolute top-1.5 right-1.5 p-1 bg-red-600 hover:bg-red-700 text-white rounded-full shadow-md transition-colors cursor-pointer"
                                                            title="移除重拍"
                                                        >
                                                            <X className="w-3.5 h-3.5" />
                                                        </button>
                                                        <div className="absolute bottom-0 inset-x-0 bg-emerald-600/90 text-white text-[10px] font-bold text-center py-0.5">
                                                            ✓ 已拍照
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <label className={`flex-1 min-h-[104px] p-2 border-2 border-dashed border-red-300 hover:border-red-500 bg-white hover:bg-red-50/60 text-red-600 rounded-xl flex flex-col items-center justify-center gap-1.5 text-center transition-all cursor-pointer ${isUploadingAbnormalPhoto ? 'opacity-60 pointer-events-none' : ''}`}>
                                                        {isUploadingAbnormalPhoto ? (
                                                            <>
                                                                <div className="w-5 h-5 border-2 border-red-600 border-t-transparent rounded-full animate-spin" />
                                                                <span className="text-[11px] font-extrabold">上傳中...</span>
                                                            </>
                                                        ) : (
                                                            <>
                                                                <div className="w-8 h-8 rounded-full bg-red-100 flex items-center justify-center">
                                                                    <Camera className="w-4 h-4 text-red-600" />
                                                                </div>
                                                                <span className="text-[11px] font-extrabold leading-tight">點擊拍攝<br />或上傳照片</span>
                                                            </>
                                                        )}
                                                        <input
                                                            type="file"
                                                            accept="image/*"
                                                            onChange={handleAbnormalPhotoUpload}
                                                            className="hidden"
                                                            disabled={isUploadingAbnormalPhoto}
                                                        />
                                                    </label>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="space-y-2">
                                        <label className="text-xs font-bold text-slate-500 uppercase flex items-center">
                                            <FileText className="w-4 h-4 mr-1.5" />
                                            備註 (選填)
                                        </label>
                                        <textarea
                                            value={notes}
                                            onChange={(e) => setNotes(e.target.value)}
                                            placeholder="備註 (選填)"
                                            className="w-full p-3 border border-slate-200 focus:border-blue-500 rounded-xl text-sm focus:outline-none min-h-[72px] transition-colors text-slate-900"
                                        />
                                    </div>
                                )}

                                {missingNumericItems.length > 0 && (
                                    <div className="p-3 bg-amber-50 border border-amber-100 rounded-xl flex items-start gap-2">
                                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                                        <div>
                                            <p className="text-xs font-bold text-amber-700">請填寫所有數值項目</p>
                                            <p className="text-[10px] text-amber-600">尚有 {missingNumericItems.length} 個數值欄位未填寫</p>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Modal Footer */}
                            <div className="p-4 border-t border-slate-100 bg-slate-50 rounded-b-2xl space-y-2.5 shrink-0">
                                {isFormAbnormal && (!notes.trim() || !abnormalPhotoUrl) && (
                                    <button
                                        type="button"
                                        onClick={() => abnormalSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                                        className="w-full px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-extrabold flex items-center justify-center shadow-md shadow-red-200 cursor-pointer transition-all active:scale-[0.99]"
                                    >
                                        <span className="flex items-center gap-1.5">
                                            <AlertTriangle className="w-4 h-4 shrink-0" />
                                            <span>
                                                異常必填未完成：
                                                {!notes.trim() && !abnormalPhotoUrl
                                                    ? '請填寫「異常說明」並「拍攝照片」'
                                                    : !notes.trim()
                                                        ? '請填寫「異常說明」'
                                                        : '請拍攝或上傳「異常照片」'}
                                            </span>
                                        </span>
                                    </button>
                                )}

                                <div className="flex gap-3">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setCurrentEquipment(null);
                                            setSelectedMarker(null);
                                        }}
                                        className="flex-1 py-3 text-slate-600 font-bold hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
                                    >
                                        取消
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleSubmit}
                                        disabled={
                                            isSubmitting ||
                                            isUploadingAbnormalPhoto ||
                                            (isFormAbnormal && (!notes.trim() || !abnormalPhotoUrl)) ||
                                            missingNumericItems.length > 0
                                        }
                                        className="flex-1 py-3 bg-blue-600 text-white font-bold rounded-xl hover:bg-blue-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-lg hover:shadow-blue-200 active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
                                    >
                                        {isSubmitting ? (
                                            <>
                                                <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                                                <span>儲存中...</span>
                                            </>
                                        ) : (
                                            isFormAbnormal ? '確認異常並送出' : '完成檢查'
                                        )}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}
            {/* Toast Notification */}
            {toastMsg && (
                <div className="fixed bottom-6 left-1/2 transform -translate-x-1/2 z-[60] animate-in fade-in slide-in-from-bottom-5 duration-300 w-max">
                    <div className={`${toastMsg.type === 'error' ? 'bg-red-600' : 'bg-slate-800'} text-white px-6 py-3 rounded-full shadow-xl flex items-center gap-3 border border-white/20 backdrop-blur-md`}>
                        {toastMsg.type === 'error' ? <AlertTriangle className="w-5 h-5" /> : <CheckCircle className="w-5 h-5 text-emerald-400" />}
                        <span className="font-bold text-sm tracking-wide">{toastMsg.text}</span>
                    </div>
                </div>
            )}

            {/* 設備照片放大預覽燈箱 (Lightbox) */}
            {previewPhotoUrl && (
                <div
                    onClick={() => setPreviewPhotoUrl(null)}
                    className="fixed inset-0 z-[120] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        className="relative max-w-2xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl flex flex-col animate-in zoom-in-95 duration-200"
                    >
                        <div className="p-3 bg-slate-900 text-white flex items-center justify-between">
                            <span className="text-sm font-bold flex items-center gap-2">
                                <ImageIcon className="w-4 h-4 text-purple-400" />
                                {currentEquipment?.name} ({currentEquipment?.barcode}) - 設備實體照片
                            </span>
                            <button
                                onClick={() => setPreviewPhotoUrl(null)}
                                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>
                        <div className="p-3 bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-auto">
                            <img
                                src={previewPhotoUrl}
                                alt="設備照片放大"
                                className="max-w-full max-h-[70vh] object-contain rounded-lg shadow-md"
                            />
                        </div>
                        <div className="p-3 bg-slate-50 border-t border-slate-100 flex justify-between items-center text-xs text-slate-500">
                            <span>點擊背景或右上角 ✕ 關閉</span>
                            <button
                                onClick={() => setPreviewPhotoUrl(null)}
                                className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-lg transition-colors"
                            >
                                關閉
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default MapViewInspection;
