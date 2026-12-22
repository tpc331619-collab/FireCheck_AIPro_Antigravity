import React, { useState, useRef, useEffect, useMemo } from 'react';
import { X, Upload, Plus, Trash2, Save, MapPin, ZoomIn, ZoomOut, Move, RotateCw, Grid, MousePointer2, Download, Check, ArrowLeft, RefreshCcw, ChevronRight, AlertTriangle } from 'lucide-react';
import { StorageService } from '../services/storageService';
import { UserProfile, EquipmentMap, EquipmentMarker, EquipmentDefinition, InspectionReport, InspectionStatus, LightSettings, SystemSettings } from '../types';
import StorageManagerModal from './StorageManagerModal';
import CustomAlertModal from './CustomAlertModal';
import { calculateNextInspectionDate } from '../utils/dateUtils';
import { getFrequencyStatus } from '../utils/inspectionUtils';
import { useLanguage } from '../contexts/LanguageContext';
import { useLightSettings, useAbnormalRecords, useEquipment } from '../hooks/useSystemData';
import {
    getLedStyle,
    computeSmartLabelPlacements,
    getLabelWrapperProps,
} from '../utils/markerStyle';

interface EquipmentMapEditorProps {
    user: UserProfile;
    isOpen: boolean;
    onClose: () => void;
    existingMap?: EquipmentMap | null;
    initialMapId?: string;
    systemSettings?: SystemSettings;
    isAdmin?: boolean; // Added prop
}

