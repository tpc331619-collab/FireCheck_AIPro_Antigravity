
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LayoutGrid, MapPin, Building2, Search, CheckCircle, AlertTriangle, X, Camera, Save, ClipboardCheck, ArrowLeft, Plus, Trash2, Edit2, RotateCw, Image as ImageIcon, Upload, Calendar, CalendarClock, Gauge, Eye, Play, Pause, FileText, ScanBarcode, Lock, Tag, Clock, Box, ChevronDown, ClipboardList } from 'lucide-react';
import { EquipmentDefinition, UserProfile, InspectionReport, InspectionItem, InspectionStatus } from '../types';
import { StorageService } from '../services/storageService';
import { useLanguage } from '../contexts/LanguageContext';
import { getFrequencyStatus, getNextInspectionDate, getCycleDays } from '../utils/inspectionUtils';
import { THEME_COLORS } from '../constants';
import { useLightSettings, useAbnormalRecords, HISTORY_KEYS, EQUIPMENT_KEYS } from '../hooks/useSystemData';
import BarcodeScanner from './BarcodeScanner';
import CustomAlertModal from './CustomAlertModal';
import { useQueryClient } from '@tanstack/react-query';

interface ChecklistInspectionProps {
    user: UserProfile;
    onBack: () => void;
    // 首頁右下角「一次性掃碼點檢」專用：僅在首頁上層彈出單一設備檢查表單，儲存或取消後直接關閉回首頁，不顯示清單背景頁
    singleInspectBarcode?: string;
    onSingleInspectCompleted?: (equipmentName: string) => void;
}

