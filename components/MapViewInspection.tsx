import React, { useState, useEffect, useRef, useMemo } from 'react';
import { X, ArrowLeft, ZoomIn, ZoomOut, RotateCw, CheckCircle, AlertTriangle, Save, Upload, Camera, Trash2, Tag, Plus, ClipboardCheck, Gauge, Eye, Image as ImageIcon, Navigation, Compass, Crosshair, MapPin, Sliders, RotateCcw, ArrowUp, ArrowRight, ArrowDown, Footprints, Activity, ChevronUp, ChevronDown, FileText } from 'lucide-react';
import { UserProfile, EquipmentMap, EquipmentMarker, EquipmentDefinition, InspectionReport, InspectionItem, InspectionStatus, CustomCheckItem, LightSettings } from '../types';
import { StorageService } from '../services/storageService';
import BarcodeInputModal from './BarcodeInputModal';
import { getFrequencyStatus, getNextInspectionDate } from '../utils/inspectionUtils';
import { useLanguage } from '../contexts/LanguageContext';
import { useLightSettings, HISTORY_KEYS, EQUIPMENT_KEYS } from '../hooks/useSystemData';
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
    const [allEquipment, setAllEquipment] = useState<EquipmentDefinition[]>([]);
    const [currentEquipment, setCurrentEquipment] = useState<EquipmentDefinition | null>(null);
    const { data: lightSettings } = useLightSettings(user);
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

    const imageContainerRef = useRef<HTMLDivElement>(null);

    // Load maps and equipment on mount
    useEffect(() => {
        if (isOpen) {
            loadData();
        }
    }, [isOpen, user.uid, user.currentOrganizationId]);

    const loadData = async () => {
        try {
            const [mapsData, equipmentData, reportsData] = await Promise.all([
                StorageService.getEquipmentMaps(user.uid, user.currentOrganizationId),
                StorageService.getEquipmentDefinitions(user.uid, user.currentOrganizationId),
                StorageService.getReports(user.uid, undefined, true, user.currentOrganizationId)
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

    // 智能巡檢路線規劃：從當前位置出發，使用 Nearest-Neighbor 最佳化演算法產生全場最佳動線路徑圖
    const inspectionRoute = useMemo(() => {
        if (!userLocation || !currentMap?.markers || currentMap.markers.length === 0) return [];

        const today = new Date().setHours(0, 0, 0, 0);

        // 收集今日未巡檢且非綠燈（不需檢查）的設備標記（排除當前所在標記）
        const candidates = currentMap.markers
            .filter(m => m.id !== userLocation.markerId && m.equipmentId)
            .map(m => {
                const eq = allEquipment.find(e => e.barcode === m.equipmentId || e.id === m.equipmentId);
                return { marker: m, eq };
            })
            .filter((item): item is { marker: EquipmentMarker; eq: EquipmentDefinition } => {
                if (!item.eq) return false;
                const isDoneToday = reports.some(r =>
                    r.date >= today && (r.items || []).some((i: any) => i.equipmentId === item.eq!.id)
                ) || !!inspectedOverrides[item.marker.equipmentId] || !!inspectedOverrides[item.eq.id];
                if (isDoneToday) return false;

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
    }, [userLocation, currentMap, allEquipment, reports, inspectedOverrides, lightSettings]);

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
        const el = imageContainerRef.current;
        if (el) {
            const w = el.clientWidth;
            const h = el.clientHeight;
            // 依據目前旋轉角度換算目標點相對於圖面中心的偏移量，精準平移到畫面正中央
            const rawDx = ((50 - targetX) / 100) * w;
            const rawDy = ((50 - targetY) / 100) * h;
            const rad = (rotation * Math.PI) / 180;
            const rotDx = rawDx * Math.cos(rad) - rawDy * Math.sin(rad);
            const rotDy = rawDx * Math.sin(rad) + rawDy * Math.cos(rad);
            setPosition({ x: rotDx * targetZoom, y: rotDy * targetZoom });
        } else {
            setPosition({ x: (50 - targetX) * 8, y: (50 - targetY) * 8 });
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
        setSelectedMarker(marker);
        setIsScanningBarcode(true);
    };

    const handleBarcodeValidated = async (barcode: string) => {
        setIsScanningBarcode(false);

        // Find equipment by barcode
        const equipment = allEquipment.find(e => e.barcode === barcode);
        if (!equipment) {
            showAlert(`找不到設備編號 ${barcode}`);
            setSelectedMarker(null);
            return;
        }

        // 掃描條碼成功，立即校準歸零當前導航位置到該設備
        const targetMarker = selectedMarker || currentMap?.markers.find(m => m.equipmentId === equipment.barcode || m.equipmentId === equipment.id);
        if (targetMarker) {
            snapToCheckpoint(targetMarker, equipment);
        }

        // Load check items
        setCurrentEquipment(equipment);

        // Initialize check results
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

    const handleCheckItemChange = (itemId: string, value: any) => {
        setCheckResults(prev => ({ ...prev, [itemId]: value }));
    };

    // --- Drag & Pan Handlers ---
    const handlePointerDown = (e: React.PointerEvent) => {
        // Only start drag if dragging on the container or image, not markers
        // (Markers stop propagation in their own click handler if needs be, but pointer events usually bubble)
        if ((e.target as HTMLElement).tagName.toLowerCase() === 'button') return;

        setIsDragging(true);
        dragStartRef.current = {
            x: e.clientX - position.x,
            y: e.clientY - position.y
        };
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
    };

    const handlePointerMove = (e: React.PointerEvent) => {
        if (!isDragging) return;
        setPosition({
            x: e.clientX - dragStartRef.current.x,
            y: e.clientY - dragStartRef.current.y
        });
    };

    const handlePointerUp = (e: React.PointerEvent) => {
        if (!isDragging) return;
        setIsDragging(false);
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    };

    const handleResetView = () => {
        setZoom(1);
        setPosition({ x: 0, y: 0 });
        setRotation(0);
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
                const result: any = {
                    name: item.name || '',
                    value: checkResults[item.id] ?? ''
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

            // Refresh reports to get the latest status (including items)
            const updatedReports = await StorageService.getReports(user.uid, undefined, true, user.currentOrganizationId);
            setReports(updatedReports);

            // Sync local equipment data
            setAllEquipment(prev => prev.map(e =>
                e.id === currentEquipment.id ? { ...e, tags: finalTags, lastInspectedDate: now } : e
            ));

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
        console.log('[getMarkerColor] Marker:', marker.id, 'equipmentId:', marker.equipmentId);

        if (!marker.equipmentId) {
            console.log('[getMarkerColor] No equipmentId, returning gray');
            return 'bg-slate-400';
        }

        const equipment = allEquipment.find(e => e.barcode === marker.equipmentId);
        console.log('[getMarkerColor] Looking for barcode:', marker.equipmentId, 'Found:', equipment?.name || 'NOT FOUND');

        if (!equipment) {
            console.log('[getMarkerColor] Equipment not found, returning gray. Available barcodes:', allEquipment.map(e => e.barcode).join(', '));
            return 'bg-slate-400';
        }

        // Check if abnormal in LATEST report only
        const relevantReports = reports
            .filter(r => r.items?.some(i => i.equipmentId === equipment.id))
            .sort((a, b) => b.date - a.date);

        if (relevantReports.length > 0) {
            const latestItem = relevantReports[0].items?.find(i => i.equipmentId === equipment.id);
            if (latestItem?.status === InspectionStatus.Abnormal) {
                return lightSettings?.abnormal?.color ? '' : 'bg-orange-500';
            }
        }

        // Check frequency status
        // 1. Check Override first (Robust Multi-Key)
        const overrideTime = inspectedOverrides[marker.equipmentId] || (equipment && inspectedOverrides[equipment.id]);

        if (overrideTime) {
            // If overridden within last 24 hours, show GREEN
            if (Date.now() - overrideTime < 24 * 60 * 60 * 1000) {
                console.log('[getMarkerColor] OVERRIDE HIT for:', marker.equipmentId);
                return 'bg-emerald-500';
            }
        }

        const status = getFrequencyStatus(equipment, lightSettings);
        console.log('[getMarkerColor]', equipment.name, '- lastInspectedDate:', equipment.lastInspectedDate, 'status:', status, 'renderKey:', renderKey);

        switch (status) {
            case 'PENDING': return 'bg-red-500';
            case 'CAN_INSPECT': return 'bg-yellow-400';
            case 'UNNECESSARY': return 'bg-emerald-500'; // Default Green (matches Editor)
            case 'COMPLETED': return 'bg-emerald-500'; // Green for Completed
            default: return 'bg-slate-400';
        }
    };

    const getMarkerStyle = (marker: EquipmentMarker): React.CSSProperties => {
        if (!marker.equipmentId) return {};

        const equipment = allEquipment.find(e => e.barcode === marker.equipmentId);

        if (equipment) {
            // Check abnormal first (LATEST Only)
            const relevantReports = reports
                .filter(r => (r.items || []).some(i => i.equipmentId === equipment.id))
                .sort((a, b) => b.date - a.date);

            if (relevantReports.length > 0) {
                const latestItem = (relevantReports[0].items || []).find(i => i.equipmentId === equipment.id);
                if (latestItem?.status === InspectionStatus.Abnormal) {
                    if (lightSettings?.abnormal?.color) return { backgroundColor: lightSettings.abnormal.color };
                    return { backgroundColor: '#f97316' };
                }
            }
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

    // Display-only collision avoidance for closely placed markers (scales down as user zooms in)
    const markerDisplayPos = React.useMemo(() => {
        const map: Record<string, { x: number; y: number }> = {};
        const list = currentMap?.markers || [];
        if (list.length === 0) return map;

        const pts = list.map(m => ({ id: m.id, x: m.x, y: m.y }));
        const isRot90 = Math.abs(rotation % 180) === 90;
        const minX = (isRot90 ? 4.0 : 8.8) / zoom;
        const minY = (isRot90 ? 8.8 : 4.0) / zoom;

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
    }, [currentMap?.markers, zoom, rotation]);

    const getPos = (marker?: EquipmentMarker | null) =>
        (marker && markerDisplayPos[marker.id]) || (marker ? { x: marker.x, y: marker.y } : { x: 0, y: 0 });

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
                            {maps.map(map => (
                                <button
                                    key={map.id}
                                    onClick={() => handleMapSelect(map)}
                                    className="group relative bg-white rounded-lg border border-slate-300/90 overflow-hidden hover:border-blue-500 hover:shadow-md transition-all active:scale-[0.99] text-left"
                                >
                                    <div className="absolute inset-y-0 left-0 w-1.5 bg-blue-600 z-10" />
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
                                    <div className="p-4 pl-5">
                                        <h3 className="font-extrabold text-slate-900 tracking-tight group-hover:text-blue-700 transition-colors">{map.name}</h3>
                                        <p className="text-xs font-semibold text-slate-600 mt-1 tabular-nums">
                                            {t('updated')}: {new Date(map.updatedAt).toLocaleDateString()}
                                        </p>
                                    </div>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        );
    }

    // Inspection View
    return (
        <div className="fixed inset-0 bg-slate-900 z-50 flex flex-col">
            {/* Header */}
            <div className="bg-white border-b p-4 flex items-center justify-between z-10 relative shadow-sm">
                <button onClick={() => setViewMode('SELECT')} className="p-2 hover:bg-slate-100 rounded-full transition-colors font-bold text-slate-600 flex items-center gap-2">
                    <ArrowLeft className="w-6 h-6" />
                    <span className="text-sm">{t('backToList')}</span>
                </button>
                <h2 className="text-lg font-bold truncate max-w-[200px] text-slate-900">{currentMap?.name}</h2>
                <div className="w-10"></div> {/* Spacer for center alignment balance */}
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

            {/* Map Container */}
            <div className="flex-1 overflow-hidden relative bg-slate-800 touch-none cursor-move select-none">
                <div
                    ref={imageContainerRef}
                    className="absolute inset-0 flex items-center justify-center transform-gpu will-change-transform"
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerLeave={handlePointerUp} // Stop dragging if cursor leaves
                    style={{
                        transform: `translate(${position.x}px, ${position.y}px) scale(${zoom}) rotate(${rotation}deg)`,
                        transition: isDragging ? 'none' : 'transform 0.1s ease-out'
                    }}
                >
                    {currentMap && (
                        <div className="relative shadow-2xl inline-block pointer-events-none">
                            {/* Re-enable pointer events for markers so they can be clicked */}
                            <img
                                src={currentMap.imageUrl}
                                alt={currentMap.name}
                                className="max-w-[95vw] max-h-[80vh] w-auto h-auto object-contain pointer-events-auto"
                                draggable={false}
                                onDragStart={(e) => e.preventDefault()}
                            />

                            {/* Markers */}
                            {currentMap.markers.map(marker => {
                                // 所有標註點均可點擊（由 handleMarkerClick 統一處理未到期強制檢查、已完成提醒或一般檢查）
                                const equipment = allEquipment.find(e => e.barcode === marker.equipmentId || e.id === marker.equipmentId);
                                const isInteractable = !!marker.equipmentId;
                                const isNextTarget = isNavActive && activeTarget?.marker.id === marker.id;
                                const isCurrentPos = isNavActive && !!userLocation && (userLocation.markerId === marker.id || (Math.abs(userLocation.x - marker.x) < 0.01 && Math.abs(userLocation.y - marker.y) < 0.01));
                                const pos = getPos(marker);

                                return (
                                    <button
                                        key={`${marker.id}-${renderKey}`}
                                        onClick={() => handleMarkerClick(marker)}
                                        disabled={!isInteractable}
                                        // Compact high-contrast pill: status dot + dark slate text on crisp white pill
                                        className={`absolute z-20 h-3.5 sm:h-4 md:h-[18px] px-1 sm:px-1.5 rounded-full flex items-center justify-center gap-0.5 sm:gap-1 bg-white/95 text-slate-900 font-extrabold text-[5.5px] sm:text-[6.5px] md:text-[7.5px] leading-none tracking-tight whitespace-nowrap border-[1.5px] border-slate-700/80 shadow-sm transition-transform pointer-events-auto 
                                            ${isInteractable ? 'hover:scale-125 hover:z-50 cursor-pointer' : 'cursor-default opacity-80'}
                                        `}
                                        style={{
                                            left: `${pos.x}%`,
                                            top: `${pos.y}%`,
                                            // CRITICAL: Inverse Scale Logic (1 / zoom)
                                            // This cancels out the parent's zoom scale, keeping marker constant physics size
                                            transform: `translate(-50%, -50%) scale(${1 / zoom}) rotate(${-rotation}deg)`,
                                        }}
                                    >
                                        {isCurrentPos && (
                                            <span className="pointer-events-none absolute -inset-1 rounded-full border-2 border-red-600 shadow-[0_0_8px_rgba(220,38,38,0.85)] animate-pulse" />
                                        )}
                                        {isNextTarget && (
                                            <span className="pointer-events-none absolute -inset-1 rounded-full border-2 border-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.95)] animate-pulse" />
                                        )}
                                        <span
                                            className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full shrink-0 ${getMarkerColor(marker)}`}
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
                                        {/* 箭頭標記 (Arrow Markers) */}
                                        <marker
                                            id="route-arrow-primary"
                                            viewBox="0 0 10 10"
                                            refX="7.5"
                                            refY="5"
                                            markerWidth="4.2"
                                            markerHeight="4.2"
                                            orient="auto-start-reverse"
                                        >
                                            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#2563eb" />
                                        </marker>
                                        <marker
                                            id="route-arrow-secondary"
                                            viewBox="0 0 10 10"
                                            refX="7.5"
                                            refY="5"
                                            markerWidth="3.8"
                                            markerHeight="3.8"
                                            orient="auto-start-reverse"
                                        >
                                            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#0284c7" fillOpacity="0.9" />
                                        </marker>
                                    </defs>

                                    {/* 1. 從「現在所在」➔「推薦下一個目標」(唯一定向引導線 + 箭頭，依 zoom 等比保持固定螢幕粗細) */}
                                    {activeTarget && (() => {
                                        const uPos = (userLocation.markerId && markerDisplayPos[userLocation.markerId]) || userLocation;
                                        const tPos = getPos(activeTarget.marker);
                                        return (
                                            <line
                                                x1={`${uPos.x}%`}
                                                y1={`${uPos.y}%`}
                                                x2={`${tPos.x}%`}
                                                y2={`${tPos.y}%`}
                                                stroke="#2563eb"
                                                strokeWidth={2.2 / zoom}
                                                strokeDasharray={`${5 / zoom} ${3.5 / zoom}`}
                                                strokeLinecap="round"
                                                markerEnd="url(#route-arrow-primary)"
                                                className="drop-shadow-[0_0_2px_rgba(255,255,255,0.95)]"
                                            />
                                        );
                                    })()}

                                    {/* 2. 其餘後續路徑：僅在使用者主動開啟「全路徑」時展開 */}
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
                                                strokeWidth={1.6 / zoom}
                                                strokeDasharray={`${4 / zoom} ${3 / zoom}`}
                                                strokeOpacity="0.85"
                                                strokeLinecap="round"
                                                markerEnd="url(#route-arrow-secondary)"
                                                className="drop-shadow-[0_0_1.5px_rgba(255,255,255,0.9)]"
                                            />
                                        );
                                    })}
                                </svg>
                            )}

                            {/* 站點順序編號徽章：全路徑開啟時顯示全部；平時僅在「推薦下一個」頭頂標示「下一個」 */}
                            {isNavActive && (
                                showFullRoute ? (
                                    inspectionRoute.map((item) => {
                                        const rPos = getPos(item.marker);
                                        return (
                                            <div
                                                key={`route-badge-${item.marker.id}`}
                                                className="absolute pointer-events-none z-30 transition-all duration-300"
                                                style={{
                                                    left: `${rPos.x}%`,
                                                    top: `${rPos.y}%`,
                                                    transform: `translate(-50%, -50%) rotate(${-rotation}deg) scale(${1 / zoom}) translateY(-22px)`
                                                }}
                                            >
                                                <div className={`px-1.5 py-0.5 rounded-full text-[10px] font-black flex items-center justify-center shadow-md border ${
                                                    activeTarget?.marker.id === item.marker.id
                                                        ? 'bg-blue-600 text-white border-white ring-2 ring-blue-400 scale-110'
                                                        : 'bg-slate-900/90 text-amber-300 border-slate-700'
                                                }`}>
                                                    <span>第{item.step}站</span>
                                                </div>
                                            </div>
                                        );
                                    })
                                ) : (
                                    activeTarget && (() => {
                                        const tPos = getPos(activeTarget.marker);
                                        return (
                                            <div
                                                key={`route-badge-next-${activeTarget.marker.id}`}
                                                className="absolute pointer-events-none z-30 transition-all duration-300"
                                                style={{
                                                    left: `${tPos.x}%`,
                                                    top: `${tPos.y}%`,
                                                    // 靠近設備正上方，先抵銷圖面旋轉再垂直位移，確保任何旋轉角度都在正上方
                                                    transform: `translate(-50%, -50%) rotate(${-rotation}deg) scale(${1 / zoom}) translateY(-22px)`
                                                }}
                                            >
                                                {/* 黑底黃字、無外框、極致清晰 */}
                                                <div className="px-2 py-0.5 rounded-full text-[10px] font-black flex items-center justify-center shadow-md bg-black text-amber-300 whitespace-nowrap">
                                                    <span>下一站</span>
                                                </div>
                                                {/* 黑色小倒三角指針 */}
                                                <div className="w-0 h-0 mx-auto border-x-4 border-x-transparent border-t-4 border-t-black" />
                                            </div>
                                        );
                                    })()
                                )
                            )}

                            {/* 當前目標設備外圍呼吸光環 */}
                            {/* 當前巡檢位置「目前所在」膠囊指標 */}
                            {isNavActive && userLocation && (() => {
                                const uPos = (userLocation.markerId && markerDisplayPos[userLocation.markerId]) || userLocation;
                                return (
                                    <div
                                        className="absolute pointer-events-none z-30 transition-all duration-300"
                                        style={{
                                            left: `${uPos.x}%`,
                                            top: `${uPos.y}%`,
                                            transform: `translate(-50%, -50%) rotate(${-rotation}deg) scale(${1 / zoom}) translateY(22px)`
                                        }}
                                    >
                                        <div className="w-0 h-0 mx-auto border-x-4 border-x-transparent border-b-4 border-b-red-600" />
                                        <div className="px-2 py-0.5 rounded-full text-[10px] font-black flex items-center justify-center shadow-md bg-red-600 text-white border border-white/80 whitespace-nowrap">
                                            <span>目前所在</span>
                                        </div>
                                    </div>
                                );
                            })()}
                        </div>
                    )}
                </div>
            </div>

            {/* 巡檢導引資訊卡 (HUD) */}
            {isNavActive && userLocation && (
                isHudCollapsed ? (
                    /* 手機收合狀態：僅佔用極小頂部單行空間，支援拖曳移動位置 */
                    <div
                        onPointerDown={(e) => handleHudPointerDown(e, true)}
                        onPointerMove={handleHudPointerMove}
                        onPointerUp={(e) => handleHudPointerUp(e, () => setIsHudCollapsed(false))}
                        style={{ transform: `translate(${hudOffset.x}px, ${hudOffset.y}px)` }}
                        title="拖曳可移動位置；點擊可展開"
                        className="absolute top-2 right-2 sm:right-4 z-40 bg-white/95 backdrop-blur-xl text-slate-900 rounded-2xl py-2 px-3.5 shadow-2xl border-2 border-slate-200/90 flex items-center justify-between gap-2.5 cursor-grab active:cursor-grabbing touch-none select-none"
                    >
                        <div className="flex items-center gap-2 min-w-0">
                            <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
                            <span className="text-xs sm:text-sm font-extrabold text-slate-900 truncate max-w-[100px] sm:max-w-[130px]">{userLocation.name}</span>
                            {activeTarget && (
                                <>
                                    <span className="text-slate-400 text-xs font-bold shrink-0">➔</span>
                                    <span className="text-xs sm:text-sm font-black text-blue-700 truncate max-w-[110px] sm:max-w-[150px]">{activeTarget.eq.name}</span>
                                </>
                            )}
                        </div>
                        <span className="text-xs text-white font-bold flex items-center gap-0.5 bg-blue-600 px-2.5 py-1 rounded-lg shadow-sm shrink-0">
                            展開 <ChevronDown className="w-3.5 h-3.5" />
                        </span>
                    </div>
                ) : (
                    /* 展開狀態：高對比純白卡片，與深色底圖清楚區隔，頂部列可拖曳移動 */
                    <div
                        style={{ transform: `translate(${hudOffset.x}px, ${hudOffset.y}px)` }}
                        className="absolute top-2 left-2 right-2 sm:top-4 sm:left-auto sm:right-4 sm:w-[440px] z-40 bg-white/95 backdrop-blur-xl text-slate-900 rounded-2xl sm:rounded-3xl p-3.5 sm:p-4 shadow-2xl border-2 border-slate-200/90 select-none"
                    >
                        {/* 頂部標題列（按住可拖曳移動位置，雙擊歸位） */}
                        <div
                            onPointerDown={(e) => handleHudPointerDown(e)}
                            onPointerMove={handleHudPointerMove}
                            onPointerUp={(e) => handleHudPointerUp(e)}
                            onDoubleClick={() => setHudOffset({ x: 0, y: 0 })}
                            title="按住拖曳可移動導引視窗（雙擊歸回右上角）"
                            className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200 mb-3 cursor-grab active:cursor-grabbing touch-none"
                        >
                            <div className="flex items-center gap-2 min-w-0">
                                <div className="p-1.5 rounded-lg bg-blue-600 text-white shrink-0 shadow-sm">
                                    <Crosshair className="w-4 h-4" />
                                </div>
                                <span className="font-black text-sm sm:text-base text-slate-900 tracking-tight shrink-0">巡檢路徑導引</span>
                                {inspectionRoute.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setShowFullRoute(prev => !prev)}
                                        className={`text-xs font-extrabold px-2.5 py-1 rounded-lg border transition-all flex items-center gap-1 cursor-pointer shrink-0 ${
                                            showFullRoute
                                                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                                        }`}
                                        title="開關圖面上的完整待檢巡檢路徑"
                                    >
                                        <MapPin className={`w-3.5 h-3.5 ${showFullRoute ? 'text-white' : 'text-slate-500'}`} />
                                        <span>{showFullRoute ? '全路徑：開' : '全路徑：關'}</span>
                                    </button>
                                )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                                <button
                                    onClick={() => setIsHudCollapsed(true)}
                                    className="text-slate-500 hover:text-slate-900 p-1.5 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                                    title="收合卡片"
                                >
                                    <ChevronUp className="w-4 h-4" />
                                </button>
                                <button
                                    onClick={() => setIsNavActive(false)}
                                    className="text-slate-500 hover:text-slate-900 p-1.5 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                                    title="關閉導引卡"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        </div>

                        {/* 當前所在列 */}
                        <div className="flex items-center justify-between px-3 py-2 bg-slate-50 rounded-xl border border-slate-200 mb-3">
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse ring-2 ring-red-200 shrink-0" />
                                <span className="text-xs sm:text-sm font-bold text-slate-500 shrink-0">目前所在：</span>
                                <span className="font-black text-xs sm:text-sm text-slate-900 truncate max-w-[180px] sm:max-w-[215px]">{userLocation.name}</span>
                            </div>
                            {inspectionRoute.length > 0 && (
                                <span className="text-xs font-black text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-0.5 rounded-full shrink-0 tabular-nums">
                                    剩餘 {inspectionRoute.length} 站
                                </span>
                            )}
                        </div>

                        {/* 下一個目標推薦卡片 + 實體大縮圖 */}
                        {activeTarget ? (
                            <div className="p-3 sm:p-3.5 bg-blue-50/75 border-2 border-blue-200 rounded-2xl space-y-2.5 shadow-sm">
                                {/* 上排：順序標籤 + 聚焦大按鈕 */}
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-extrabold text-blue-800">👉 推薦下一站</span>
                                        <span className="bg-blue-600 text-white text-xs px-2.5 py-0.5 rounded-full font-black tabular-nums shadow-xs">
                                            第 {activeTarget.step} / {inspectionRoute.length} 站
                                        </span>
                                    </div>
                                    <button
                                        onClick={() => focusMarker(activeTarget.marker.x, activeTarget.marker.y, activeTarget.marker.id)}
                                        className={`px-3 py-1.5 active:scale-95 text-white font-extrabold rounded-xl text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-md transition-all cursor-pointer shrink-0 ${
                                            focusedMarkerKey === activeTarget.marker.id && zoom > 1.8
                                                ? 'bg-slate-700 hover:bg-slate-800 shadow-slate-600/25'
                                                : 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/25'
                                        }`}
                                        title={focusedMarkerKey === activeTarget.marker.id && zoom > 1.8 ? '再次點擊恢復原本大小' : '地圖平移並聚焦此設備'}
                                    >
                                        <Crosshair className="w-3.5 h-3.5 shrink-0" />
                                        <span>{focusedMarkerKey === activeTarget.marker.id && zoom > 1.8 ? '恢復全圖' : '聚焦'}</span>
                                    </button>
                                </div>

                                {/* 下排：左縮圖 + 中設備名稱與編號 + 右站點切換 */}
                                <div className="flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0 flex-1">
                                        {activeTarget.eq.photoUrl ? (
                                            <div
                                                onClick={() => setPreviewPhotoUrl(activeTarget.eq.photoUrl!)}
                                                className="relative group cursor-pointer shrink-0"
                                                title="點擊放大查看設備實體照片"
                                            >
                                                <img
                                                    src={activeTarget.eq.photoUrl}
                                                    alt={activeTarget.eq.name}
                                                    className="w-14 h-14 object-cover rounded-xl border-2 border-white shadow-md group-hover:scale-105 transition-all"
                                                />
                                                <div className="absolute inset-0 bg-slate-900/35 rounded-xl opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                                    <Eye className="w-4 h-4 text-white" />
                                                </div>
                                            </div>
                                        ) : (
                                            <div
                                                className="w-14 h-14 rounded-xl bg-white border border-slate-200 flex flex-col items-center justify-center text-slate-400 shrink-0"
                                                title="此設備暫無現場照片"
                                            >
                                                <ImageIcon className="w-4 h-4 text-slate-400 mb-0.5" />
                                                <span className="text-[10px] text-slate-500 font-bold">無照片</span>
                                            </div>
                                        )}

                                        <div className="min-w-0 flex-1 space-y-1">
                                            <div className="font-black text-slate-900 text-base sm:text-lg leading-tight truncate">
                                                {activeTarget.eq.name}
                                            </div>
                                            <span className="inline-block text-xs font-mono font-extrabold text-white bg-slate-800 px-2 py-0.5 rounded-md shadow-xs">
                                                {activeTarget.eq.barcode}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 font-extrabold flex items-center gap-2 text-sm">
                                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                                <span>🎉 本圖所有待檢設備皆已巡檢完成！</span>
                            </div>
                        )}
                    </div>
                )
            )}

            {/* Floating Controls Toolbar (RWD Optimized) */}
            <div className="absolute bottom-6 sm:bottom-8 left-1/2 -translate-x-1/2 flex items-center gap-2 sm:gap-2 bg-white/90 backdrop-blur shadow-2xl rounded-full px-4 py-2 sm:px-4 sm:py-2 border border-slate-200 z-40 max-w-[98vw] overflow-x-auto no-scrollbar [&::-webkit-scrollbar]:hidden">
                <button
                    onClick={() => {
                        setIsNavActive(prev => !prev);
                        if (!isNavActive && userLocation) {
                            focusMarker(userLocation.x, userLocation.y);
                        } else if (!isNavActive && nextTarget) {
                            focusMarker(nextTarget.marker.x, nextTarget.marker.y);
                        }
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all active:scale-90 flex items-center gap-1.5 shrink-0 cursor-pointer ${
                        isNavActive
                            ? 'bg-blue-600 text-white shadow-md shadow-blue-500/30'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                    }`}
                    title="切換巡檢導引卡與路徑顯示"
                >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>導引</span>
                </button>
                <div className="w-px h-5 sm:h-4 bg-slate-300 mx-1 shrink-0"></div>
                <button
                    onClick={() => setZoom(z => Math.max(0.5, z - 0.25))}
                    className="p-2 sm:p-2 hover:bg-slate-100 rounded-full text-slate-600 transition-colors active:scale-90"
                    title={t('zoomOut')}
                >
                    <ZoomOut className="w-6 h-6 sm:w-5 sm:h-5" />
                </button>
                <div className="w-px h-5 sm:h-4 bg-slate-300 mx-1 shrink-0"></div>
                <span className="text-sm sm:text-xs font-bold text-slate-500 min-w-[3.5rem] sm:min-w-[3rem] text-center select-none shrink-0">
                    {Math.round(zoom * 100)}%
                </span>
                <div className="w-px h-5 sm:h-4 bg-slate-300 mx-1 shrink-0"></div>
                <button
                    onClick={() => setZoom(z => Math.min(4, z + 0.25))}
                    className="p-2 sm:p-2 hover:bg-slate-100 rounded-full text-slate-600 transition-colors active:scale-90"
                    title={t('zoomIn')}
                >
                    <ZoomIn className="w-6 h-6 sm:w-5 sm:h-5" />
                </button>
                <div className="w-px h-5 sm:h-4 bg-slate-300 mx-1 shrink-0"></div>
                <button
                    onClick={() => setRotation(r => (r + 90) % 360)}
                    className="p-2 sm:p-2 hover:bg-slate-100 rounded-full text-slate-600 transition-colors active:scale-90"
                    title={t('rotate')}
                >
                    <RotateCw className="w-6 h-6 sm:w-5 sm:h-5" />
                </button>
                <div className="w-px h-5 sm:h-4 bg-slate-300 mx-1 shrink-0"></div>
                <button
                    onClick={handleResetView}
                    className="px-4 py-2 sm:px-3 sm:py-1.5 bg-slate-100 hover:bg-slate-200 rounded-full text-sm sm:text-xs font-bold text-slate-600 transition-colors shrink-0"
                >
                    {t('resetView')}
                </button>
            </div>

            {/* Barcode Input Modal */}
            <BarcodeInputModal
                isOpen={isScanningBarcode}
                expectedBarcode={selectedMarker?.equipmentId || ''}
                onScan={handleBarcodeValidated}
                onCancel={() => {
                    setIsScanningBarcode(false);
                    setSelectedMarker(null);
                }}
            />

            {/* Check Items Modal */}
            {currentEquipment && (
                <div className="fixed inset-0 bg-slate-900/90 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
                    <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl flex flex-col max-h-[90vh]">
                        {/* Modal Header */}
                        <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50 rounded-t-2xl">
                            <div>
                                <h3 className="font-bold text-lg text-slate-800">檢查: {currentEquipment.name}</h3>
                                <p className="text-xs text-slate-500">{currentEquipment.barcode}</p>
                            </div>
                            <button
                                onClick={() => {
                                    setCurrentEquipment(null);
                                    setSelectedMarker(null);
                                }}
                                className="text-slate-400 hover:text-slate-600"
                            >
                                <X className="w-6 h-6" />
                            </button>
                        </div>

                        {/* Modal Content */}
                        <div className="p-6 overflow-y-auto space-y-6">
                            {/* Check Items */}
                            <div className="flex items-center justify-between">
                                <label className="text-sm font-bold text-slate-700 flex items-center">
                                    <ClipboardCheck className="w-4 h-4 mr-1.5" /> {t('checkItemsList')}
                                </label>
                            </div>
                            {currentEquipment.checkItems.map(item => (
                                <div key={item.id} className="space-y-2">
                                    <label className="block text-sm font-bold text-slate-700">{item.name}</label>
                                    {item.inputType === 'boolean' ? (
                                        <div className="flex gap-3">
                                            <button
                                                onClick={() => handleCheckItemChange(item.id, true)}
                                                className={`flex-1 py-3 rounded-xl font-bold transition-all ${checkResults[item.id] === true
                                                    ? 'bg-green-600 text-white shadow-lg'
                                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                                    }`}
                                            >
                                                <CheckCircle className="w-5 h-5 inline mr-2" />
                                                正常
                                            </button>
                                            <button
                                                onClick={() => handleCheckItemChange(item.id, false)}
                                                className={`flex-1 py-3 rounded-xl font-bold transition-all ${checkResults[item.id] === false
                                                    ? 'bg-red-600 text-white shadow-lg'
                                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                                    }`}
                                            >
                                                <AlertTriangle className="w-5 h-5 inline mr-2" />
                                                異常
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="flex gap-2 items-center">
                                            <input
                                                type="number"
                                                step="0.01"
                                                value={checkResults[item.id] || ''}
                                                onChange={(e) => handleCheckItemChange(item.id, parseFloat(e.target.value))}
                                                className="flex-1 px-4 py-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-500 text-slate-900"
                                                placeholder="輸入數值"
                                            />
                                            {item.unit && <span className="text-slate-600 font-medium">{item.unit}</span>}
                                        </div>
                                    )}
                                    {item.inputType === 'number' && item.thresholdMode && (
                                        <p className="text-xs text-slate-500">
                                            <span className="font-bold">{t('specRange')}</span>: {item.thresholdMode === 'range' ? `${item.val1} ~ ${item.val2}` : `${item.thresholdMode} ${item.val1}`}
                                        </p>
                                    )}
                                </div>
                            ))}

                            {/* Tag Management & Equipment Photo Row */}
                            <div className="flex items-start justify-between gap-4">
                                <div className="flex-1 space-y-3">
                                <div className="flex items-center justify-between">
                                    <label className="text-sm font-bold text-slate-700 flex items-center">
                                        <Tag className="w-4 h-4 mr-2" /> 設備標籤
                                    </label>
                                    <button
                                        onClick={() => setShowTagInput(!showTagInput)}
                                        className={`p-1 rounded-lg transition-all ${showTagInput ? 'bg-blue-100 text-blue-600' : 'bg-slate-100 text-slate-400 hover:text-blue-500 hover:bg-blue-50'}`}
                                        title="新增標籤"
                                    >
                                        <Plus className={`w-4 h-4 transition-transform duration-300 ${showTagInput ? 'rotate-45' : ''}`} />
                                    </button>
                                </div>
                                <div className="flex flex-wrap gap-2 mb-2 min-h-[32px]">
                                    {inspectingTags.map((tag, idx) => (
                                        <span
                                            key={idx}
                                            className="inline-flex items-center px-2 py-1 rounded-lg bg-blue-50 text-blue-700 text-xs font-bold border border-blue-100 group/tag transition-all hover:bg-blue-100"
                                        >
                                            #{tag}
                                            <button
                                                onClick={() => setInspectingTags(prev => prev.filter((_, i) => i !== idx))}
                                                className="ml-1.5 p-0.5 rounded-full hover:bg-blue-200 text-blue-400 hover:text-blue-600 transition-colors"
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
                                                    const val = tagInput.trim();
                                                    if (val) {
                                                        const newTags = val.split(/[,，;\s]+/).map(t => t.trim()).filter(t => t !== '' && !inspectingTags.includes(t));
                                                        if (newTags.length > 0) {
                                                            setInspectingTags(prev => [...prev, ...newTags]);
                                                        }
                                                        setTagInput('');
                                                    }
                                                }
                                                if (e.key === 'Escape') {
                                                    setShowTagInput(false);
                                                }
                                            }}
                                            onBlur={() => {
                                                if (tagInput.trim()) {
                                                    const val = tagInput.trim();
                                                    const newTags = val.split(/[,，;\s]+/).map(t => t.trim()).filter(t => t !== '' && !inspectingTags.includes(t));
                                                    if (newTags.length > 0) {
                                                        setInspectingTags(prev => [...prev, ...newTags]);
                                                    }
                                                    setTagInput('');
                                                }
                                            }}
                                            placeholder={t('addTagPlaceholder')}
                                            className="w-full text-sm p-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1">
                                            <span className="text-[10px] font-bold text-slate-300 mr-1">{t('enterToSubmit')}</span>
                                        </div>
                                    </div>
                                )}
                                </div>

                                {/* 設備照片縮圖（點選可放大） */}
                                {currentEquipment?.photoUrl && (
                                    <div className="shrink-0 flex flex-col items-center">
                                        <div
                                            onClick={() => setPreviewPhotoUrl(currentEquipment.photoUrl!)}
                                            className="relative group cursor-pointer w-20 h-20 rounded-xl overflow-hidden border-2 border-slate-200 hover:border-purple-500 shadow-sm transition-all bg-slate-100"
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

                            {/* Notes & Abnormal Photo - Side-by-Side Red Box if Abnormal */}
                            {determineStatus() === InspectionStatus.Abnormal ? (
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
                                        {/* Left: Abnormal Notes */}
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

                                        {/* Right: Abnormal Photo */}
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
                                    <label className="block text-sm font-bold text-slate-700">{t('notes')}</label>
                                    <textarea
                                        value={notes}
                                        onChange={(e) => setNotes(e.target.value)}
                                        rows={3}
                                        className="w-full px-4 py-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-500 resize-none text-slate-900"
                                        placeholder="填寫檢查備註..."
                                    />
                                </div>
                            )}
                        </div>

                        {/* Modal Footer */}
                        <div className="p-4 border-t border-slate-100 bg-slate-50 rounded-b-2xl space-y-2.5">
                            {/* Sticky Bottom Reminder Banner when Abnormal & Incomplete */}
                            {determineStatus() === InspectionStatus.Abnormal &&
                                (!notes.trim() || !abnormalPhotoUrl) && (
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

                            <button
                                onClick={handleSubmit}
                                disabled={
                                    isSubmitting ||
                                    isUploadingAbnormalPhoto ||
                                    (determineStatus() === InspectionStatus.Abnormal && (!notes.trim() || !abnormalPhotoUrl)) ||
                                    currentEquipment.checkItems.some(item =>
                                        item.inputType === 'number' &&
                                        (checkResults[item.id] === undefined || checkResults[item.id] === '')
                                    )
                                }
                                className="w-full py-3 bg-slate-700 text-white font-bold rounded-xl hover:bg-slate-800 active:scale-[0.98] transition-all shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                            >
                                {isSubmitting ? (
                                    <>
                                        <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                        提交中...
                                    </>
                                ) : (
                                    <>
                                        <Save className="w-5 h-5" />
                                        完成檢查
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}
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