const EquipmentMapEditor: React.FC<EquipmentMapEditorProps> = ({ user, isOpen, onClose, existingMap, initialMapId, systemSettings: propSystemSettings, isAdmin }) => {
    const { t } = useLanguage();
    const [maps, setMaps] = useState<EquipmentMap[]>([]);
    const [currentMap, setCurrentMap] = useState<EquipmentMap | null>(null);

    // Editor State
    const [image, setImage] = useState<HTMLImageElement | null>(null);
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [markers, setMarkers] = useState<EquipmentMarker[]>([]);
    const [viewMode, setViewMode] = useState<'LIST' | 'EDIT'>('LIST');
    const [isSaving, setIsSaving] = useState(false);
    const { data: allEquipment = [] } = useEquipment(user, undefined, { enabled: isOpen && !!user.uid });
    const [toolMode, setToolMode] = useState<'SELECT' | 'ADD_MARKER'>('SELECT');
    const [isCorsAllowed, setIsCorsAllowed] = useState(true);

    // Map Name
    const [mapName, setMapName] = useState('');
    const [isStorageManagerOpen, setIsStorageManagerOpen] = useState(false);
    const [modalMode, setModalMode] = useState<'MANAGE' | 'SELECT'>('MANAGE');

    // Transform & Pan State (100% = 適配全圖，與「地圖檢視」完全一致)
    const [zoom, setZoom] = useState(1);
    const [rotation, setRotation] = useState(0);
    const [position, setPosition] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [isPanningMap, setIsPanningMap] = useState(false);
    const [showGrid, setShowGrid] = useState(false);
    // 編號顯示：編輯模式預設長開（方便核對點位），可切換 自動 / 純燈號
    const [markerLabelMode, setMarkerLabelMode] = useState<'auto' | 'on' | 'off'>('on');
    const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

    // Marker Settings
    const [markerSize, setMarkerSize] = useState<'small' | 'medium' | 'large' | number>('medium');
    const [markerColor, setMarkerColor] = useState('red');

    // Drag & Selection State
    const [draggingMarkerId, setDraggingMarkerId] = useState<string | null>(null);

    // Add Marker Confirmation State
    const [pendingMarker, setPendingMarker] = useState<{ x: number, y: number } | null>(null);
    const [pendingEquipmentId, setPendingEquipmentId] = useState('');
    const pendingInputRef = useRef<HTMLInputElement | null>(null);
    const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
    const [duplicateMarkerAlert, setDuplicateMarkerAlert] = useState<{
        isOpen: boolean;
        title: string;
        message: string;
        focusPendingInput?: boolean;
    }>({
        isOpen: false,
        title: '',
        message: '',
        focusPendingInput: false,
    });

    // Legend Modal State
    const [isLegendModalOpen, setIsLegendModalOpen] = useState(false);

    // 點擊燈號後放大檢視設備照片 Lightbox 狀態
    const [previewPhoto, setPreviewPhoto] = useState<{
        url: string;
        code: string;
        name?: string;
        location?: string;
    } | null>(null);

    const { data: lightSettings } = useLightSettings(user);
    const { data: abnormalRecords = [] } = useAbnormalRecords(user);

    const editorViewportRef = useRef<HTMLDivElement>(null);
    const imageContainerRef = useRef<HTMLDivElement>(null);
    const zoomRef = useRef(zoom);
    const positionRef = useRef(position);
    const rotationRef = useRef(rotation);
    zoomRef.current = zoom;
    positionRef.current = position;
    rotationRef.current = rotation;

    // 監測編輯畫布視窗尺寸，計算與「地圖檢視」100% 一致的基準適配寬高
    useEffect(() => {
        if (!isOpen || viewMode !== 'EDIT') return;
        const el = editorViewportRef.current;
        if (!el) return;
        const updateSize = () => {
            setViewportSize({ w: el.clientWidth, h: el.clientHeight });
        };
        updateSize();
        const ro = new ResizeObserver(updateSize);
        ro.observe(el);
        return () => ro.disconnect();
    }, [isOpen, viewMode, currentMap?.id, image]);

    const baseMapSize = useMemo(() => {
        if (!image || !image.naturalWidth || !image.naturalHeight || viewportSize.w <= 0 || viewportSize.h <= 0) {
            return null;
        }
        const maxW = viewportSize.w * 0.94;
        const maxH = viewportSize.h * 0.88;
        const fit = Math.min(maxW / image.naturalWidth, maxH / image.naturalHeight);
        return {
            w: Math.max(120, Math.round(image.naturalWidth * fit)),
            h: Math.max(120, Math.round(image.naturalHeight * fit)),
        };
    }, [image, viewportSize]);

    const clampEditorPan = (rawX: number, rawY: number, targetZoom = zoomRef.current, rotDeg = rotationRef.current) => {
        const bw = baseMapSize?.w || 600;
        const bh = baseMapSize?.h || 450;
        const vw = viewportSize.w || 800;
        const vh = viewportSize.h || 600;
        const isRot90 = Math.abs(rotDeg % 180) === 90;
        const effW = (isRot90 ? bh : bw) * targetZoom;
        const effH = (isRot90 ? bw : bh) * targetZoom;
        // 在任何縮放比例皆允許拖曳平移圖面，同時保留防脫離邊界保護
        const maxX = Math.max(vw * 0.42, (effW - vw) / 2 + Math.min(vw * 0.4, 280));
        const maxY = Math.max(vh * 0.42, (effH - vh) / 2 + Math.min(vh * 0.4, 240));
        return {
            x: Math.min(maxX, Math.max(-maxX, rawX)),
            y: Math.min(maxY, Math.max(-maxY, rawY)),
        };
    };

    // 將螢幕座標 (clientX, clientY) 精準反轉旋轉與縮放，換算為底圖 0~100% 座標（不受經過其他標記點干擾）
    const getMapPercentFromClient = (
        clientX: number,
        clientY: number,
        clampToBounds = true
    ): { x: number; y: number; inside: boolean } | null => {
        const container = imageContainerRef.current;
        if (!container) return null;
        const boxW = container.offsetWidth;
        const boxH = container.offsetHeight;
        if (boxW <= 0 || boxH <= 0) return null;

        const rect = container.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = clientX - cx;
        const dy = clientY - cy;
        const rad = (-rotationRef.current * Math.PI) / 180;
        const localX = dx * Math.cos(rad) - dy * Math.sin(rad);
        const localY = dx * Math.sin(rad) + dy * Math.cos(rad);

        const rawX = ((localX + boxW / 2) / boxW) * 100;
        const rawY = ((localY + boxH / 2) / boxH) * 100;
        const inside = rawX >= 0 && rawX <= 100 && rawY >= 0 && rawY <= 100;
        return {
            x: clampToBounds ? Math.max(0, Math.min(100, rawX)) : rawX,
            y: clampToBounds ? Math.max(0, Math.min(100, rawY)) : rawY,
            inside,
        };
    };

    // Auto-scroll to selected marker in sidebar
    useEffect(() => {
        if (selectedMarkerId) {
            const el = document.getElementById(`marker-item-${selectedMarkerId}`);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        }
    }, [selectedMarkerId]);


    // Internal System Settings State
    const [systemSettings, setSystemSettings] = useState<SystemSettings>(propSystemSettings || { allowGuestView: false });

    useEffect(() => {
        if (!propSystemSettings && user?.uid) {
            StorageService.getSystemSettings().then(settings => {
                if (settings) setSystemSettings(settings);
            });
        }
    }, [propSystemSettings, user?.uid]);

    useEffect(() => {
        if (!isOpen) return;
        loadMaps().then((data) => {
            if (initialMapId && data) {
                const target = data.find(m => m.id === initialMapId);
                if (target) {
                    setTimeout(() => editMap(target), 100);
                }
            }
        });
    }, [isOpen, user.uid, user.currentOrganizationId]);

    const loadMaps = async (options?: { keepView?: boolean }) => {
        // First sync any files from storage that might be missing in Firestore (e.g. from data reset)
        // await StorageService.syncMapsFromStorage(user.uid, user.currentOrganizationId); // Removed as per user request to avoid auto-creating maps from raw images
        const data = await StorageService.getEquipmentMaps(user.uid, user.currentOrganizationId);
        setMaps(data);
        if (!options?.keepView) setViewMode('LIST');
        return data; // Return data for chaining
    };




    // Robust Image Loader Logic
    const loadMapImage = (url: string): Promise<HTMLImageElement> => {
        return new Promise((resolve, reject) => {
            // Attempt 1: With CORS
            const img = new Image();
            img.crossOrigin = "anonymous";
            img.onload = () => {
                setIsCorsAllowed(true);
                resolve(img);
            };
            img.onerror = () => {
                // Attempt 2: Without CORS (Fallback)
                console.warn("CORS load failed, retrying without CORS...");
                const img2 = new Image();
                img2.onload = () => {
                    setIsCorsAllowed(false);
                    // Silent fallback - user can still edit, but export will be disabled
                    resolve(img2);
                };
                img2.onerror = (err) => reject(new Error(t('imageLoadFailed') || "Image load failed"));
                img2.src = url;
            };
            img.src = url;
        });
    };

    const handleSelectFile = async (file: any) => {
        // DON'T close modal yet. Wait for load.

        // Check if map already exists
        const existingMap = maps.find(m => m.imageUrl === file.url);
        if (existingMap) {
            setIsStorageManagerOpen(false);
            editMap(existingMap);
            return;
        }

        try {
            // Extract name logic similar to sync
            const match = file.name.match(/^\d+_(.+)$/);
            const displayName = match ? match[1].split('.')[0] : file.name.split('.')[0];


            const newMap: Omit<EquipmentMap, 'id'> = {
                userId: user.uid,
                organizationId: user.currentOrganizationId,
                name: displayName,
                imageUrl: file.url,
                markers: [],
                updatedAt: Date.now(),
                size: file.size,
                markerSize: 'medium',
                markerColor: 'red'
            };

            const previewMap = { ...newMap, id: '' } as EquipmentMap;

            // Load Image with Helper
            const img = await loadMapImage(file.url);

            setImage(img);
            setCurrentMap(previewMap);
            setMarkers([]);
            setMapName(displayName);
            setRotation(0);
            setZoom(1);
            setPosition({ x: 0, y: 0 });
            setSelectedFile(null);
            setViewMode('EDIT');

            // Success -> Close Modal
            setIsStorageManagerOpen(false);

        } catch (error: any) {
            console.error("Failed to load map from selection", error);
            alert((t('loadMapFailed') || "Load map failed: ") + (error.message || "Unknown error"));

            // Don't close modal so user can try another file
        }
    };

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            // File Size Limit (10MB)
            if (file.size > 10 * 1024 * 1024) {
                alert(t('fileSizeExceeded') || 'File size exceeds 10MB.');

                return;
            }

            // Start Loading UI
            setIsSaving(true);

            try {
                // 1. Upload immediately to Storage (Cloud)
                const storageUrl = await StorageService.uploadMapImage(file, user.uid, user.currentOrganizationId);

                // 2. Use Local Blob for Display (Avoids CORS/Loading issues)
                const blobUrl = URL.createObjectURL(file);
                const img = new Image();
                img.crossOrigin = "anonymous";
                img.onload = () => {
                    setImage(img);

                    // 3. Set Current Map with the REAL Storage URL
                    // This creates a "Draft" in memory (id='') that is NOT yet in the database
                    setCurrentMap({
                        id: '',
                        name: file.name.split('.')[0],
                        imageUrl: storageUrl,
                        markers: [],
                        updatedAt: Date.now()
                    });

                    setMarkers([]);
                    setMapName(file.name.split('.')[0]);
                    setSelectedFile(null);

                    // Default 100% fit-to-screen
                    setZoom(1);
                    setPosition({ x: 0, y: 0 });

                    setRotation(0);
                    setMarkerSize('medium');
                    setMarkerColor('red');
                    setViewMode('EDIT');
                    setIsSaving(false);
                };
                img.onerror = () => {
                    alert(t('imageLoadFailed') || 'Image load failed.');
                    setIsSaving(false);
                };
                img.src = blobUrl; // Load local blob

            } catch (error) {
                console.error("Upload failed", error);
                alert((t('uploadFailed') || 'Upload failed: ') + (error instanceof Error ? error.message : 'Unknown Error'));

                setIsSaving(false);
            }
        }
    };

    // --- 畫布滑鼠滾輪縮放（以游標為中心）、按住空白處拖曳平移地圖、雙指捏合縮放 ---
    const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
    const panSessionRef = useRef<{
        startX: number;
        startY: number;
        origPosX: number;
        origPosY: number;
        moved: boolean;
    } | null>(null);
    const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
    const wheelRafRef = useRef<number | null>(null);
    const wheelAccumRef = useRef<{ delta: number; clientX: number; clientY: number }>({
        delta: 0,
        clientX: 0,
        clientY: 0,
    });
    const panRafRef = useRef<number | null>(null);
    const pendingPanRef = useRef<{ x: number; y: number } | null>(null);
    const pendingPinchZoomRef = useRef<number | null>(null);

    useEffect(() => {
        if (!isOpen || viewMode !== 'EDIT') return;
        const el = editorViewportRef.current;
        if (!el) return;

        const onWheel = (e: WheelEvent) => {
            if ((e.target as HTMLElement)?.closest('[data-editor-toolbar]')) return;
            e.preventDefault();
            wheelAccumRef.current.delta += e.deltaY < 0 ? 0.16 : -0.16;
            wheelAccumRef.current.clientX = e.clientX;
            wheelAccumRef.current.clientY = e.clientY;

            if (wheelRafRef.current === null) {
                wheelRafRef.current = requestAnimationFrame(() => {
                    wheelRafRef.current = null;
                    const { delta, clientX, clientY } = wheelAccumRef.current;
                    wheelAccumRef.current.delta = 0;
                    if (delta === 0) return;

                    const prevZoom = zoomRef.current;
                    const nextZoom = Math.min(4, Math.max(0.5, Number((prevZoom + delta).toFixed(2))));
                    if (nextZoom === prevZoom) return;

                    const rect = el.getBoundingClientRect();
                    const cursorOffsetX = clientX - (rect.left + rect.width / 2);
                    const cursorOffsetY = clientY - (rect.top + rect.height / 2);
                    const ratio = nextZoom / prevZoom;
                    const curPos = positionRef.current;
                    const nextPos = clampEditorPan(
                        cursorOffsetX - (cursorOffsetX - curPos.x) * ratio,
                        cursorOffsetY - (cursorOffsetY - curPos.y) * ratio,
                        nextZoom,
                        rotationRef.current
                    );

                    setZoom(nextZoom);
                    setPosition(nextPos);
                });
            }
        };

        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [isOpen, viewMode, currentMap?.id, image, baseMapSize?.w, baseMapSize?.h, viewportSize.w, viewportSize.h]);

    const scheduleViewportFrame = () => {
        if (panRafRef.current !== null) return;
        panRafRef.current = requestAnimationFrame(() => {
            panRafRef.current = null;
            if (pendingPinchZoomRef.current !== null) {
                const nz = pendingPinchZoomRef.current;
                pendingPinchZoomRef.current = null;
                setZoom(nz);
            }
            if (pendingPanRef.current !== null) {
                const np = pendingPanRef.current;
                pendingPanRef.current = null;
                setPosition(np);
            }
        });
    };

    const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        const target = e.target as HTMLElement;
        if (target.closest('[data-editor-toolbar]') || target.closest('[data-marker-item]')) return;

        activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try {
            e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
            // ignore
        }

        if (activePointersRef.current.size === 2) {
            const pts = Array.from(activePointersRef.current.values()) as { x: number; y: number }[];
            const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
            pinchStartRef.current = { dist: Math.max(dist, 10), zoom: zoomRef.current };
            panSessionRef.current = null;
            setIsPanningMap(false);
            return;
        }

        if (activePointersRef.current.size === 1) {
            panSessionRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                origPosX: positionRef.current.x,
                origPosY: positionRef.current.y,
                moved: false,
            };
        }
    };

    const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (activePointersRef.current.has(e.pointerId)) {
            activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }

        if (draggingMarkerId) return;

        if (activePointersRef.current.size === 2 && pinchStartRef.current) {
            const pts = Array.from(activePointersRef.current.values()) as { x: number; y: number }[];
            const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
            const nextZ = Math.min(4, Math.max(0.5, Number((pinchStartRef.current.zoom * (dist / pinchStartRef.current.dist)).toFixed(2))));
            pendingPinchZoomRef.current = nextZ;
            scheduleViewportFrame();
            return;
        }

        const session = panSessionRef.current;
        if (!session || activePointersRef.current.size !== 1) return;

        const dx = e.clientX - session.startX;
        const dy = e.clientY - session.startY;
        if (!session.moved && Math.hypot(dx, dy) >= 5) {
            session.moved = true;
            setIsPanningMap(true);
        }
        if (session.moved) {
            pendingPanRef.current = clampEditorPan(session.origPosX + dx, session.origPosY + dy);
            scheduleViewportFrame();
        }
    };

    const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
        activePointersRef.current.delete(e.pointerId);
        try {
            e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
            // ignore
        }

        if (activePointersRef.current.size < 2) {
            pinchStartRef.current = null;
        }

        const session = panSessionRef.current;
        panSessionRef.current = null;
        setIsPanningMap(false);

        // 若未發生拖曳平移 (< 5px)，視為單純點擊底圖
        if (session && !session.moved && activePointersRef.current.size === 0 && !draggingMarkerId) {
            const coords = getMapPercentFromClient(e.clientX, e.clientY);
            if (!coords || !coords.inside) {
                setSelectedMarkerId(null);
                return;
            }

            if (toolMode === 'ADD_MARKER') {
                setSelectedMarkerId(null);
                setPendingMarker({ x: coords.x, y: coords.y });
                setPendingEquipmentId('');
            } else {
                // SELECT 模式下，若點擊在燈號圓點鄰近熱區（觸控 26px / 滑鼠 14px）自動吸附選取最近的點位
                const container = imageContainerRef.current;
                const snapRadiusPx = e.pointerType === 'touch' ? 26 : 14;
                let nearestId: string | null = null;
                if (container && markers.length > 0) {
                    const rect = container.getBoundingClientRect();
                    const cx = rect.left + rect.width / 2;
                    const cy = rect.top + rect.height / 2;
                    const rad = (rotationRef.current * Math.PI) / 180;
                    const boxW = container.offsetWidth;
                    const boxH = container.offsetHeight;
                    let bestDist = snapRadiusPx;
                    for (const mk of markers) {
                        const lx = (mk.x / 100 - 0.5) * boxW;
                        const ly = (mk.y / 100 - 0.5) * boxH;
                        const sx = cx + lx * Math.cos(rad) - ly * Math.sin(rad);
                        const sy = cy + lx * Math.sin(rad) + ly * Math.cos(rad);
                        const d = Math.hypot(e.clientX - sx, e.clientY - sy);
                        if (d <= bestDist) {
                            bestDist = d;
                            nearestId = mk.id;
                        }
                    }
                }
                setSelectedMarkerId(nearestId);
            }
        }
    };

    // 檢查設備編號是否在本張地圖或任何其他地圖中重複出現（跨全場所有地圖唯一性防呆）
    const findMapMarkerConflict = (
        rawCode: string,
        excludeMarkerId?: string,
        allMapsList: EquipmentMap[] = maps
    ): { code: string; mapName: string; isSameMap: boolean; markerIndex?: number } | null => {
        const clean = (rawCode || '').trim().toUpperCase();
        if (!clean) return null;

        // 1. 檢查目前正在編輯的這張地圖
        for (let i = 0; i < markers.length; i++) {
            const mk = markers[i];
            if (excludeMarkerId && mk.id === excludeMarkerId) continue;
            if ((mk.equipmentId || '').trim().toUpperCase() === clean) {
                return {
                    code: clean,
                    mapName: mapName || currentMap?.name || '目前這張地圖',
                    isSameMap: true,
                    markerIndex: i + 1,
                };
            }
        }

        // 2. 檢查所有其他地圖
        for (const otherMap of allMapsList) {
            if (currentMap?.id && otherMap.id === currentMap.id) continue;
            const hit = (otherMap.markers || []).find(
                (mk) => (mk.equipmentId || '').trim().toUpperCase() === clean
            );
            if (hit) {
                return {
                    code: clean,
                    mapName: otherMap.name || '其他地圖',
                    isSameMap: false,
                };
            }
        }

        return null;
    };

    const pendingMarkerConflict = findMapMarkerConflict(pendingEquipmentId);

    const confirmAddMarker = () => {
        if (!pendingMarker) return;

        const cleanCode = pendingEquipmentId.trim().toUpperCase();
        const conflict = findMapMarkerConflict(cleanCode);
        if (conflict) {
            setDuplicateMarkerAlert({
                isOpen: true,
                title: '燈號編號重複，無法新增',
                message: conflict.isSameMap
                    ? `設備編號「${conflict.code}」已經存在於目前這張地圖（第 ${conflict.markerIndex} 號點位）！\n\n同一編號不可重複標記，請改用其他設備編號。`
                    : `設備編號「${conflict.code}」已經標記在另一張地圖「${conflict.mapName}」中！\n\n每具設備只能出現在單一地圖位置，不可跨地圖重複標記。`,
                focusPendingInput: true,
            });
            return;
        }

        const newMarker: EquipmentMarker = {
            id: Date.now().toString(),
            equipmentId: cleanCode,
            x: pendingMarker.x,
            y: pendingMarker.y
        };

        setMarkers([...markers, newMarker]);
        setSelectedMarkerId(newMarker.id);
        setPendingMarker(null);
        setPendingEquipmentId('');
    };

    const cancelAddMarker = () => {
        setPendingMarker(null);
        setPendingEquipmentId('');
    };

    const handleMarkerClick = (e: React.MouseEvent, markerId: string) => {
        e.stopPropagation();
        setSelectedMarkerId(markerId);
    };

    const handleMarkerPointerDown = (e: React.PointerEvent, markerId: string) => {
        e.stopPropagation();
        setSelectedMarkerId(markerId);
        setDraggingMarkerId(markerId);
    };

    // O(1) 設備索引與異常狀態快取，避免拖曳/縮放時對數百筆報表重複 filter + sort
    const equipmentByBarcode = useMemo(() => {
        const map = new Map<string, EquipmentDefinition>();
        allEquipment.forEach(e => {
            if (e.barcode) {
                map.set(e.barcode, e);
                map.set(e.barcode.trim().toUpperCase(), e);
            }
        });
        return map;
    }, [allEquipment]);

    const getLinkedEquipment = (marker: EquipmentMarker): EquipmentDefinition | undefined => {
        if (!marker.equipmentId) return undefined;
        return equipmentByBarcode.get(marker.equipmentId) || equipmentByBarcode.get(marker.equipmentId.trim().toUpperCase());
    };

    const abnormalEquipmentIds = useMemo(() => {
        const abnormal = new Set<string>();
        abnormalRecords.forEach(r => {
            if (r.status === 'pending' && !r.fixedDate && r.equipmentId) {
                abnormal.add(r.equipmentId);
            }
        });
        return abnormal;
    }, [abnormalRecords]);

    // Helper: Check if marker is abnormal (O(1))
    const isMarkerAbnormal = (marker: EquipmentMarker) => {
        if (!marker.equipmentId) return false;
        const equip = equipmentByBarcode.get(marker.equipmentId);
        const targetId = equip ? equip.id : marker.equipmentId;
        return abnormalEquipmentIds.has(targetId);
    };

    // Helper: Determine dynamic marker color based on equipment status
    const getMarkerColor = (marker: EquipmentMarker) => {
        if (!marker.equipmentId) return 'bg-slate-400';

        // 1. Abnormal Check (Higher Priority)
        if (isMarkerAbnormal(marker)) return 'bg-orange-500';

        // 2. Frequency/Status Check (Same as ChecklistInspection)
        const equip = equipmentByBarcode.get(marker.equipmentId);
        if (!equip) return 'bg-slate-400'; // Unknown or not linked to valid equipment

        const status = getFrequencyStatus(equip, lightSettings);

        switch (status) {
            case 'PENDING': return 'bg-red-500';     // 需檢查
            case 'CAN_INSPECT': return 'bg-yellow-400'; // 可以檢查
            case 'UNNECESSARY': return 'bg-emerald-500'; // 不需檢查
            case 'COMPLETED': return 'bg-emerald-500'; // 已完成
            default: return 'bg-slate-400';
        }
    };

    const getMarkerStyle = (marker: EquipmentMarker): React.CSSProperties => {
        if (!marker.equipmentId) return {};

        if (isMarkerAbnormal(marker)) {
            if (lightSettings?.abnormal?.color) {
                return { backgroundColor: lightSettings.abnormal.color };
            }
            return { backgroundColor: '#f97316' }; // Default Orange
        }

        const equip = equipmentByBarcode.get(marker.equipmentId);
        if (!equip) return {};

        const status = getFrequencyStatus(equip, lightSettings);
        if (status === 'PENDING' && lightSettings?.red?.color) return { backgroundColor: lightSettings.red.color };
        if (status === 'CAN_INSPECT' && lightSettings?.yellow?.color) return { backgroundColor: lightSettings.yellow.color };
        if (status === 'UNNECESSARY' && lightSettings?.green?.color) return { backgroundColor: lightSettings.green.color };
        if (status === 'COMPLETED' && lightSettings?.completed?.color) return { backgroundColor: lightSettings.completed.color };

        return {};
    };

    const dragRafRef = useRef<number | null>(null);
    const pendingDragCoordRef = useRef<{ id: string; x: number; y: number } | null>(null);

    useEffect(() => {
        return () => {
            if (dragRafRef.current !== null) cancelAnimationFrame(dragRafRef.current);
            if (wheelRafRef.current !== null) cancelAnimationFrame(wheelRafRef.current);
            if (panRafRef.current !== null) cancelAnimationFrame(panRafRef.current);
        };
    }, []);

    // 全域追蹤標記點拖曳，滑過其他鄰近標記點或快速移動皆不跳位、不中斷
    useEffect(() => {
        if (!draggingMarkerId) return;

        const onWindowPointerMove = (ev: PointerEvent) => {
            const coords = getMapPercentFromClient(ev.clientX, ev.clientY);
            if (!coords) return;
            pendingDragCoordRef.current = {
                id: draggingMarkerId,
                x: coords.x,
                y: coords.y,
            };
            if (dragRafRef.current === null) {
                dragRafRef.current = requestAnimationFrame(() => {
                    dragRafRef.current = null;
                    const next = pendingDragCoordRef.current;
                    pendingDragCoordRef.current = null;
                    if (!next) return;
                    setMarkers(prev =>
                        prev.map(m => (m.id === next.id ? { ...m, x: next.x, y: next.y } : m))
                    );
                });
            }
        };

        const onWindowPointerUp = () => {
            setDraggingMarkerId(null);
        };

        window.addEventListener('pointermove', onWindowPointerMove);
        window.addEventListener('pointerup', onWindowPointerUp);
        window.addEventListener('pointercancel', onWindowPointerUp);
        return () => {
            window.removeEventListener('pointermove', onWindowPointerMove);
            window.removeEventListener('pointerup', onWindowPointerUp);
            window.removeEventListener('pointercancel', onWindowPointerUp);
        };
    }, [draggingMarkerId]);

    const updateMarker = (id: string, updates: Partial<EquipmentMarker>) => {
        setMarkers(markers.map(m => m.id === id ? { ...m, ...updates } : m));
    };

    const updateMarkerId = (id: string, equipmentId: string) => {
        setMarkers(markers.map(m => m.id === id ? { ...m, equipmentId } : m));
    };

    const deleteMarker = (e: React.MouseEvent | null, markerId: string) => {
        if (e && e.stopPropagation) {
            e.stopPropagation();
        }
        setMarkers(prev => prev.filter(m => m.id !== markerId));
        if (selectedMarkerId === markerId) {
            setSelectedMarkerId(null);
        }
    };

    const handleSave = async () => {
        if (!image || !mapName) return;

        // 儲存前再次讀取最新全部地圖，嚴格攔截本圖內部與跨地圖重複的設備編號
        let latestMaps = maps;
        try {
            latestMaps = await StorageService.getEquipmentMaps(user.uid, user.currentOrganizationId);
            setMaps(latestMaps);
        } catch {
            // 若離線則使用記憶體內 maps 清單比對
        }

        const normalizedMarkers = markers.map((m) => ({
            ...m,
            equipmentId: (m.equipmentId || '').trim().toUpperCase(),
        }));

        const seenInThisMap = new Map<string, number>();
        for (let i = 0; i < normalizedMarkers.length; i++) {
            const mk = normalizedMarkers[i];
            if (!mk.equipmentId) continue;

            // A. 本張地圖內部重複
            if (seenInThisMap.has(mk.equipmentId)) {
                const firstIdx = seenInThisMap.get(mk.equipmentId)!;
                setSelectedMarkerId(mk.id);
                setDuplicateMarkerAlert({
                    isOpen: true,
                    title: '發現重複燈號編號，無法儲存',
                    message: `編號「${mk.equipmentId}」在目前地圖中重複出現（第 ${firstIdx} 點與第 ${i + 1} 點）！\n\n請先修正或刪除重複的燈號點位後再儲存。`,
                });
                return;
            }
            seenInThisMap.set(mk.equipmentId, i + 1);

            // B. 與其他地圖重複
            for (const otherMap of latestMaps) {
                if (currentMap?.id && otherMap.id === currentMap.id) continue;
                const crossHit = (otherMap.markers || []).some(
                    (omk) => (omk.equipmentId || '').trim().toUpperCase() === mk.equipmentId
                );
                if (crossHit) {
                    setSelectedMarkerId(mk.id);
                    setDuplicateMarkerAlert({
                        isOpen: true,
                        title: '跨地圖燈號編號重複，無法儲存',
                        message: `第 ${i + 1} 號點位的編號「${mk.equipmentId}」已經存在於地圖「${otherMap.name || '其他地圖'}」中！\n\n不管在哪一張地圖，同一設備編號皆不可重複出現，請修改或移除後再儲存。`,
                    });
                    return;
                }
            }
        }

        setMarkers(normalizedMarkers);
        setIsSaving(true);

        try {
            // Determine final image URL
            let finalImageUrl = image.src;

            // Priority logic for map update
            if (selectedFile && !StorageService.isGuest) {
                try {
                    finalImageUrl = await StorageService.uploadMapImage(selectedFile, user.uid, user.currentOrganizationId);
                } catch (e) {
                    console.warn("Upload failed, using Base64/Blob fallback", e);
                }
            } else if (currentMap?.imageUrl && currentMap.imageUrl.startsWith('http')) {
                finalImageUrl = currentMap.imageUrl;
            }

            // --- Capture and Upload Edited Image (Snapshot) ---
            if (!StorageService.isGuest && isCorsAllowed) { // Only if CORS allowed
                try {
                    const canvas = document.createElement('canvas');
                    const ctx = canvas.getContext('2d');
                    if (ctx) {
                        // Logic similar to Export
                        const deg = rotation % 360;
                        const rad = (deg * Math.PI) / 180;
                        const isVertical = Math.abs(deg) === 90 || Math.abs(deg) === 270;
                        const width = isVertical ? image.naturalHeight : image.naturalWidth;
                        const height = isVertical ? image.naturalWidth : image.naturalHeight;
                        canvas.width = width;
                        canvas.height = height;

                        // Background
                        ctx.fillStyle = '#ffffff';
                        ctx.fillRect(0, 0, width, height);

                        // Draw Image
                        ctx.save();
                        ctx.translate(width / 2, height / 2);
                        ctx.rotate(rad);
                        ctx.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
                        ctx.restore();

                        // Draw Markers
                        ctx.save();
                        ctx.translate(width / 2, height / 2);
                        ctx.rotate(rad);
                        ctx.translate(-image.naturalWidth / 2, -image.naturalHeight / 2);

                        markers.forEach((marker, idx) => {
                            const mx = (marker.x / 100) * image.naturalWidth;
                            const my = (marker.y / 100) * image.naturalHeight;
                            const currentSize = marker.size || markerSize;
                            const colorHex = '#ef4444'; // Red for normal markers (if logic falls back)

                            // Dimensions
                            const rMap: any = { tiny: 2, small: 4, medium: 6, large: 8, huge: 12 };
                            const fMap: any = { tiny: 6, small: 8, medium: 10, large: 12, huge: 16 };

                            const getSize = (s: any) => {
                                if (typeof s === 'number') return (s / 100) * 6;
                                return rMap[s] || 6;
                            };
                            const getFont = (s: any) => {
                                if (typeof s === 'number') return (s / 100) * 10;
                                return fMap[s] || 10;
                            };

                            const radius = getSize(currentSize);
                            const fontSize = getFont(currentSize);
                            const isAbnormal = isMarkerAbnormal(marker);

                            ctx.save();
                            ctx.translate(mx, my);
                            ctx.rotate(-rad); // Counter-rotate marker to be upright relative to view? No, markers rotate with map in this logic usually? 
                            // Actually in this save block:
                            // The canvas context has been rotated by `rad`.
                            // So (0,0) is center.
                            // We translated to marker pos (mx, my) which is in image space.
                            // The image itself was drawn rotated.
                            // Wait, the previous code:
                            // ctx.translate(width / 2, height / 2);
                            // ctx.rotate(rad);
                            // ctx.translate(-image.naturalWidth / 2, -image.naturalHeight / 2);
                            // So the coordinate system IS the image's local system.
                            // So (mx, my) is correct.
                            // However, we probably want the text/icon to be upright relative to the PAGE (output), not the image if the image is rotated?
                            // The previous code did `ctx.rotate(-rad)` inside the marker loop for the text/number.

                            // Unified Marker Drawing (Circle + Text)
                            // The color is already handled by 'blue-500', 'red-500' etc in getMarkerColor logic?
                            // No, the canvas uses hex codes. We need to map the status to Hex.

                            let fillStyle = colorHex;
                            if (isAbnormal) fillStyle = lightSettings?.abnormal?.color || '#f97316'; // Orange-500 or custom

                            ctx.save();
                            ctx.translate(mx, my);
                            ctx.rotate(-rad); // Keep text upright relative to canvas, effectively canceling rotation if needed.
                            // Wiat, in the previous code:
                            // The canvas 'ctx' was rotated by 'rad' (image rotation).
                            // We translated to (mx, my).
                            // If we want text to be upright on the OUTPUT image regardless of map rotation, we rotate by -rad.
                            // Simple Circle
                            ctx.beginPath();
                            ctx.arc(0, 0, radius, 0, 2 * Math.PI);
                            ctx.fillStyle = fillStyle;
                            ctx.fill();

                            // Text (Index Number)
                            ctx.fillStyle = 'white';
                            ctx.font = `bold ${fontSize}px Arial`;
                            ctx.textAlign = 'center';
                            ctx.textBaseline = 'middle';
                            ctx.fillText((idx + 1).toString(), 0, 0);

                            ctx.restore();

                            // Draw Label (Equipment ID) - remains similar
                            if (marker.equipmentId) {
                                ctx.save();
                                ctx.translate(mx, my);
                                ctx.rotate(-rad);
                                ctx.fillStyle = 'black';
                                ctx.font = 'bold 16px Arial';
                                ctx.strokeStyle = 'white';
                                ctx.lineWidth = 4;
                                ctx.strokeText(marker.equipmentId, 0, 35);
                                ctx.fillText(marker.equipmentId, 0, 35);
                                ctx.restore();
                            }
                        });
                        ctx.restore();

                        // Upload Blob
                        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
                        if (blob) {
                            const editFilename = `${mapName}_Edit.jpg`;
                            await StorageService.uploadBlob(blob, editFilename, user.uid, user.currentOrganizationId);
                            console.log('Saved edited snapshot:', editFilename);
                        }
                    }
                } catch (e) {
                    console.error("Failed to upload edited snapshot", e);
                }
            }
            // ------------------------------------------------

            const mapData: any = {
                name: mapName,
                imageUrl: finalImageUrl,
                markers: normalizedMarkers,
                rotation: rotation,
                markerSize: markerSize,
                markerColor: markerColor,
                organizationId: user.currentOrganizationId,
                // Preserve size from current map or file
                size: currentMap?.size || (selectedFile ? selectedFile.size : undefined)
            };

            if (currentMap?.id) {
                const updatedMap = { ...currentMap, ...mapData, updatedAt: Date.now() };
                await StorageService.updateEquipmentMap(updatedMap);
                setCurrentMap(updatedMap);
            } else {
                const newId = await StorageService.saveEquipmentMap(mapData, user.uid, user.currentOrganizationId);
                // Update current map with new ID so subsequent saves are updates
                setCurrentMap({ ...mapData, id: newId, userId: user.uid, organizationId: user.currentOrganizationId, updatedAt: Date.now() } as EquipmentMap);
            }

            await loadMaps({ keepView: true });
            alert(t('saveSuccess'));
        } catch (error: any) {
            console.error(error);
            alert(t('saveFailed') + ': ' + (error.message || 'Unknown Error'));
        } finally {
            setIsSaving(false);
        }
    };

    const handleExport = () => {
        if (!image) return;
        if (!isCorsAllowed) {
            alert(t('corsError') || 'Export failed: CORS missing.');
            return;
        }

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // Current rotation
        const deg = rotation % 360;
        const rad = (deg * Math.PI) / 180;

        // Calculate canvas dimensions based on rotation
        // If 90 or 270, swap width and height
        const isVertical = Math.abs(deg) === 90 || Math.abs(deg) === 270;
        const width = isVertical ? image.naturalHeight : image.naturalWidth;
        const height = isVertical ? image.naturalWidth : image.naturalHeight;

        canvas.width = width;
        canvas.height = height;

        // Fill background
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);

        // Transformation context
        ctx.save();
        ctx.translate(width / 2, height / 2);
        ctx.rotate(rad);
        ctx.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
        ctx.restore();

        // Draw Markers
        ctx.save();
        ctx.translate(width / 2, height / 2);
        ctx.rotate(rad);
        ctx.translate(-image.naturalWidth / 2, -image.naturalHeight / 2);

        markers.forEach((marker, idx) => {
            const mx = (marker.x / 100) * image.naturalWidth;
            const my = (marker.y / 100) * image.naturalHeight;

            // Individual or Global Settings
            const currentSize = marker.size || markerSize;

            // Reverted Logic with Number Support fallback
            const rMap: any = { tiny: 2, small: 4, medium: 6, large: 8, huge: 12 };
            const fMap: any = { tiny: 6, small: 8, medium: 10, large: 12, huge: 16 };

            const radius = (typeof currentSize === 'number') ? (currentSize / 100) * 6 : (rMap[currentSize as string] || 6);
            const fontSize = (typeof currentSize === 'number') ? (currentSize / 100) * 10 : (fMap[currentSize as string] || 10);
            const isAbnormal = isMarkerAbnormal(marker);

            ctx.save();
            ctx.translate(mx, my);

            // Unified Marker Drawing
            let fillStyle = '#ef4444'; // default red
            // We need to re-derive color logic or allow it to be passed?
            // In handleExport, we iterate markers. We need status.
            // isAbnormal is calculated.
            // Frequency status is NOT calculated here in the original loop easily without 'getMarkerColor' logic, 
            // but for 'Export', usually we want WYSIWYG.
            // The original code used 'colorHex' which was hardcoded to #ef4444? 
            if (isAbnormal) {
                fillStyle = lightSettings?.abnormal?.color || '#f97316';
            }

            // DRAW CIRCLE
            ctx.beginPath();
            ctx.arc(0, 0, radius, 0, 2 * Math.PI);
            ctx.fillStyle = fillStyle;
            ctx.fill();

            ctx.rotate(-rad); // Keep text upright
            ctx.fillStyle = 'white';
            ctx.font = `bold ${fontSize}px Arial`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText((idx + 1).toString(), 0, 0);

            ctx.restore(); // Restores the translate(mx, my) and the rotate(-rad)

            // Draw Label
            if (marker.equipmentId) {
                ctx.save();
                ctx.translate(mx, my);
                ctx.rotate(-rad);
                ctx.fillStyle = 'black';
                ctx.font = 'bold 16px Arial';
                ctx.strokeStyle = 'white';
                ctx.lineWidth = 4;
                ctx.strokeText(marker.equipmentId, 0, 35);
                ctx.fillText(marker.equipmentId, 0, 35);
                ctx.restore();
            }
        });
        ctx.restore();

        // Trigger Download
        try {
            const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
            const link = document.createElement('a');
            link.download = `${mapName || 'map'}_export.jpg`;
            link.href = dataUrl;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        } catch (e) {
            console.error("Export failed", e);
            alert(t('corsError') || "Export failed: CORS restrictions.");
        }
    };

    const editMap = (map: EquipmentMap) => {
        loadMapImage(map.imageUrl).then((img) => {
            setImage(img);
            setCurrentMap(map);
            setMarkers(map.markers);
            setMapName(map.name);
            setRotation(map.rotation || 0);

            // Handle legacy sizes (Migrate back to string if number found)
            let loadedSize = map.markerSize;
            if (typeof loadedSize === 'number') {
                if (loadedSize < 60) loadedSize = 'tiny';
                else if (loadedSize < 85) loadedSize = 'small';
                else if (loadedSize < 125) loadedSize = 'medium';
                else if (loadedSize < 175) loadedSize = 'large';
                else loadedSize = 'huge';
            }
            setMarkerSize((loadedSize as any) || 'medium');

            setMarkerColor(map.markerColor || 'red');

            // 100% 適配全圖，與「地圖檢視」初始視角完全一致
            setZoom(1);
            setPosition({ x: 0, y: 0 });

            setSelectedFile(null);
            setViewMode('EDIT');
        }).catch(err => {
            console.error("Edit map load error", err);
            alert(t('loadMapFailed') || "Load map failed, please retry.");
        });
    };

    const deleteMap = async (e: React.MouseEvent, id: string) => {
        e.stopPropagation();
        if (confirm(t('confirmDeleteMap') || 'Are you sure you want to delete this map?')) {
            try {
                await StorageService.deleteEquipmentMap(id, user.uid);
                loadMaps();
            } catch (error: any) {
                console.error(error);
                alert(t('deleteFailed') + ': ' + (error.message || '未知錯誤'));

            }
        }
    };

    // Transform Controls
    const rotateLeft = () => setRotation(r => (r - 90));
    const rotateRight = () => setRotation(r => (r + 90));
    const zoomIn = () => setZoom(z => Math.min(Number((z + 0.2).toFixed(2)), 4));
    const zoomOut = () => setZoom(z => Math.max(Number((z - 0.2).toFixed(2)), 0.5));
    const zoomReset = () => { setZoom(1); setPosition({ x: 0, y: 0 }); setRotation(currentMap?.rotation || 0); };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200" onClick={onClose}>
            <div
                className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-[98vw] shadow-2xl overflow-hidden transform transition-all scale-100 flex flex-col h-[98vh] sm:h-[95vh] relative"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Global Loading Overlay */}
                {isSaving && (
                    <div className="absolute inset-0 z-[60] bg-white/80 backdrop-blur-md flex flex-col items-center justify-center">
                        <div className="w-16 h-16 border-4 border-blue-100 border-t-blue-500 rounded-full animate-spin mb-4"></div>
                        <p className="text-lg font-bold text-slate-700">{t('processing') || 'Processing...'}</p>
                    </div>
                )}

                {/* Header */}
                <div className="bg-white/95 backdrop-blur-md border-b border-slate-300/80 shrink-0 shadow-sm z-30">
                    <div className="px-4 sm:px-6 py-3 sm:py-4 flex justify-between items-center">
                        <div className="flex items-center gap-3">
                            <button
                                onClick={() => {
                                    if (viewMode === 'EDIT') {
                                        setViewMode('LIST');
                                    } else {
                                        onClose();
                                    }
                                }}
                                className="p-2 -ml-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                                title={t('back')}

                            >
                                <ArrowLeft className="w-5 h-5" />
                            </button>
                            <div className="w-8 h-8 rounded-lg bg-purple-50 border border-purple-200/80 text-purple-600 flex items-center justify-center">
                                <MapPin className="w-4 h-4" />
                            </div>
                            <h2 className="text-xl font-extrabold text-slate-900 flex items-center gap-3 tracking-tight">
                                {viewMode === 'LIST' ? t('mapManager') : t('editMap')}
                            </h2>
                        </div>
                        <div className="flex items-center gap-2">
                            <button onClick={onClose} className="p-2 hover:bg-slate-100 rounded-lg transition-colors">
                                <X className="w-5 h-5 text-slate-500" />
                            </button>
                        </div>
                    </div>
                </div>

                <div className="flex-1 overflow-hidden flex flex-col bg-gradient-to-br from-slate-200/90 via-slate-100 to-zinc-200/80">
                    {viewMode === 'LIST' ? (
                        //  === LIST VIEW ===
                        <div className="flex-1 overflow-y-auto p-4 sm:p-8">
                            <div className="max-w-7xl mx-auto space-y-6">
                                <div className="flex justify-between items-center">
                                    <h3 className="text-lg font-bold text-slate-700">{t('uploadedMaps')}</h3>
                                    <div className="flex items-center gap-4">
                                        <p className="text-sm text-slate-500">{t('total') || 'Total'} {maps.length} {t('maps') || 'Maps'}</p>

                                        {/* Cloud Gallery Toggle Check - Admin Bypass */}
                                        {(isAdmin || systemSettings?.allowCloudGallery !== false) && (
                                            <button
                                                onClick={() => setIsStorageManagerOpen(true)}
                                                className="flex items-center gap-2 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 rounded-lg text-sm font-bold transition-colors"
                                            >
                                                <Upload className="w-4 h-4" />
                                                {t('cloudGallery')}
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {/* Map List - Responsive View */}
                                <div className="bg-white/95 rounded-2xl shadow-lg border border-purple-200/70 border-t-4 border-t-purple-500 overflow-hidden">
                                    {/* Desktop Table View */}
                                    <div className="hidden md:block">
                                        <table className="w-full text-left border-collapse">
                                            <thead className="bg-gradient-to-r from-slate-100 via-purple-50/75 to-indigo-50/75 border-b-2 border-slate-300/80">
                                                <tr>
                                                    <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider w-12">#</th>
                                                    <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider w-24">{t('preview')}</th>
                                                    <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider">{t('mapName')}</th>
                                                    <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider">{t('mapSize')}</th>
                                                    <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider">{t('lastEdited')}</th>
                                                    <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider text-right">{t('actions')}</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-200">
                                                {/* Create New Row */}
                                                {/* Conditionally Show Cloud Gallery Option - Admin Bypass */}
                                                {(isAdmin || systemSettings?.allowCloudGallery !== false) && (
                                                    <tr
                                                        onClick={() => {
                                                            setModalMode('SELECT');
                                                            setIsStorageManagerOpen(true);
                                                        }}
                                                        className="bg-gradient-to-r from-blue-50/85 via-indigo-50/65 to-purple-50/50 hover:from-blue-100/80 hover:to-indigo-100/70 transition-colors cursor-pointer group border-b-2 border-slate-200/80"
                                                    >
                                                        <td className="px-6 py-4"></td>
                                                        <td className="px-6 py-4">
                                                            <div className="w-12 h-12 bg-blue-100 rounded-lg flex items-center justify-center text-blue-500 group-hover:scale-110 transition-transform">
                                                                <Plus className="w-6 h-6" />
                                                            </div>
                                                        </td>
                                                        <td className="px-6 py-4" colSpan={4}>
                                                            <div className="flex items-center gap-3">
                                                                <span className="font-bold text-slate-700 text-lg group-hover:text-blue-600">{t('createNewMap')}</span>
                                                                <span className="text-xs font-normal text-blue-600 bg-blue-100 px-2 py-0.5 rounded-full">{t('selectFromCloud')}</span>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                )}

                                                {/* Existing Maps */}
                                                {maps.map((map, index) => (
                                                    <tr key={map.id} onClick={() => editMap(map)} className={`${index % 2 === 1 ? 'bg-purple-50/40' : 'bg-white'} hover:bg-purple-100/45 transition-colors cursor-pointer group`}>
                                                        <td className="px-6 py-4 text-sm text-slate-500 font-bold">
                                                            {index + 1}
                                                        </td>
                                                        <td className="px-6 py-4">
                                                            <div className="w-12 h-12 bg-slate-100 rounded-lg overflow-hidden border border-slate-200 relative">
                                                                <img
                                                                    src={map.imageUrl}
                                                                    alt={map.name}
                                                                    className="w-full h-full object-cover"
                                                                />
                                                            </div>
                                                        </td>
                                                        <td className="px-6 py-4">
                                                            <div className="font-bold text-slate-700 text-base group-hover:text-blue-600 transition-colors">{map.name}</div>
                                                            <div className="text-xs text-slate-400 mt-0.5">{map.markers?.length || 0} {t('markers')}</div>
                                                        </td>
                                                        <td className="px-6 py-4 text-sm text-slate-600 font-mono">
                                                            {map.size ? (map.size / 1024 / 1024).toFixed(2) + ' MB' : '-'}
                                                        </td>
                                                        <td className="px-6 py-4 text-sm text-slate-600">
                                                            {new Date(map.updatedAt).toLocaleString('zh-TW')}
                                                        </td>
                                                        <td className="px-6 py-4 text-right">
                                                            <button
                                                                onClick={(e) => deleteMap(e, map.id)}
                                                                className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all opacity-0 group-hover:opacity-100"
                                                                title={t('delete')}
                                                            >
                                                                <Trash2 className="w-5 h-5" />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>

                                    {/* Mobile List View */}
                                    <div className="md:hidden divide-y divide-slate-100">
                                        {/* Create New Card */}
                                        <div
                                            onClick={() => {
                                                setModalMode('SELECT');
                                                setIsStorageManagerOpen(true);
                                            }}
                                            className="p-4 flex items-center gap-4 hover:bg-blue-50 active:bg-blue-100 transition-colors cursor-pointer"
                                        >
                                            <div className="w-14 h-14 bg-blue-100 rounded-xl flex items-center justify-center text-blue-500 shrink-0">
                                                <Plus className="w-6 h-6" />
                                            </div>
                                            <div className="flex-1">
                                                <h4 className="font-bold text-slate-800 text-lg">{t('createNewMap')}</h4>
                                                <p className="text-sm text-blue-600">{t('selectFromCloud')}</p>
                                            </div>
                                            <ChevronRight className="w-5 h-5 text-slate-400" />
                                        </div>

                                        {/* Existing Maps Cards */}
                                        {maps.map((map) => (
                                            <div
                                                key={map.id}
                                                onClick={() => editMap(map)}
                                                className="p-4 flex items-center gap-4 hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer relative"
                                            >
                                                <div className="w-16 h-16 bg-slate-200 rounded-xl overflow-hidden border border-slate-200 shrink-0">
                                                    <img
                                                        src={map.imageUrl}
                                                        alt={map.name}
                                                        className="w-full h-full object-cover"
                                                    />
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <h4 className="font-bold text-slate-800 text-base truncate pr-8">{map.name}</h4>
                                                    <div className="flex items-center gap-3 mt-1 text-xs text-slate-500">
                                                        <span className="flex items-center gap-1">
                                                            <MapPin className="w-3 h-3" /> {map.markers?.length || 0} {t('markers')}
                                                        </span>
                                                        <span className="flex items-center gap-1">
                                                            <Save className="w-3 h-3" /> {map.size ? (map.size / 1024 / 1024).toFixed(1) + 'MB' : '-'}
                                                        </span>
                                                    </div>
                                                    <div className="text-xs text-slate-400 mt-1">
                                                        {new Date(map.updatedAt).toLocaleDateString('zh-TW')}
                                                    </div>
                                                </div>

                                                {/* Stop Propagation logic for delete button on mobile might be tricky if row is clickable. 
                                                Using a specialized delete button area or just absolute positioning. */}
                                                <button
                                                    onClick={(e) => deleteMap(e, map.id)}
                                                    className="absolute top-4 right-4 p-2 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-full transition-all"
                                                >
                                                    <Trash2 className="w-5 h-5" />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </div>
                    ) : (
                        // === EDIT VIEW ===
                        <div className="flex-1 flex flex-col lg:flex-row overflow-hidden bg-slate-100">

                            {/* Middle Canvas（支援滑鼠滾輪縮放、按住空白處拖曳平移地圖、雙指捏合縮放） */}
                            <div
                                ref={editorViewportRef}
                                onPointerDown={handleViewportPointerDown}
                                onPointerMove={handleViewportPointerMove}
                                onPointerUp={handleViewportPointerUp}
                                onPointerCancel={handleViewportPointerUp}
                                className={`h-[45vh] lg:h-auto lg:flex-1 relative overflow-hidden flex flex-col items-center justify-center bg-slate-100 pattern-grid-lg shadow-inner shrink-0 touch-none select-none ${
                                    draggingMarkerId || isPanningMap
                                        ? 'cursor-grabbing'
                                        : toolMode === 'ADD_MARKER'
                                            ? 'cursor-crosshair'
                                            : 'cursor-grab'
                                }`}
                            >

                                {/* Floating Toolbar - Bottom Fixed for All Devices to Prevent Overlap */}
                                <div
                                    data-editor-toolbar
                                    className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-white/95 backdrop-blur-md shadow-xl border border-slate-200 rounded-full px-1.5 py-1 sm:px-4 sm:py-2 flex items-center gap-0.5 sm:gap-2 z-30 max-w-[98vw] overflow-x-auto no-scrollbar [&::-webkit-scrollbar]:hidden"
                                >
                                    <div className="flex items-center gap-0.5 shrink-0">
                                        <button onClick={zoomOut} className="p-1.5 sm:p-2 hover:bg-slate-100 rounded-full text-slate-600 active:bg-slate-200 transition-colors" title="縮小（或向下滾動滑鼠滾輪）">
                                            <ZoomOut className="w-4 h-4 sm:w-5 sm:h-5" />
                                        </button>
                                        <button
                                            type="button"
                                            onClick={zoomReset}
                                            title="點擊恢復 100% 置中"
                                            className="text-[10px] sm:text-xs font-mono font-bold w-11 sm:w-12 text-center select-none text-slate-700 hover:bg-slate-100 rounded-md py-1 transition-colors cursor-pointer"
                                        >
                                            {Math.round(zoom * 100)}%
                                        </button>
                                        <button onClick={zoomIn} className="p-1.5 sm:p-2 hover:bg-slate-100 rounded-full text-slate-600 active:bg-slate-200 transition-colors" title="放大（或向上滾動滑鼠滾輪）">
                                            <ZoomIn className="w-4 h-4 sm:w-5 sm:h-5" />
                                        </button>
                                    </div>
                                    <div className="w-px h-3 sm:h-6 bg-slate-200 mx-0.5 shrink-0"></div>
                                    <div className="flex items-center gap-0.5 shrink-0">
                                        <button onClick={rotateLeft} className="p-1.5 sm:p-2 hover:bg-slate-100 rounded-full text-slate-600 active:bg-slate-200 transition-colors" title="Rotate Left">
                                            <RotateCw className="w-4 h-4 sm:w-5 sm:h-5 -scale-x-100" />
                                        </button>
                                        <button onClick={rotateRight} className="p-1.5 sm:p-2 hover:bg-slate-100 rounded-full text-slate-600 active:bg-slate-200 transition-colors" title="Rotate Right">
                                            <RotateCw className="w-4 h-4 sm:w-5 sm:h-5" />
                                        </button>
                                    </div>
                                    <div className="w-px h-3 sm:h-6 bg-slate-200 mx-0.5 shrink-0"></div>
                                    <button onClick={() => setShowGrid(!showGrid)} className={`p-1.5 sm:p-2 rounded-full transition-all shrink-0 ${showGrid ? 'bg-indigo-50 text-indigo-600 shadow-inner' : 'hover:bg-slate-100 text-slate-400 hover:text-slate-600'}`} title="Toggle Grid">
                                        <Grid className="w-4 h-4 sm:w-5 sm:h-5" />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setMarkerLabelMode(prev => (prev === 'on' ? 'auto' : prev === 'auto' ? 'off' : 'on'))}
                                        className={`px-2 py-1 sm:px-2.5 rounded-full text-[10px] sm:text-xs font-bold transition-all shrink-0 ${
                                            markerLabelMode === 'on'
                                                ? 'bg-slate-800 text-white'
                                                : markerLabelMode === 'off'
                                                    ? 'bg-slate-200/80 text-slate-400'
                                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                        }`}
                                        title="編號顯示：長開 → 自動（放大 150% 展開）→ 純燈號"
                                    >
                                        {markerLabelMode === 'on' ? '編號:開' : markerLabelMode === 'off' ? '編號:關' : '編號:自動'}
                                    </button>
                                    <div className="w-px h-3 sm:h-6 bg-slate-200 mx-0.5 shrink-0"></div>
                                    <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 sm:p-1 rounded-full border border-slate-200 shrink-0">
                                        <button
                                            onClick={() => setToolMode('SELECT')}
                                            className={`p-1.5 sm:p-2 rounded-full transition-all flex items-center gap-1 sm:gap-2 ${toolMode === 'SELECT' ? 'bg-white text-blue-600 shadow-md ring-1 ring-slate-200' : 'text-slate-400 hover:text-slate-600'}`}
                                            title={t('selectMode')}
                                        >
                                            <MousePointer2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                                            {toolMode === 'SELECT' && <span className="text-[10px] font-bold pr-1 hidden sm:inline">{t('select')}</span>}
                                        </button>
                                        <button
                                            onClick={() => setToolMode('ADD_MARKER')}
                                            className={`p-1.5 sm:p-2 rounded-full transition-all flex items-center gap-1 sm:gap-2 ${toolMode === 'ADD_MARKER' ? 'bg-white text-red-600 shadow-md ring-1 ring-slate-200' : 'text-slate-400 hover:text-slate-600'}`}
                                            title={t('addMarkerMode')}
                                        >
                                            <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                                            {toolMode === 'ADD_MARKER' && <span className="text-[10px] font-bold pr-1 text-red-500 hidden sm:inline">{t('marker')}</span>}
                                        </button>
                                    </div>
                                    <div className="w-px h-3 sm:h-6 bg-slate-200 mx-0.5 shrink-0"></div>
                                    <button onClick={zoomReset} className="px-1.5 py-1 sm:px-3 sm:py-1 text-[10px] sm:text-xs font-bold text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-full transition-colors flex items-center gap-1 shrink-0" title="Reset View">
                                        <span>{t('reset')}</span>
                                    </button>
                                </div>

                                {/* Canvas Transform Layer（1:1 實體像素縮放，不模糊、比例與地圖檢視完全一致） */}
                                <div
                                    className="absolute inset-0 flex items-center justify-center pointer-events-none"
                                    style={{
                                        transform: `translate(${position.x}px, ${position.y}px) rotate(${rotation}deg)`,
                                        transition: isPanningMap || draggingMarkerId ? 'none' : 'transform 0.14s ease-out',
                                    }}
                                >
                                    {image && (
                                        <div
                                            ref={imageContainerRef}
                                            className="relative inline-block shrink-0 bg-white shadow-xl pointer-events-auto"
                                            style={
                                                baseMapSize
                                                    ? {
                                                          width: `${Math.round(baseMapSize.w * zoom)}px`,
                                                          height: `${Math.round(baseMapSize.h * zoom)}px`,
                                                      }
                                                    : undefined
                                            }
                                        >
                                            <img
                                                src={image.src}
                                                alt="Map"
                                                crossOrigin={isCorsAllowed ? "anonymous" : undefined}
                                                className={
                                                    baseMapSize
                                                        ? 'block w-full h-full object-contain pointer-events-none select-none'
                                                        : 'block max-w-[90vw] max-h-[80vh] w-auto h-auto object-contain pointer-events-none select-none'
                                                }
                                                draggable={false}
                                            />

                                            {/* Grid */}
                                            {showGrid && (
                                                <div
                                                    className="absolute inset-0 z-0 grid-overlay pointer-events-none"
                                                    style={{
                                                        backgroundImage: `linear-gradient(to right, rgba(0,0,0,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,0,0,0.12) 1px, transparent 1px)`,
                                                        backgroundSize: '10% 10%'
                                                    }}
                                                />
                                            )}

                                            {/* Markers（純色圓點燈號 + 智慧 8 方位防重疊清晰編號微標籤，與「地圖檢視」一致） */}
                                            {(() => {
                                                const renderedEditorW = (baseMapSize?.w || 360) * zoom;
                                                const renderedEditorH = (baseMapSize?.h || 260) * zoom;
                                                const isMobileEditor = viewportSize.w > 0 && viewportSize.w < 640;
                                                const autoExpand = isMobileEditor ? zoom >= 2.2 : zoom >= 1.5;

                                                const classToHex: Record<string, string> = {
                                                    'bg-red-500': '#ef4444',
                                                    'bg-yellow-400': '#facc15',
                                                    'bg-emerald-500': '#10b981',
                                                    'bg-orange-500': '#f97316',
                                                    'bg-slate-400': '#64748b',
                                                };

                                                const editorList = markers.map((marker, idx) => {
                                                    const currentSize = marker.size || markerSize;
                                                    const sizeKey = typeof currentSize === 'string' ? currentSize : 'medium';
                                                    const isActive = selectedMarkerId === marker.id || draggingMarkerId === marker.id;
                                                    const showCodeLabel =
                                                        markerLabelMode === 'on' ||
                                                        (markerLabelMode === 'auto' && (autoExpand || isActive));

                                                    const customBg = getMarkerStyle(marker).backgroundColor as string | undefined;
                                                    const bg = customBg || classToHex[getMarkerColor(marker)] || '#64748b';

                                                    const dotSizeClass =
                                                        sizeKey === 'tiny'
                                                            ? 'w-2 h-2'
                                                            : sizeKey === 'small'
                                                                ? 'w-2.5 h-2.5'
                                                                : sizeKey === 'large'
                                                                    ? 'w-3.5 h-3.5'
                                                                    : sizeKey === 'huge'
                                                                        ? 'w-4 h-4'
                                                                        : renderedEditorW < 620
                                                                            ? 'w-2.5 h-2.5'
                                                                            : 'w-2.5 h-2.5 sm:w-3 sm:h-3';

                                                    const dotRadiusPx =
                                                        sizeKey === 'tiny'
                                                            ? 4
                                                            : sizeKey === 'small'
                                                                ? 5
                                                                : sizeKey === 'large'
                                                                    ? 7
                                                                    : sizeKey === 'huge'
                                                                        ? 8
                                                                        : renderedEditorW < 620 || isMobileEditor
                                                                            ? 5
                                                                            : 6;

                                                    const labelFontSizePx =
                                                        sizeKey === 'tiny'
                                                            ? 8
                                                            : sizeKey === 'small'
                                                                ? 9
                                                                : sizeKey === 'large'
                                                                    ? 11
                                                                    : sizeKey === 'huge'
                                                                        ? 12
                                                                        : renderedEditorW >= 1750
                                                                            ? 11
                                                                            : renderedEditorW < 620
                                                                                ? 9
                                                                                : 10;

                                                    const labelTextClass =
                                                        labelFontSizePx <= 8
                                                            ? 'text-[8px]'
                                                            : labelFontSizePx === 9
                                                                ? 'text-[9px]'
                                                                : labelFontSizePx === 11
                                                                    ? 'text-[11px]'
                                                                    : labelFontSizePx >= 12
                                                                        ? 'text-[12px]'
                                                                        : 'text-[10px]';

                                                    const displayText = String(marker.equipmentId || idx + 1);

                                                    return {
                                                        marker,
                                                        isActive,
                                                        showCodeLabel,
                                                        bg,
                                                        dotSizeClass,
                                                        dotRadiusPx,
                                                        labelFontSizePx,
                                                        labelTextClass,
                                                        displayText,
                                                    };
                                                });

                                                const labelPlacements = computeSmartLabelPlacements(
                                                    editorList.map((m) => ({
                                                        id: m.marker.id,
                                                        x: m.marker.x,
                                                        y: m.marker.y,
                                                        label: m.displayText,
                                                        showLabel: m.showCodeLabel,
                                                        dotRadiusPx: m.dotRadiusPx,
                                                        fontSizePx: m.labelFontSizePx,
                                                        priority: m.isActive ? 20 : 0,
                                                    })),
                                                    renderedEditorW,
                                                    renderedEditorH,
                                                    rotation
                                                );

                                                return (
                                                    <>
                                                        {editorList.map((m) => (
                                                            <div
                                                                key={m.marker.id}
                                                                data-marker-item
                                                                className={`absolute rounded-full select-none group cursor-grab after:content-[''] after:absolute after:-inset-2 after:rounded-full ${m.dotSizeClass}
                                                                ${draggingMarkerId === m.marker.id ? 'opacity-90 scale-125 cursor-grabbing z-30 ring-2 ring-blue-500' : 'hover:scale-125 hover:z-30 z-10'}
                                                                ${selectedMarkerId === m.marker.id ? 'ring-[3px] ring-blue-500/90 z-20' : ''}
                                                            `}
                                                                style={{
                                                                    left: `${m.marker.x}%`,
                                                                    top: `${m.marker.y}%`,
                                                                    ...getLedStyle(m.bg),
                                                                    transform: `translate(-50%, -50%) rotate(${-rotation}deg)`,
                                                                    transformOrigin: 'center center',
                                                                    WebkitTextSizeAdjust: 'none',
                                                                }}
                                                                onPointerDown={(e) => handleMarkerPointerDown(e, m.marker.id)}
                                                                onClick={(e) => handleMarkerClick(e, m.marker.id)}
                                                            >
                                                                {!m.showCodeLabel && (
                                                                    <span
                                                                        key="hover-tip"
                                                                        className="pointer-events-none hidden sm:group-hover:block absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-1.5 py-0.5 rounded bg-slate-900/95 text-white text-[10px] font-extrabold shadow-lg whitespace-nowrap z-50"
                                                                    >
                                                                        {m.marker.equipmentId || '未命名'}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        ))}

                                                        {editorList.map((m) => {
                                                            if (!m.showCodeLabel) return null;
                                                            const dir = labelPlacements[m.marker.id] || 'right';
                                                            const wrapperProps = getLabelWrapperProps(dir, m.dotRadiusPx);
                                                            return (
                                                                <div
                                                                    key={`editor-code-${m.marker.id}`}
                                                                    className={`absolute w-0 h-0 pointer-events-none ${m.isActive ? 'z-[28]' : 'z-[24]'}`}
                                                                    style={{
                                                                        left: `${m.marker.x}%`,
                                                                        top: `${m.marker.y}%`,
                                                                        transform: rotation ? `rotate(${-rotation}deg)` : undefined,
                                                                    }}
                                                                >
                                                                    <div className={wrapperProps.className} style={wrapperProps.style}>
                                                                        <span
                                                                            data-marker-item={toolMode === 'SELECT' ? true : undefined}
                                                                            onClick={toolMode === 'SELECT' ? (e) => handleMarkerClick(e, m.marker.id) : undefined}
                                                                            className={`px-1 py-[1px] rounded-[3px] bg-white/95 font-bold leading-tight tracking-tight whitespace-nowrap select-none shadow-[0_1px_2px_rgba(15,23,42,0.14)] border ${
                                                                                toolMode === 'SELECT' ? 'pointer-events-auto cursor-pointer' : ''
                                                                            } ${
                                                                                m.isActive
                                                                                    ? 'border-blue-500 text-blue-950'
                                                                                    : 'border-slate-300/90 text-slate-900'
                                                                            } ${m.labelTextClass}`}
                                                                        >
                                                                            {m.displayText}
                                                                        </span>
                                                                    </div>
                                                                </div>
                                                            );
                                                        })}
                                                    </>
                                                );
                                            })()}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Tools Sidebar */}
                            <div className="flex-1 lg:flex-none w-full lg:w-80 bg-white border-t lg:border-t-0 lg:border-r border-slate-200 flex flex-col z-20 shadow-2xl shadow-slate-200/50 shrink-0 overflow-hidden">
                                <div className="flex-1 overflow-y-auto bg-slate-50/50">


                                    {/* Global Marker Size */}
                                    <div className="p-4 border-b border-slate-200 bg-white">
                                        {/* Global Marker Size Removed as per request (revert to individual only or non-UI global) */}

                                    </div>

                                    {/* Marker List */}
                                    <div className="p-4 space-y-3">
                                        <div className="flex items-center justify-between">
                                            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
                                                {t('markerList')}
                                                <span className="bg-slate-200 text-slate-600 px-1.5 rounded-md text-[10px]">{markers.length}</span>

                                            </h3>
                                            {/* Legend Info Icon */}
                                            <button
                                                onClick={() => setIsLegendModalOpen(true)}
                                                className="p-1.5 hover:bg-blue-50 rounded-full text-blue-500 transition-colors group relative"
                                                title={t('legendTitle')}
                                            >

                                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                </svg>
                                                <span className="absolute -top-8 right-0 bg-slate-800 text-white text-[10px] px-2 py-1 rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pointer-events-none">
                                                    {t('legendTitle')}
                                                </span>

                                            </button>
                                        </div>

                                        {markers.length === 0 ? (
                                            <div className="text-center py-10 text-slate-400 text-sm">
                                                <MapPin className="w-8 h-8 mx-auto mb-2 opacity-50" />
                                                {t('clickToAddMarker')}
                                            </div>

                                        ) : (
                                            <div className="space-y-2">
                                                {markers.map((marker, idx) => {
                                                    const isSelected = selectedMarkerId === marker.id;
                                                    const colorClass = getMarkerColor(marker);
                                                    const rowConflict = findMapMarkerConflict(marker.equipmentId, marker.id);
                                                    const linkedEquip = isSelected ? getLinkedEquipment(marker) : undefined;
                                                    const linkedPhotoUrl = linkedEquip?.photoUrl || (linkedEquip as any)?.photoURL || '';
                                                    const linkedLocation = linkedEquip
                                                        ? [linkedEquip.siteName, linkedEquip.buildingName].filter(Boolean).join(' / ')
                                                        : '';

                                                    return (
                                                        <div
                                                            key={marker.id}
                                                            id={`marker-item-${marker.id}`}
                                                            onClick={() => setSelectedMarkerId(marker.id)}
                                                            className={`bg-white p-3 rounded-xl border-2 transition-all cursor-pointer group ${
                                                                rowConflict
                                                                    ? 'border-red-500 bg-red-50/40 shadow-sm'
                                                                    : isSelected
                                                                        ? 'border-blue-500 shadow-md ring-4 ring-blue-500/5'
                                                                        : 'border-slate-100 hover:border-blue-200 hover:shadow-sm'
                                                            }`}
                                                        >
                                                            <div className="flex items-center gap-2.5">
                                                                <div
                                                                    className={`w-6 h-6 sm:w-8 sm:h-8 shrink-0 rounded-full flex items-center justify-center font-bold text-xs sm:text-sm transition-colors shadow-sm text-white ${isMarkerAbnormal(marker)
                                                                        ? 'bg-orange-500'
                                                                        : (isSelected ? colorClass + ' ring-2 ring-offset-1 ring-blue-500' : colorClass + ' opacity-75 group-hover:opacity-100')
                                                                        }`}
                                                                    style={getMarkerStyle(marker)}
                                                                >
                                                                    {idx + 1}
                                                                </div>

                                                                <div className="flex-1 min-w-0">
                                                                    <input
                                                                        type="text"
                                                                        value={marker.equipmentId}
                                                                        onChange={(e) => updateMarker(marker.id, { equipmentId: e.target.value.toUpperCase() })}
                                                                        placeholder={t('enterId')}
                                                                        className={`w-full bg-transparent border-b outline-none p-0 text-sm font-bold transition-colors ${
                                                                            rowConflict
                                                                                ? 'border-red-400 text-red-700 focus:border-red-600'
                                                                                : `border-transparent focus:border-blue-500 ${isSelected ? 'text-slate-800' : 'text-slate-600'}`
                                                                        }`}
                                                                    />
                                                                    {isSelected && !rowConflict && linkedEquip?.name && (
                                                                        <p className="text-[11px] font-medium text-slate-500 truncate mt-0.5">
                                                                            {linkedEquip.name}
                                                                            {linkedEquip.buildingName ? ` · ${linkedEquip.buildingName}` : ''}
                                                                        </p>
                                                                    )}
                                                                    {rowConflict && (
                                                                        <p className="text-[11px] font-bold text-red-600 mt-1 flex items-center gap-1">
                                                                            <AlertTriangle className="w-3 h-3 shrink-0" />
                                                                            <span className="truncate">
                                                                                {rowConflict.isSameMap
                                                                                    ? `與本圖第 ${rowConflict.markerIndex} 點編號重複`
                                                                                    : `已存在於「${rowConflict.mapName}」`}
                                                                            </span>
                                                                        </p>
                                                                    )}
                                                                </div>

                                                                {/* 點擊選取燈號時，在編號右側帶出小設備照片縮圖，點擊可放大檢視 */}
                                                                {isSelected && linkedPhotoUrl && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            setPreviewPhoto({
                                                                                url: linkedPhotoUrl,
                                                                                code: marker.equipmentId || `#${idx + 1}`,
                                                                                name: linkedEquip?.name,
                                                                                location: linkedLocation,
                                                                            });
                                                                        }}
                                                                        title="點擊放大檢視設備照片"
                                                                        className="w-10 h-10 rounded-lg border border-blue-200 bg-slate-100 overflow-hidden relative shrink-0 shadow-xs hover:ring-2 hover:ring-blue-400 active:scale-95 transition-all cursor-zoom-in group/thumb"
                                                                    >
                                                                        <img
                                                                            src={linkedPhotoUrl}
                                                                            alt={linkedEquip?.name || marker.equipmentId}
                                                                            loading="lazy"
                                                                            className="w-full h-full object-cover"
                                                                        />
                                                                        <span className="absolute bottom-0 right-0 bg-slate-900/70 text-white p-0.5 rounded-tl-md pointer-events-none group-hover/thumb:bg-blue-600 transition-colors">
                                                                            <ZoomIn className="w-2.5 h-2.5" />
                                                                        </span>
                                                                    </button>
                                                                )}

                                                                <div className="flex items-center">
                                                                    <button
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            if (confirm(t('confirmDeleteMarker'))) deleteMarker(e, marker.id);
                                                                        }}
                                                                        className={`p-1.5 rounded-lg transition-all ${isSelected ? 'text-red-500 hover:bg-red-50' : 'text-slate-300 hover:text-red-500 hover:bg-red-50 opacity-0 group-hover:opacity-100'}`}
                                                                        title={t('delete')}

                                                                    >
                                                                        <Trash2 className="w-4 h-4" />
                                                                    </button>
                                                                </div>
                                                            </div>

                                                            {/* Expanded Controls for Selected Item */}
                                                            {isSelected && (
                                                                <div className="mt-3 pt-3 border-t border-slate-100 flex items-center gap-2 animate-in slide-in-from-top-2 duration-200">
                                                                    <div className="flex-1 flex bg-slate-50 p-1 rounded-lg gap-1">
                                                                        {(['tiny', 'small', 'medium', 'large', 'huge'] as const).map((size) => (
                                                                            <button
                                                                                key={size}
                                                                                onClick={(e) => { e.stopPropagation(); updateMarker(marker.id, { size }); }}
                                                                                className={`flex-1 py-1 text-[10px] font-bold rounded-md transition-all ${((marker.size || 'medium') === size) ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-400 hover:text-slate-600'}`}
                                                                                title={{ tiny: '極小', small: '小', medium: '中', large: '大', huge: '特大' }[size]}
                                                                            >
                                                                                {{ tiny: 'XS', small: 'S', medium: 'M', large: 'L', huge: 'XL' }[size]}
                                                                            </button>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                </div>

                                <div className="p-4 border-t border-slate-200 bg-white space-y-2 shrink-0 z-30 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)]">


                                    <button
                                        onClick={handleSave}
                                        disabled={isSaving}
                                        className="w-full py-3 bg-slate-900 text-white font-bold rounded-xl hover:bg-slate-800 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                                    >
                                        {isSaving ? (
                                            <div className="animate-spin w-4 h-4 border-2 border-white/30 border-t-white rounded-full"></div>
                                        ) : (
                                            <>
                                                <Save className="w-4 h-4" />
                                                {t('savePositionMap')}
                                            </>

                                        )}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Legend Modal */}
                {
                    isLegendModalOpen && (
                        <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4 animate-in fade-in duration-200" onClick={() => setIsLegendModalOpen(false)}>
                            <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full animate-in zoom-in-95 duration-200" onClick={(e) => e.stopPropagation()}>
                                {/* Header */}
                                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                                    <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                                        <span className="w-2 h-2 bg-blue-500 rounded-full"></span>
                                        {t('legendTitle')}
                                    </h3>

                                    <button
                                        onClick={() => setIsLegendModalOpen(false)}
                                        className="p-1 hover:bg-slate-100 rounded-full transition-colors"
                                    >
                                        <X className="w-5 h-5 text-slate-400" />
                                    </button>
                                </div>

                                {/* Content */}
                                <div className="p-6 space-y-3">
                                    {/* Abnormal Status - Logic Updates */}
                                    <div className="flex items-center gap-4 p-3 bg-red-50 rounded-xl border border-red-100">
                                        <div className="w-10 h-10 flex items-center justify-center shrink-0">
                                            <div
                                                className="w-10 h-10 bg-orange-500 rounded-full flex items-center justify-center shadow-md"
                                                style={lightSettings?.abnormal?.color ? { backgroundColor: lightSettings.abnormal.color } : {}}
                                            >
                                            </div>
                                        </div>
                                        <div className="flex-1">
                                            <p className="text-sm font-bold text-slate-800">異常複檢</p>
                                            <p className="text-xs text-slate-600">表示設備異常</p>
                                        </div>
                                    </div>

                                    {/* Red Light - Overdue */}
                                    <div className="flex items-center gap-4 p-3 bg-red-50 rounded-xl border border-red-100">
                                        <div
                                            className="w-10 h-10 bg-red-500 rounded-full flex items-center justify-center shadow-md shrink-0"
                                            style={lightSettings?.red?.color ? { backgroundColor: lightSettings.red.color } : {}}
                                        >
                                        </div>
                                        <div className="flex-1">
                                            <p className="text-sm font-bold text-slate-800">需檢查</p>
                                            <p className="text-xs text-slate-600">剩餘 &le; {lightSettings?.red?.days || 2} 天</p>
                                        </div>
                                    </div>

                                    {/* Yellow Light - Warning */}
                                    <div className="flex items-center gap-4 p-3 bg-yellow-50 rounded-xl border border-yellow-100">
                                        <div
                                            className="w-10 h-10 bg-yellow-400 rounded-full flex items-center justify-center shadow-md shrink-0"
                                            style={lightSettings?.yellow?.color ? { backgroundColor: lightSettings.yellow.color } : {}}
                                        >
                                        </div>
                                        <div className="flex-1">
                                            <p className="text-sm font-bold text-slate-800">可以檢查</p>
                                            <p className="text-xs text-slate-600">剩餘 {(lightSettings?.red?.days || 2) + 1} - {lightSettings?.yellow?.days || 5} 天</p>
                                        </div>
                                    </div>

                                    {/* Green Light - Normal (Unnecessary) */}
                                    <div className="flex items-center gap-4 p-3 bg-blue-50 rounded-xl border border-blue-100">
                                        <div
                                            className="w-10 h-10 bg-blue-500 rounded-full flex items-center justify-center shadow-md shrink-0"
                                            style={lightSettings?.green?.color ? { backgroundColor: lightSettings.green.color } : {}}
                                        >
                                        </div>
                                        <div className="flex-1">
                                            <p className="text-sm font-bold text-slate-800">不需檢查</p>
                                            <p className="text-xs text-slate-600">剩餘 &gt; {lightSettings?.yellow?.days || 5} 天</p>
                                        </div>
                                    </div>

                                    {/* Completed Light */}
                                    <div className="flex items-center gap-4 p-3 bg-emerald-50 rounded-xl border border-emerald-100">
                                        <div
                                            className="w-10 h-10 bg-emerald-500 rounded-full flex items-center justify-center shadow-md shrink-0"
                                            style={lightSettings?.completed?.color ? { backgroundColor: lightSettings.completed.color } : {}}
                                        >
                                        </div>
                                        <div className="flex-1">
                                            <p className="text-sm font-bold text-slate-800">已檢查</p>
                                            <p className="text-xs text-slate-600">檢查完成</p>
                                        </div>
                                    </div>

                                    {/* Gray - Unlinked */}
                                    <div className="flex items-center gap-4 p-3 bg-slate-50 rounded-xl border border-slate-200">
                                        <div className="w-10 h-10 bg-slate-400 rounded-full flex items-center justify-center shadow-md shrink-0">
                                        </div>
                                        <div className="flex-1">
                                            <p className="text-sm font-bold text-slate-800">⚪ 灰色</p>
                                            <p className="text-xs text-slate-600">未連結設備</p>
                                        </div>
                                    </div>
                                </div>

                                {/* Footer */}
                                <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 rounded-b-2xl">
                                    <button
                                        onClick={() => setIsLegendModalOpen(false)}
                                        className="w-full py-2.5 bg-blue-500 hover:bg-blue-600 text-white font-bold rounded-xl transition-colors"
                                    >
                                        {t('gotIt')}
                                    </button>

                                </div>
                            </div>
                        </div>
                    )
                }

                <StorageManagerModal
                    user={user}
                    isOpen={isStorageManagerOpen}
                    onClose={() => setIsStorageManagerOpen(false)}
                    onSelect={modalMode === 'SELECT' ? handleSelectFile : undefined}
                    allowUpload={modalMode !== 'SELECT'}
                    allowDelete={modalMode !== 'SELECT'}
                />

                {/* Add Marker Confirmation Modal */}
                {pendingMarker && (
                    <div className="fixed inset-0 z-[100] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
                        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden animate-in zoom-in-95 duration-200">
                            <div className="bg-slate-50 px-6 py-4 border-b border-slate-100">
                                <h3 className="font-bold text-lg text-slate-800">{t('addMarkerTitle')}</h3>
                                <p className="text-xs text-slate-500">{t('addMarkerDesc')}</p>
                            </div>
                            <div className="p-6">
                                <label className="block text-sm font-bold text-slate-700 mb-2">{t('equipmentIdLabel')}</label>
                                <input
                                    ref={pendingInputRef}
                                    type="text"
                                    value={pendingEquipmentId}
                                    onChange={(e) => setPendingEquipmentId(e.target.value.toUpperCase())}
                                    placeholder={t('exampleId')}
                                    className={`w-full px-4 py-3 border-2 rounded-xl focus:outline-none font-mono text-lg text-slate-900 transition-colors ${
                                        pendingMarkerConflict
                                            ? 'bg-red-50/50 border-red-500 focus:border-red-600'
                                            : 'bg-slate-50 border-slate-200 focus:border-blue-500'
                                    }`}
                                    autoFocus
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') confirmAddMarker();
                                        if (e.key === 'Escape') cancelAddMarker();
                                    }}
                                />
                                {pendingMarkerConflict && (
                                    <p className="text-xs font-bold text-red-600 mt-2 flex items-start gap-1.5">
                                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                                        <span>
                                            {pendingMarkerConflict.isSameMap
                                                ? `編號「${pendingMarkerConflict.code}」已存在於本圖（第 ${pendingMarkerConflict.markerIndex} 點），不可重複新增`
                                                : `編號「${pendingMarkerConflict.code}」已標記於地圖「${pendingMarkerConflict.mapName}」，不可跨地圖重複新增`}
                                        </span>
                                    </p>
                                )}
                            </div>
                            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex gap-3">
                                <button
                                    onClick={cancelAddMarker}
                                    className="flex-1 py-2.5 bg-white border border-slate-200 text-slate-600 font-bold rounded-xl hover:bg-slate-50 transition-colors"
                                >
                                    {t('cancel')}
                                </button>
                                <button
                                    onClick={confirmAddMarker}
                                    className="flex-1 py-2.5 bg-blue-500 text-white font-bold rounded-xl hover:bg-blue-600 transition-colors shadow-lg shadow-blue-200"
                                >
                                    {t('confirmAdd')}
                                </button>

                            </div>
                        </div>
                    </div>
                )}
                {/* 點擊設備小縮圖後的放大檢視視窗 */}
                {previewPhoto && (
                    <div
                        className="fixed inset-0 z-[120] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
                        onClick={() => setPreviewPhoto(null)}
                    >
                        <div
                            className="relative bg-white rounded-2xl shadow-2xl max-w-2xl w-full overflow-hidden animate-in zoom-in-95 duration-150"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
                                <div className="flex items-center gap-2 min-w-0">
                                    <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-xs font-black font-mono shrink-0">
                                        {previewPhoto.code}
                                    </span>
                                    <div className="min-w-0">
                                        <p className="text-sm font-extrabold text-slate-900 truncate">
                                            {previewPhoto.name || '現場設備照片'}
                                        </p>
                                        {previewPhoto.location && (
                                            <p className="text-[11px] font-medium text-slate-500 truncate">
                                                {previewPhoto.location}
                                            </p>
                                        )}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setPreviewPhoto(null)}
                                    className="p-1.5 rounded-full hover:bg-slate-200 text-slate-500 hover:text-slate-800 transition-colors shrink-0"
                                    title="關閉"
                                >
                                    <X className="w-5 h-5" />
                                </button>
                            </div>
                            <div className="p-3 sm:p-4 bg-slate-900 flex items-center justify-center">
                                <img
                                    src={previewPhoto.url}
                                    alt={previewPhoto.name || previewPhoto.code}
                                    className="max-h-[74vh] w-auto max-w-full object-contain rounded-xl"
                                />
                            </div>
                        </div>
                    </div>
                )}

                <CustomAlertModal
                    isOpen={duplicateMarkerAlert.isOpen}
                    type="alert"
                    title={duplicateMarkerAlert.title}
                    message={duplicateMarkerAlert.message}
                    confirmText="我知道了"
                    onConfirm={() => {
                        const shouldFocus = duplicateMarkerAlert.focusPendingInput;
                        setDuplicateMarkerAlert((prev) => ({ ...prev, isOpen: false }));
                        if (shouldFocus) {
                            setTimeout(() => {
                                pendingInputRef.current?.focus();
                                pendingInputRef.current?.select();
                            }, 60);
                        }
                    }}
                />
            </div>
        </div>
    );
};

export default EquipmentMapEditor;