const ChecklistInspection: React.FC<ChecklistInspectionProps> = ({
    user,
    onBack,
    singleInspectBarcode,
    onSingleInspectCompleted,
}) => {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const isSingleMode = Boolean(singleInspectBarcode);
    const [searchParams, setSearchParams] = useSearchParams();
    const pendingAutoInspectRef = useRef<string | null>(
        singleInspectBarcode
            ? singleInspectBarcode.trim().toUpperCase()
            : searchParams.get('inspect')
                ? searchParams.get('inspect')!.trim().toUpperCase()
                : null
    );
    const [reportLoadedKey, setReportLoadedKey] = useState<string>('');
    const isAdmin = user.role === 'admin' || user.email?.toLowerCase() === 'b28803078@gmail.com';
    const [loading, setLoading] = useState(true);

    // Selection State
    const [selectedSite, setSelectedSite] = useState<string>('');
    const [selectedBuilding, setSelectedBuilding] = useState<string>('');
    const [selectedEquipmentName, setSelectedEquipmentName] = useState<string>('ALL_EQUIPMENT');

    // Data State
    const [allEquipment, setAllEquipment] = useState<EquipmentDefinition[]>([]);
    const [sites, setSites] = useState<string[]>([]);
    const [buildings, setBuildings] = useState<string[]>([]);
    const [equipmentNames, setEquipmentNames] = useState<string[]>([]);
    const { data: lightSettings } = useLightSettings(user);
    const { data: abnormalRecords = [] } = useAbnormalRecords(user);

    const pendingAbnormalMap = useMemo(() => {
        const map = new Map<string, any>();
        abnormalRecords.forEach(r => {
            if (r.status === 'pending' && !r.fixedDate && r.equipmentId) {
                map.set(r.equipmentId, r);
            }
        });
        return map;
    }, [abnormalRecords]);

    // Filtered Data for current view
    const [filteredEquipment, setFilteredEquipment] = useState<EquipmentDefinition[]>([]);

    // Report State
    const [currentReport, setCurrentReport] = useState<InspectionReport | null>(null);

    // Status & Tag Filter for Interactive Cards
    type StatusFilterType = 'ALL' | 'PENDING' | 'COMPLETED_NORMAL' | 'ABNORMAL' | 'NOT_NEEDED';
    const [statusFilter, setStatusFilter] = useState<StatusFilterType>('ALL');
    const [selectedTagFilter, setSelectedTagFilter] = useState<string | null>(null);
    const [isChecklistTagsOpen, setIsChecklistTagsOpen] = useState(false);
    const normalizeTag = (raw: string) => (raw || '').replace(/^#+/, '').trim();

    const availableChecklistTags = useMemo(() => {
        const counts = new Map<string, number>();
        filteredEquipment.forEach((e) => {
            (e.tags || []).forEach((t) => {
                const clean = normalizeTag(t);
                if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
            });
        });
        return Array.from(counts.entries())
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    }, [filteredEquipment]);

    const getItemCategory = (e: EquipmentDefinition): 'PENDING' | 'COMPLETED_NORMAL' | 'ABNORMAL' | 'NOT_NEEDED' => {
        const inspectionItem = (currentReport?.items || []).find((i: any) => i.equipmentId === e.id);
        const status = getFrequencyStatus(e, lightSettings);
        const isCompletedToday = !!inspectionItem;

        if (isCompletedToday) {
            const isAbnormalToday = inspectionItem?.status === InspectionStatus.Abnormal ||
                inspectionItem?.status === 'Abnormal' ||
                inspectionItem?.status === '異常' ||
                inspectionItem?.status === 'Fail';
            if (isAbnormalToday || pendingAbnormalMap.has(e.id)) {
                return 'ABNORMAL';
            }
            return 'COMPLETED_NORMAL';
        }

        // 若該設備正處於「待處理異常（異常複檢）」狀態，歸入「異常」分類（與首頁待檢/異常數字 100% 對齊）
        if (pendingAbnormalMap.has(e.id)) {
            return 'ABNORMAL';
        }

        if (status === 'COMPLETED') {
            return 'COMPLETED_NORMAL';
        }

        if (status === 'PENDING') {
            return 'PENDING';
        }

        return 'NOT_NEEDED';
    };

    const displayedEquipment = useMemo(() => {
        let list = statusFilter === 'ALL'
            ? filteredEquipment
            : filteredEquipment.filter(e => getItemCategory(e) === statusFilter);
        if (selectedTagFilter) {
            list = list.filter(e => e.tags && e.tags.some(t => normalizeTag(t) === selectedTagFilter));
        }
        return list;
    }, [filteredEquipment, statusFilter, selectedTagFilter, currentReport, lightSettings, pendingAbnormalMap]);

    // Inspection Modal State (To be implemented, maybe simplistic for now)
    const [inspectingItem, setInspectingItem] = useState<EquipmentDefinition | null>(null);
    const [activeInspectionItem, setActiveInspectionItem] = useState<InspectionItem | null>(null);
    const [inspectingTags, setInspectingTags] = useState<string[]>([]);
    const [tagInput, setTagInput] = useState('');
    const [showTagInput, setShowTagInput] = useState(false);

    // 彙整全廠區已建立的常用標籤（排除本設備已套用標籤，供點 + 新增時單手一鍵快選）
    const suggestedOrgTags = useMemo(() => {
        const selectedSet = new Set(inspectingTags.map((t) => normalizeTag(t)).filter(Boolean));
        const counts = new Map<string, number>();
        allEquipment.forEach((eq) => {
            (eq.tags || []).forEach((raw) => {
                const clean = normalizeTag(raw);
                if (clean && !selectedSet.has(clean)) {
                    counts.set(clean, (counts.get(clean) || 0) + 1);
                }
            });
        });
        const filterKey = normalizeTag(tagInput).toLowerCase();
        return Array.from(counts.entries())
            .map(([name, count]) => ({ name, count }))
            .filter(({ name }) => !filterKey || name.toLowerCase().includes(filterKey))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    }, [allEquipment, inspectingTags, tagInput]);
    const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);
    const [isSavingInspection, setIsSavingInspection] = useState(false);
    const [isUploadingAbnormalPhoto, setIsUploadingAbnormalPhoto] = useState(false);
    const abnormalSectionRef = useRef<HTMLDivElement>(null);

    const handleAbnormalPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file || !activeInspectionItem) return;
        setIsUploadingAbnormalPhoto(true);
        try {
            const url = await StorageService.uploadInspectionPhoto(
                file,
                user.uid,
                user.currentOrganizationId,
                'abnormal',
                inspectingItem?.barcode || activeInspectionItem.barcode
            );
            setActiveInspectionItem(prev => prev ? { ...prev, abnormalPhotoUrl: url, photoUrl: url } : prev);
        } catch (err) {
            console.error('Failed to upload abnormal photo:', err);
            showAlert('照片上傳失敗，請重試');
        } finally {
            setIsUploadingAbnormalPhoto(false);
            e.target.value = '';
        }
    };

    // Barcode Scanner State（若從首頁右下角掃碼鈕直達 ?autoScan=1，進場立即自動打開掃描器）
    const [scannerOpen, setScannerOpen] = useState<boolean>(() => searchParams.get('autoScan') === '1');
    const [manualInput, setManualInput] = useState('');

    useEffect(() => {
        if (searchParams.get('autoScan') === '1') {
            setScannerOpen(true);
            const next = new URLSearchParams(searchParams);
            next.delete('autoScan');
            setSearchParams(next, { replace: true });
        }
    }, [searchParams, setSearchParams]);

    // Completed Records Modal State
    const [showCompletedModal, setShowCompletedModal] = useState(false);
    const [showAbnormalModal, setShowAbnormalModal] = useState(false);
    const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());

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

    const closeInspectionForm = () => {
        setInspectingItem(null);
        setActiveInspectionItem(null);
        if (isSingleMode) {
            onBack();
        }
    };

    const showAlert = (message: string, title?: string, type: 'alert' | 'success' = 'alert', stayInForm = false) => {
        setAlertConfig({
            isOpen: true,
            title,
            message,
            type,
            onConfirm: () => {
                setAlertConfig(prev => ({ ...prev, isOpen: false }));
                if (isSingleMode && !stayInForm) {
                    onBack();
                }
            }
        });
    };

    // Load Initial Data (優先直接複用首頁已快取之 React Query 設備清單，0ms 秒開不重複打 Firestore)
    useEffect(() => {
        const applyEquipmentList = (data: EquipmentDefinition[]) => {
            setAllEquipment(data);
            const uniqueSites = Array.from(new Set(data.map(item => item.siteName))).filter(Boolean);
            setSites(uniqueSites);

            const targetCode = pendingAutoInspectRef.current;
            const targetEquip = targetCode
                ? data.find(
                      (e) =>
                          (e.barcode || '').trim().toUpperCase() === targetCode ||
                          e.id.trim().toUpperCase() === targetCode
                  )
                : undefined;

            if (targetEquip && targetEquip.siteName) {
                setSelectedSite(targetEquip.siteName);
                if (targetEquip.buildingName) {
                    setSelectedBuilding(targetEquip.buildingName);
                }
            } else if (uniqueSites.length > 1) {
                setSelectedSite('ALL_SITES');
            } else if (uniqueSites.length === 1) {
                setSelectedSite(uniqueSites[0]);
            }
        };

        const cachedEquip = queryClient.getQueryData<EquipmentDefinition[]>(
            EQUIPMENT_KEYS.all(user.uid, user.currentOrganizationId)
        );
        if (cachedEquip && cachedEquip.length > 0) {
            applyEquipmentList(cachedEquip);
            setLoading(false);
            return;
        }

        const fetchData = async () => {
            setLoading(true);
            try {
                const data = await StorageService.getEquipmentDefinitions(user.uid, user.currentOrganizationId);
                applyEquipmentList(data);
            } catch (error) {
                console.error("Failed to load equipment", error);
            } finally {
                setLoading(false);
            }
        };
        fetchData();
    }, [user.uid, user.currentOrganizationId, queryClient]);

    // Update Buildings based on Site
    useEffect(() => {
        if (selectedSite) {
            const siteBuildings = (selectedSite === 'ALL_SITES'
                ? allEquipment
                : allEquipment.filter(e => e.siteName === selectedSite)
            )
                .map(e => e.buildingName)
                .filter(Boolean);
            const uniqueBuildings = Array.from(new Set(siteBuildings));
            setBuildings(uniqueBuildings);

            // Only reset if currently selected building is no longer in the list (or if site just changed)
            // We can detect site change by tracking previous site, or simply check existence.
            // BUT, this effect runs on selectedSite change too. 
            // If selectedSite changes, we DO want to reset.
            // If allEquipment changes (e.g. update status), we DO NOT want to reset if valid.

            if (!selectedBuilding || (selectedBuilding !== 'ALL_BUILDINGS' && !uniqueBuildings.includes(selectedBuilding))) {
                setSelectedBuilding('ALL_BUILDINGS');
            }

            // Note: If selectedSite changed, uniqueBuildings would likely not contain the old selectedBuilding 
            // (unless different sites have same building names).
            // To be safer, we can rely on React's state. But simpliest fix for "Update Status" is:
            // Don't clear if valid.

        } else {
            setBuildings([]);
            setSelectedBuilding('');
        }
    }, [selectedSite, allEquipment]);

    // Update Equipment Names based on Site and Building
    useEffect(() => {
        if (!selectedSite) {
            setEquipmentNames([]);
            setSelectedEquipmentName('ALL_EQUIPMENT');
            setStatusFilter('ALL');
            return;
        }

        let filtered = selectedSite === 'ALL_SITES'
            ? [...allEquipment]
            : allEquipment.filter(e => e.siteName === selectedSite);
        if (selectedBuilding && selectedBuilding !== 'ALL_BUILDINGS') {
            filtered = filtered.filter(e => e.buildingName === selectedBuilding);
        }

        const names = Array.from(new Set(filtered.map(e => e.name))).filter(Boolean).sort();
        setEquipmentNames(names);

        // Reset if current selection is invalid
        if (selectedEquipmentName !== 'ALL_EQUIPMENT' && !names.includes(selectedEquipmentName)) {
            setSelectedEquipmentName('ALL_EQUIPMENT');
        }
    }, [selectedSite, selectedBuilding, allEquipment]);

    // Load Inspection Report if Building is selected
    useEffect(() => {
        const loadReportAndEquipment = async () => {
            if (selectedSite && selectedBuilding) {
                setLoading(true);
                try {
                    // 1. Filter Equipment List
                    let targetEquipment: EquipmentDefinition[] = selectedSite === 'ALL_SITES'
                        ? [...allEquipment]
                        : allEquipment.filter(e => e.siteName === selectedSite);

                    if (selectedBuilding !== 'ALL_BUILDINGS') {
                        targetEquipment = targetEquipment.filter(e => e.buildingName === selectedBuilding);
                    }

                    if (selectedEquipmentName && selectedEquipmentName !== 'ALL_EQUIPMENT') {
                        targetEquipment = targetEquipment.filter(e => e.name === selectedEquipmentName);
                    }
                    setFilteredEquipment(targetEquipment);

                    // 2. Find existing report for today
                    // Note: If ALL_BUILDINGS is selected, we might need to handle multiple reports or a "Site Wide" report?
                    // For now, let's keep report logic simple: If specific building, find its report.
                    // If ALL_BUILDINGS, maybe we don't load a specific single report but we can still inspect items?
                    // However, the current logic relies on `currentReport` for `getInspectionStatus`.
                    // If we are in "Show All", `currentReport` might be ambiguous if reports are per-building.
                    // Let's assume for this request that we want to see stats.
                    // If the user inspects an item in "Show All" mode, we need to know which report it belongs to.
                    // This is complex.
                    // A simpler approach requested by user: "Show stats based on screen".
                    // The checking logic might be per-item.
                    // Let's first enable the view.

                    // Allow inspecting items even without a single "currentReport" object bound to the view?
                    // The `handleSaveInspection` uses `currentReport` to save.
                    // If we are in ALL_BUILDINGS, we might need to find/create the report DYNAMICALLY for the item's building.
                    // For now, let's allow finding the report if building is specific.

                    if (selectedBuilding !== 'ALL_BUILDINGS') {
                        const reports = await StorageService.getTodayReports(user.uid, user.currentOrganizationId);
                        const today = new Date();
                        const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();

                        const existingReport = reports.find(r => {
                            return r.buildingName === selectedBuilding && (typeof r.date === 'number' ? r.date : new Date(r.date).getTime()) >= startOfDay;
                        });

                        if (existingReport) {
                            setCurrentReport(existingReport);
                        } else {
                            // Create draft for specific building
                            setCurrentReport({
                                id: 'draft_' + Date.now(),
                                userId: user.uid,
                                organizationId: user.currentOrganizationId,
                                buildingName: selectedBuilding,
                                inspectorName: user.displayName || 'Guest',
                                date: Date.now(),
                                items: [],
                                overallStatus: 'In Progress'
                            });
                        }
                    } else {
                        // In ALL_BUILDINGS mode, we might clear currentReport or set a dummy?
                        // If we clear it, `getInspectionStatus` returns 'UseFrequency', which is fine for list.
                        // But `handleSaveInspection` needs a report.
                        // We will need to adjust `handleSaveInspection` to find/create report based on ITEM's building.
                        setCurrentReport(null);
                        // Note: This effectively effectively means we can't "Resume" a draft report easily in this view for *new* items
                        // unless we change save logic.
                        // But user asked for "View and Stats". Let's get that working first.
                        // Actually, let's try to fetch ALL relevant reports for the site so we can show "Completed" status correctly?
                        // It's getting complicated. 
                        // Let's try to load ALL reports for the site to map the status correctly?
                        // Let's start with just the View & Stats update as requested.

                        // To show "Checked" status in ALL mode, we need to see if there are reports.
                        // Let's fetch all reports for this site today.
                        const reports = await StorageService.getTodayReports(user.uid, user.currentOrganizationId);
                        const today = new Date();
                        const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();

                        // Create a "Virtual" Combined Report for visualization
                        const siteReports = reports.filter(r =>
                            r.items && r.items.length > 0 && (typeof r.date === 'number' ? r.date : new Date(r.date).getTime()) >= startOfDay
                            // && allEquipment.some(e => e.siteName === selectedSite && e.buildingName === r.buildingName) // Rough check
                        );

                        // Merge items for display status
                        const combinedItems = siteReports.flatMap(r => r.items || []);

                        setCurrentReport({
                            id: 'virtual_site_report',
                            userId: user.uid,
                            buildingName: 'ALL_BUILDINGS',
                            inspectorName: user.displayName || 'Guest',
                            date: Date.now(),
                            items: combinedItems,
                            overallStatus: 'In Progress'
                        });
                    }
                    setReportLoadedKey(`${selectedSite}::${selectedBuilding}`);

                } catch (err) {
                    console.error(err);
                } finally {
                    setLoading(false);
                }
            } else {
                setFilteredEquipment([]);
                setCurrentReport(null);
            }
        };

        loadReportAndEquipment();
    }, [selectedSite, selectedBuilding, selectedEquipmentName, allEquipment, user.uid]); // Re-run if selection changes


    // Local helpers removed, using imported utils


    const getInspectionStatus = (equipId: string) => {
        // This function was used for Report Items, but for the LIST view, we now use Frequency Logic primarily.
        // However, we still need to know if there's an active draft report item for it.
        if (!currentReport) return 'UseFrequency';
        const found = (currentReport.items || []).find((i: any) => i.equipmentId === equipId);
        if (found) return found.status;
        return 'UseFrequency';
    };

    const getInspectionItem = (equipId: string) => {
        if (!currentReport) return undefined;
        return (currentReport.items || []).find((i: any) => i.equipmentId === equipId);
    }

    const handleSelectItem = (item: EquipmentDefinition) => {
        // Check if item is already in current report
        const inspectionItem = (currentReport?.items || []).find((i: any) => i.equipmentId === item.id);

        // Get frequency status
        const freqStatusRaw = getFrequencyStatus(item, lightSettings);
        const freqStatus = inspectionItem ? 'COMPLETED' : freqStatusRaw;

        // Block if already completed or unnecessary
        if (freqStatus === 'COMPLETED') {
            const savedTs = inspectionItem
                ? (inspectionItem.inspectionDate || (inspectionItem as any).timestamp || inspectionItem.lastUpdated)
                : item.lastInspectedDate;
            const timeStr = savedTs ? new Date(savedTs).toLocaleString() : '未知';

            if (isAdmin) {
                setAlertConfig({
                    isOpen: true,
                    title: '修改今日檢查紀錄',
                    message: `設備「${item.name}」今日已完成檢查\n\n檢查時間: ${timeStr}\n\n您具有【管理員權限】，可重新開啟填寫表單並覆蓋修正今日紀錄。`,
                    type: 'confirm',
                    confirmText: '✏️ 重新填寫並覆蓋',
                    cancelText: '取消',
                    onConfirm: () => {
                        setAlertConfig(prev => ({ ...prev, isOpen: false }));
                        openInspectionForm(item, inspectionItem?.forcedFromDueDate || null);
                    },
                    onCancel: () => {
                        setAlertConfig(prev => ({ ...prev, isOpen: false }));
                        if (isSingleMode) onBack();
                    }
                });
                return;
            }

            showAlert(
                `設備「${item.name}」今日已完成檢查\n\n檢查時間: ${timeStr}\n\n今日巡檢已建檔完成，不需重複檢查。`,
                '無法檢查'
            );
            return;
        }

        if (freqStatus === 'UNNECESSARY') {
            const dueDate = getNextInspectionDate(item);
            setAlertConfig({
                isOpen: true,
                title: '不需檢查',
                message: `設備「${item.name}」目前不需要檢查\n\n下次檢查日期: ${new Date(dueDate).toLocaleDateString()}\n\n⚠️ 強制檢查後，下次到期日將從今天重新起算。`,
                type: 'alert',
                secondaryText: '⚡ 強制檢查此設備',
                onSecondary: () => {
                    setAlertConfig(prev => ({ ...prev, isOpen: false }));
                    openInspectionForm(item, dueDate);
                },
                onConfirm: () => {
                    setAlertConfig(prev => ({ ...prev, isOpen: false }));
                    if (isSingleMode) onBack();
                }
            });
            return;
        }

        openInspectionForm(item, null);
    };

    const openInspectionForm = (item: EquipmentDefinition, forcedFrom: number | null) => {
        setForcedDueDate(forcedFrom);
        setInspectingItem(item);
        setInspectingTags(item.tags || []);
        setShowTagInput(false); // Reset to closed
        // Find existing draft in current report
        const existingInReport = (currentReport?.items || []).find((i: any) => i.equipmentId === item.id);

        if (existingInReport) {
            setActiveInspectionItem({ ...existingInReport });
        } else {
            // Initialize Defaults: Assume all boolean checks are Normal (true)
            const defaultCheckPoints: Record<string, any> = {};
            item.checkItems.forEach(ci => {
                if (ci.inputType !== 'number') {
                    defaultCheckPoints[ci.name] = true; // Default to Normal
                } else {
                    // For numbers, maybe leave empty? Or 0? Empty is safer to force input.
                    // defaultCheckPoints[ci.name] = ''; 
                }
            });

            setActiveInspectionItem({
                equipmentId: item.id,
                name: item.name,
                barcode: item.barcode,
                checkPoints: defaultCheckPoints, // Pre-filled defaults
                status: InspectionStatus.Normal, // Default Status
                notes: '',
                photos: [],
                checkResults: [], // Initialize empty
                lastUpdated: Date.now()
            });
        }
    };

    const handleBarcodeScanned = (barcode: string) => {
        // Close FIRST to remove backdrop
        setScannerOpen(false);
        // Small delay to ensure scanner cleanup
        setTimeout(() => {
            searchEquipmentByBarcode(barcode);
        }, 120);
    };

    const handleManualSearch = () => {
        if (manualInput.trim()) {
            searchEquipmentByBarcode(manualInput.trim());
        }
    };

    // 當從首頁掃碼進入（或跨棟掃碼自動切換場所/棟別）且當日報表載入就緒後，立即自動彈出該設備點檢表單
    useEffect(() => {
        const targetCode = pendingAutoInspectRef.current;
        if (!targetCode || loading || allEquipment.length === 0) return;

        const targetEquip = allEquipment.find(
            (e) =>
                (e.barcode || '').trim().toUpperCase() === targetCode ||
                e.id.trim().toUpperCase() === targetCode
        );

        if (!targetEquip) {
            pendingAutoInspectRef.current = null;
            if (searchParams.has('inspect')) {
                const next = new URLSearchParams(searchParams);
                next.delete('inspect');
                setSearchParams(next, { replace: true });
            }
            showAlert(`找不到設備編號「${targetCode}」，請確認條碼是否正確。`, '搜尋失敗');
            return;
        }

        const expectedSite = targetEquip.siteName || selectedSite;
        const expectedBuilding = targetEquip.buildingName || 'ALL_BUILDINGS';

        if (selectedSite !== expectedSite && selectedSite !== 'ALL_SITES') {
            setSelectedSite(expectedSite);
            return;
        }
        if (selectedBuilding !== expectedBuilding && selectedBuilding !== 'ALL_BUILDINGS') {
            setSelectedBuilding(expectedBuilding);
            return;
        }
        if (reportLoadedKey !== `${selectedSite}::${selectedBuilding}`) {
            return;
        }

        pendingAutoInspectRef.current = null;
        if (searchParams.has('inspect')) {
            const next = new URLSearchParams(searchParams);
            next.delete('inspect');
            setSearchParams(next, { replace: true });
        }
        handleSelectItem(targetEquip);
    }, [loading, allEquipment, selectedSite, selectedBuilding, reportLoadedKey, currentReport]);

    const searchEquipmentByBarcode = (barcode: string) => {
        const clean = (barcode || '').trim().toUpperCase();
        if (!clean) return;

        // 若相機在設備清冊剛載入完前就秒掃成功，先排入待開啟佇列，資料一就緒立即自動彈出點檢表單
        if (loading || allEquipment.length === 0) {
            pendingAutoInspectRef.current = clean;
            return;
        }

        const foundInCurrent = filteredEquipment.find(
            (e) => (e.barcode || '').trim().toUpperCase() === clean || e.id.trim().toUpperCase() === clean
        );
        if (foundInCurrent) {
            handleSelectItem(foundInCurrent);
            setManualInput('');
            return;
        }

        // 若該設備位於其他場所／建築物或被設備名稱篩選器隱藏，自動切換篩選並直接開啟點檢
        const foundGlobal = allEquipment.find(
            (e) => (e.barcode || '').trim().toUpperCase() === clean || e.id.trim().toUpperCase() === clean
        );
        if (foundGlobal) {
            setManualInput('');
            setSelectedEquipmentName('ALL_EQUIPMENT');
            setStatusFilter('ALL');
            pendingAutoInspectRef.current = clean;
            if (foundGlobal.siteName && foundGlobal.siteName !== selectedSite) {
                setSelectedSite(foundGlobal.siteName);
            }
            if (foundGlobal.buildingName && foundGlobal.buildingName !== selectedBuilding) {
                setSelectedBuilding(foundGlobal.buildingName);
            } else if (reportLoadedKey === `${selectedSite}::${selectedBuilding}`) {
                pendingAutoInspectRef.current = null;
                handleSelectItem(foundGlobal);
            }
            return;
        }

        showAlert(
            `找不到設備編號「${clean}」\n\n請確認設備編號是否輸入正確。`,
            '搜尋失敗'
        );
    };

    const handleSaveInspection = async () => {
        if (isSavingInspection) return;
        if (!inspectingItem || !activeInspectionItem) return;

        // Ensure notes and photo if abnormal
        if (activeInspectionItem.status === InspectionStatus.Abnormal) {
            if (!activeInspectionItem.notes.trim()) {
                showAlert('檢查結果異常，請務必填寫異常說明！', undefined, 'alert', true);
                abnormalSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            if (!(activeInspectionItem.abnormalPhotoUrl || activeInspectionItem.photoUrl)) {
                showAlert('檢查結果異常，請務必拍攝或上傳異常現場照片！', undefined, 'alert', true);
                abnormalSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
        }

        setIsSavingInspection(true);
        const now = Date.now();

        // Final tag check: Capture what is in the input box if not empty
        let finalTags = [...inspectingTags];
        const currentInput = tagInput.trim();
        if (currentInput) {
            const newTags = currentInput
                .split(/[,，;\s]+/)
                .map(t => normalizeTag(t))
                .filter(t => t !== '' && !finalTags.some(ft => normalizeTag(ft) === t));
            if (newTags.length > 0) {
                finalTags = [...finalTags, ...newTags];
            }
        }
        finalTags = Array.from(new Set(finalTags.map(t => normalizeTag(t)).filter(Boolean)));

        // Sanitize CheckPoints
        const sanitizedPoints: Record<string, any> = {};
        if (activeInspectionItem.checkPoints) {
            Object.entries(activeInspectionItem.checkPoints).forEach(([key, val]) => {
                if (key && key.trim() !== '' && val !== undefined) {
                    sanitizedPoints[key] = val;
                }
            });
        }

        // Generate Snapshot
        const checkResultsSnapshot = inspectingItem.checkItems?.map(ci => {
            const result: any = {
                name: ci.name,
                value: sanitizedPoints[ci.id] ?? sanitizedPoints[ci.name]
            };
            if (ci.inputType === 'number') {
                if (ci.thresholdMode === 'range') result.threshold = `${ci.val1}~${ci.val2}`;
                else if (ci.thresholdMode) result.threshold = `${ci.thresholdMode} ${ci.val1}`;
                if (ci.unit) result.unit = ci.unit;
            }
            return result;
        }) || [];

        const updatedItem: InspectionItem = {
            ...activeInspectionItem,
            name: inspectingItem.name,
            barcode: inspectingItem.barcode,
            tags: finalTags,
            checkFrequency: inspectingItem.checkFrequency,
            checkPoints: sanitizedPoints,
            checkResults: checkResultsSnapshot,
            inspectionDate: now,
            lastUpdated: now,
            ...(forcedDueDate ? { isForced: true, forcedFromDueDate: forcedDueDate } : {})
        };

        try {
            // Update Equipment Definition FIRST for reliability
            await StorageService.updateEquipmentDefinition({
                id: inspectingItem.id,
                tags: finalTags,
                lastInspectedDate: now,
                updatedAt: now
            });

            let reportTarget: InspectionReport | null = null;
            if (selectedBuilding === 'ALL_BUILDINGS' || selectedSite === 'ALL_SITES') {
                const itemBuilding = inspectingItem.buildingName;
                const reports = await StorageService.getTodayReports(user.uid, user.currentOrganizationId);
                const today = new Date();
                const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
                let foundReport = reports.find(r => r.buildingName === itemBuilding && (typeof r.date === 'number' ? r.date : new Date(r.date).getTime()) >= startOfDay);
                if (!foundReport) {
                    foundReport = {
                        id: `draft_${itemBuilding}_${now}`,
                        buildingName: itemBuilding,
                        organizationId: user.currentOrganizationId,
                        userId: user.uid,
                        inspectorName: user?.displayName || 'Guest',
                        items: [],
                        date: now,
                        overallStatus: 'In Progress'
                    };
                }
                reportTarget = foundReport;
            } else {
                reportTarget = currentReport!;
            }

            if (!reportTarget) throw new Error("Could not determine target report.");

            const newItems = [...(reportTarget.items || [])];
            const idx = newItems.findIndex((i: any) => i.equipmentId === inspectingItem.id);
            if (idx >= 0) newItems[idx] = { ...updatedItem, equipmentId: inspectingItem.id } as any;
            else newItems.push({ ...updatedItem, equipmentId: inspectingItem.id } as any);

            reportTarget.items = newItems;
            reportTarget.archived = updatedItem.status === InspectionStatus.Normal;

            const removeUndefined = (obj: any): any => {
                if (obj === null || obj === undefined) return null;
                if (Array.isArray(obj)) return obj.map(removeUndefined);
                if (typeof obj === 'object') {
                    const cleaned: any = {};
                    Object.keys(obj).forEach(key => {
                        const value = obj[key];
                        if (value !== undefined) cleaned[key] = removeUndefined(value);
                    });
                    return cleaned;
                }
                return obj;
            };

            const cleanedReport = removeUndefined(reportTarget);
            const isDraft = reportTarget.id.startsWith('draft_');

            if (isDraft) {
                const newId = await StorageService.saveReport(cleanedReport, user.uid, user.currentOrganizationId);
                reportTarget.id = newId;
                // Invalidate history queries to update Dashboard stats
                queryClient.invalidateQueries({ queryKey: HISTORY_KEYS.all(user.uid, user.currentOrganizationId, new Date().getFullYear()) });
                // Invalidate equipment queries to update status in other views
                queryClient.invalidateQueries({ queryKey: EQUIPMENT_KEYS.all(user.uid, user.currentOrganizationId) });
            } else {
                await StorageService.updateReport(cleanedReport);
                // Invalidate history queries to update Dashboard stats
                queryClient.invalidateQueries({ queryKey: HISTORY_KEYS.all(user.uid, user.currentOrganizationId, new Date().getFullYear()) });
                // Invalidate equipment queries to update status in other views
                queryClient.invalidateQueries({ queryKey: EQUIPMENT_KEYS.all(user.uid, user.currentOrganizationId) });
            }

            // Handle Abnormal Records
            if (updatedItem.status === InspectionStatus.Abnormal) {
                const abnormalItems: string[] = [];
                const abnormalDetails: string[] = [];
                const thresholdModes: string[] = [];

                inspectingItem.checkItems.forEach(ci => {
                    const val = sanitizedPoints[ci.id] || sanitizedPoints[ci.name];
                    if (ci.inputType === 'number') {
                        const num = parseFloat(String(val));
                        if (!isNaN(num) && ci.thresholdMode) {
                            let f = false;
                            if (ci.thresholdMode === 'range' && (num < (ci.val1 || 0) || num > (ci.val2 || 0))) f = true;
                            else if (ci.thresholdMode === 'gt' && num <= (ci.val1 || 0)) f = true;
                            else if (ci.thresholdMode === 'gte' && num < (ci.val1 || 0)) f = true;
                            else if (ci.thresholdMode === 'lt' && num >= (ci.val1 || 0)) f = true;
                            else if (ci.thresholdMode === 'lte' && num > (ci.val1 || 0)) f = true;

                            if (f) {
                                abnormalItems.push(ci.name);
                                abnormalDetails.push(`${num} ${ci.unit || ''}`);
                                thresholdModes.push(ci.thresholdMode);
                            }
                        }
                    } else if (val === false) {
                        abnormalItems.push(ci.name);
                        abnormalDetails.push(t('abnormal'));
                    }
                });

                await StorageService.saveAbnormalRecord(removeUndefined({
                    userId: user.uid,
                    equipmentId: inspectingItem.id,
                    equipmentName: inspectingItem.name,
                    barcode: inspectingItem.barcode,
                    siteName: inspectingItem.siteName,
                    buildingName: inspectingItem.buildingName,
                    inspectionDate: now,
                    abnormalItems: abnormalItems.length > 0 ? abnormalItems : ['未指定項目'],
                    abnormalValue: abnormalDetails.length > 0 ? abnormalDetails.join(', ') : undefined,
                    thresholdMode: thresholdModes.length > 0 ? thresholdModes.join(', ') : undefined,
                    abnormalReason: updatedItem.notes || '未填寫原因',
                    abnormalPhotoUrl: updatedItem.abnormalPhotoUrl || updatedItem.photoUrl || undefined,
                    photoUrl: updatedItem.abnormalPhotoUrl || updatedItem.photoUrl || undefined,
                    status: 'pending',
                    tags: finalTags,
                    createdAt: now,
                    updatedAt: now
                }), user.uid, user.currentOrganizationId);
            }

            // Update local state for immediate UI feedback (tags and lastInspectedDate)
            setAllEquipment(prev => prev.map(e => e.id === inspectingItem.id ? { ...e, tags: finalTags, lastInspectedDate: now } : e));
            setFilteredEquipment(prev => prev.map(e => e.id === inspectingItem.id ? { ...e, tags: finalTags, lastInspectedDate: now } : e));

            if ((selectedBuilding === 'ALL_BUILDINGS' || selectedSite === 'ALL_SITES') && currentReport) {
                const combined = [...currentReport.items];
                const eIdx = combined.findIndex((i: any) => i.equipmentId === inspectingItem.id);
                if (eIdx >= 0) combined[eIdx] = { ...updatedItem, equipmentId: inspectingItem.id } as any;
                else combined.push({ ...updatedItem, equipmentId: inspectingItem.id } as any);
                setCurrentReport({ ...currentReport, items: combined, id: reportTarget.id, updatedAt: now });
            } else {
                setCurrentReport({ ...cleanedReport, id: reportTarget.id, updatedAt: now });
            }

            const completedName = inspectingItem.name;
            setForcedDueDate(null);
            setInspectingItem(null);
            setActiveInspectionItem(null);
            setInspectingTags([]);
            setTagInput('');
            setShowTagInput(false);

            if (isSingleMode) {
                onSingleInspectCompleted?.(completedName);
                onBack();
                return;
            }

            showToast(`✅ 檢查完成！\n設備：${completedName}`);
        } catch (e: any) {
            console.error("Save failed:", e);
            showAlert(`儲存失敗：${e.message || '未知錯誤'}`, undefined, 'alert', true);
        } finally {
            setIsSavingInspection(false);
        }
    };

    return (
        <div className={isSingleMode ? 'text-slate-800' : 'flex flex-col h-full bg-gradient-to-br from-slate-200/90 via-slate-100 to-zinc-200/80 relative text-slate-800'}>
            {/* 首頁一次性掃碼點檢：載入當日報表瞬間的輕量遮罩，不渲染後方清單頁 */}
            {isSingleMode && !inspectingItem && !alertConfig.isOpen && (
                <div className="fixed inset-0 z-[75] bg-slate-900/55 backdrop-blur-xs flex items-center justify-center">
                    <div className="bg-white px-5 py-4 rounded-2xl shadow-2xl flex items-center gap-3">
                        <div className="w-5 h-5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                        <span className="text-sm font-bold text-slate-700">載入設備檢查項目中...</span>
                    </div>
                </div>
            )}

            {!isSingleMode && (
            <>
            {/* Header */}
            <div className="bg-white/95 backdrop-blur-md shadow-sm border-b border-slate-300/80 sticky top-0 z-40">
                <div className="max-w-7xl mx-auto px-4 py-3 flex items-center gap-3">
                    <button
                        onClick={onBack}
                        className="relative z-50 p-2 -ml-2 text-slate-700 hover:bg-slate-100 rounded-lg transition-colors w-10 h-10 flex items-center justify-center cursor-pointer"
                        aria-label="Back"
                    >
                        <ArrowLeft className="w-5 h-5" />
                    </button>
                    <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200/80 text-blue-600 flex items-center justify-center">
                        <ClipboardCheck className="w-4 h-4" />
                    </div>
                    <h1 className="font-extrabold text-lg text-slate-900 tracking-tight">{t('startInspection')}</h1>
                </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar">
                <div className="max-w-3xl mx-auto space-y-5">

                    {/* Filter Section */}
                    <div className="relative overflow-hidden bg-white p-5 pl-6 rounded-lg shadow-sm border border-slate-300/90 grid grid-cols-1 md:grid-cols-3 gap-5">
                        <div className="absolute inset-y-0 left-0 w-1.5 bg-blue-600" />
                        <div className="space-y-2">
                            <label className="text-xs font-bold text-slate-700 uppercase flex items-center tracking-wider">
                                <MapPin className="w-3.5 h-3.5 mr-1.5 text-blue-600" /> {t('selectLocation')}
                            </label>
                            <select
                                value={selectedSite}
                                onChange={(e) => setSelectedSite(e.target.value)}
                                className="w-full p-3 bg-slate-50 hover:bg-slate-100/70 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none transition-colors cursor-pointer shadow-inner"
                            >
                                <option value="">{t('pleaseSelect')}</option>
                                {sites.length > 1 && <option value="ALL_SITES">{t('all')}</option>}
                                {sites.map(s => <option key={s} value={s}>{s}</option>)}
                            </select>
                        </div>
                        <div className="space-y-2">
                            <label className="text-xs font-bold text-slate-700 uppercase flex items-center tracking-wider">
                                <Building2 className="w-3.5 h-3.5 mr-1.5 text-indigo-600" /> {t('selectBuilding')}
                            </label>
                            <select
                                value={selectedBuilding}
                                onChange={(e) => setSelectedBuilding(e.target.value)}
                                disabled={!selectedSite}
                                className="w-full p-3 bg-slate-50 hover:bg-slate-100/70 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none disabled:opacity-50 transition-colors cursor-pointer shadow-inner"
                            >
                                <option value="">{t('pleaseSelect')}</option>
                                <option value="ALL_BUILDINGS">{t('all')}</option>
                                {buildings.map(b => <option key={b} value={b}>{b}</option>)}
                            </select>
                        </div>
                        <div className="space-y-2">
                            <label className="text-xs font-bold text-slate-700 uppercase flex items-center tracking-wider">
                                <Box className="w-3.5 h-3.5 mr-1.5 text-amber-600" /> {t('equipmentName')}
                            </label>
                            <select
                                value={selectedEquipmentName}
                                onChange={(e) => setSelectedEquipmentName(e.target.value)}
                                disabled={!selectedSite}
                                className="w-full p-3 bg-slate-50 hover:bg-slate-100/70 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none disabled:opacity-50 transition-colors cursor-pointer shadow-inner"
                            >
                                <option value="ALL_EQUIPMENT">{t('all')}</option>
                                {equipmentNames.map(n => <option key={n} value={n}>{n}</option>)}
                            </select>
                        </div>
                    </div>

                    {/* Stats Section - Site Scope */}
                    {selectedSite && selectedBuilding && (
                        <div className="space-y-6">
                            {(() => {
                                // Calculate Stats based on currently FILTERED equipment (matches view)
                                // Use filteredEquipment instead of allEquipment
                                const targetEquipment = filteredEquipment;

                                // 統一使用 getItemCategory 計算 4 張狀態卡數字，確保與首頁及下方篩選清單 100% 一致
                                let needInspectionCount = 0;  // 紅色燈號 (PENDING，已排除待複檢異常)
                                let completedNormalCount = 0; // 已檢查且正常 (COMPLETED_NORMAL)
                                let abnormalCount = 0;        // 待複檢異常或本次檢出異常 (ABNORMAL)
                                let notNeededCount = 0;       // 綠色 + 黃色 (NOT_NEEDED)

                                targetEquipment.forEach(e => {
                                    const cat = getItemCategory(e);
                                    if (cat === 'PENDING') needInspectionCount++;
                                    else if (cat === 'ABNORMAL') abnormalCount++;
                                    else if (cat === 'COMPLETED_NORMAL') completedNormalCount++;
                                    else notNeededCount++;
                                });

                                return (
                                    <>
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-3.5">
                                            {/* 1. 需檢查 (PENDING) */}
                                            <div
                                                onClick={() => setStatusFilter(prev => prev === 'PENDING' ? 'ALL' : 'PENDING')}
                                                className={`p-3.5 pl-4 rounded-lg border border-l-[6px] text-left cursor-pointer select-none transition-all shadow-sm hover:shadow-md active:scale-[0.99] relative bg-white ${statusFilter === 'PENDING'
                                                        ? 'ring-2 ring-red-500 ring-offset-1 shadow-md border-red-400'
                                                        : 'border-slate-300/90 hover:border-red-400'
                                                    }`}
                                                style={{
                                                    borderLeftColor: lightSettings?.red?.color || '#ef4444',
                                                    backgroundColor: statusFilter === 'PENDING' ? `${lightSettings?.red?.color || '#ef4444'}14` : '#ffffff'
                                                }}
                                                title="點擊篩選需檢查設備（再點一次解除）"
                                            >
                                                <div className="flex items-center justify-between gap-1.5 mb-1">
                                                    <p className="text-xs font-bold uppercase tracking-wider" style={{ color: lightSettings?.red?.color || '#be123c' }}>{t('needInspection')}</p>
                                                    <span
                                                        className={`w-2 h-2 rounded-full ${statusFilter === 'PENDING' ? 'animate-pulse' : 'opacity-75'}`}
                                                        style={{ backgroundColor: lightSettings?.red?.color || '#ef4444' }}
                                                    />
                                                </div>
                                                <p className="text-2xl font-black text-slate-900 tabular-nums">{needInspectionCount}</p>
                                                <p className="text-[11px] text-slate-600 mt-1 font-semibold">
                                                    {statusFilter === 'PENDING' ? '已套用篩選 (點擊解除)' : '點擊過濾此項'}
                                                </p>
                                            </div>

                                            {/* 2. 已完成 (COMPLETED_NORMAL) */}
                                            <div
                                                onClick={() => setStatusFilter(prev => prev === 'COMPLETED_NORMAL' ? 'ALL' : 'COMPLETED_NORMAL')}
                                                className={`p-3.5 pl-4 rounded-lg border border-l-[6px] text-left cursor-pointer select-none transition-all shadow-sm hover:shadow-md active:scale-[0.99] relative bg-white ${statusFilter === 'COMPLETED_NORMAL'
                                                        ? 'ring-2 ring-blue-500 ring-offset-1 shadow-md border-blue-400'
                                                        : 'border-slate-300/90 hover:border-blue-400'
                                                    }`}
                                                style={{
                                                    borderLeftColor: '#3b82f6',
                                                    backgroundColor: statusFilter === 'COMPLETED_NORMAL' ? '#3b82f612' : '#ffffff'
                                                }}
                                                title="點擊篩選已完成設備（再點一次解除）"
                                            >
                                                <div className="flex items-center justify-between gap-1.5 mb-1">
                                                    <p className="text-xs font-bold uppercase tracking-wider text-blue-700">{t('completed')}</p>
                                                    <span className={`w-2 h-2 rounded-full ${statusFilter === 'COMPLETED_NORMAL' ? 'bg-blue-500 animate-pulse' : 'bg-blue-400/70'}`} />
                                                </div>
                                                <p className="text-2xl font-black text-slate-900 tabular-nums">{completedNormalCount}</p>
                                                <div className="flex items-center justify-between gap-2 mt-1">
                                                    <span className="text-[11px] text-slate-600 font-semibold">
                                                        {statusFilter === 'COMPLETED_NORMAL' ? '已套用篩選' : '點擊過濾'}
                                                    </span>
                                                    {completedNormalCount > 0 && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setShowCompletedModal(true);
                                                            }}
                                                            className="text-[11px] text-blue-700 hover:text-blue-900 font-bold underline inline-flex items-center gap-0.5"
                                                            title="彈窗查看已完成細項"
                                                        >
                                                            <span>明細</span>
                                                            <Eye className="w-3 h-3" />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>

                                            {/* 3. 異常 (ABNORMAL) */}
                                            <div
                                                onClick={() => setStatusFilter(prev => prev === 'ABNORMAL' ? 'ALL' : 'ABNORMAL')}
                                                className={`p-3.5 pl-4 rounded-lg border border-l-[6px] text-left cursor-pointer select-none transition-all shadow-sm hover:shadow-md active:scale-[0.99] relative bg-white ${statusFilter === 'ABNORMAL'
                                                        ? 'ring-2 ring-orange-500 ring-offset-1 shadow-md border-orange-400'
                                                        : 'border-slate-300/90 hover:border-orange-400'
                                                    }`}
                                                style={{
                                                    borderLeftColor: lightSettings?.abnormal?.color || '#f97316',
                                                    backgroundColor: statusFilter === 'ABNORMAL' ? `${lightSettings?.abnormal?.color || '#f97316'}14` : '#ffffff'
                                                }}
                                                title="點擊篩選異常設備（再點一次解除）"
                                            >
                                                <div className="flex items-center justify-between gap-1.5 mb-1">
                                                    <p className="text-xs font-bold uppercase tracking-wider" style={{ color: lightSettings?.abnormal?.color || '#c2410c' }}>{t('abnormal')}</p>
                                                    <span
                                                        className={`w-2 h-2 rounded-full ${statusFilter === 'ABNORMAL' ? 'animate-pulse' : 'opacity-75'}`}
                                                        style={{ backgroundColor: lightSettings?.abnormal?.color || '#f97316' }}
                                                    />
                                                </div>
                                                <p className="text-2xl font-black text-slate-900 tabular-nums">{abnormalCount}</p>
                                                <div className="flex items-center justify-between gap-2 mt-1">
                                                    <span className="text-[11px] text-slate-600 font-semibold">
                                                        {statusFilter === 'ABNORMAL' ? '已套用篩選' : '點擊過濾'}
                                                    </span>
                                                    {abnormalCount > 0 && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setShowAbnormalModal(true);
                                                            }}
                                                            className="text-[11px] text-orange-700 hover:text-orange-900 font-bold underline inline-flex items-center gap-0.5"
                                                            title="彈窗查看異常細項"
                                                        >
                                                            <span>明細</span>
                                                            <Eye className="w-3 h-3" />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>

                                            {/* 4. 不需檢查 (NOT_NEEDED) */}
                                            <div
                                                onClick={() => setStatusFilter(prev => prev === 'NOT_NEEDED' ? 'ALL' : 'NOT_NEEDED')}
                                                className={`p-3.5 pl-4 rounded-lg border border-l-[6px] text-left cursor-pointer select-none transition-all shadow-sm hover:shadow-md active:scale-[0.99] relative bg-white ${statusFilter === 'NOT_NEEDED'
                                                        ? 'ring-2 ring-emerald-600 ring-offset-1 shadow-md border-emerald-500'
                                                        : 'border-slate-300/90 hover:border-emerald-400'
                                                    }`}
                                                style={{
                                                    borderLeftColor: lightSettings?.green?.color || '#10b981',
                                                    backgroundColor: statusFilter === 'NOT_NEEDED' ? `${lightSettings?.green?.color || '#10b981'}14` : '#ffffff'
                                                }}
                                                title="點擊篩選不需檢查設備（再點一次解除）"
                                            >
                                                <div className="flex items-center justify-between gap-1.5 mb-1">
                                                    <p className="text-xs font-bold uppercase tracking-wider" style={{ color: lightSettings?.green?.color || '#065f46' }}>{t('notNeeded')}</p>
                                                    <span
                                                        className={`w-2 h-2 rounded-full ${statusFilter === 'NOT_NEEDED' ? 'animate-pulse' : 'opacity-75'}`}
                                                        style={{ backgroundColor: lightSettings?.green?.color || '#10b981' }}
                                                    />
                                                </div>
                                                <p className="text-2xl font-black text-slate-900 tabular-nums">{notNeededCount}</p>
                                                <p className="text-[11px] text-slate-600 mt-1 font-semibold">
                                                    {statusFilter === 'NOT_NEEDED' ? '已套用篩選 (點擊解除)' : '點擊過濾此項'}
                                                </p>
                                            </div>
                                        </div>
                                    </>
                                );
                            })()}
                        </div>
                    )}

                    {/* Quick Search Section */}
                    {selectedSite && selectedBuilding && (
                        <div className="relative overflow-hidden bg-white px-5 py-3.5 pl-6 rounded-lg shadow-sm border border-slate-300/90">
                            <div className="absolute inset-y-0 left-0 w-1.5 bg-indigo-600" />

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
                                {/* Barcode Scanner Button */}
                                <button
                                    onClick={() => setScannerOpen(true)}
                                    className="flex items-center justify-center gap-2 px-4 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded-xl transition-all shadow-md hover:shadow-lg active:scale-95 cursor-pointer"
                                >
                                    <ScanBarcode className="w-5 h-5" />
                                    <span className="font-bold">{t('scanBarcode')}</span>
                                </button>

                                {/* Manual Input */}
                                <div className="flex gap-2">
                                    <input
                                        type="text"
                                        value={manualInput}
                                        onChange={(e) => setManualInput(e.target.value.toUpperCase())}
                                        onKeyPress={(e) => e.key === 'Enter' && handleManualSearch()}
                                        placeholder={t('enterBarcodePlaceholder')}
                                        className="flex-1 px-4 py-3 bg-slate-50 border border-slate-300 rounded-xl text-base font-semibold text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none transition-colors uppercase shadow-inner"
                                        style={{ fontSize: '16px', textTransform: 'uppercase' }}
                                    />
                                    <button
                                        onClick={handleManualSearch}
                                        disabled={!manualInput.trim()}
                                        className="px-5 py-3 bg-slate-800 hover:bg-slate-900 text-white rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 font-bold cursor-pointer shadow-sm active:scale-95"
                                    >
                                        <Search className="w-4 h-4" />
                                        <span className="hidden sm:inline">{t('search')}</span>
                                    </button>
                                </div>
                            </div>

                            {/* 自定義標籤一鍵快篩（預設收合，點選展開，避免標籤多時撐高手機版面） */}
                            {(availableChecklistTags.length > 0 || selectedTagFilter) && (
                                <div className="mt-2.5 pt-2.5 border-t border-slate-200/80">
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                            <button
                                                type="button"
                                                onClick={() => setIsChecklistTagsOpen((prev) => !prev)}
                                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-extrabold border transition-all cursor-pointer active:scale-95 ${
                                                    isChecklistTagsOpen || selectedTagFilter
                                                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                                                }`}
                                            >
                                                <Tag className="w-3.5 h-3.5 text-indigo-600" />
                                                <span>標籤快篩 ({availableChecklistTags.length})</span>
                                                <ChevronDown
                                                    className={`w-3.5 h-3.5 transition-transform duration-200 ${
                                                        isChecklistTagsOpen ? 'rotate-180' : ''
                                                    }`}
                                                />
                                            </button>

                                            {selectedTagFilter && (
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedTagFilter(null)}
                                                    title="點擊取消此標籤篩選"
                                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-indigo-600 text-white border border-indigo-700 shadow-xs hover:bg-indigo-700 transition-all cursor-pointer"
                                                >
                                                    <span>#{selectedTagFilter}</span>
                                                    <X className="w-3 h-3" />
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {isChecklistTagsOpen && (
                                        <div className="mt-2 p-2 bg-slate-50/90 border border-slate-200/80 rounded-xl max-h-28 sm:max-h-36 overflow-y-auto flex items-center gap-1.5 flex-wrap">
                                            {availableChecklistTags.map(({ name, count }) => {
                                                const active = selectedTagFilter === name;
                                                return (
                                                    <button
                                                        key={name}
                                                        type="button"
                                                        onClick={() => {
                                                            const next = active ? null : name;
                                                            setSelectedTagFilter(next);
                                                            if (next) setIsChecklistTagsOpen(false);
                                                        }}
                                                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border transition-all cursor-pointer active:scale-95 ${
                                                            active
                                                                ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs'
                                                                : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-50'
                                                        }`}
                                                    >
                                                        <span>#{name}</span>
                                                        <span className={`px-1 rounded-full text-[10px] font-extrabold ${active ? 'bg-white/25 text-white' : 'bg-indigo-100 text-indigo-900'}`}>
                                                            {count}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    {/* Equipment List */}
                    {selectedSite && selectedBuilding ? (
                        <div className="space-y-3">
                            <div className="flex items-center justify-between ml-1">
                                <h3 className="font-extrabold text-slate-800 flex items-center text-sm sm:text-base">
                                    <LayoutGrid className="w-4 h-4 mr-2 text-slate-700" /> {t('equipmentList')}
                                    <span className="ml-2 text-xs font-bold text-slate-600 bg-slate-200/80 px-2 py-0.5 rounded-full">
                                        {displayedEquipment.length} / {filteredEquipment.length} 具
                                    </span>
                                </h3>
                                {statusFilter !== 'ALL' && (
                                    <button
                                        type="button"
                                        onClick={() => setStatusFilter('ALL')}
                                        className="flex items-center gap-1 px-3 py-1 bg-white hover:bg-slate-100 text-slate-800 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-sm border border-slate-300"
                                    >
                                        <span>顯示全部</span>
                                        <X className="w-3.5 h-3.5" />
                                    </button>
                                )}
                            </div>

                            {/* Active Filter Indicator Badge */}
                            {statusFilter !== 'ALL' && (
                                <div className="flex items-center justify-between p-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-700 shadow-sm">
                                    <div className="flex items-center gap-2">
                                        <span className="font-bold text-slate-600">當前狀態過濾：</span>
                                        <span className="px-2.5 py-0.5 rounded-full font-extrabold text-xs shadow-sm" style={{
                                            backgroundColor: statusFilter === 'PENDING' ? `${lightSettings?.red?.color || '#ef4444'}20` :
                                                statusFilter === 'COMPLETED_NORMAL' ? `${lightSettings?.completed?.color || '#10b981'}20` :
                                                    statusFilter === 'ABNORMAL' ? `${lightSettings?.abnormal?.color || '#f97316'}20` :
                                                        `${lightSettings?.green?.color || '#10b981'}20`,
                                            color: statusFilter === 'PENDING' ? (lightSettings?.red?.color || '#ef4444') :
                                                statusFilter === 'COMPLETED_NORMAL' ? (lightSettings?.completed?.color || '#10b981') :
                                                    statusFilter === 'ABNORMAL' ? (lightSettings?.abnormal?.color || '#f97316') :
                                                        (lightSettings?.green?.color || '#10b981')
                                        }}>
                                            {statusFilter === 'PENDING' ? '🔴 需檢查' :
                                                statusFilter === 'COMPLETED_NORMAL' ? '🔵 已完成 (正常)' :
                                                    statusFilter === 'ABNORMAL' ? '🟠 已檢查 (異常)' : '🟢 不需檢查'}
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setStatusFilter('ALL')}
                                        className="text-slate-400 hover:text-slate-700 underline text-xs font-medium cursor-pointer"
                                    >
                                        清除篩選
                                    </button>
                                </div>
                            )}

                            {displayedEquipment.length === 0 ? (
                                <div className="text-center py-10 bg-white rounded-xl border border-dashed border-slate-300 text-slate-400 space-y-2">
                                    <p className="text-sm font-medium">
                                        {statusFilter !== 'ALL' ? '在此篩選分類下無符合設備' : t('noMatchingEquipment')}
                                    </p>
                                    {statusFilter !== 'ALL' && (
                                        <button
                                            type="button"
                                            onClick={() => setStatusFilter('ALL')}
                                            className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition-all cursor-pointer"
                                        >
                                            切換回顯示全部
                                        </button>
                                    )}
                                </div>
                            ) : (
                                // 按燈號排序: 紅色需檢查 (PENDING) → 橘色異常待複檢 (ABNORMAL) → 黃色可檢查 (CAN_INSPECT) → 綠色不需檢 (UNNECESSARY) → 已完成 (COMPLETED)
                                [...displayedEquipment].sort((a, b) => {
                                    const getSortRank = (eq: EquipmentDefinition) => {
                                        const hasToday = (currentReport?.items || []).some((i: any) => i.equipmentId === eq.id);
                                        if (!hasToday && pendingAbnormalMap.has(eq.id)) return 2; // 異常待複檢排在需檢查之後
                                        const st = hasToday ? 'COMPLETED' : getFrequencyStatus(eq, lightSettings);
                                        if (st === 'PENDING') return 1;
                                        if (st === 'CAN_INSPECT') return 3;
                                        if (st === 'UNNECESSARY') return 4;
                                        return 5;
                                    };
                                    return getSortRank(a) - getSortRank(b);
                                }).map((item, index) => {
                                    const freqStatusRaw = getFrequencyStatus(item, lightSettings);

                                    // Check if item is in current report (active session)
                                    const inspectionItem = (currentReport?.items || []).find((i: any) => i.equipmentId === item.id);
                                    const isPendingAbnormal = !inspectionItem && pendingAbnormalMap.has(item.id);

                                    // Effective Status: If in current report, treat as COMPLETED. Else use database status.
                                    const freqStatus = inspectionItem ? 'COMPLETED' : freqStatusRaw;

                                    // Visual Logic
                                    let statusLabel = '需檢查';
                                    let statusColor = 'bg-red-100 text-red-500';
                                    let rowBorder = 'border-slate-300 hover:border-slate-400';
                                    let iconBg = 'bg-slate-300';
                                    let iconStyle: React.CSSProperties = {};
                                    let labelStyle: React.CSSProperties = {};
                                    let iconContent = null; // No number by default

                                    if (isPendingAbnormal) {
                                        statusLabel = '異常待複檢';
                                        statusColor = '';
                                        const abColor = lightSettings?.abnormal?.color || '#f97316';
                                        labelStyle = {
                                            backgroundColor: `${abColor}20`,
                                            color: lightSettings?.abnormal?.color || '#c2410c'
                                        };
                                        rowBorder = 'border-orange-300 border-l-4 border-l-orange-500 hover:border-orange-400 bg-gradient-to-r from-white via-orange-50/70 to-amber-50/60 shadow-sm';
                                        iconStyle = { backgroundColor: abColor };
                                        iconBg = '';
                                        iconContent = <span className="font-black text-sm">!</span>;
                                    } else if (freqStatus === 'COMPLETED') {
                                        const isAbnormal = inspectionItem?.status === InspectionStatus.Abnormal;
                                        if (isAbnormal) {
                                            statusLabel = '已檢查+異常';
                                            statusColor = ''; // Clear default tailwind classes
                                            labelStyle = {
                                                backgroundColor: `${lightSettings?.abnormal?.color || '#f97316'}20`,
                                                color: lightSettings?.abnormal?.color || '#c2410c'
                                            };
                                            rowBorder = 'border-orange-300 bg-orange-50/40';

                                            if (lightSettings?.abnormal?.color) {
                                                iconStyle = { backgroundColor: lightSettings.abnormal.color };
                                                iconBg = '';
                                            } else {
                                                iconBg = 'bg-orange-500';
                                            }
                                            iconContent = <span className="font-bold text-sm">!</span>;
                                        } else {
                                            statusLabel = '已檢查';
                                            statusColor = ''; // Clear default tailwind classes
                                            rowBorder = 'border-emerald-300 bg-emerald-50/40';

                                            // Normal Completed: Use custom color if set, otherwise default emerald
                                            if (lightSettings?.completed?.color) {
                                                iconStyle = { backgroundColor: lightSettings.completed.color };
                                                labelStyle = { backgroundColor: `${lightSettings.completed.color}20`, color: lightSettings.completed.color };
                                                iconBg = '';
                                            } else {
                                                iconBg = 'bg-emerald-600';
                                                iconStyle = {};
                                                labelStyle = { backgroundColor: '#10b98120', color: '#047857' }; // Default green
                                            }
                                            iconContent = <CheckCircle className="w-5 h-5 text-white" />;
                                        }
                                    } else if (freqStatus === 'CAN_INSPECT') {
                                        statusLabel = '可以檢查';
                                        statusColor = ''; // Clear default tailwind classes
                                        rowBorder = 'border-amber-300 hover:border-amber-400 bg-amber-50/20';
                                        if (lightSettings?.yellow?.color) {
                                            iconStyle = { backgroundColor: lightSettings.yellow.color };
                                            labelStyle = { backgroundColor: `${lightSettings.yellow.color}25`, color: '#b45309' };
                                            iconBg = '';
                                        } else {
                                            iconBg = 'bg-amber-400';
                                            labelStyle = { backgroundColor: '#facc1525', color: '#b45309' }; // Default yellow
                                        }
                                    } else if (freqStatus === 'UNNECESSARY') {
                                        statusLabel = '不須檢查';
                                        statusColor = ''; // Clear default tailwind classes
                                        rowBorder = 'border-emerald-200/80 border-l-4 border-l-emerald-500 hover:border-emerald-400 bg-gradient-to-r from-white via-slate-50/80 to-emerald-50/65 shadow-sm';
                                        if (lightSettings?.green?.color) {
                                            iconStyle = { backgroundColor: lightSettings.green.color };
                                            labelStyle = { backgroundColor: `${lightSettings.green.color}20`, color: '#047857' };
                                            iconBg = '';
                                        } else {
                                            iconBg = 'bg-emerald-600';
                                            labelStyle = { backgroundColor: '#10b98120', color: '#047857' }; // Default green
                                        }
                                    } else {
                                        // PENDING
                                        statusLabel = '需檢查'; // Ensure label is set
                                        statusColor = ''; // Clear default tailwind classes
                                        rowBorder = 'border-red-300 border-l-4 border-l-red-500 hover:border-red-400 bg-gradient-to-r from-white via-rose-50/80 to-red-100/65 shadow-sm'; // Ensure border is set
                                        if (lightSettings?.red?.color) {
                                            iconStyle = { backgroundColor: lightSettings.red.color };
                                            labelStyle = { backgroundColor: `${lightSettings.red.color}20`, color: '#b91c1c' };
                                            iconBg = '';
                                        } else {
                                            iconBg = 'bg-red-600';
                                            labelStyle = { backgroundColor: '#ef444420', color: '#b91c1c' }; // Default red
                                        }
                                    }

                                    // Lock Logic: 只有非管理員且已完成檢查時鎖定；管理員可點選重新填寫修改
                                    const isCompleted = freqStatus === 'COMPLETED';
                                    const isLocked = !isAdmin && isCompleted;

                                    return (
                                        <div key={item.id}
                                            onClick={() => {
                                                handleSelectItem(item);
                                            }}
                                            className={`bg-white p-4 sm:p-5 rounded-2xl border transition-all flex items-center justify-between shadow-[0_2px_8px_rgba(0,0,0,0.04)] relative overflow-hidden ${isLocked ? 'cursor-not-allowed opacity-80' : 'cursor-pointer hover:shadow-md hover:-translate-y-0.5'} ${rowBorder}`}
                                        >
                                            <div className="flex items-center gap-3.5">
                                                <span className="flex-shrink-0 text-slate-500 font-extrabold text-sm min-w-[1.5rem]">
                                                    {index + 1}.
                                                </span>
                                                <div
                                                    className={`w-7 h-7 rounded-full flex items-center justify-center text-white shrink-0 shadow-sm ${iconBg}`}
                                                    style={iconStyle}
                                                >
                                                    {freqStatus === 'COMPLETED' && inspectionItem?.status === InspectionStatus.Normal ? (
                                                        <CheckCircle className="w-4 h-4 text-white" />
                                                    ) : iconContent}
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1">
                                                        <h4 className="font-extrabold text-slate-900 text-sm sm:text-base leading-tight">
                                                            {item.name}
                                                        </h4>
                                                        {item.barcode && (
                                                            <span className="text-[11px] sm:text-xs text-slate-700 font-mono font-bold bg-slate-100 px-2 py-0.5 rounded leading-none shrink-0 border border-slate-300">
                                                                {item.barcode}
                                                            </span>
                                                        )}
                                                        {item.tags && item.tags.length > 0 && (
                                                            <div className="flex flex-wrap gap-1 shrink-0">
                                                                {item.tags.map(tag => {
                                                                    const clean = normalizeTag(tag);
                                                                    if (!clean) return null;
                                                                    const active = selectedTagFilter === clean;
                                                                    return (
                                                                        <button
                                                                            key={tag}
                                                                            type="button"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                setSelectedTagFilter(prev => (prev === clean ? null : clean));
                                                                            }}
                                                                            title={`點擊只顯示 #${clean} 設備`}
                                                                            className={`px-2 py-0.5 text-[10px] font-extrabold rounded-md border leading-none transition-all cursor-pointer ${
                                                                                active
                                                                                    ? 'bg-indigo-600 text-white border-indigo-700'
                                                                                    : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
                                                                            }`}
                                                                        >
                                                                            #{clean}
                                                                        </button>
                                                                    );
                                                                })}
                                                            </div>
                                                        )}
                                                        {isLocked && <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                                                        {isAdmin && isCompleted && (
                                                            <span className="px-1.5 py-0.5 bg-blue-50 text-blue-700 text-[10px] font-bold rounded border border-blue-200 shrink-0 flex items-center gap-1">
                                                                <Edit2 className="w-2.5 h-2.5" />
                                                                管理員可修改
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] font-medium text-slate-600">
                                                        {(selectedSite === 'ALL_SITES' || selectedBuilding === 'ALL_BUILDINGS') && (item.siteName || item.buildingName) && (
                                                            <div className="flex items-center gap-1 shrink-0 text-slate-700 bg-slate-100/90 px-1.5 py-0.5 rounded border border-slate-200/80 font-bold">
                                                                <Building2 className="w-3 h-3 text-indigo-600" />
                                                                <span>
                                                                    {selectedSite === 'ALL_SITES' && sites.length > 1
                                                                        ? [item.siteName, item.buildingName].filter(Boolean).join(' · ')
                                                                        : item.buildingName}
                                                                </span>
                                                            </div>
                                                        )}
                                                        <div className="flex items-center gap-1 shrink-0">
                                                            <CalendarClock className="w-3.5 h-3.5 text-slate-500" />
                                                            <span>下次: <span className="text-slate-900 font-bold">{new Date(getNextInspectionDate(item)).toLocaleDateString()}</span></span>
                                                        </div>
                                                        {item.lastInspectedDate && (
                                                            <div className="flex items-center gap-1 shrink-0">
                                                                <Clock className="w-3.5 h-3.5 text-slate-500" />
                                                                <span>最近: <span className="text-slate-900 font-bold">{new Date(item.lastInspectedDate).toLocaleDateString()}</span></span>
                                                            </div>
                                                        )}
                                                        {inspectionItem && (
                                                            <div className="flex items-center gap-1 shrink-0">
                                                                <CheckCircle className="w-3.5 h-3.5 text-blue-600" />
                                                                <span className="text-blue-700 font-bold">
                                                                    本次已檢: {new Date(inspectionItem.inspectionDate || (inspectionItem as any).timestamp || inspectionItem.lastUpdated || Date.now()).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                                                </span>
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>

                                            <div className="flex items-center gap-2.5 shrink-0">
                                                {/* Status Light Indicator (Right Side) */}
                                                {isPendingAbnormal ? (
                                                    <div
                                                        className="w-3.5 h-3.5 rounded-full shadow-md"
                                                        style={{
                                                            backgroundColor: lightSettings?.abnormal?.color || '#f97316',
                                                            boxShadow: `0 0 8px ${lightSettings?.abnormal?.color || '#f97316'}80`
                                                        }}
                                                    />
                                                ) : (
                                                    <>
                                                        {freqStatus === 'PENDING' && (
                                                            <div className="w-3.5 h-3.5 rounded-full shadow-md"
                                                                style={{ backgroundColor: lightSettings?.red?.color || '#ef4444', boxShadow: `0 0 8px ${lightSettings?.red?.color || '#ef4444'}80` }}></div>
                                                        )}
                                                        {freqStatus === 'CAN_INSPECT' && (
                                                            <div className="w-3.5 h-3.5 rounded-full shadow-md"
                                                                style={{ backgroundColor: lightSettings?.yellow?.color || '#facc15', boxShadow: `0 0 8px ${lightSettings?.yellow?.color || '#facc15'}80` }}></div>
                                                        )}
                                                        {freqStatus === 'UNNECESSARY' && (
                                                            <div className="w-3.5 h-3.5 rounded-full shadow-md"
                                                                style={{ backgroundColor: lightSettings?.green?.color || '#10b981', boxShadow: `0 0 8px ${lightSettings?.green?.color || '#10b981'}80` }}></div>
                                                        )}
                                                        {freqStatus === 'COMPLETED' && (() => {
                                                            const inspectionItem = (currentReport?.items || []).find((i: any) => i.equipmentId === item.id);
                                                            const isAbnormal = inspectionItem?.status === InspectionStatus.Abnormal;

                                                            if (isAbnormal) {
                                                                const color = lightSettings?.abnormal?.color || '#f97316';
                                                                return <div className="w-3.5 h-3.5 rounded-full shadow-md" style={{ backgroundColor: color, boxShadow: `0 0 8px ${color}80` }} />;
                                                            } else {
                                                                return <div className="w-3.5 h-3.5 rounded-full shadow-md" style={{ backgroundColor: lightSettings?.completed?.color || '#10b981', boxShadow: `0 0 8px ${lightSettings?.completed?.color || '#10b981'}80` }}></div>;
                                                            }
                                                        })()}
                                                    </>
                                                )}

                                                <span className={`px-3 py-1 rounded-full text-xs font-black shadow-sm ${statusColor}`} style={labelStyle}>
                                                    {statusLabel}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    ) : (
                        !loading && (
                            <div className="text-center py-12 text-slate-400 bg-white/50 rounded-2xl border-2 border-dashed border-slate-200">
                                <Search className="w-12 h-12 mx-auto mb-3 opacity-20" />
                                <p>{t('selectLocationAndBuilding')}</p>
                            </div>
                        )
                    )}

                </div>
            </div>
            </>
            )}

            {/* Modal for Inspection */}
            {inspectingItem && activeInspectionItem && (
                <div className="fixed inset-0 bg-slate-900/70 z-[80] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
                    <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl flex flex-col max-h-[90vh] animate-in zoom-in-95">
                        <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50 rounded-t-2xl">
                            <div>
                                <h3 className="font-bold text-lg text-slate-800">檢查: {inspectingItem.name}</h3>
                                <p className="text-xs text-slate-500">{inspectingItem.barcode}</p>
                            </div>
                            <button onClick={closeInspectionForm} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                                <X className="w-6 h-6" />
                            </button>
                        </div>

                        <div className="p-6 overflow-y-auto space-y-6">
                            {/* Tag Management & Equipment Photo Row */}
                            <div className="flex items-start justify-between gap-4">
                                <div className="flex-1 space-y-3">
                                    <div className="space-y-3">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-slate-500 uppercase flex items-center">
                                                <Tag className="w-4 h-4 mr-1.5" /> 設備標籤
                                            </label>
                                            <button
                                                onClick={() => setShowTagInput(!showTagInput)}
                                                className={`p-1 rounded-lg transition-all ${showTagInput ? 'bg-blue-100 text-blue-600' : 'bg-slate-100 text-slate-400 hover:text-blue-500 hover:bg-blue-50'}`}
                                                title="新增標籤"
                                            >
                                                <Plus className={`w-4 h-4 transition-transform duration-300 ${showTagInput ? 'rotate-45' : ''}`} />
                                            </button>
                                        </div>
                                        <div className="flex flex-wrap gap-2 mb-1 min-h-[32px]">
                                            {inspectingTags.map((tag, idx) => (
                                                <span
                                                    key={idx}
                                                    className="inline-flex items-center px-2 py-1 rounded-lg bg-blue-50 text-blue-700 text-xs font-bold border border-blue-100 group/tag transition-all hover:bg-blue-100"
                                                >
                                                    #{normalizeTag(tag)}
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
                                            <div className="space-y-2 animate-in slide-in-from-top-2 duration-200">
                                                {/* 既有標籤快選清單：列出廠區常用標籤供現場人員單手點選套用 */}
                                                {suggestedOrgTags.length > 0 && (
                                                    <div className="p-2 bg-blue-50/60 border border-blue-200/80 rounded-xl space-y-1.5">
                                                        <div className="text-[11px] font-extrabold text-blue-800 flex items-center justify-between">
                                                            <span>既有標籤快選（點選套用）</span>
                                                            <span className="text-[10px] font-semibold text-blue-600">{suggestedOrgTags.length} 個可用</span>
                                                        </div>
                                                        <div className="max-h-24 overflow-y-auto flex flex-wrap gap-1.5">
                                                            {suggestedOrgTags.map(({ name, count }) => (
                                                                <button
                                                                    key={name}
                                                                    type="button"
                                                                    onPointerDown={(e) => e.preventDefault()}
                                                                    onMouseDown={(e) => e.preventDefault()}
                                                                    onClick={() => {
                                                                        setInspectingTags((prev) =>
                                                                            prev.some((ft) => normalizeTag(ft) === name) ? prev : [...prev, name]
                                                                        );
                                                                        setTagInput('');
                                                                    }}
                                                                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-white hover:bg-blue-600 text-blue-800 hover:text-white border border-blue-200 hover:border-blue-700 shadow-2xs transition-colors cursor-pointer active:scale-95"
                                                                >
                                                                    <span>+ #{name}</span>
                                                                    <span className="text-[10px] opacity-75">({count})</span>
                                                                </button>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}

                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={tagInput}
                                                        autoFocus
                                                        onChange={(e) => setTagInput(e.target.value)}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter') {
                                                                e.preventDefault();
                                                                const val = tagInput.trim();
                                                                if (val) {
                                                                    const newTags = val
                                                                        .split(/[,，;\s]+/)
                                                                        .map(t => normalizeTag(t))
                                                                        .filter(t => t !== '' && !inspectingTags.some(ft => normalizeTag(ft) === t));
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
                                                                const newTags = val
                                                                    .split(/[,，;\s]+/)
                                                                    .map(t => normalizeTag(t))
                                                                    .filter(t => t !== '' && !inspectingTags.some(ft => normalizeTag(ft) === t));
                                                                if (newTags.length > 0) {
                                                                    setInspectingTags(prev => [...prev, ...newTags]);
                                                                }
                                                                setTagInput('');
                                                            }
                                                        }}
                                                        placeholder={t('addTagPlaceholder')}
                                                        className="w-full text-sm p-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all shadow-sm"
                                                    />
                                                    <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1 pointer-events-none">
                                                        <span className="text-[10px] font-bold text-slate-300 mr-1">{t('enterToSubmit')}</span>
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* 設備照片縮圖（若有照片則顯示於此，點選可放大） */}
                                {inspectingItem.photoUrl && (
                                    <div className="shrink-0 flex flex-col items-center">
                                        <div
                                            onClick={() => setPreviewPhotoUrl(inspectingItem.photoUrl!)}
                                            className="relative group cursor-pointer w-20 h-20 rounded-xl overflow-hidden border-2 border-slate-200 hover:border-blue-500 shadow-sm transition-all bg-slate-100"
                                            title="點擊放大查看設備照片"
                                        >
                                            <img
                                                src={inspectingItem.photoUrl}
                                                alt={inspectingItem.name}
                                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                                            />
                                            <div className="absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white text-xs font-bold gap-1">
                                                <Eye className="w-4 h-4" />
                                            </div>
                                        </div>
                                        <span className="text-[10px] text-slate-400 mt-1 font-medium">點選放大</span>
                                    </div>
                                )}
                            </div>

                            {/* Check Items */}
                            <div className="space-y-4">
                                <label className="text-xs font-bold text-slate-500 uppercase flex items-center">
                                    <ClipboardCheck className="w-4 h-4 mr-1.5" /> {t('checkItemsList')}
                                </label>
                                {inspectingItem.checkItems.map(ci => {
                                    const val = activeInspectionItem.checkPoints[ci.name];
                                    const isNum = ci.inputType === 'number';

                                    // Display Threshold Hint
                                    let hint = '';
                                    if (isNum && ci.thresholdMode) {
                                        if (ci.thresholdMode === 'range') hint = `${ci.val1} ~ ${ci.val2}`;
                                        else if (ci.thresholdMode === 'gt') hint = `> ${ci.val1}`;
                                        else if (ci.thresholdMode === 'gte') hint = `>= ${ci.val1}`;
                                        else if (ci.thresholdMode === 'lt') hint = `< ${ci.val1}`;
                                        else if (ci.thresholdMode === 'lte') hint = `<= ${ci.val1}`;
                                        if (ci.unit) hint += ` ${ci.unit}`;
                                    }

                                    return (
                                        <div key={ci.id} className={`p-4 border rounded-xl bg-white transition-all 
                                            ${activeInspectionItem.status === InspectionStatus.Abnormal && (isNum ? ( // If numeric and failed
                                                (ci.thresholdMode === 'range' && (parseFloat(String(val)) < (ci.val1 || 0) || parseFloat(String(val)) > (ci.val2 || 0))) ||
                                                (ci.thresholdMode === 'gt' && parseFloat(String(val)) <= (ci.val1 || 0)) ||
                                                (ci.thresholdMode === 'gte' && parseFloat(String(val)) < (ci.val1 || 0)) ||
                                                (ci.thresholdMode === 'lt' && parseFloat(String(val)) >= (ci.val1 || 0)) ||
                                                (ci.thresholdMode === 'lte' && parseFloat(String(val)) > (ci.val1 || 0))
                                            ) : ( // If boolean and failed
                                                val === false
                                            )) ? 'border-red-300 bg-red-50/20 shadow-sm' : 'border-slate-200 hover:border-blue-300'}`}>

                                            <div className="flex items-center justify-between mb-3">
                                                <span className="font-bold text-slate-700">{ci.name}</span>
                                                {hint && <span className="text-xs text-slate-500 font-mono bg-slate-100 px-2 py-0.5 rounded border border-slate-200">{hint}</span>}
                                            </div>

                                            {isNum ? (
                                                <div className="space-y-2">
                                                    {/* Threshold Spec Display */}
                                                    {(() => {
                                                        console.log('[Threshold Debug]', ci.name, '- mode:', ci.thresholdMode, 'val1:', ci.val1, 'val2:', ci.val2, 'unit:', ci.unit);
                                                        return (ci.val1 !== undefined || ci.val2 !== undefined) ? (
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
                                                        ) : null;
                                                    })()}

                                                    <div className="flex items-center gap-3">
                                                        <div className="relative flex-1">
                                                            <input
                                                                type="number"
                                                                value={val === undefined ? '' : val as number}
                                                                onChange={(e) => {
                                                                    const numStr = e.target.value;
                                                                    const num = parseFloat(numStr);
                                                                    const newPoints = { ...activeInspectionItem.checkPoints, [ci.name]: numStr === '' ? '' : num };

                                                                    // Validation Logic
                                                                    let itemFailed = false;
                                                                    if (numStr !== '' && !isNaN(num) && ci.thresholdMode) {
                                                                        if (ci.thresholdMode === 'range' && (num < (ci.val1 || 0) || num > (ci.val2 || 0))) itemFailed = true;
                                                                        else if (ci.thresholdMode === 'gt' && num <= (ci.val1 || 0)) itemFailed = true;
                                                                        else if (ci.thresholdMode === 'gte' && num < (ci.val1 || 0)) itemFailed = true;
                                                                        else if (ci.thresholdMode === 'lt' && num >= (ci.val1 || 0)) itemFailed = true;
                                                                        else if (ci.thresholdMode === 'lte' && num > (ci.val1 || 0)) itemFailed = true;
                                                                    }

                                                                    // Recalculate Global Status
                                                                    // If this item failed, Status must be Abnormal.
                                                                    // If this item passed, we need to check OTHER items to see if overall status can be Normal.
                                                                    let overallAbnormal = itemFailed;
                                                                    if (!itemFailed) {
                                                                        // Check other items
                                                                        inspectingItem.checkItems.forEach(other => {
                                                                            if (other.name === ci.name) return; // Skip current
                                                                            const otherVal = newPoints[other.name];
                                                                            if (other.inputType === 'number') {
                                                                                const oNum = parseFloat(String(otherVal));
                                                                                if (!isNaN(oNum) && other.thresholdMode) {
                                                                                    if (other.thresholdMode === 'range' && (oNum < (other.val1 || 0) || oNum > (other.val2 || 0))) overallAbnormal = true;
                                                                                    // ... simplified check for others
                                                                                }
                                                                            } else {
                                                                                if (otherVal === false) overallAbnormal = true; // Boolean logic: true=Pass (Normal), false=Fail (Abnormal)
                                                                                // Wait, previous logic was val=true meant "Qualified" (checked). 
                                                                                // User wants "Normal/Abnormal".
                                                                                // Let's store boolean: true = Normal, false = Abnormal.
                                                                            }
                                                                        });
                                                                    }

                                                                    setActiveInspectionItem(prev => ({
                                                                        ...prev!,
                                                                        checkPoints: newPoints,
                                                                        status: overallAbnormal ? InspectionStatus.Abnormal : prev!.status // Auto-set Abnormal, do not auto-clear to Normal if user manually set it? User logic: "Status is not needed". So Status IS derived.
                                                                        // Let's force derived status for now, or default to Normal if all pass.
                                                                        // Actually, if user says "Remove Status Selection", then status IS purely derived.
                                                                    }));

                                                                    // Better Approach: Update status based on ALL checks every change.
                                                                    const isStatsAbnormal = itemFailed || inspectingItem.checkItems.some(other => {
                                                                        if (other.name === ci.name) return false;
                                                                        const oVal = newPoints[other.name];
                                                                        if (other.inputType === 'number') return false; // Basic skip for now, simplified
                                                                        return oVal === false; // If stored as false=Abnormal
                                                                    });

                                                                    setActiveInspectionItem(prev => ({
                                                                        ...prev!,
                                                                        checkPoints: newPoints,
                                                                        status: isStatsAbnormal ? InspectionStatus.Abnormal : InspectionStatus.Normal
                                                                    }));
                                                                }}
                                                                placeholder="輸入數值"
                                                                className={`w-full p-2.5 bg-slate-50 border rounded-lg text-slate-900 focus:outline-none transition-colors 
                                                                ${(activeInspectionItem.status === InspectionStatus.Abnormal && (!val || (val as number) < 0)) ? 'border-red-500 focus:border-red-500' : 'border-slate-200 focus:border-blue-500'}`}
                                                            // Note: Input border logic simplified for now
                                                            />
                                                            {ci.unit && <span className="absolute right-3 top-2.5 text-slate-400 text-sm font-bold pointer-events-none">{ci.unit}</span>}
                                                        </div>
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="flex bg-slate-100 p-1 rounded-lg">
                                                    <button
                                                        onClick={() => {
                                                            const newPoints = { ...activeInspectionItem.checkPoints, [ci.name]: true }; // true = Normal

                                                            // Check Overall Status
                                                            const isAnyAbnormal = inspectingItem.checkItems.some(item => {
                                                                if (item.name === ci.name) return false; // current is Normal (true)
                                                                const v = newPoints[item.name];
                                                                if (item.inputType === 'number') { /* ... */ return false; } // simplified
                                                                return v === false;
                                                            });

                                                            setActiveInspectionItem(prev => ({
                                                                ...prev!,
                                                                checkPoints: newPoints,
                                                                status: isAnyAbnormal ? InspectionStatus.Abnormal : InspectionStatus.Normal
                                                            }));
                                                        }}
                                                        className={`flex-1 py-2 text-sm font-bold rounded-md transition-all flex items-center justify-center gap-2
                                                        ${val !== false ? 'bg-white text-green-700 shadow ring-1 ring-green-200' : 'text-slate-500 hover:bg-slate-200'}`}
                                                    >
                                                        <CheckCircle className="w-4 h-4" /> 正常
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            const newPoints = { ...activeInspectionItem.checkPoints, [ci.name]: false }; // false = Abnormal
                                                            setActiveInspectionItem(prev => ({
                                                                ...prev!,
                                                                checkPoints: newPoints,
                                                                status: InspectionStatus.Abnormal // Force Abnormal
                                                            }));
                                                        }}
                                                        className={`flex-1 py-2 text-sm font-bold rounded-md transition-all flex items-center justify-center gap-2
                                                        ${val === false ? 'bg-white text-red-700 shadow ring-1 ring-red-200' : 'text-slate-500 hover:bg-slate-200'}`}
                                                    >
                                                        <AlertTriangle className="w-4 h-4" /> 異常
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Notes & Abnormal Photo - Side-by-Side Red Box if Abnormal */}
                            {activeInspectionItem.status === InspectionStatus.Abnormal ? (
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
                                                value={activeInspectionItem.notes}
                                                onChange={(e) => setActiveInspectionItem({ ...activeInspectionItem, notes: e.target.value })}
                                                placeholder="請詳細描述異常原因..."
                                                className={`w-full flex-1 p-2.5 border rounded-xl text-sm focus:outline-none min-h-[104px] resize-none transition-colors text-slate-900 bg-white ${
                                                    !activeInspectionItem.notes.trim()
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

                                            {(activeInspectionItem.abnormalPhotoUrl || activeInspectionItem.photoUrl) ? (
                                                <div className="relative flex-1 min-h-[104px] rounded-xl overflow-hidden border-2 border-emerald-400 bg-white shadow-xs group">
                                                    <img
                                                        src={activeInspectionItem.abnormalPhotoUrl || activeInspectionItem.photoUrl}
                                                        alt="異常現場照片"
                                                        onClick={() => setPreviewPhotoUrl((activeInspectionItem.abnormalPhotoUrl || activeInspectionItem.photoUrl)!)}
                                                        className="w-full h-[104px] object-cover cursor-pointer hover:opacity-90 transition-opacity"
                                                        title="點擊放大檢視"
                                                    />
                                                    <button
                                                        type="button"
                                                        onClick={() => setActiveInspectionItem({ ...activeInspectionItem, abnormalPhotoUrl: undefined, photoUrl: undefined })}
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
                                        value={activeInspectionItem.notes}
                                        onChange={(e) => setActiveInspectionItem({ ...activeInspectionItem, notes: e.target.value })}
                                        placeholder="備註 (選填)"
                                        className="w-full p-3 border border-slate-200 focus:border-blue-500 rounded-xl text-sm focus:outline-none min-h-[72px] transition-colors text-slate-900"
                                    />
                                </div>
                            )}

                            {/* Numeric Validation Hint */}
                            {(() => {
                                const missingNumeric = inspectingItem.checkItems.filter(ci =>
                                    ci.inputType === 'number' &&
                                    (activeInspectionItem.checkPoints[ci.name] === '' || activeInspectionItem.checkPoints[ci.name] === undefined)
                                );
                                if (missingNumeric.length > 0) {
                                    return (
                                        <div className="p-3 bg-amber-50 border border-amber-100 rounded-xl flex items-start gap-2">
                                            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                                            <div>
                                                <p className="text-xs font-bold text-amber-700">請填寫所有數值項目</p>
                                                <p className="text-[10px] text-amber-600">尚有 {missingNumeric.length} 個數值欄位未填寫</p>
                                            </div>
                                        </div>
                                    );
                                }
                                return null;
                            })()}
                        </div>

                        <div className="p-4 border-t border-slate-100 bg-slate-50 rounded-b-2xl space-y-2.5">
                            {/* Sticky Bottom Reminder Banner when Abnormal & Incomplete */}
                            {activeInspectionItem.status === InspectionStatus.Abnormal &&
                                (!activeInspectionItem.notes.trim() || !(activeInspectionItem.abnormalPhotoUrl || activeInspectionItem.photoUrl)) && (
                                    <button
                                        type="button"
                                        onClick={() => abnormalSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                                        className="w-full px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-extrabold flex items-center justify-center shadow-md shadow-red-200 cursor-pointer transition-all active:scale-[0.99]"
                                    >
                                        <span className="flex items-center gap-1.5">
                                            <AlertTriangle className="w-4 h-4 shrink-0" />
                                            <span>
                                                異常必填未完成：
                                                {!activeInspectionItem.notes.trim() && !(activeInspectionItem.abnormalPhotoUrl || activeInspectionItem.photoUrl)
                                                    ? '請填寫「異常說明」並「拍攝照片」'
                                                    : !activeInspectionItem.notes.trim()
                                                        ? '請填寫「異常說明」'
                                                        : '請拍攝或上傳「異常照片」'}
                                            </span>
                                        </span>
                                    </button>
                                )}

                            <div className="flex gap-3">
                                <button
                                    onClick={closeInspectionForm}
                                    className="flex-1 py-3 text-slate-600 font-bold hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
                                >
                                    取消
                                </button>
                                <button
                                    onClick={handleSaveInspection}
                                    disabled={
                                        isSavingInspection ||
                                        isUploadingAbnormalPhoto ||
                                        (activeInspectionItem.status === InspectionStatus.Abnormal &&
                                            (!activeInspectionItem.notes.trim() || !(activeInspectionItem.abnormalPhotoUrl || activeInspectionItem.photoUrl))) ||
                                        inspectingItem.checkItems.some(ci =>
                                            ci.inputType === 'number' &&
                                            (activeInspectionItem.checkPoints[ci.name] === '' || activeInspectionItem.checkPoints[ci.name] === undefined)
                                        )
                                    }
                                    className="flex-1 py-3 bg-blue-600 text-white font-bold rounded-xl hover:bg-blue-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-lg hover:shadow-blue-200 active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
                                >
                                    {isSavingInspection ? (
                                        <>
                                            <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                                            <span>儲存中...</span>
                                        </>
                                    ) : (
                                        activeInspectionItem.status === InspectionStatus.Abnormal ? '確認異常並送出' : '完成檢查'
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                </div >
            )}

            {/* Barcode Scanner Modal */}
            {
                scannerOpen && (
                    <BarcodeScanner
                        onScanSuccess={handleBarcodeScanned}
                        onClose={() => setScannerOpen(false)}
                    />
                )
            }

            {/* Toast Notification */}
            {
                toastMsg && (
                    <div className="fixed bottom-6 left-1/2 transform -translate-x-1/2 z-[100] animate-in fade-in slide-in-from-bottom-5 duration-300 w-max">
                        <div className={`${toastMsg.type === 'error' ? 'bg-red-600' : 'bg-slate-800'} text-white px-6 py-3 rounded-full shadow-xl flex items-center gap-3 border border-white/20 backdrop-blur-md`}>
                            {toastMsg.type === 'error' ? <AlertTriangle className="w-5 h-5" /> : <CheckCircle className="w-5 h-5 text-emerald-400" />}
                            <span className="font-bold text-sm tracking-wide whitespace-pre-line">{toastMsg.text}</span>
                        </div>
                    </div>
                )
            }

            {/* Completed Records Modal */}
            {showCompletedModal && (() => {
                // Filter completed items and deduplicate by equipmentId
                const itemsMap = new Map();
                (currentReport?.items || []).forEach((item: any) => {
                    const isNormal = item.status === InspectionStatus.Normal ||
                        item.status === 'Normal' ||
                        item.status === '正常' ||
                        item.status === 'Pass' ||
                        item.status === 'OK';
                    if (isNormal) {
                        // Keep the latest record for each equipment
                        const existing = itemsMap.get(item.equipmentId);
                        if (!existing || (item.lastUpdated || 0) > (existing.lastUpdated || 0)) {
                            const equipment = filteredEquipment.find(e => e.id === item.equipmentId);
                            itemsMap.set(item.equipmentId, { ...item, equipment });
                        }
                    }
                });
                const completedItems = Array.from(itemsMap.values());

                return (
                    <div className="fixed inset-0 bg-slate-900/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
                        <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl flex flex-col max-h-[85vh] animate-in zoom-in-95">
                            <div className="p-5 border-b border-slate-100 flex justify-between items-center bg-emerald-50 rounded-t-2xl">
                                <div>
                                    <h3 className="font-bold text-lg text-emerald-800 flex items-center gap-2">
                                        <CheckCircle className="w-5 h-5" />
                                        {t('completed')} ({completedItems.length})
                                    </h3>
                                    <p className="text-xs text-emerald-600 mt-1">本次檢查階段已完成的項目</p>
                                </div>
                                <button
                                    onClick={() => setShowCompletedModal(false)}
                                    className="text-emerald-600 hover:text-emerald-800 hover:bg-emerald-100 p-2 rounded-full transition-colors"
                                >
                                    <X className="w-5 h-5" />
                                </button>
                            </div>

                            <div className="p-0 overflow-y-auto custom-scrollbar flex-1">
                                {completedItems.length === 0 ? (
                                    <div className="flex flex-col items-center justify-center h-48 text-slate-400">
                                        <CheckCircle className="w-12 h-12 mb-3 opacity-20" />
                                        <p>尚無已完成的檢查紀錄</p>
                                    </div>
                                ) : (
                                    <div className="divide-y divide-slate-100">
                                        {completedItems.map((item: any, idx: number) => {
                                            const itemId = item.equipmentId || `item-${idx}`;
                                            const isExpanded = expandedItems.has(itemId);

                                            const toggleExpand = () => {
                                                setExpandedItems(prev => {
                                                    const newSet = new Set(prev);
                                                    if (newSet.has(itemId)) {
                                                        newSet.delete(itemId);
                                                    } else {
                                                        newSet.add(itemId);
                                                    }
                                                    return newSet;
                                                });
                                            };

                                            return (
                                                <div key={itemId} className="transition-colors">
                                                    {/* Main Row - Clickable */}
                                                    <div
                                                        onClick={toggleExpand}
                                                        className="p-4 hover:bg-slate-50 cursor-pointer"
                                                    >
                                                        <div className="flex items-start justify-between gap-3">
                                                            <div className="flex-1">
                                                                <div className="flex items-center gap-2 mb-2">
                                                                    <span className="text-slate-400 font-bold text-sm">{idx + 1}.</span>
                                                                    <h4 className="font-bold text-slate-800">{item.name}</h4>
                                                                    {item.barcode && (
                                                                        <span className="text-xs text-slate-500 font-mono bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                                                            {item.barcode}
                                                                        </span>
                                                                    )}
                                                                    {/* Expand Indicator */}
                                                                    <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                                                                </div>
                                                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 ml-6">
                                                                    <div className="flex items-center gap-1">
                                                                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                                                                        <span>檢查時間: {new Date(item.lastUpdated || Date.now()).toLocaleString()}</span>
                                                                    </div>
                                                                    {item.equipment?.buildingName && (
                                                                        <div className="flex items-center gap-1">
                                                                            <MapPin className="w-3.5 h-3.5 text-slate-400" />
                                                                            <span>{item.equipment.buildingName}</span>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </div>
                                                            <div className="flex items-center gap-2 shrink-0">
                                                                <CheckCircle className="w-5 h-5 text-emerald-500" />
                                                                <span className="px-3 py-1 bg-emerald-50 text-emerald-700 rounded-full text-xs font-bold border border-emerald-200">
                                                                    正常
                                                                </span>
                                                                {item.isForced && (
                                                                    <span
                                                                        className="px-2 py-0.5 bg-amber-500/10 text-amber-700 border border-amber-300 rounded-full text-[11px] font-bold"
                                                                        title={item.forcedFromDueDate ? `原定到期日: ${new Date(item.forcedFromDueDate).toLocaleDateString()}` : '提前強制檢查'}
                                                                    >
                                                                        ⚡提前
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* Expanded Details */}
                                                    {isExpanded && (
                                                        <div className="px-4 pb-4 bg-slate-50/50 animate-in slide-in-from-top-2 duration-200">
                                                            <div className="ml-6 space-y-3">
                                                                {/* Check Results */}
                                                                {item.checkResults && item.checkResults.length > 0 && (
                                                                    <div className="bg-white rounded-lg p-3 border border-slate-200">
                                                                        <h5 className="text-xs font-bold text-slate-600 uppercase mb-2 flex items-center gap-1">
                                                                            <ClipboardList className="w-3.5 h-3.5" />
                                                                            檢查項目
                                                                        </h5>
                                                                        <div className="space-y-2">
                                                                            {item.checkResults.map((result: any, ridx: number) => (
                                                                                <div key={ridx} className="flex items-center justify-between text-sm">
                                                                                    <span className="text-slate-700 font-medium">{result.name}</span>
                                                                                    <div className="flex items-center gap-2">
                                                                                        {typeof result.value === 'boolean' ? (
                                                                                            result.value ? (
                                                                                                <span className="text-emerald-600 font-bold flex items-center gap-1">
                                                                                                    <CheckCircle className="w-3.5 h-3.5" />
                                                                                                    正常
                                                                                                </span>
                                                                                            ) : (
                                                                                                <span className="text-red-600 font-bold flex items-center gap-1">
                                                                                                    <X className="w-3.5 h-3.5" />
                                                                                                    異常
                                                                                                </span>
                                                                                            )
                                                                                        ) : (
                                                                                            <span className="font-bold text-slate-800">
                                                                                                {result.value} {result.unit || ''}
                                                                                                {result.threshold && (
                                                                                                    <span className="text-xs text-slate-500 ml-1">
                                                                                                        ({result.threshold})
                                                                                                    </span>
                                                                                                )}
                                                                                            </span>
                                                                                        )}
                                                                                    </div>
                                                                                </div>
                                                                            ))}
                                                                        </div>
                                                                    </div>
                                                                )}

                                                                {/* Notes */}
                                                                {item.notes && (
                                                                    <div className="bg-blue-50 rounded-lg p-3 border border-blue-200">
                                                                        <h5 className="text-xs font-bold text-blue-700 uppercase mb-1 flex items-center gap-1">
                                                                            <FileText className="w-3.5 h-3.5" />
                                                                            備註
                                                                        </h5>
                                                                        <p className="text-sm text-slate-700">{item.notes}</p>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end shrink-0">
                                <button
                                    onClick={() => setShowCompletedModal(false)}
                                    className="px-6 py-2.5 bg-slate-800 text-white rounded-xl font-bold hover:bg-slate-700 active:scale-95 transition-all shadow-lg shadow-slate-200"
                                >
                                    關閉
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Abnormal Records Modal */}
            {showAbnormalModal && (() => {
                // Filter abnormal items and deduplicate by equipmentId
                const itemsMap = new Map();
                (currentReport?.items || []).forEach((item: any) => {
                    const isAbnormal = item.status === InspectionStatus.Abnormal ||
                        item.status === 'Abnormal' ||
                        item.status === '異常' ||
                        item.status === 'Fail';
                    if (isAbnormal) {
                        // Keep the latest record for each equipment
                        const existing = itemsMap.get(item.equipmentId);
                        if (!existing || (item.lastUpdated || 0) > (existing.lastUpdated || 0)) {
                            const equipment = filteredEquipment.find(e => e.id === item.equipmentId);
                            itemsMap.set(item.equipmentId, { ...item, equipment });
                        }
                    }
                });
                // 同步併入目前場域內處於「待處理異常 (abnormalRecords)」的設備，使明細彈窗數量與上方異常卡片一致
                filteredEquipment.forEach((eq) => {
                    const pendingRec = pendingAbnormalMap.get(eq.id);
                    if (pendingRec && !itemsMap.has(eq.id)) {
                        itemsMap.set(eq.id, {
                            equipmentId: eq.id,
                            name: pendingRec.equipmentName || eq.name,
                            barcode: pendingRec.barcode || eq.barcode,
                            status: InspectionStatus.Abnormal,
                            lastUpdated: pendingRec.inspectionDate || pendingRec.updatedAt || pendingRec.createdAt,
                            notes: pendingRec.abnormalReason || pendingRec.notes || '',
                            checkResults: Array.isArray(pendingRec.abnormalItems)
                                ? pendingRec.abnormalItems.map((cName: string) => ({
                                      name: cName,
                                      value: pendingRec.abnormalValue !== undefined && pendingRec.abnormalValue !== ''
                                          ? pendingRec.abnormalValue
                                          : false,
                                  }))
                                : [],
                            equipment: eq,
                        });
                    }
                });
                const abnormalItems = Array.from(itemsMap.values());

                return (
                    <div className="fixed inset-0 bg-slate-900/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
                        <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl flex flex-col max-h-[85vh] animate-in zoom-in-95">
                            <div className="p-5 border-b border-slate-100 flex justify-between items-center bg-orange-50 rounded-t-2xl">
                                <div>
                                    <h3 className="font-bold text-lg text-orange-800 flex items-center gap-2">
                                        <AlertTriangle className="w-5 h-5" />
                                        {t('abnormal')} ({abnormalItems.length})
                                    </h3>
                                    <p className="text-xs text-orange-600 mt-1">本次檢查階段發現異常的項目</p>
                                </div>
                                <button
                                    onClick={() => {
                                        setShowAbnormalModal(false);
                                        setExpandedItems(new Set());
                                    }}
                                    className="text-orange-600 hover:text-orange-800 hover:bg-orange-100 p-2 rounded-full transition-colors"
                                >
                                    <X className="w-5 h-5" />
                                </button>
                            </div>

                            <div className="p-0 overflow-y-auto custom-scrollbar flex-1">
                                {abnormalItems.length === 0 ? (
                                    <div className="flex flex-col items-center justify-center h-48 text-slate-400">
                                        <AlertTriangle className="w-12 h-12 mb-3 opacity-20" />
                                        <p>尚無異常的檢查紀錄</p>
                                    </div>
                                ) : (
                                    <div className="divide-y divide-slate-100">
                                        {abnormalItems.map((item: any, idx: number) => {
                                            const itemId = item.equipmentId || `abnormal-${idx}`;
                                            const isExpanded = expandedItems.has(itemId);

                                            const toggleExpand = () => {
                                                setExpandedItems(prev => {
                                                    const newSet = new Set(prev);
                                                    if (newSet.has(itemId)) {
                                                        newSet.delete(itemId);
                                                    } else {
                                                        newSet.add(itemId);
                                                    }
                                                    return newSet;
                                                });
                                            };

                                            return (
                                                <div key={itemId} className="transition-colors">
                                                    {/* Main Row - Clickable */}
                                                    <div
                                                        onClick={toggleExpand}
                                                        className="p-4 hover:bg-slate-50 cursor-pointer"
                                                    >
                                                        <div className="flex items-start justify-between gap-3">
                                                            <div className="flex-1">
                                                                <div className="flex items-center gap-2 mb-2">
                                                                    <span className="text-slate-400 font-bold text-sm">{idx + 1}.</span>
                                                                    <h4 className="font-bold text-slate-800">{item.name}</h4>
                                                                    {item.barcode && (
                                                                        <span className="text-xs text-slate-500 font-mono bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                                                            {item.barcode}
                                                                        </span>
                                                                    )}
                                                                    {/* Expand Indicator */}
                                                                    <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                                                                </div>
                                                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 ml-6">
                                                                    <div className="flex items-center gap-1">
                                                                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                                                                        <span>檢查時間: {new Date(item.lastUpdated || Date.now()).toLocaleString()}</span>
                                                                    </div>
                                                                    {item.equipment?.buildingName && (
                                                                        <div className="flex items-center gap-1">
                                                                            <MapPin className="w-3.5 h-3.5 text-slate-400" />
                                                                            <span>{item.equipment.buildingName}</span>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </div>
                                                            <div className="flex items-center gap-2 shrink-0">
                                                                <AlertTriangle className="w-5 h-5 text-orange-500" />
                                                                <span className="px-3 py-1 bg-orange-50 text-orange-700 rounded-full text-xs font-bold border border-orange-200">
                                                                    異常
                                                                </span>
                                                                {item.isForced && (
                                                                    <span
                                                                        className="px-2 py-0.5 bg-amber-500/10 text-amber-700 border border-amber-300 rounded-full text-[11px] font-bold"
                                                                        title={item.forcedFromDueDate ? `原定到期日: ${new Date(item.forcedFromDueDate).toLocaleDateString()}` : '提前強制檢查'}
                                                                    >
                                                                        ⚡提前
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* Expanded Details */}
                                                    {isExpanded && (
                                                        <div className="px-4 pb-4 bg-slate-50/50 animate-in slide-in-from-top-2 duration-200">
                                                            <div className="ml-6 space-y-3">
                                                                {/* Check Results */}
                                                                {item.checkResults && item.checkResults.length > 0 && (
                                                                    <div className="bg-white rounded-lg p-3 border border-slate-200">
                                                                        <h5 className="text-xs font-bold text-slate-600 uppercase mb-2 flex items-center gap-1">
                                                                            <ClipboardList className="w-3.5 h-3.5" />
                                                                            檢查項目
                                                                        </h5>
                                                                        <div className="space-y-2">
                                                                            {item.checkResults.map((result: any, ridx: number) => (
                                                                                <div key={ridx} className="flex items-center justify-between text-sm">
                                                                                    <span className="text-slate-700 font-medium">{result.name}</span>
                                                                                    <div className="flex items-center gap-2">
                                                                                        {typeof result.value === 'boolean' ? (
                                                                                            result.value ? (
                                                                                                <span className="text-emerald-600 font-bold flex items-center gap-1">
                                                                                                    <CheckCircle className="w-3.5 h-3.5" />
                                                                                                    正常
                                                                                                </span>
                                                                                            ) : (
                                                                                                <span className="text-red-600 font-bold flex items-center gap-1">
                                                                                                    <X className="w-3.5 h-3.5" />
                                                                                                    異常
                                                                                                </span>
                                                                                            )
                                                                                        ) : (
                                                                                            <span className="font-bold text-slate-800">
                                                                                                {result.value} {result.unit || ''}
                                                                                                {result.threshold && (
                                                                                                    <span className="text-xs text-slate-500 ml-1">
                                                                                                        ({result.threshold})
                                                                                                    </span>
                                                                                                )}
                                                                                            </span>
                                                                                        )}
                                                                                    </div>
                                                                                </div>
                                                                            ))}
                                                                        </div>
                                                                    </div>
                                                                )}

                                                                {/* Notes */}
                                                                {item.notes && (
                                                                    <div className="bg-blue-50 rounded-lg p-3 border border-blue-200">
                                                                        <h5 className="text-xs font-bold text-blue-700 uppercase mb-1 flex items-center gap-1">
                                                                            <FileText className="w-3.5 h-3.5" />
                                                                            備註
                                                                        </h5>
                                                                        <p className="text-sm text-slate-700">{item.notes}</p>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end shrink-0">
                                <button
                                    onClick={() => {
                                        setShowAbnormalModal(false);
                                        setExpandedItems(new Set());
                                    }}
                                    className="px-6 py-2.5 bg-slate-800 text-white rounded-xl font-bold hover:bg-slate-700 active:scale-95 transition-all shadow-lg shadow-slate-200"
                                >
                                    關閉
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Custom Alert Modal for Checklist */}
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
                                <ImageIcon className="w-4 h-4 text-blue-400" />
                                {inspectingItem?.name} ({inspectingItem?.barcode}) - 設備實體照片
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
        </div >
    );
};


export default ChecklistInspection;
