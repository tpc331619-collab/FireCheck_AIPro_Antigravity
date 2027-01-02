import React, { useState, useEffect, useMemo } from 'react';
import { ArrowLeft, Building2, MapPin, QrCode, Calendar, Search, X, Database, Edit2, Copy, Trash2, Download, CheckCircle, AlertCircle, Image, Globe, CalendarClock, ChevronDown, Box, Printer, Tag } from 'lucide-react';
import BarcodePrintModal from './BarcodePrintModal';
import EquipmentPassportModal from './EquipmentPassportModal';
import { EquipmentDefinition, UserProfile, LightSettings, SystemSettings } from '../types';
import { useLanguage } from '../contexts/LanguageContext';
import { useEquipment, useLightSettings, useSystemSettings, useDeleteEquipment, useSaveEquipment, useBatchUpdateEquipment, useBatchDeleteEquipment } from '../hooks/useSystemData';
// import { calculateNextInspectionDate, getInspectionStatus } from '../utils/dateUtils'; // Deprecated for this view
import { getFrequencyStatus, getNextInspectionDate } from '../utils/inspectionUtils';
import QRCode from 'qrcode';
import { ref, getMetadata } from 'firebase/storage';
import { storage } from '../services/firebase';

interface MyEquipmentProps {
  user: UserProfile;
  selectedSite: string | null;
  selectedBuilding: string | null;
  onFilterChange: (site: string | null, building: string | null) => void;
  onBack: () => void;
  onEdit: (item: EquipmentDefinition) => void;
  initialQuery?: string;
  systemSettings?: SystemSettings; // Avoiding circular dependency or strict type for now, used for permissions
}

const MyEquipment: React.FC<MyEquipmentProps> = ({
  user,
  selectedSite,
  selectedBuilding,
  onFilterChange,
  onBack,
  onEdit,
  initialQuery,
  systemSettings,
}) => {
  const { t, language } = useLanguage();
  const isAdmin = user.role === 'admin' || user.email?.toLowerCase() === 'b28803078@gmail.com';

  const { data: fetchedSettings } = useSystemSettings();
  const activeSettings = systemSettings || fetchedSettings;

  // Permission Checks
  const canEdit = isAdmin || activeSettings?.allowInspectorEditEquipment !== false;
  const canCopy = isAdmin || activeSettings?.allowInspectorCopyEquipment !== false;
  const canDelete = isAdmin || activeSettings?.allowInspectorDeleteEquipment !== false;
  const canViewBarcode = isAdmin || activeSettings?.allowInspectorShowBarcode !== false;
  const canViewImage = isAdmin || activeSettings?.allowInspectorShowImage !== false;
  const canBatch = isAdmin || activeSettings?.allowInspectorBatchOperations === true;

  // React Query Hooks
  const { data: allEquipment = [], isLoading: equipmentLoading } = useEquipment(user);
  const { data: lightSettings } = useLightSettings(user);

  const loading = equipmentLoading;

  // Mutations
  const deleteMutation = useDeleteEquipment(user);
  const saveMutation = useSaveEquipment(user);
  const batchUpdateMutation = useBatchUpdateEquipment(user);
  const batchDeleteMutation = useBatchDeleteEquipment(user);


  // Search & Tag Quick-Filter State
  const [searchQuery, setSearchQuery] = useState(initialQuery || '');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [isTagDrawerOpen, setIsTagDrawerOpen] = useState(false);

  const normalizeTag = (raw: string) => (raw || '').replace(/^#+/, '').trim();

  // 基礎清單數據
  const [sites, setSites] = useState<string[]>([]);
  const [buildings, setBuildings] = useState<string[]>([]);
  const [filteredEquipment, setFilteredEquipment] = useState<EquipmentDefinition[]>([]);

  // New Equipment Name Filter State
  const [equipmentNames, setEquipmentNames] = useState<string[]>([]);
  const [selectedEquipmentName, setSelectedEquipmentName] = useState<string>('');

  // 自動彙整目前範圍內所有自定義標籤與數量，供一鍵點擊快篩
  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    const pool = allEquipment.filter(
      (e) =>
        (!selectedSite || selectedSite === 'ALL_SITES' || e.siteName === selectedSite) &&
        (!selectedBuilding || e.buildingName === selectedBuilding) &&
        (!selectedEquipmentName || e.name === selectedEquipmentName)
    );

    pool.forEach((e) => {
      (e.tags || []).forEach((t) => {
        const clean = normalizeTag(t);
        if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
      });
    });

    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [allEquipment, selectedSite, selectedBuilding, selectedEquipmentName]);

  // UI State for QR Popup
  const [viewQr, setViewQr] = useState<{ url: string, name: string, barcode: string, buildingName?: string, siteName?: string } | null>(null);

  // UI State for Photo Popup
  const [viewPhoto, setViewPhoto] = useState<{ url: string, name: string } | null>(null);
  const [viewPhotoSize, setViewPhotoSize] = useState<string | null>(null);

  useEffect(() => {
    if (!viewPhoto?.url) {
      setViewPhotoSize(null);
      return;
    }
    let cancelled = false;
    setViewPhotoSize(null);

    const formatBytes = (bytes: number): string => {
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
      return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    };

    const resolveSize = async () => {
      const url = viewPhoto.url;
      // 1. data: URI（如 Demo SVG 或 Base64）直接計算位元組數
      if (url.startsWith('data:')) {
        const commaIdx = url.indexOf(',');
        const payload = commaIdx >= 0 ? url.slice(commaIdx + 1) : url;
        const bytes = url.includes(';base64,')
          ? Math.floor((payload.length * 3) / 4)
          : new Blob([decodeURIComponent(payload)]).size;
        if (!cancelled) setViewPhotoSize(formatBytes(bytes));
        return;
      }

      // 2. Firebase Storage 網址直接讀 Metadata（零下載流量、最精準）
      if (storage && url.includes('firebasestorage.googleapis.com')) {
        try {
          const meta = await getMetadata(ref(storage, url));
          if (!cancelled && typeof meta.size === 'number') {
            setViewPhotoSize(formatBytes(meta.size));
            return;
          }
        } catch {
          // fallback to HEAD
        }
      }

      // 3. 一般外部網址嘗試 HEAD 讀取 Content-Length
      try {
        const res = await fetch(url, { method: 'HEAD' });
        const len = Number(res.headers.get('content-length'));
        if (!cancelled && Number.isFinite(len) && len > 0) {
          setViewPhotoSize(formatBytes(len));
        }
      } catch {
        // 跨域未開放 Content-Length 時略過不顯示
      }
    };

    resolveSize();
    return () => {
      cancelled = true;
    };
  }, [viewPhoto?.url]);

  // UI State for Delete Confirmation
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string, name: string } | null>(null);

  // UI State for Toast Notification
  const [toastMsg, setToastMsg] = useState<{ text: string, type: 'success' | 'error' } | null>(null);

  // Selection State
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isBatchMode, setIsBatchMode] = useState(false);

  // Batch Action Modals
  const [batchModal, setBatchModal] = useState<'frequency' | 'move' | 'delete' | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [newFrequency, setNewFrequency] = useState('1_MONTH');
  const [moveSite, setMoveSite] = useState('');
  const [moveBuilding, setMoveBuilding] = useState('');
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [passportEquipment, setPassportEquipment] = useState<EquipmentDefinition | null>(null);

  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToastMsg({ text, type });
    // 自動消失
    setTimeout(() => setToastMsg(null), 3000);
  };

  useEffect(() => {
    if (allEquipment.length > 0) {
      const uniqueSites = Array.from(new Set(allEquipment.map(item => item.siteName))).filter(Boolean);
      setSites(uniqueSites);

      // Only set if not already set and we have data
      if (!selectedSite && uniqueSites.length > 0 && !searchQuery) {
        onFilterChange(uniqueSites.length > 1 ? 'ALL_SITES' : uniqueSites[0], null);
      }
    }
  }, [allEquipment, selectedSite, onFilterChange, searchQuery]);

  // 當數據或篩選 site 改變時，更新可用建築物清單
  useEffect(() => {
    if (selectedSite) {
      const siteBuildings = (selectedSite === 'ALL_SITES'
        ? allEquipment
        : allEquipment.filter(e => e.siteName === selectedSite)
      )
        .map(e => e.buildingName)
        .filter(Boolean);
      setBuildings(Array.from(new Set(siteBuildings)));
    } else {
      setBuildings([]);
    }
  }, [selectedSite, allEquipment]);

  // Update Equipment Names based on Site/Building
  useEffect(() => {
    if (selectedSite) {
      let filtered = selectedSite === 'ALL_SITES'
        ? [...allEquipment]
        : allEquipment.filter(e => e.siteName === selectedSite);
      if (selectedBuilding) {
        filtered = filtered.filter(e => e.buildingName === selectedBuilding);
      }
      const names = Array.from(new Set(filtered.map(e => e.name))).filter(Boolean).sort();
      setEquipmentNames(names);

      // Reset logic: if selected name is no longer valid, reset it
      if (selectedEquipmentName && !names.includes(selectedEquipmentName)) {
        setSelectedEquipmentName('');
      }
    } else {
      setEquipmentNames([]);
      setSelectedEquipmentName('');
    }
  }, [selectedSite, selectedBuilding, allEquipment]);

  // 當篩選條件或總表改變時，計算過濾後的列表
  useEffect(() => {
    const queryStr = typeof searchQuery === 'string' ? searchQuery : '';
    const hasQuery = Boolean(queryStr.trim());
    const cleanQuery = queryStr.toLowerCase().trim().replace(/^#+/, '');

    let base: EquipmentDefinition[] = [];
    if (hasQuery) {
      const rawLower = queryStr.toLowerCase().trim();
      base = allEquipment.filter(
        (e) =>
          e.barcode.toLowerCase().includes(rawLower) ||
          e.name.toLowerCase().includes(rawLower) ||
          (cleanQuery &&
            e.tags &&
            e.tags.some((tag) => normalizeTag(tag).toLowerCase().includes(cleanQuery)))
      );
    } else if (selectedSite) {
      base = allEquipment.filter(
        (e) =>
          (selectedSite === 'ALL_SITES' || e.siteName === selectedSite) &&
          (!selectedBuilding || e.buildingName === selectedBuilding) &&
          (!selectedEquipmentName || e.name === selectedEquipmentName)
      );
    } else if (selectedTag) {
      // 未選場所時直接點選標籤快篩，可跨全場區一鍵列出所有帶該標籤的設備
      base = allEquipment;
    }

    if (selectedTag) {
      base = base.filter(
        (e) => e.tags && e.tags.some((tag) => normalizeTag(tag) === selectedTag)
      );
    }

    base = [...base].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    setFilteredEquipment(base);
  }, [selectedSite, selectedBuilding, selectedEquipmentName, allEquipment, searchQuery, selectedTag]);


  const handleShowQr = async (e: React.MouseEvent, item: EquipmentDefinition) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      const url = await QRCode.toDataURL(item.barcode, { width: 600, margin: 2 });
      setViewQr({
        url,
        name: item.name,
        barcode: item.barcode,
        buildingName: item.buildingName,
        siteName: item.siteName
      });
    } catch (err) {
      console.error(err);
    }
  };

  const handleShowPhoto = (e: React.MouseEvent, item: any) => {
    e.preventDefault();
    e.stopPropagation();
    const url = item.photoUrl || item.photoURL;
    if (url) {
      setViewPhoto({ url, name: item.name });
    }
  };

  const handleDeleteClick = (e: React.MouseEvent, item: EquipmentDefinition) => {
    console.log('[MyEquipment] Delete button clicked:', item.id, item.name);
    e.preventDefault();
    e.stopPropagation();
    setDeleteConfirm({ id: item.id, name: item.name });
  };

  const confirmDelete = async () => {
    if (!deleteConfirm) return;

    const { id } = deleteConfirm;

    // 關閉視窗
    setDeleteConfirm(null);

    try {
      console.log("Deleting item:", id);
      await deleteMutation.mutateAsync(id);

      showToast(t('dataDeleted') || "資料已刪除", 'success');

    } catch (err: any) {
      console.error("Delete failed:", err);

      const errorMsg = err.code === 'permission-denied'
        ? "權限不足，無法刪除。"
        : `刪除失敗：${err.message || '未知錯誤'}`;

      showToast(errorMsg, 'error');
    }
  };

  const handleCopy = async (e: React.MouseEvent, item: EquipmentDefinition) => {
    e.preventDefault();
    e.stopPropagation();

    // 自動產生絕不與現有設備衝突的唯一副本編號（如 AL01-COPY、AL01-COPY2...）
    const existingCodes = new Set(
      allEquipment.map(eq => (eq.barcode || '').trim().toUpperCase())
    );
    const baseCode = (item.barcode || 'EQ').trim().toUpperCase().replace(/-COPY\d*$/i, '');
    let candidateCode = `${baseCode}-COPY`;
    let suffix = 2;
    while (existingCodes.has(candidateCode)) {
      candidateCode = `${baseCode}-COPY${suffix}`;
      suffix++;
    }

    const newItem: Partial<EquipmentDefinition> = {
      ...item,
      // Don't set id - let Firestore generate it
      name: `${item.name}${t('copiedSuffix')}`,
      barcode: candidateCode,
      updatedAt: Date.now(),
      createdAt: Date.now(),
      // Fix: Reset inspection status for copied items
      lastInspectedDate: 0,
      checkItems: (item.checkItems || []).map(ci => ({
        ...ci,
      })),
      photoUrl: undefined, // Reset photo for copy
      notificationEmails: undefined, // Reset notification emails for copy
    };

    // Remove id and undefined fields to prevent Firestore errors
    const { id, ...itemWithoutId } = newItem;
    const cleanItem = Object.fromEntries(
      Object.entries(itemWithoutId).filter(([_, v]) => v !== undefined)
    ) as unknown as EquipmentDefinition;

    try {
      console.log('[MyEquipment] Copying item:', item.barcode, '-> New:', cleanItem.barcode);
      // Save either creates or updates based on presence of id in handleEditSubmit
      await saveMutation.mutateAsync(cleanItem);
      showToast(t('copySuccess'));
    } catch (err) {
      console.error('[MyEquipment] Copy failed:', err);
      showToast('複製失敗', 'error');
    }
  };

  const handleEdit = (e: React.MouseEvent, item: EquipmentDefinition) => {
    e.preventDefault();
    e.stopPropagation();
    onEdit(item);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedIds.size === filteredEquipment.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredEquipment.map(e => e.id)));
    }
  };

  const handleBatchUpdate = async (type: 'frequency' | 'move' | 'delete') => {
    if (selectedIds.size === 0) return;

    setBatchLoading(true);
    try {
      if (type === 'delete') {
        const ids = Array.from(selectedIds) as string[];
        await batchDeleteMutation.mutateAsync(ids);
        showToast(`已批次刪除 ${ids.length} 項設備`);
      } else if (type === 'frequency') {
        const ids = Array.from(selectedIds) as string[];
        const updates = ids.map(id => ({ id, data: { checkFrequency: newFrequency } }));
        await batchUpdateMutation.mutateAsync(updates);
        showToast(`已批次更新 ${ids.length} 項設備的檢查頻率`);
      } else if (type === 'move') {
        const ids = Array.from(selectedIds) as string[];
        const updates = ids.map(id => ({ id, data: { siteName: moveSite, buildingName: moveBuilding } }));
        await batchUpdateMutation.mutateAsync(updates);
        showToast(`已批次移動 ${ids.length} 項設備`);
      }

      setSelectedIds(new Set());
      setBatchModal(null);
      // Data will refresh automatically via React Query invalidation
    } catch (err) {
      console.error("Batch update failed:", err);
      showToast("批次操作失敗", 'error');
    } finally {
      setBatchLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-slate-100/80 relative">
      {/* Header */}
      <div className="bg-white shadow-sm border-b border-slate-200/80 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center gap-3">
          <button onClick={onBack} className="relative z-50 p-2 -ml-2 text-slate-700 hover:bg-slate-100 rounded-full transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center">
            <ArrowLeft className="w-6 h-6" />
          </button>
          <h1 className="font-extrabold text-lg text-slate-900 tracking-tight">{t('myEquipment')}</h1>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar">
        <div className="max-w-7xl mx-auto space-y-5">

          {loading ? (
            <div className="flex justify-center py-20">
              <div className="animate-spin rounded-full h-10 w-10 border-4 border-slate-200 border-t-red-600"></div>
            </div>
          ) : allEquipment.length === 0 ? (
            <div className="text-center py-20 bg-white rounded-2xl shadow-sm border border-slate-200/90">
              <Database className="w-16 h-16 mx-auto mb-4 text-slate-300" />
              <h3 className="text-lg font-extrabold text-slate-800 mb-2">{t('noEquipmentFound')}</h3>
              <p className="text-slate-600 font-medium">尚未建立任何設備資料</p>
            </div>
          ) : (
            <>
              {/* 篩選控制器 */}
              <div className="bg-white p-5 sm:p-6 rounded-lg shadow-sm border border-slate-300/90 border-l-[6px] border-l-teal-600 gap-6">
                {/* Search Bar */}
                <div className="mb-5 relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    <Search className="h-5 w-5 text-slate-500" />
                  </div>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value.toUpperCase())}
                    placeholder={t('searchEquipmentPlaceholder') || "搜尋名稱、條碼、標籤..."}
                    className="block w-full pl-11 pr-3 py-3 border border-slate-300 rounded-xl leading-5 bg-slate-50 hover:bg-slate-100/60 placeholder-slate-400 text-slate-900 font-semibold shadow-inner focus:outline-none focus:bg-white focus:border-red-500 focus:ring-2 focus:ring-red-500/10 transition-all uppercase text-base"
                    style={{ fontSize: '16px' }}
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center"
                    >
                      <X className="h-5 w-5 text-slate-400 hover:text-slate-700" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-slate-700 uppercase flex items-center tracking-wider">
                      <MapPin className="w-3.5 h-3.5 mr-1.5 text-blue-600" /> {t('selectSite')}
                    </label>
                    <select
                      value={selectedSite || 'ALL_SITES'}
                      onChange={(e) => onFilterChange(e.target.value || 'ALL_SITES', null)}
                      disabled={!!searchQuery}
                      className="w-full p-3 bg-slate-50 hover:bg-slate-100/70 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 shadow-inner focus:bg-white focus:border-red-500 focus:ring-2 focus:ring-red-500/10 focus:outline-none transition-all disabled:opacity-50"
                    >
                      <option value="ALL_SITES">-- {t('all')} --</option>
                      {sites.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-slate-700 uppercase flex items-center tracking-wider">
                      <Building2 className="w-3.5 h-3.5 mr-1.5 text-indigo-600" /> {t('selectBuilding')}
                    </label>
                    <select
                      value={selectedBuilding || ''}
                      disabled={!selectedSite || !!searchQuery}
                      onChange={(e) => onFilterChange(selectedSite, e.target.value || null)}
                      className="w-full p-3 bg-slate-50 hover:bg-slate-100/70 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 shadow-inner focus:bg-white focus:border-red-500 focus:ring-2 focus:ring-red-500/10 focus:outline-none disabled:opacity-50 transition-all"
                    >
                      <option value="">-- {t('all')} --</option>
                      {buildings.map(b => <option key={b} value={b}>{b}</option>)}
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-slate-700 uppercase flex items-center tracking-wider">
                      <Box className="w-3.5 h-3.5 mr-1.5 text-amber-600" /> {t('equipmentName') || '設備名稱'}
                    </label>
                    <select
                      value={selectedEquipmentName}
                      onChange={(e) => setSelectedEquipmentName(e.target.value)}
                      disabled={!selectedSite || !!searchQuery}
                      className="w-full p-3 bg-slate-50 hover:bg-slate-100/70 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 shadow-inner focus:bg-white focus:border-red-500 focus:ring-2 focus:ring-red-500/10 focus:outline-none disabled:opacity-50 transition-all"
                    >
                      <option value="">-- {t('all')} --</option>
                      {equipmentNames.map(n => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </div>
                </div>

                {/* 自定義標籤一鍵快篩（預設收合，點選展開，避免標籤多時影響手機排版） */}
                {(availableTags.length > 0 || selectedTag) && (
                  <div className="mt-3.5 pt-3 border-t border-slate-200/80">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setIsTagDrawerOpen((prev) => !prev)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold border transition-all cursor-pointer active:scale-95 ${
                          isTagDrawerOpen || selectedTag
                            ? 'bg-teal-50 text-teal-800 border-teal-200'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <Tag className="w-3.5 h-3.5 text-teal-600" />
                        <span>標籤快篩 ({availableTags.length})</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform duration-200 ${
                            isTagDrawerOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {selectedTag && (
                        <button
                          type="button"
                          onClick={() => setSelectedTag(null)}
                          title="點擊清除此標籤篩選"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-teal-600 text-white border border-teal-700 shadow-sm hover:bg-teal-700 transition-all cursor-pointer"
                        >
                          <span>#{selectedTag}</span>
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {isTagDrawerOpen && (
                      <div className="mt-2.5 p-2.5 bg-slate-50/90 border border-slate-200/80 rounded-xl max-h-28 sm:max-h-36 overflow-y-auto flex items-center gap-1.5 flex-wrap">
                        {availableTags.map(({ name, count }) => {
                          const active = selectedTag === name;
                          return (
                            <button
                              key={name}
                              type="button"
                              onClick={() => {
                                const next = active ? null : name;
                                setSelectedTag(next);
                                if (next) setIsTagDrawerOpen(false);
                              }}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border transition-all cursor-pointer active:scale-95 ${
                                active
                                  ? 'bg-teal-600 text-white border-teal-700 shadow-sm'
                                  : 'bg-white text-teal-800 border-teal-200 hover:bg-teal-50'
                              }`}
                            >
                              <span>#{name}</span>
                              <span
                                className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                                  active ? 'bg-white/25 text-white' : 'bg-teal-100 text-teal-900'
                                }`}
                              >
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

              {/* Batch Select Header */}
              {filteredEquipment.length > 0 && (
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-3">
                    {canBatch && (
                      <>
                        <button
                          onClick={handleSelectAll}
                          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all active:scale-95 shadow-sm border ${selectedIds.size === filteredEquipment.length && filteredEquipment.length > 0 ? 'bg-indigo-600 border-indigo-700 text-white shadow-indigo-100' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50 hover:border-slate-400'}`}
                        >
                          <div className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${selectedIds.size === filteredEquipment.length && filteredEquipment.length > 0 ? 'bg-white border-white' : 'bg-slate-50 border-slate-400'}`}>
                            {selectedIds.size === filteredEquipment.length && filteredEquipment.length > 0 && <CheckCircle className="w-3 h-3 text-indigo-600" />}
                          </div>
                          <span style={{ fontFamily: "'Outfit', sans-serif" }}>
                            {selectedIds.size === filteredEquipment.length ? t('deselectAll') : t('selectAll')} ({selectedIds.size}/{filteredEquipment.length})
                          </span>
                        </button>
                        {selectedIds.size > 0 && (
                          <button
                            onClick={() => setSelectedIds(new Set())}
                            className="text-xs font-bold text-slate-600 hover:text-indigo-600 transition-colors flex items-center gap-1 bg-white px-2.5 py-1.5 rounded-lg border border-slate-300 shadow-sm"
                          >
                            <X className="w-3 h-3" /> {t('clearSelection')}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* 設備清單 (條列式卡片) */}
              {selectedSite || searchQuery || selectedTag ? (
                <div>
                  {filteredEquipment.length === 0 ? (
                    <div className="text-center py-20 bg-white rounded-2xl shadow-sm border border-slate-200/90">
                      <p className="text-slate-600 font-bold">{t('noEquipmentFound')}</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {filteredEquipment.map((item, index) => {
                        // Logic to determine status color shared with the indicator logic below
                        const status = getFrequencyStatus(item, lightSettings);
                        let borderColorClass = 'border-l-slate-300'; // Fallback

                        if (status === 'COMPLETED') borderColorClass = 'border-l-green-500';
                        else if (status === 'CAN_INSPECT') borderColorClass = 'border-l-blue-500';
                        else if (status === 'PENDING') borderColorClass = 'border-l-red-500';
                        else if (status === 'UNNECESSARY') borderColorClass = 'border-l-slate-400';

                        // Check for custom colors from lightSettings if needed, but standard classes are safer for now unless we do inline styles.
                        // For simplicity and performance, mapping to Tailwind classes is preferred here.

                        return (
                          <div
                            key={item.id}
                            className={`bg-white p-5 hover:bg-slate-50/70 transition-all flex flex-col sm:flex-row sm:items-center gap-4 group border border-slate-300/80 border-l-4 ${borderColorClass} shadow-[0_2px_8px_rgba(0,0,0,0.04)] hover:shadow-md hover:-translate-y-0.5 hover:border-slate-400 rounded-2xl relative overflow-hidden cursor-pointer ${selectedIds.has(item.id) ? 'bg-indigo-50/50 border-indigo-300 ring-2 ring-indigo-500/20 translate-x-1' : ''}`}
                            onClick={() => setPassportEquipment(item)}
                            title="點擊查看設備近期巡檢與維修履歷"
                          >
                            {/* Selection Checkbox */}
                            {canBatch && (
                              <div
                                className="flex-shrink-0 cursor-pointer p-1"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleSelect(item.id);
                                }}
                              >
                                <div className={`w-6 h-6 rounded-xl border-2 flex items-center justify-center transition-all duration-300 ${selectedIds.has(item.id) ? 'bg-indigo-600 border-indigo-600 shadow-md shadow-indigo-200 scale-110' : 'bg-slate-50 border-slate-300 group-hover:border-slate-400'}`}>
                                  {selectedIds.has(item.id) && <CheckCircle className="w-4 h-4 text-white" />}
                                </div>
                              </div>
                            )}

                            {/* Main Info */}
                            <div className="flex-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2 mb-1.5">
                                <span className="flex-shrink-0 text-slate-500 font-extrabold text-sm mr-0.5">
                                  {index + 1}.
                                </span>
                                <h3 className="font-extrabold text-slate-900 text-lg group-hover:text-red-600 transition-colors truncate">
                                  {item.name}
                                </h3>
                                <span className="px-2.5 py-0.5 rounded-lg text-sm font-bold font-mono bg-slate-100 text-slate-700 border border-slate-300">
                                  {item.barcode}
                                </span>
                                {/* Tags Display - 點擊標籤可直接切換該標籤快篩，並自動去除重複 # 號 */}
                                {item.tags && item.tags.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {item.tags.map(tag => {
                                      const clean = normalizeTag(tag);
                                      if (!clean) return null;
                                      const isTagActive = selectedTag === clean;
                                      return (
                                        <button
                                          key={tag}
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setSelectedTag(prev => (prev === clean ? null : clean));
                                          }}
                                          title={`點擊篩選所有 #${clean} 設備`}
                                          className={`px-2 py-0.5 text-xs font-bold rounded-md border transition-all cursor-pointer ${
                                            isTagActive
                                              ? 'bg-teal-600 text-white border-teal-700 shadow-xs'
                                              : 'bg-teal-50 text-teal-700 border-teal-200 hover:bg-teal-100'
                                          }`}
                                        >
                                          #{clean}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-4 text-xs">
                                {(!selectedSite || selectedSite === 'ALL_SITES' || !selectedBuilding || !!searchQuery) && (item.siteName || item.buildingName) && (
                                  <div className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200/90 text-slate-700 font-bold" title="所屬位置">
                                    <Building2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                    <span>
                                      {(!selectedSite || selectedSite === 'ALL_SITES' || !!searchQuery) && sites.length > 1
                                        ? [item.siteName, item.buildingName].filter(Boolean).join(' · ')
                                        : item.buildingName}
                                    </span>
                                  </div>
                                )}
                                <div className="flex items-center text-slate-600 font-medium" title="新建日期">
                                  <Calendar className="w-3.5 h-3.5 mr-1 text-slate-500" />
                                  <span>新建: <strong className="text-slate-700">{new Date(item.createdAt || 0).toLocaleDateString(language)}</strong></span>
                                </div>
                                <div className="flex items-center text-slate-600 font-medium" title="最新檢查日期">
                                  <CalendarClock className="w-3.5 h-3.5 mr-1 text-teal-600" />
                                  <span>最新檢查: <strong className="text-slate-700">{item.lastInspectedDate ? new Date(item.lastInspectedDate).toLocaleDateString(language) : '尚未檢查'}</strong></span>
                                </div>
                                <div className="flex items-center">
                                  {(() => {
                                    // Use shared logic
                                    const nextTs = getNextInspectionDate(item);
                                    // status is already calculated above for the border

                                    let label = '';
                                    let colorClass = '';
                                    let defaultDotColor = '';

                                    // Determine Lable and Default Colors
                                    if (status === 'COMPLETED') {
                                      label = '已檢查';
                                      colorClass = 'bg-green-50 text-green-700 border-green-300';
                                      defaultDotColor = '#22c55e'; // green-500
                                    } else if (status === 'CAN_INSPECT') {
                                      label = '可以檢查';
                                      colorClass = 'bg-blue-50 text-blue-700 border-blue-300';
                                      defaultDotColor = '#3b82f6'; // blue-500
                                    } else if (status === 'PENDING') {
                                      label = '需檢查';
                                      colorClass = 'bg-red-50 text-red-700 border-red-300';
                                      defaultDotColor = '#ef4444'; // red-500
                                    } else if (status === 'UNNECESSARY') {
                                      label = '不須檢查';
                                      colorClass = 'bg-slate-100 text-slate-600 border-slate-300';
                                      defaultDotColor = '#64748b'; // slate-500
                                    }

                                    // Check for Custom Colors from Settings
                                    let customColor = '';
                                    if (status === 'COMPLETED' && lightSettings?.completed?.color) customColor = lightSettings.completed.color;
                                    if (status === 'CAN_INSPECT' && lightSettings?.yellow?.color) customColor = lightSettings.yellow.color;
                                    if (status === 'PENDING' && lightSettings?.red?.color) customColor = lightSettings.red.color;
                                    if (status === 'UNNECESSARY' && lightSettings?.green?.color) customColor = lightSettings.green.color;

                                    // Styles
                                    const dotStyle: React.CSSProperties = { backgroundColor: customColor || defaultDotColor };
                                    const textStyle: React.CSSProperties = customColor ? { color: customColor } : {};
                                    const containerStyle: React.CSSProperties = customColor ? {
                                      borderColor: customColor + '50', // ~30% opacity
                                      backgroundColor: customColor + '15' // ~8% opacity
                                    } : {};

                                    // Classes
                                    // If custom color is used, we strip the default color classes but keep layout classes
                                    const containerClass = `flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-extrabold border ${customColor ? '' : colorClass}`;
                                    // Pulse for pending
                                    const dotClass = `w-2 h-2 rounded-full`;

                                    return (
                                      <div className="flex items-center gap-2">
                                        <div className={containerClass} style={containerStyle}>
                                          <div className={dotClass} style={dotStyle}></div>
                                          <span style={textStyle}>{label}</span>
                                        </div>
                                        <span className="text-slate-500 font-medium">下一次檢查:</span>
                                        <span className="text-slate-800 font-extrabold">{nextTs ? new Date(nextTs).toLocaleDateString(language) : '-'}</span>
                                      </div>
                                    );
                                  })()}
                                </div>


                              </div>
                            </div>

                            {/* Actions */}
                            <div className="flex items-center gap-2 transition-all">
                              {canViewImage && (
                                <button
                                  onClick={(e) => handleShowPhoto(e, item)}
                                  className={`p-2 rounded-xl border transition-all ${item.photoUrl || (item as any).photoURL ? 'bg-orange-500 border-orange-600 text-white shadow-sm hover:shadow-md active:scale-95' : 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'}`}
                                  title={item.photoUrl || (item as any).photoURL ? '查看照片' : '無照片資料'}
                                  disabled={!(item.photoUrl || (item as any).photoURL)}
                                >
                                  <Image className="w-4 h-4" />
                                </button>
                              )}
                              {canViewBarcode && (
                                <button
                                  onClick={(e) => handleShowQr(e, item)}
                                  className="p-2 bg-slate-50 border border-slate-300 text-slate-700 rounded-xl shadow-sm hover:bg-slate-100 hover:border-slate-400 transition-all active:scale-95"
                                  title={t('viewQr')}
                                >
                                  <QrCode className="w-4 h-4" />
                                </button>
                              )}
                              <div className="w-px h-6 bg-slate-200 mx-1 hidden sm:block"></div>
                              {canEdit && (
                                <button
                                  onClick={(e) => handleEdit(e, item)}
                                  className="p-2 bg-blue-50 border border-blue-200 text-blue-600 rounded-xl shadow-sm hover:bg-blue-100 transition-all active:scale-95"
                                  title={t('edit')}
                                >
                                  <Edit2 className="w-4 h-4" />
                                </button>
                              )}
                              {canCopy && (
                                <button
                                  onClick={(e) => handleCopy(e, item)}
                                  className="p-2 bg-slate-50 border border-slate-300 text-slate-700 rounded-xl shadow-sm hover:bg-slate-100 hover:border-slate-400 transition-all active:scale-95"
                                  title={t('copy')}
                                >
                                  <Copy className="w-4 h-4" />
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  onClick={(e) => handleDeleteClick(e, item)}
                                  className="p-2 bg-red-50 border border-red-200 text-red-600 rounded-xl shadow-sm hover:bg-red-100 transition-all active:scale-95"
                                  title={t('delete')}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>


                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-center py-24 text-slate-500 bg-white rounded-3xl border-2 border-dashed border-slate-300 shadow-sm">
                  <Search className="w-16 h-16 mx-auto mb-4 text-slate-300" />
                  <p className="font-extrabold text-lg text-slate-700">{t('selectSiteAndBuildingHint')}</p>
                  <p className="text-sm mt-1 font-medium text-slate-500">{t('selectSiteAndBuildingDesc')}</p>
                </div>
              )}
            </>
          )}
        </div>
      </div >

      {/* Toast Notification (提示視窗) */}
      {
        toastMsg && (
          <div className="fixed bottom-6 left-1/2 transform -translate-x-1/2 z-50 animate-in fade-in slide-in-from-bottom-5 duration-300">
            <div className={`${toastMsg.type === 'error' ? 'bg-red-600' : 'bg-slate-800'} text-white px-6 py-3 rounded-full shadow-xl flex items-center gap-3 border border-white/20 backdrop-blur-md`}>
              {toastMsg.type === 'error' ? <AlertCircle className="w-5 h-5" /> : <CheckCircle className="w-5 h-5 text-green-400" />}
              <span className="font-bold text-sm tracking-wide">{toastMsg.text}</span>
            </div>
          </div>
        )
      }

      {/* QR Code 彈出視窗 */}
      {
        viewQr && (
          <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-2xl flex flex-col items-center relative animate-in zoom-in-95 duration-200">
              <button
                onClick={() => setViewQr(null)}
                className="absolute top-4 right-4 p-2 hover:bg-slate-100 rounded-full transition-colors"
              >
                <X className="w-5 h-5 text-slate-400" />
              </button>

              <div className="text-center mb-6">
                <h3 className="font-bold text-xl text-slate-800">{viewQr.name}</h3>
                <p className="text-sm text-slate-400 font-mono mt-1 tracking-widest">{viewQr.barcode}</p>
              </div>

              <div className="bg-white p-5 rounded-3xl border-8 border-slate-50 shadow-inner mb-8">
                <img src={viewQr.url} alt="QR Code" className="w-48 h-48" />
              </div>

              <button
                onClick={() => {
                  const canvas = document.createElement('canvas');
                  const ctx = canvas.getContext('2d');
                  if (!ctx || !viewQr) return;

                  // Define dimensions for a high-quality label image
                  const width = 800;
                  const height = 1000;
                  canvas.width = width;
                  canvas.height = height;

                  // 1. Background
                  ctx.fillStyle = '#ffffff';
                  ctx.fillRect(0, 0, width, height);

                  // Setup Text Base
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'middle';

                  // 2. Equipment Name (Top)
                  ctx.fillStyle = '#0f172a'; // slate-900
                  ctx.font = 'bold 50px "Outfit", sans-serif';
                  ctx.fillText(viewQr.name, width / 2, 100);

                  // Load QR Code Image
                  const img = new window.Image();
                  img.crossOrigin = 'anonymous';
                  img.src = viewQr.url;
                  img.onload = () => {
                    // 3. QR Code (Middle)
                    const qrSize = 550;
                    ctx.drawImage(img, (width - qrSize) / 2, 180, qrSize, qrSize);

                    // 4. Barcode (Below QR)
                    // Gray background for barcode
                    ctx.fillStyle = '#f1f5f9'; // slate-100
                    const barHeight = 80;
                    const barWidth = 650;
                    ctx.fillRect((width - barWidth) / 2, 750, barWidth, barHeight);

                    ctx.fillStyle = '#334155'; // slate-700
                    ctx.font = 'bold 45px monospace';
                    ctx.fillText(viewQr.barcode, width / 2, 750 + barHeight / 2);

                    // 5. Location Text (Bottom)
                    ctx.fillStyle = '#64748b'; // slate-500
                    ctx.font = 'bold 36px "Outfit", sans-serif';
                    const locationText = `${viewQr.buildingName || ''} ${viewQr.siteName ? `- ${viewQr.siteName}` : ''}`;
                    ctx.fillText(locationText, width / 2, 900);

                    // Final Download Trigger
                    const dataUrl = canvas.toDataURL('image/png');
                    const link = document.createElement('a');
                    link.href = dataUrl;
                    link.download = `QR_${viewQr.barcode}_Label.png`;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                  };
                }}
                className="w-full py-4 bg-slate-900 text-white rounded-2xl font-bold flex items-center justify-center gap-3 hover:bg-slate-800 transition-all shadow-xl active:scale-95"
              >
                <Download className="w-5 h-5" /> {t('downloadQrCodeLabel') || '下載 QR Code 標籤'}
              </button>
            </div>
          </div>
        )
      }

      {/* Delete Confirmation Modal */}
      {
        deleteConfirm && (
          <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white rounded-3xl p-6 max-w-sm w-full shadow-2xl flex flex-col items-center relative animate-in zoom-in-95 duration-200 border-2 border-red-100">
              <div className="w-16 h-16 bg-red-50 rounded-full flex items-center justify-center mb-4 text-red-500">
                <Trash2 className="w-8 h-8" />
              </div>

              <h3 className="font-bold text-xl text-slate-800 mb-2">刪除設備</h3>
              <p className="text-slate-500 text-center text-sm mb-6">
                確定要刪除 <span className="font-bold text-slate-800">{deleteConfirm.name}</span> 嗎？
              </p>

              <div className="flex gap-3 w-full">
                <button
                  onClick={() => setDeleteConfirm(null)}
                  className="flex-1 py-3 bg-slate-100 text-slate-600 rounded-xl font-bold hover:bg-slate-200 transition-all"
                >
                  取消
                </button>
                <button
                  onClick={confirmDelete}
                  className="flex-1 py-3 bg-red-600 text-white rounded-xl font-bold hover:bg-red-500 transition-all shadow-lg shadow-red-200"
                >
                  我確定
                </button>
              </div>
            </div>
          </div>
        )
      }
      {/* Photo View Modal */}
      {
        viewPhoto && (
          <div className="fixed inset-0 bg-slate-900/90 z-50 flex items-center justify-center p-4 backdrop-blur-md animate-in fade-in duration-300">
            <div className="relative max-w-2xl w-full flex flex-col items-center animate-in zoom-in-95 duration-300">
              <button
                onClick={() => setViewPhoto(null)}
                className="absolute -top-12 right-0 p-2 text-white hover:bg-white/10 rounded-full transition-colors"
              >
                <X className="w-8 h-8" />
              </button>

              <div className="bg-white p-2 rounded-3xl shadow-2xl overflow-hidden mb-6 w-full aspect-square sm:aspect-auto sm:min-h-[400px] sm:max-h-[70vh] flex items-center justify-center relative bg-slate-50">
                {/* Fallback & Loading Indicator */}
                <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-300 gap-2">
                  <Image className="w-12 h-12" />
                  <span className="text-xs font-bold text-slate-400">正在努力讀取照片...</span>
                </div>

                <img
                  src={viewPhoto.url}
                  alt={viewPhoto.name}
                  className="relative z-10 max-w-full max-h-full object-contain rounded-2xl shadow-sm"
                  onLoad={(e) => {
                    const target = e.target as HTMLImageElement;
                    if (target.previousElementSibling) {
                      (target.previousElementSibling as HTMLElement).style.display = 'none';
                    }
                  }}
                  onError={(e) => {
                    const target = e.target as HTMLImageElement;
                    target.style.display = 'none';
                    if (target.previousElementSibling) {
                      const fallback = target.previousElementSibling as HTMLElement;
                      fallback.innerHTML = `<div class="text-center p-8"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="mx-auto mb-4 text-red-300"><path d="m21 21-18-18"/><path d="M10.45 4.45 12 3l12 12-1.45 1.45"/><path d="M14.91 14.91 21 21"/><path d="M16.5 16.5 12 21 0 9l1.45-1.45"/></svg><p class="text-red-400 font-bold">${t('photoLoadFailed')}</p><p class="text-slate-400 text-xs mt-1">${t('checkLinkValidity')}</p></div>`;
                    }
                  }}
                />
              </div>

              <div className="text-center px-4 mb-6">
                <div className="flex items-center justify-center gap-2.5 flex-wrap">
                  <h3 className="font-bold text-xl text-white">{viewPhoto.name}</h3>
                  {viewPhotoSize && (
                    <span className="px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 text-xs font-mono font-bold text-cyan-200">
                      {viewPhotoSize}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 w-full">
                <button
                  onClick={() => {
                    window.open(viewPhoto.url, '_blank');
                  }}
                  className="flex-1 py-4 bg-slate-800 text-white rounded-2xl font-bold flex items-center justify-center gap-2 border border-slate-700 hover:bg-slate-700 transition-all active:scale-95"
                >
                  <Globe className="w-5 h-5" /> {t('openInBrowser')}
                </button>
                <button
                  onClick={() => {
                    const link = document.createElement('a');
                    link.href = viewPhoto.url;
                    link.download = `Photo_${viewPhoto.name}.jpg`;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                  }}
                  className="flex-1 py-4 bg-white text-slate-900 rounded-2xl font-bold flex items-center justify-center gap-2 hover:bg-slate-100 transition-all shadow-xl active:scale-95 border border-transparent"
                >
                  <Download className="w-5 h-5" /> {t('downloadPhoto')}
                </button>
              </div>
            </div>
          </div>
        )
      }

      {/* Floating Batch Action Bar */}
      {
        canBatch && selectedIds.size > 0 && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 animate-in slide-in-from-bottom-10 fade-in duration-500 w-[90%] sm:w-auto max-w-sm sm:max-w-2xl">
            <div className="bg-white/95 backdrop-blur-xl border border-slate-200/50 shadow-[0_8px_30px_rgba(0,0,0,0.12)] rounded-2xl p-1.5 flex items-center gap-1 sm:gap-2 ring-1 ring-slate-100">
              {/* Counter Section */}
              <div className="flex items-center justify-center px-3 border-r border-slate-100">
                <div className="w-6 h-6 sm:w-8 sm:h-8 bg-yellow-400 rounded-full flex items-center justify-center shadow-sm">
                  <span className="text-slate-900 font-extrabold text-xs sm:text-sm leading-none" style={{ fontFamily: "'Outfit', sans-serif" }}>{selectedIds.size}</span>
                </div>
              </div>

              {/* Actions Section */}
              <div className="flex items-center gap-1 sm:gap-3 flex-1">
                <button
                  onClick={() => setBatchModal('frequency')}
                  className="flex-1 sm:flex-none flex flex-col sm:flex-row items-center justify-center py-1.5 sm:py-2 px-1 sm:px-4 bg-transparent hover:bg-slate-50 text-slate-500 hover:text-emerald-600 rounded-xl transition-all active:scale-95 gap-1"
                >
                  <CalendarClock className="w-5 h-5 sm:w-4 sm:h-4" />
                  <span className="text-[10px] sm:text-sm font-bold sm:font-medium transform scale-90 sm:scale-100 origin-top">頻率</span>
                </button>

                <button
                  onClick={() => setShowPrintModal(true)}
                  className="flex-1 sm:flex-none flex flex-col sm:flex-row items-center justify-center py-1.5 sm:py-2 px-1 sm:px-4 bg-transparent hover:bg-slate-50 text-slate-500 hover:text-indigo-600 rounded-xl transition-all active:scale-95 gap-1"
                >
                  <Printer className="w-5 h-5 sm:w-4 sm:h-4" />
                  <span className="text-[10px] sm:text-sm font-bold sm:font-medium transform scale-90 sm:scale-100 origin-top">列印</span>
                </button>

                <button
                  onClick={() => setBatchModal('move')}
                  className="flex-1 sm:flex-none flex flex-col sm:flex-row items-center justify-center py-1.5 sm:py-2 px-1 sm:px-4 bg-transparent hover:bg-slate-50 text-slate-500 hover:text-blue-600 rounded-xl transition-all active:scale-95 gap-1"
                >
                  <MapPin className="w-5 h-5 sm:w-4 sm:h-4" />
                  <span className="text-[10px] sm:text-sm font-bold sm:font-medium transform scale-90 sm:scale-100 origin-top">移動</span>
                </button>

                <button
                  onClick={() => setBatchModal('delete')}
                  className="flex-1 sm:flex-none flex flex-col sm:flex-row items-center justify-center py-1.5 sm:py-2 px-1 sm:px-4 bg-transparent hover:bg-slate-50 text-slate-500 hover:text-rose-600 rounded-xl transition-all active:scale-95 gap-1"
                >
                  <Trash2 className="w-5 h-5 sm:w-4 sm:h-4" />
                  <span className="text-[10px] sm:text-sm font-bold sm:font-medium transform scale-90 sm:scale-100 origin-top">刪除</span>
                </button>

                <div className="w-px h-8 bg-slate-100 mx-1 hidden sm:block"></div>

                <button
                  onClick={() => setSelectedIds(new Set())}
                  className="w-10 sm:w-auto flex flex-col sm:flex-row items-center justify-center py-1.5 sm:py-2 px-1 sm:px-3 text-slate-400 hover:text-slate-600 hover:bg-slate-50 rounded-xl transition-all active:scale-90 gap-1"
                >
                  <X className="w-5 h-5 sm:w-4 sm:h-4" />
                  <span className="text-[10px] sm:text-sm font-bold sm:font-medium transform scale-90 sm:scale-100 origin-top block sm:hidden">取消</span>
                  <span className="text-sm font-medium hidden sm:block">取消選取</span>
                </button>
              </div>
            </div>
          </div>
        )
      }

      {/* Batch Frequency Modal */}
      {
        batchModal === 'frequency' && (
          <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4 backdrop-blur-[2px] animate-in fade-in duration-300">
            <div className="bg-white rounded-[2.5rem] p-8 max-w-sm w-full shadow-2xl border border-white relative animate-in zoom-in-95 duration-300 overflow-hidden">
              {/* Header Aesthetic */}
              <div className="absolute top-0 left-0 w-full h-24 bg-gradient-to-br from-emerald-50 to-teal-50/30 -z-10"></div>

              <div className="flex flex-col items-center text-center mb-8">
                <div className="w-16 h-16 bg-white rounded-2xl shadow-xl shadow-emerald-100 flex items-center justify-center mb-4 border border-emerald-50 anime-float">
                  <CalendarClock className="w-8 h-8 text-emerald-500" />
                </div>
                <h3 className="font-extrabold text-2xl text-slate-800" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('batchEditFrequency')}</h3>
                <p className="text-slate-400 text-sm mt-1 font-medium italic">Update inspection cycles in bulk</p>
              </div>

              <p className="text-slate-600 text-sm mb-6 text-center leading-relaxed">
                {t('batchFrequencyDesc').replace('{count}', selectedIds.size.toString())}
              </p>

              <div className="space-y-3 mb-8">
                {[
                  { id: '1_MONTH', label: t('freqMonthly'), icon: 'M' },
                  { id: '3_MONTHS', label: t('freqQuarterly'), icon: 'Q' },
                  { id: '6_MONTHS', label: t('enterCustomFrequency').replace('（例如: 每半年）', ''), icon: 'H' },
                  { id: '1_YEAR', label: t('freqYearly'), icon: 'Y' }
                ].map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => setNewFrequency(opt.id)}
                    className={`w-full p-4 rounded-2xl border-2 flex items-center justify-between transition-all group ${newFrequency === opt.id ? 'bg-emerald-600 border-emerald-600 text-white shadow-lg shadow-emerald-100' : 'bg-slate-50 border-slate-100 text-slate-700 hover:border-emerald-300 hover:bg-white'}`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-black text-xs ${newFrequency === opt.id ? 'bg-white/20' : 'bg-slate-200 text-slate-500 group-hover:bg-emerald-100 group-hover:text-emerald-600'}`}>
                        {opt.icon}
                      </div>
                      <span className="font-bold">{opt.label}</span>
                    </div>
                    {newFrequency === opt.id && <CheckCircle className="w-5 h-5" />}
                  </button>
                ))}
              </div>

              <div className="flex gap-4">
                <button
                  onClick={() => setBatchModal(null)}
                  className="flex-1 py-4 text-slate-400 font-bold hover:text-slate-600 transition-colors"
                >
                  取消
                </button>
                <button
                  onClick={() => handleBatchUpdate('frequency')}
                  disabled={batchLoading}
                  className="flex-[2] py-4 bg-slate-900 text-white rounded-2xl font-bold hover:bg-slate-800 transition-all shadow-xl active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {batchLoading ? (
                    <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                  ) : (
                    <>{t('batchUpdateConfirmBtn')}</>
                  )}
                </button>
              </div>
            </div>
          </div>
        )
      }

      {/* Batch Move Modal */}
      {
        batchModal === 'move' && (
          <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4 backdrop-blur-[2px] animate-in fade-in duration-300">
            <div className="bg-white rounded-[2.5rem] p-8 max-w-md w-full shadow-2xl border border-white relative animate-in zoom-in-95 duration-300 overflow-hidden">
              {/* Header Aesthetic */}
              <div className="absolute top-0 left-0 w-full h-24 bg-gradient-to-br from-blue-50 to-indigo-50/30 -z-10"></div>

              <div className="flex flex-col items-center text-center mb-8">
                <div className="w-16 h-16 bg-white rounded-2xl shadow-xl shadow-blue-100 flex items-center justify-center mb-4 border border-blue-50 anime-float">
                  <MapPin className="w-8 h-8 text-blue-500" />
                </div>
                <h3 className="font-extrabold text-2xl text-slate-800" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('batchMoveLocation')}</h3>
                <p className="text-slate-400 text-sm mt-1 font-medium italic">Relocate equipment to new areas</p>
              </div>

              <p className="text-slate-600 text-sm mb-6 text-center leading-relaxed">
                {t('batchMoveDesc').replace('{count}', selectedIds.size.toString())}
              </p>

              <div className="space-y-5 mb-10">
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] ml-2">{t('siteName')}</label>
                  <div className="relative">
                    <select
                      value={moveSite}
                      onChange={(e) => {
                        setMoveSite(e.target.value);
                        setMoveBuilding('');
                      }}
                      className="w-full p-4 pl-12 bg-slate-50 border-2 border-slate-100 rounded-2xl text-base font-bold text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none transition-all appearance-none"
                    >
                      <option value="">{t('selectSite')}</option>
                      {sites.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                    <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-300" />
                    <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-300 pointer-events-none" />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] ml-2">{t('buildingName')}</label>
                  <div className="relative">
                    <select
                      value={moveBuilding}
                      onChange={(e) => setMoveBuilding(e.target.value)}
                      disabled={!moveSite}
                      className="w-full p-4 pl-12 bg-slate-50 border-2 border-slate-100 rounded-2xl text-base font-bold text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none disabled:opacity-50 transition-all appearance-none"
                    >
                      <option value="">{t('selectBuilding')}</option>
                      {Array.from(new Set(allEquipment.filter(e => e.siteName === moveSite).map(e => e.buildingName))).map(b => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                    <Building2 className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-300" />
                    <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-300 pointer-events-none" />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <button
                  onClick={() => setBatchModal(null)}
                  className="py-4 bg-slate-50 text-slate-400 rounded-2xl font-bold hover:bg-slate-100 transition-all"
                >
                  {t('forgetIt')}
                </button>
                <button
                  onClick={() => handleBatchUpdate('move')}
                  disabled={batchLoading || !moveSite || !moveBuilding}
                  className="py-4 bg-blue-600 text-white rounded-2xl font-bold hover:bg-blue-700 transition-all shadow-xl shadow-blue-100 active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {batchLoading ? (
                    <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                  ) : (
                    <>{t('batchMoveConfirmBtn')}</>
                  )}
                </button>
              </div>
            </div>
          </div>
        )
      }

      {/* Batch Delete Modal */}
      {
        batchModal === 'delete' && (
          <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-md animate-in fade-in duration-400">
            <div className="bg-white rounded-[3rem] p-10 max-w-sm w-full shadow-2xl relative animate-in zoom-in-95 duration-300 border border-red-50 text-center">
              <div className="w-24 h-24 bg-red-50 rounded-[2.5rem] flex items-center justify-center mb-8 mx-auto text-red-500 shadow-inner relative">
                <Trash2 className="w-10 h-10 anime-shake" />
                <div className="absolute -top-2 -right-2 bg-red-500 text-white text-xs font-black w-10 h-10 rounded-full border-4 border-white flex items-center justify-center shadow-lg">
                  {selectedIds.size}
                </div>
              </div>

              <h3 className="font-extrabold text-3xl text-slate-800 mb-2" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('batchDeleteConfirmTitle')}</h3>
              <p className="text-slate-400 text-sm mb-10 font-medium">{t('batchDeleteConfirmDesc')}</p>

              <div className="bg-red-50/50 p-6 rounded-[2rem] border border-red-100 mb-10">
                <p className="text-red-600 text-sm font-bold leading-relaxed">
                  {t('confirmDelete').replace('？', '')} ({selectedIds.size})<br />
                  <span className="text-[10px] uppercase tracking-[0.2em] mt-2 block opacity-70">{t('irreversible')}</span>
                </p>
              </div>

              <div className="flex flex-col gap-3">
                <button
                  onClick={() => handleBatchUpdate('delete')}
                  disabled={batchLoading}
                  className="w-full py-5 bg-red-600 text-white rounded-3xl font-black text-lg hover:bg-red-500 transition-all shadow-2xl shadow-red-200 active:scale-95 disabled:opacity-50"
                >
                  {batchLoading ? t('uploading') : t('batchDeleteConfirmBtn')}
                </button>
                <button
                  onClick={() => setBatchModal(null)}
                  className="w-full py-4 text-slate-400 font-bold hover:text-slate-600 transition-colors"
                >
                  {t('calmDown')}
                </button>
              </div>
            </div>
          </div>
        )
      }
      <BarcodePrintModal
        isOpen={showPrintModal}
        onClose={() => setShowPrintModal(false)}
        equipment={allEquipment.filter(e => selectedIds.has(e.id))}
      />

      <EquipmentPassportModal
        isOpen={!!passportEquipment}
        onClose={() => setPassportEquipment(null)}
        equipment={passportEquipment}
        user={user}
        lightSettings={lightSettings || undefined}
        canEdit={canEdit}
        onEditEquipment={(eq) => onEdit(eq)}
      />
    </div >
  );
};

export default MyEquipment;