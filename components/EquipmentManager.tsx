import React, { useState, useEffect, useMemo, useRef } from 'react';
import { ArrowLeft, Save, Plus, Trash2, Eye, Gauge, ClipboardCheck, LayoutList, Download, QrCode, CalendarClock, Calendar, CheckCircle, Bell, Mail, ChevronDown, ChevronUp, Image as ImageIcon, Upload, Database, AlertTriangle, Tag, X } from 'lucide-react';
import { THEME_COLORS, EQUIPMENT_HIERARCHY } from '../constants';
import { useLanguage } from '../contexts/LanguageContext';
import { EquipmentDefinition, CheckCategory, CheckInputType, CustomCheckItem, UserProfile, EquipmentHierarchy } from '../types';

const COMMON_UNITS = ['MPa', 'kgf/cm²', 'psi', 'bar', 'V', 'A', 'mA', 'kW', 'Hz', '°C', 'sec', 'min', 'm', 'cm', 'mm', 'kg', '%', 'ppm'];
import { StorageService } from '../services/storageService';
import { calculateNextInspectionDate } from '../utils/dateUtils';
import QRCode from 'qrcode';
import { useSaveEquipment, useEquipment } from '../hooks/useSystemData';
import CustomAlertModal from './CustomAlertModal';

interface EquipmentManagerProps {
  user: UserProfile;
  initialData?: EquipmentDefinition | null;
  onBack: () => void;
  onSaved?: () => void;
  systemSettings?: any;
  isAdmin?: boolean;
}

const EquipmentManager: React.FC<EquipmentManagerProps> = ({ user, initialData, onBack, onSaved, systemSettings, isAdmin }) => {
  const { t } = useLanguage();
  const [siteName, setSiteName] = useState(initialData?.siteName || '');
  const [buildingName, setBuildingName] = useState(initialData?.buildingName || '');
  const [name, setName] = useState(initialData?.name || '');
  const [barcode, setBarcode] = useState(initialData?.barcode || '');
  const [frequency, setFrequency] = useState(initialData?.checkFrequency || '');
  const [customFrequency, setCustomFrequency] = useState(initialData?.customFrequency || '');
  const [startDate, setStartDate] = useState(initialData?.checkStartDate ? new Date(initialData.checkStartDate).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);

  const [tags, setTags] = useState<string[]>(initialData?.tags || []);
  const [tagInput, setTagInput] = useState('');
  const [showTagInput, setShowTagInput] = useState(false);

  const handleAddTag = (inputVal?: string) => {
    const val = (inputVal || tagInput).trim();
    if (val) {
      const existingClean = new Set(tags.map(t => (t || '').replace(/^#+/, '').trim()));
      const newTags = val
        .split(/[,，;\s]+/)
        .map(t => t.replace(/^#+/, '').trim())
        .filter(t => t !== '' && !existingClean.has(t));
      if (newTags.length > 0) {
        setTags([...tags, ...newTags]);
      }
      setTagInput('');
    }
  };

  const [checkItems, setCheckItems] = useState<CustomCheckItem[]>(initialData?.checkItems || []);
  const [photoUrl, setPhotoUrl] = useState(initialData?.photoUrl || '');
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [eqCategory, setEqCategory] = useState(initialData?.equipmentCategory || '');
  const [eqType, setEqType] = useState(initialData?.equipmentType || '');
  // const [eqDetail, setEqDetail] = useState(initialData?.equipmentDetail || ''); // REMOVED 3rd Level
  const [hierarchy, setHierarchy] = useState<EquipmentHierarchy>({});
  const [collapsedCategories, setCollapsedCategories] = useState<Set<CheckCategory>>(new Set(['visual', 'performance', 'comprehensive']));

  const saveMutation = useSaveEquipment(user);
  const { data: existingEquipment = [] } = useEquipment(user);

  // 自動彙整目前廠區已建立的所有常用標籤（依使用次數排序，排除本設備已套用者，並支援輸入即時篩選）
  const suggestedOrgTags = useMemo(() => {
    const selectedSet = new Set(tags.map((t) => (t || '').replace(/^#+/, '').trim()).filter(Boolean));
    const counts = new Map<string, number>();
    existingEquipment.forEach((eq) => {
      (eq.tags || []).forEach((raw) => {
        const clean = (raw || '').replace(/^#+/, '').trim();
        if (clean && !selectedSet.has(clean)) {
          counts.set(clean, (counts.get(clean) || 0) + 1);
        }
      });
    });
    const filterKey = tagInput.replace(/^#+/, '').trim().toLowerCase();
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .filter(({ name }) => !filterKey || name.toLowerCase().includes(filterKey))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [existingEquipment, tags, tagInput]);
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const [duplicateAlert, setDuplicateAlert] = useState<{
    isOpen: boolean;
    code: string;
    conflictName: string;
    conflictLocation: string;
  }>({
    isOpen: false,
    code: '',
    conflictName: '',
    conflictLocation: '',
  });

  const normalizedInputBarcode = barcode.trim().toUpperCase();
  const conflictingEquipment = useMemo(() => {
    if (!normalizedInputBarcode) return null;
    return (
      existingEquipment.find(
        (eq) =>
          eq.id !== initialData?.id &&
          (eq.barcode || '').trim().toUpperCase() === normalizedInputBarcode
      ) || null
    );
  }, [existingEquipment, normalizedInputBarcode, initialData?.id]);

  // Validation errors state
  const [validationErrors, setValidationErrors] = useState<{
    siteName?: boolean;
    buildingName?: boolean;
    name?: boolean;
    barcode?: boolean;
    frequency?: boolean;
    checkItems?: boolean;
  }>({});

  const [qrCodeUrl, setQrCodeUrl] = useState('');

  // Load Hierarchy Real-time
  useEffect(() => {
    const unsubscribe = StorageService.onHierarchyChange(user.uid, user.currentOrganizationId, (data) => {
      if (data) {
        setHierarchy(data);
      } else {
        // Fallback or seed logic if empty
        const seed: EquipmentHierarchy = {};
        Object.entries(EQUIPMENT_HIERARCHY).forEach(([cat, types]) => {
          if (cat === '自定義') return;
          const validTypes = Array.isArray(types) ? types.filter(t => t !== '自定義') : [];
          seed[cat] = validTypes;
        });
        setHierarchy(seed);
      }
    });

    return () => unsubscribe();
  }, [user.uid, user.currentOrganizationId]);



  // Initialize form if editing, or reset if adding
  useEffect(() => {
    if (initialData) {
      // Edit Mode
      setSiteName(initialData.siteName);
      setBuildingName(initialData.buildingName);
      setName(initialData.name);
      setBarcode(initialData.barcode);

      const freq = initialData.checkFrequency || 'monthly';
      if (['monthly', 'quarterly', 'yearly'].includes(freq)) {
        setFrequency(freq);
        setCustomFrequency('');
      } else {
        // 判斷是自訂日期還是自訂天數
        if (freq.includes('-') && freq.length > 5) {
          setFrequency('custom_date');
          setCustomFrequency(freq);
        } else {
          // 假設是自訂天數 (純數字)
          setFrequency('custom_days');
          setCustomFrequency(freq);
        }
      }

      if (initialData.checkStartDate) {
        const d = new Date(initialData.checkStartDate);
        setStartDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
      }



      setEqCategory(initialData.equipmentCategory || '');
      setEqType(initialData.equipmentType || '');

      setPhotoUrl(initialData.photoUrl || '');
      setTags(initialData.tags || []);
      setCheckItems(initialData.checkItems || []);
    } else {
      // Add Mode - Reset all fields
      setSiteName('');
      setBuildingName('');
      setName('');
      setBarcode('');
      setFrequency('');
      setCustomFrequency('');
      setCustomFrequency('');
      const d = new Date();
      setStartDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);

      setEqCategory('');
      setEqType('');
      // setEqDetail(''); // REMOVED
      setPhotoUrl('');
      setTags([]);
      setCheckItems([]);
    }
  }, [initialData]);

  // Generate QR Code when barcode changes
  useEffect(() => {
    if (barcode.trim()) {
      QRCode.toDataURL(barcode, { width: 300, margin: 2 })
        .then((url) => setQrCodeUrl(url))
        .catch((err) => console.error("QR Generation Error", err));
    } else {
      setQrCodeUrl('');
    }
  }, [barcode]);

  const handleDownloadQr = () => {
    if (!qrCodeUrl) return;
    const link = document.createElement('a');
    link.href = qrCodeUrl;
    link.download = `QR_${barcode || 'equipment'}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // 自動壓縮圖片至 300KB 以內（長邊 1280px、起始品質 0.8，兼顧清晰度與載入速度）
  const compressImageUnder300KB = async (sourceFile: File): Promise<File> => {
    const MAX_BYTES = 295 * 1024; // 留緩衝確保穩穩 < 300KB
    if (sourceFile.size <= MAX_BYTES && ['image/jpeg', 'image/png'].includes(sourceFile.type)) {
      return sourceFile;
    }

    const bitmapUrl = URL.createObjectURL(sourceFile);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('圖片讀取失敗'));
        el.src = bitmapUrl;
      });

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('無法初始化畫布');

      let maxSide = 1280;
      const qualities = [0.8, 0.72, 0.64, 0.55, 0.45, 0.35];

      for (let round = 0; round < 3; round++) {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (Math.max(width, height) > maxSide) {
          const scale = maxSide / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }

        canvas.width = width;
        canvas.height = height;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        for (const q of qualities) {
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', q)
          );
          if (blob && blob.size <= MAX_BYTES) {
            const baseName = sourceFile.name.replace(/\.[^.]+$/, '') || 'equipment';
            return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
          }
        }
        maxSide = Math.round(maxSide * 0.75);
      }

      throw new Error('圖片過大，無法壓縮至 300KB 以內');
    } finally {
      URL.revokeObjectURL(bitmapUrl);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Format Validation (支援常見 JPG / PNG / WebP)
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      alert(t('photoFormatError'));
      return;
    }

    setIsUploadingPhoto(true);
    try {
      // 0. 若超過 300KB 自動等比例縮放（長邊 1280px）與壓縮至 < 300KB
      const readyFile = await compressImageUnder300KB(file);

      // 1. Upload new photo
      const newUrl = await StorageService.uploadEquipmentPhoto(readyFile, user.uid, user.currentOrganizationId);

      // 2. Delete old photo if it exists
      if (photoUrl) {
        await StorageService.deleteEquipmentPhoto(photoUrl);
      }

      // 3. Sync to DB if editing (Partial update to avoid overwriting current form state)
      if (initialData) {
        await StorageService.updateEquipmentDefinition({
          id: initialData.id,
          photoUrl: newUrl,
          updatedAt: Date.now()
        });
      }

      setPhotoUrl(newUrl);
    } catch (err) {
      console.error("Photo upload failed", err);
      if (err instanceof Error && err.message.includes('1MB')) {
        alert(`${t('uploadGenericError')}：${t('fileSizeExceeded')}`);
      } else {
        alert(t('uploadPhotoFailed'));
      }
    } finally {
      setIsUploadingPhoto(false);
      // Reset input
      e.target.value = '';
    }
  };

  const handleDeletePhoto = async () => {
    if (!photoUrl) return;

    if (!confirm(t('confirmDeletePhoto'))) return;

    try {
      setIsUploadingPhoto(true);

      // 1. Delete from Storage
      await StorageService.deleteEquipmentPhoto(photoUrl);

      // 2. Sync to DB if editing (Partial update)
      if (initialData) {
        await StorageService.updateEquipmentDefinition({
          id: initialData.id,
          photoUrl: '', // Reset in DB
          updatedAt: Date.now()
        });
      }

      setPhotoUrl('');
    } catch (err) {
      console.error("Delete photo failed", err);
      alert(t('deletePhotoFailed'));
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  // Helper to add a check item
  const addCheckItem = (category: CheckCategory) => {
    const newItem: CustomCheckItem = {
      id: Date.now().toString() + Math.random().toString().slice(2, 5),
      name: '',
      category,
      inputType: 'boolean',
      thresholdMode: 'range', // 預設判定模式
      unit: '' // 預設空單位
    };
    setCheckItems([...checkItems, newItem]);
  };

  // Helper to update a check item
  const updateCheckItem = (id: string, updates: Partial<CustomCheckItem>) => {
    setCheckItems(items => items.map(item => item.id === id ? { ...item, ...updates } : item));
  };

  // Helper to delete a check item
  const deleteCheckItem = (id: string) => {
    setCheckItems(items => items.filter(item => item.id !== id));
  };



  const handleRemoveTag = (tagToRemove: string) => {
    setTags(tags.filter(tag => tag !== tagToRemove));
  };

  const handleSave = async () => {
    // Reset validation errors
    setValidationErrors({});
    const errors: typeof validationErrors = {};
    const missingFields: string[] = [];

    // Validate required fields
    if (!siteName.trim()) {
      errors.siteName = true;
      missingFields.push('場所名稱');
    }
    if (!buildingName.trim()) {
      errors.buildingName = true;
      missingFields.push('建築物名稱');
    }
    if (!name.trim()) {
      errors.name = true;
      missingFields.push('設備名稱');
    }
    if (!barcode.trim()) {
      errors.barcode = true;
      missingFields.push('設備編號');
    }

    // Validate Frequency (Must select one)
    if (!frequency) {
      errors.frequency = true;
      missingFields.push('檢查頻率');
    }

    // Validate at least one check item (must have content)
    const validItems = checkItems.filter(i => i.name.trim() !== '');
    if (validItems.length === 0) {
      errors.checkItems = true;
      missingFields.push('檢查項目 (至少需要一項有效內容)');
    }

    // If there are missing fields, show error and return
    if (missingFields.length > 0) {
      setValidationErrors(errors);
      alert(`${t('mandatoryFieldsTitle')}\n\n${missingFields.map((f, i) => `${i + 1}. ${f}`).join('\n')}`);

      // Scroll to first error
      setTimeout(() => {
        const firstErrorElement = document.querySelector('.border-red-500');
        if (firstErrorElement) {
          firstErrorElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 100);
      return;
    }

    const finalFrequency = (frequency === 'custom_date' || frequency === 'custom_days') ? customFrequency : frequency;
    if ((frequency === 'custom_date' || frequency === 'custom_days') && !customFrequency.trim()) {
      alert(t('enterCustomFrequency'));
      return;
    }

    // Validate numeric check items have threshold values
    console.log('[EquipmentManager] Starting validation. Total checkItems:', checkItems.length);
    console.log('[EquipmentManager] CheckItems:', JSON.stringify(checkItems, null, 2));

    const invalidNumericItems = checkItems.filter(item => {
      if (item.inputType === 'number') {
        console.log('[Validation]', item.name, '- mode:', item.thresholdMode, 'val1:', item.val1, 'type:', typeof item.val1, 'val2:', item.val2, 'type:', typeof item.val2, 'unit:', item.unit);

        // Check if threshold mode is set
        if (!item.thresholdMode) {
          console.log('  -> FAIL: Missing thresholdMode');
          return true;
        }

        // Check if val1 is set (convert to number and check)
        if (item.val1 === undefined || item.val1 === null || isNaN(item.val1)) {
          console.log('  -> FAIL: Missing or invalid val1', item.val1);
          return true;
        }

        // For range mode, check if val2 is also set
        if (item.thresholdMode === 'range') {
          if (item.val2 === undefined || item.val2 === null || isNaN(item.val2)) {
            console.log('  -> FAIL: Missing or invalid val2 for range mode', item.val2);
            return true;
          }
        }

        // Check if unit is set
        if (!item.unit || item.unit.trim() === '') {
          console.log('  -> FAIL: Missing unit');
          return true;
        }

        console.log('  -> PASS');
      }
      return false;
    });

    console.log('[EquipmentManager] Validation complete. Invalid items:', invalidNumericItems.length);

    if (invalidNumericItems.length > 0) {
      const itemDetails = invalidNumericItems.map(item => {
        const issues = [];
        if (!item.thresholdMode) issues.push(t('thresholdMissingMode'));
        if (item.val1 === undefined || item.val1 === null || isNaN(item.val1)) issues.push(t('thresholdInvalidVal1'));
        if (item.thresholdMode === 'range' && (item.val2 === undefined || item.val2 === null || isNaN(item.val2))) issues.push(t('thresholdInvalidVal2'));
        if (!item.unit || item.unit.trim() === '') issues.push(t('thresholdMissingUnit'));
        return `「${item.name}」: ${issues.join('、')}`;
      }).join('\n');

      console.error('[EquipmentManager] Validation failed details:\n', itemDetails);
      alert(`${t('thresholdValidationTitle')}\n\n${itemDetails}\n\n${t('pleaseCompleteThresholds')}`);
      return;
    }

    // 檢查設備編號是否重複（同時比對快取與最新資料庫清單，新增與編輯皆嚴格禁止重複編號）
    const cleanBarcode = barcode.trim().toUpperCase();
    let duplicateTarget = conflictingEquipment;
    if (!duplicateTarget) {
      try {
        const latestDefs = await StorageService.getEquipmentDefinitions(user.uid, user.currentOrganizationId);
        duplicateTarget =
          latestDefs.find(
            (eq) =>
              eq.id !== initialData?.id &&
              (eq.barcode || '').trim().toUpperCase() === cleanBarcode
          ) || null;
      } catch (checkErr) {
        console.warn('[EquipmentManager] Duplicate check fallback warning:', checkErr);
      }
    }

    if (duplicateTarget) {
      setValidationErrors(prev => ({ ...prev, barcode: true }));
      setDuplicateAlert({
        isOpen: true,
        code: cleanBarcode,
        conflictName: duplicateTarget.name || '未命名設備',
        conflictLocation: [duplicateTarget.siteName, duplicateTarget.buildingName].filter(Boolean).join(' · ') || '未指定位置',
      });
      return;
    }

    setIsSaving(true);
    const definition: Partial<EquipmentDefinition> & Omit<EquipmentDefinition, 'id'> = {
      ...(initialData?.id ? { id: initialData.id } : {}), // Only include id if editing existing equipment
      userId: user.uid,
      organizationId: user.currentOrganizationId,
      siteName: siteName.trim(),
      buildingName: buildingName.trim(),
      name: name.trim(),
      barcode: cleanBarcode,
      checkFrequency: finalFrequency,
      checkStartDate: new Date(startDate).getTime(),

      equipmentCategory: eqCategory,
      equipmentType: eqType,
      // equipmentDetail: eqDetail, // REMOVED

      lastInspectedDate: initialData?.lastInspectedDate || null, // Preserve or null
      photoUrl,
      tags,
      checkItems,
      updatedAt: Date.now(),
      createdAt: initialData?.createdAt || Date.now()
    };

    try {
      console.log('[EquipmentManager] 準備儲存設備:', definition);
      // Use React Query mutation instead of direct StorageService calls
      const result = await saveMutation.mutateAsync(definition as EquipmentDefinition);
      console.log('[EquipmentManager] 儲存完成,返回 ID:', result);

      // Handle barcode/name change sync logic if needed
      if (initialData && (initialData.barcode !== barcode || initialData.name !== name)) {
        // ... (Optional: Keep sync logic here or move to mutation onSuccess)
        // For now, let's keep it here to avoid breaking functionality
        try {
          // 1. Sync Maps
          const maps = await StorageService.getMaps(user.uid, user.currentOrganizationId);
          const mapsToUpdate = maps.filter(m => m.markers.some(mk => mk.equipmentId === initialData.barcode));
          if (mapsToUpdate.length > 0) {
            for (const map of mapsToUpdate) {
              const updatedMarkers = map.markers.map(mk => {
                if (mk.equipmentId === initialData.barcode) return { ...mk, equipmentId: barcode };
                return mk;
              });
              await StorageService.saveMap({ ...map, markers: updatedMarkers }, user.uid, user.currentOrganizationId);
            }
          }
          // 2. Sync Abnormal Records
          const abnormalRecords = await StorageService.getAbnormalRecords(user.uid, user.currentOrganizationId);
          const recordsToUpdate = abnormalRecords.filter(r => r.equipmentId === initialData.barcode || r.barcode === initialData.barcode);
          if (recordsToUpdate.length > 0) {
            for (const record of recordsToUpdate) {
              const updates: any = {};
              if (initialData.barcode !== barcode) updates.equipmentId = barcode;
              if (initialData.barcode !== barcode) updates.barcode = barcode;
              if (initialData.name !== name) updates.equipmentName = name;
              await StorageService.updateAbnormalRecord({ ...record, ...updates });
            }
          }
        } catch (syncErr) {
          console.error('[EquipmentManager] Sync failed:', syncErr);
        }
      }

      setIsSaving(false);
      setShowSuccessModal(true);

      if (!initialData) {
        // Reset form for "New" mode
        setName('');
        setBarcode('');
        // ... other resets?
      }

      // Close and trigger refresh
      // Fix: Do not auto-navigate. Let the Success Modal handle the flow ("Continue" or "Back")
      // if (onSaved) onSaved();

    } catch (err: any) {
      console.error('[EquipmentManager] Save failed:', err);
      setIsSaving(false);
      alert(`${t('dataSavedFailed') || '儲存失敗'}: ${err.message || 'Unknown'}`);
    }
  };

  const handleContinue = () => {
    if (initialData) {
      // If editing, continue means go back
      if (onSaved) onSaved();
    } else {
      // If creating, reset for next
      setBarcode('');
      setQrCodeUrl('');
      setName('');
      setShowSuccessModal(false);
      const container = document.querySelector('.overflow-y-auto');
      if (container) container.scrollTop = 0;
    }
  };

  const getNextDatePreview = () => {
    const startTs = new Date(startDate).getTime();
    console.log('[EquipmentManager] getNextDatePreview - startDate:', startDate, 'startTs:', startTs);
    if (isNaN(startTs)) return '-';

    const finalFrequency = (frequency === 'custom_date' || frequency === 'custom_days') ? customFrequency : frequency;
    console.log('[EquipmentManager] frequency:', frequency, 'finalFrequency:', finalFrequency);
    if (!finalFrequency) return '-';

    // Direct calculation for new frequency options
    const baseDate = new Date(startTs);
    let nextDate: Date | null = null;

    if (finalFrequency === 'monthly') {
      nextDate = new Date(baseDate);
      nextDate.setMonth(nextDate.getMonth() + 1);
    } else if (finalFrequency === 'quarterly') {
      nextDate = new Date(baseDate);
      nextDate.setMonth(nextDate.getMonth() + 3);
    } else if (finalFrequency === 'yearly') {
      nextDate = new Date(baseDate);
      nextDate.setFullYear(nextDate.getFullYear() + 1);
    } else {
      // Fallback to original calculation for other cases
      nextDate = calculateNextInspectionDate(
        startTs,
        finalFrequency,
        initialData?.lastInspectedDate
      );
    }

    console.log('[EquipmentManager] calculated next date:', nextDate);
    return nextDate ? nextDate.toLocaleDateString() : '-';
  };



  const renderCategorySection = (category: CheckCategory, icon: React.ReactNode, title: string) => {
    const items = checkItems.filter(i => i.category === category);
    const isCollapsed = collapsedCategories.has(category);

    const toggleCollapse = () => {
      setCollapsedCategories(prev => {
        const newSet = new Set(prev);
        if (newSet.has(category)) {
          newSet.delete(category);
        } else {
          newSet.add(category);
        }
        return newSet;
      });
    };

    return (
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden mb-4 transition-all duration-300">
        <div
          className="bg-slate-50 p-4 flex justify-between items-center cursor-pointer hover:bg-slate-100/80 transition-colors"
          onClick={toggleCollapse}
        >
          <div className="flex items-center text-slate-800 font-bold">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-white shadow-sm border border-slate-100 mr-3">
              {icon}
            </div>
            <div className="flex flex-col">
              <span className="text-sm">{title}</span>
              <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider">
                {items.length}{t('itemsCountSuffix')}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={(e) => {
                e.stopPropagation();
                addCheckItem(category);
                if (isCollapsed) toggleCollapse();
              }}
              className="text-xs bg-white border border-slate-300 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-600 text-slate-700 px-3 py-1.5 rounded-lg flex items-center shadow-sm transition-all active:scale-95"
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              {t('addItem')}
            </button>
            <div className={`text-slate-400 transition-transform duration-300 ${isCollapsed ? '' : 'rotate-180'}`}>
              <ChevronDown className="w-5 h-5" />
            </div>
          </div>
        </div>

        {!isCollapsed && (
          <div className="p-4 space-y-3 animate-in fade-in slide-in-from-top-2 duration-300">
            {items.length === 0 ? (
              <div className="text-center py-8 bg-slate-50/50 rounded-xl border border-dashed border-slate-200 text-slate-400 text-sm">
                <LayoutList className="w-8 h-8 mx-auto mb-2 opacity-20" />
                {t('noItemsYet')}
              </div>
            ) : (
              items.map(item => (
                <div key={item.id} className="flex flex-col gap-2 p-3 bg-slate-50 rounded-xl border border-slate-100 transition-all hover:bg-white hover:shadow-md hover:border-blue-100 group">
                  {/* Row 1: Name & Type */}
                  <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center w-full">
                    <div className="flex-1 w-full">
                      <input
                        type="text"
                        value={item.name}
                        onChange={(e) => updateCheckItem(item.id, { name: e.target.value })}
                        placeholder={t('itemName') + ` (${t('itemPlaceholder')})`}
                        className="w-full p-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 focus:outline-none transition-all"
                      />
                    </div>
                    <div className="flex gap-2 w-full sm:w-auto">
                      <select
                        value={item.inputType}
                        onChange={(e) => updateCheckItem(item.id, { inputType: e.target.value as CheckInputType })}
                        className="p-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:border-blue-500 focus:outline-none transition-all cursor-pointer"
                      >
                        <option value="boolean">{t('typeBoolean')}</option>
                        <option value="number">{t('typeNumber')}</option>
                      </select>
                      <button
                        onClick={() => deleteCheckItem(item.id)}
                        className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Row 2: Number Constraints (If Number) */}
                  {item.inputType === 'number' && (
                    <div className="bg-white p-3 rounded-lg border border-blue-50 mt-1 space-y-3 sm:space-y-0 sm:flex sm:items-center sm:gap-4 animate-in slide-in-from-left-2 duration-300">
                      {/* Threshold Logic */}
                      <div className="flex items-center gap-2 flex-1 flex-wrap">
                        <span className="text-[10px] font-black text-blue-500 bg-blue-50 px-2 py-0.5 rounded tracking-tighter uppercase">{t('thresholdMode')}</span>
                        <select
                          value={item.thresholdMode || 'range'}
                          onChange={(e) => updateCheckItem(item.id, { thresholdMode: e.target.value as any })}
                          className="p-1.5 text-xs bg-slate-50 border border-slate-100 rounded text-slate-700 outline-none focus:border-blue-500 hover:border-blue-300 transition-colors"
                        >
                          <option value="range">{t('range')} (Range)</option>
                          <option value="gt">{t('greaterThan')} ({'>'})</option>
                          <option value="gte">{t('notLessThan')} ({'>='})</option>
                          <option value="lt">{t('lessThan')} ({'<'})</option>
                          <option value="lte">{t('notGreaterThan')} ({'<='})</option>
                        </select>

                        <input
                          type="number"
                          value={item.val1 ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateCheckItem(item.id, { val1: val === '' ? undefined : parseFloat(val) });
                          }}
                          placeholder={item.thresholdMode === 'range' ? t('min') : t('value')}
                          className="w-20 p-1.5 text-xs bg-slate-50 border border-slate-100 rounded text-slate-900 outline-none focus:border-blue-500 transition-colors"
                        />

                        {(item.thresholdMode === 'range' || !item.thresholdMode) && (
                          <>
                            <span className="text-slate-400 text-[10px]">~</span>
                            <input
                              type="number"
                              value={item.val2 ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateCheckItem(item.id, { val2: val === '' ? undefined : parseFloat(val) });
                              }}
                              placeholder={t('max')}
                              className="w-20 p-1.5 text-xs bg-slate-50 border border-slate-100 rounded text-slate-900 outline-none focus:border-blue-500 transition-colors"
                            />
                          </>
                        )}
                      </div>

                      <div className="hidden sm:block w-px h-6 bg-slate-100"></div>

                      {/* Unit Selection */}
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] font-black text-slate-500 bg-slate-100 px-2 py-0.5 rounded tracking-tighter uppercase">{t('unit')}</span>
                        <div className="flex gap-1">
                          <select
                            value={COMMON_UNITS.includes(item.unit || '') ? item.unit : 'custom'}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateCheckItem(item.id, { unit: val === 'custom' ? '' : val });
                            }}
                            className="p-1.5 w-24 text-xs bg-slate-50 border border-slate-100 rounded text-slate-700 outline-none focus:border-blue-500 hover:border-blue-300 transition-colors"
                          >
                            <option value="" disabled>{t('select') || 'Select...'}</option>
                            {COMMON_UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                            <option value="custom">{t('custom')}</option>
                          </select>
                          {(!COMMON_UNITS.includes(item.unit || '') || item.unit === '') && (
                            <input
                              type="text"
                              value={item.unit || ''}
                              onChange={(e) => updateCheckItem(item.id, { unit: e.target.value })}
                              placeholder={t('custom')}
                              className="w-16 p-1.5 text-xs bg-slate-50 border border-slate-100 rounded text-slate-900 outline-none focus:border-blue-500 transition-colors"
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 relative">
      {/* Header */}
      <div className="bg-white shadow-sm border-b border-slate-200 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={onBack} className="p-2 -ml-2 text-slate-600 hover:bg-slate-100 rounded-full transition-colors">
              <ArrowLeft className="w-6 h-6" />
            </button>
            <div>
              <h1 className="font-bold text-lg text-slate-800 leading-tight">{initialData ? t('editEquipment') : t('equipmentManager')}</h1>
              <p className="text-xs text-slate-500 hidden sm:block">{initialData ? initialData.name : t('addEquipment')}</p>
            </div>
          </div>
          <button
            onClick={handleSave}
            disabled={isSaving}
            className="flex items-center text-sm font-bold px-4 py-2 rounded-lg text-white shadow-md hover:shadow-lg active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            style={{ backgroundColor: THEME_COLORS.primary }}
          >
            {isSaving ? <div className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full mr-2" /> : <Save className="w-4 h-4 mr-2" />}
            {initialData ? t('updateEquipment') : t('saveEquipment')}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar bg-slate-50">
        <div className="max-w-4xl mx-auto space-y-6">

          {/* Card 1: Basic Information (Teal Theme) */}
          <div className="bg-white rounded-2xl shadow-md border border-slate-200 overflow-hidden">
            {/* Teal Header */}
            <div className="bg-gradient-to-r from-teal-500 to-teal-600 p-4 flex items-center gap-3">
              <div className="w-10 h-10 bg-white/20 backdrop-blur-sm rounded-lg flex items-center justify-center">
                <Database className="w-6 h-6 text-white" />
              </div>
              <div>
                <h3 className="text-white font-bold text-lg">{t('basicInfo')}</h3>
                <p className="text-white/80 text-xs">{t('basicInfoDesc')}</p>
              </div>
            </div>

            <div className="p-6 space-y-5">
              {/* Location Section */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-bold text-slate-700 flex items-center gap-2">
                    <span className="w-1 h-4 bg-red-500 rounded-full"></span>
                    {t('siteName')} <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={siteName}
                    onChange={e => {
                      setSiteName(e.target.value);
                      if (validationErrors.siteName) {
                        setValidationErrors(prev => ({ ...prev, siteName: false }));
                      }
                    }}
                    placeholder={t('enterSiteName')}
                    className={`w-full p-3 bg-white border-2 rounded-lg text-slate-900 focus:outline-none transition-all ${validationErrors.siteName
                      ? 'border-red-500 focus:border-red-600'
                      : 'border-slate-200 focus:border-teal-500'
                      }`}
                  />
                  {validationErrors.siteName && (
                    <p className="text-xs text-red-500 mt-1 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      {t('fillRequired')}
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-bold text-slate-700 flex items-center gap-2">
                    <span className="w-1 h-4 bg-red-500 rounded-full"></span>
                    {t('buildingName')} <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={buildingName}
                    onChange={e => {
                      setBuildingName(e.target.value);
                      if (validationErrors.buildingName) {
                        setValidationErrors(prev => ({ ...prev, buildingName: false }));
                      }
                    }}
                    placeholder={t('enterBuildingName')}
                    className={`w-full p-3 bg-white border-2 rounded-lg text-slate-900 focus:outline-none transition-all ${validationErrors.buildingName
                      ? 'border-red-500 focus:border-red-600'
                      : 'border-slate-200 focus:border-teal-500'
                      }`}
                  />
                  {validationErrors.buildingName && (
                    <p className="text-xs text-red-500 mt-1 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      {t('fillRequired')}
                    </p>
                  )}
                </div>
              </div>

              {/* Equipment Name Section */}
              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-700 flex items-center gap-2">
                  <span className="w-1 h-4 bg-red-500 rounded-full"></span>
                  {t('equipmentName')} <span className="text-red-500">*</span>
                </label>

                {/* Hierarchy Selection - 2 Levels */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
                  <select
                    value={eqCategory}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEqCategory(val);
                      setEqType('');
                      // setEqDetail(''); // REMOVED
                    }}
                    className="w-full p-2.5 text-sm bg-slate-50 border-2 border-slate-200 rounded-lg outline-none focus:border-teal-500 transition-colors"
                  >
                    <option value="">{t('selectCategory')}</option>
                    {Object.keys(hierarchy).map(c => <option key={c} value={c}>{c}</option>)}
                  </select>

                  <select
                    value={eqType}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEqType(val);
                      // setEqDetail(''); // REMOVED
                      if (val) {
                        setName(val); // Auto-set name to Type
                      }
                    }}
                    disabled={!eqCategory}
                    className="w-full p-2.5 text-sm bg-slate-50 border-2 border-slate-200 rounded-lg outline-none focus:border-teal-500 disabled:opacity-50 transition-colors"
                  >
                    <option value="">{t('selectType')}</option>
                    {eqCategory && hierarchy[eqCategory] && hierarchy[eqCategory].map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))
                    }
                  </select>
                </div>

                <input
                  type="text"
                  value={name}
                  readOnly
                  placeholder={t('enterEquipmentName')}
                  className={`w-full p-3 bg-slate-50 border-2 rounded-lg text-slate-900 focus:outline-none transition-all cursor-not-allowed ${validationErrors.name
                    ? 'border-red-500'
                    : 'border-slate-200'
                    }`}
                />
                {validationErrors.name && (
                  <p className="text-xs text-red-500 mt-1 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" />
                    {t('fillRequired')}
                  </p>
                )}
              </div>

              {/* Equipment ID and Photo */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-bold text-slate-700 flex items-center gap-2">
                    <span className="w-1 h-4 bg-red-500 rounded-full"></span>
                    {t('equipmentId')} <span className="text-red-500">*</span>
                  </label>
                  <input
                    ref={barcodeInputRef}
                    type="text"
                    value={barcode}
                    onChange={e => {
                      setBarcode(e.target.value.toUpperCase());
                      if (validationErrors.barcode) {
                        setValidationErrors(prev => ({ ...prev, barcode: false }));
                      }
                    }}
                    placeholder={t('enterBarcode')}
                    className={`w-full p-3 bg-white border-2 rounded-lg text-slate-900 font-mono focus:outline-none transition-all ${validationErrors.barcode || conflictingEquipment
                      ? 'border-red-500 bg-red-50/30 focus:border-red-600'
                      : 'border-slate-200 focus:border-teal-500'
                      }`}
                  />
                  {conflictingEquipment ? (
                    <p className="text-xs text-red-600 font-bold mt-1 flex items-start gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        編號「{normalizedInputBarcode}」已被「{conflictingEquipment.name}
                        {conflictingEquipment.buildingName ? `（${conflictingEquipment.buildingName}）` : ''}」使用，請勿重複
                      </span>
                    </p>
                  ) : validationErrors.barcode ? (
                    <p className="text-xs text-red-500 mt-1 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      {t('fillRequired')}
                    </p>
                  ) : null}
                </div>

                {/* Photo Upload - Admin Bypass */}
                {(isAdmin || systemSettings?.allowInspectorEquipmentPhoto !== false) && (
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-slate-700 flex items-center gap-2">
                      <ImageIcon className="w-4 h-4" />
                      {t('equipmentPhoto')} <span className="text-xs text-slate-400 font-normal ml-2">自動壓縮 &lt; 300KB</span>
                    </label>
                    <div className="flex items-center gap-3 p-3 bg-slate-50 border-2 border-slate-200 rounded-lg">
                      <div className="w-14 h-14 bg-white border-2 border-slate-200 rounded-lg overflow-hidden flex-shrink-0 relative group">
                        {photoUrl ? (
                          <>
                            <img src={photoUrl} alt="Equipment" className="w-full h-full object-cover" />
                            <button
                              onClick={handleDeletePhoto}
                              className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                              <Trash2 className="w-5 h-5 text-white" />
                            </button>
                          </>
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-300">
                            <ImageIcon className="w-6 h-6" />
                          </div>
                        )}
                      </div>
                      <label className={`flex-1 flex items-center justify-center px-4 py-2.5 bg-white border-2 border-teal-200 rounded-lg text-teal-600 text-sm font-bold hover:bg-teal-50 hover:border-teal-400 transition-all cursor-pointer ${isUploadingPhoto ? 'opacity-50' : ''}`}>
                        <Upload className="w-4 h-4 mr-2" />
                        {isUploadingPhoto ? t('uploading') : t('uploadPhoto')}
                        <input
                          type="file"
                          accept="image/png, image/jpeg, image/webp"
                          className="hidden"
                          onChange={handlePhotoUpload}
                          disabled={isUploadingPhoto}
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Tags Section */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-bold text-slate-700 flex items-center gap-2">
                    <Tag className="w-4 h-4 text-slate-500" />
                    {t('tags')} <span className="text-xs text-slate-400 font-normal ml-2">({t('optional')})</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowTagInput(!showTagInput)}
                    className={`p-1 rounded-lg transition-all cursor-pointer ${showTagInput ? 'bg-teal-100 text-teal-600' : 'bg-slate-100 text-slate-400 hover:text-teal-600 hover:bg-teal-50'}`}
                    title="新增標籤"
                  >
                    <Plus className={`w-4 h-4 transition-transform duration-300 ${showTagInput ? 'rotate-45' : ''}`} />
                  </button>
                </div>

                {/* 既有標籤快選清單：點擊 + 新增標籤時，於輸入框上方直接列出廠區常用標籤供單手點選套用 */}
                {showTagInput && suggestedOrgTags.length > 0 && (
                  <div className="p-2.5 bg-teal-50/60 border border-teal-200/80 rounded-xl space-y-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
                    <div className="text-[11px] font-extrabold text-teal-800 flex items-center justify-between">
                      <span>既有標籤快選（點選直接套用）</span>
                      <span className="text-[10px] font-semibold text-teal-600">共 {suggestedOrgTags.length} 個可用</span>
                    </div>
                    <div className="max-h-24 overflow-y-auto flex flex-wrap gap-1.5">
                      {suggestedOrgTags.map(({ name, count }) => (
                        <button
                          key={name}
                          type="button"
                          onPointerDown={(e) => e.preventDefault()}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleAddTag(name)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-white hover:bg-teal-600 text-teal-800 hover:text-white border border-teal-200 hover:border-teal-700 shadow-2xs transition-colors cursor-pointer active:scale-95"
                        >
                          <span>+ #{name}</span>
                          <span className="text-[10px] opacity-75">({count})</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 p-3 bg-white border-2 border-slate-200 rounded-lg min-h-[50px] focus-within:border-teal-500 transition-colors">
                  {tags.map(tag => (
                    <span key={tag} className="flex items-center gap-1 px-2 py-1 bg-teal-50 text-teal-700 rounded-md text-sm font-bold animate-in fade-in zoom-in duration-200">
                      #{(tag || '').replace(/^#+/, '')}
                      <button
                        type="button"
                        onClick={() => handleRemoveTag(tag)}
                        className="p-0.5 hover:bg-teal-100 rounded-full transition-colors cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  {tags.length === 0 && !showTagInput && (
                    <span className="text-sm text-slate-400 italic py-1">{t('noTags')}</span>
                  )}
                  {showTagInput && (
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
                      className="flex-1 bg-transparent border-none outline-none text-sm min-w-[120px] placeholder:text-slate-400 animate-in slide-in-from-left-2 duration-200"
                    />
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Card 2: Schedule Settings (Blue Theme) */}
          <div className="bg-white rounded-2xl shadow-md border border-slate-200 overflow-hidden">
            {/* Blue Header */}
            <div className="bg-gradient-to-r from-blue-500 to-blue-600 p-4 flex items-center gap-3">
              <div className="w-10 h-10 bg-white/20 backdrop-blur-sm rounded-lg flex items-center justify-center">
                <CalendarClock className="w-6 h-6 text-white" />
              </div>
              <div>
                <h3 className="text-white font-bold text-lg">{t('scheduleSettings')}</h3>
                <p className="text-white/80 text-xs">{t('scheduleSettingsDesc')}</p>
              </div>
            </div>

            <div className="p-6 space-y-5">
              {/* Frequency and Start Date */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-bold text-slate-700">{t('checkFrequency')}</label>
                  <div className="flex gap-2">
                    <select
                      value={frequency}
                      onChange={(e) => setFrequency(e.target.value as any)}
                      className={`flex-1 p-3 bg-slate-50 border-2 rounded-lg text-sm text-slate-700 outline-none focus:border-blue-500 transition-colors ${validationErrors.frequency ? 'border-red-500 bg-red-50' : 'border-slate-200'}`}
                    >
                      <option value="">{t('notSet') || 'Not Set'}</option>
                      <option value="monthly">{t('freqMonthly')}</option>
                      <option value="quarterly">{t('freqQuarterly')}</option>
                      <option value="yearly">{t('freqYearly')}</option>
                      <option value="custom_date">{t('customDate') || 'Custom Date'}</option>
                      <option value="custom_days">{t('customDays') || 'Custom Days'}</option>
                    </select>
                    {frequency === 'custom_date' && (
                      <input
                        type="date"
                        value={customFrequency}
                        onChange={(e) => setCustomFrequency(e.target.value)}
                        className="w-36 p-3 bg-white border-2 border-slate-200 rounded-lg text-sm outline-none focus:border-blue-500"
                      />
                    )}
                    {frequency === 'custom_days' && (
                      <input
                        type="number"
                        value={customFrequency}
                        onChange={(e) => setCustomFrequency(e.target.value)}
                        placeholder={t('days')}
                        className="w-24 p-3 bg-white border-2 border-slate-200 rounded-lg text-sm outline-none focus:border-blue-500"
                      />
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-bold text-slate-700">{t('checkStartDate')}</label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-lg text-sm text-slate-700 outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
              </div>

              {/* Next Date Preview */}
              <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border-2 border-blue-200 rounded-xl p-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 bg-white rounded-full flex items-center justify-center shadow-sm text-blue-600">
                    <Calendar className="w-6 h-6" />
                  </div>
                  <div>
                    <p className="text-xs text-blue-600 font-bold uppercase tracking-wider">{t('nextCheckDate')}</p>
                    <p className="text-xl font-black text-slate-800 tracking-tight">{getNextDatePreview()}</p>
                  </div>
                </div>
                {initialData?.lastInspectedDate && (
                  <span className="px-3 py-1.5 bg-white/80 backdrop-blur-sm rounded-full text-xs font-bold text-slate-600 border-2 border-white">
                    {t('hasInspectionRecord') || 'Has Record'}
                  </span>
                )}
              </div>


            </div>
          </div>

          {/* Card 3: Checklist Configuration (Purple Theme) */}
          <div className={`bg-white rounded-2xl shadow-md border-2 overflow-hidden ${validationErrors.checkItems ? 'border-red-500' : 'border-slate-200'
            }`}>
            {/* Purple Header */}
            <div className="bg-gradient-to-r from-purple-500 to-purple-600 p-4 flex items-center gap-3">
              <div className="w-10 h-10 bg-white/20 backdrop-blur-sm rounded-lg flex items-center justify-center">
                <ClipboardCheck className="w-6 h-6 text-white" />
              </div>
              <div className="flex-1">
                <h3 className="text-white font-bold text-lg">{t('checkItemsConfig')}</h3>
                <p className="text-white/80 text-xs">{t('checkItemsDesc')} <span className="text-red-200">{t('minOneItem') || '(At least one)'}*</span></p>
              </div>
            </div>

            {validationErrors.checkItems && (
              <div className="bg-red-50 border-b-2 border-red-200 p-3 flex items-center gap-2 text-red-700">
                <AlertTriangle className="w-5 h-5" />
                <p className="text-sm font-bold">{t('addAtLeastOne') || 'Please add at least one item'}</p>
              </div>
            )}

            <div className="p-6 space-y-4">
              {renderCategorySection('visual', <Eye className="w-5 h-5 text-blue-500" />, t('visualCheck'))}
              {renderCategorySection('performance', <Gauge className="w-5 h-5 text-orange-500" />, t('performanceCheck'))}
              {renderCategorySection('comprehensive', <ClipboardCheck className="w-5 h-5 text-purple-500" />, t('comprehensiveCheck'))}
            </div>
          </div>
        </div>

        {/* Success Modal */}
        {showSuccessModal && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 animate-in fade-in duration-200 backdrop-blur-sm">
            <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6 transform scale-100 animate-in zoom-in-95 duration-200">
              <div className="flex flex-col items-center text-center space-y-4">
                <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mb-2 animate-bounce">
                  <CheckCircle className="w-8 h-8 text-green-600" />
                </div>
                <h3 className="text-xl font-bold text-slate-800">{initialData ? t('updateSuccess') : t('saveSuccess')}</h3>
                <p className="text-slate-500">{initialData ? '' : t('addNextConfirm')}</p>
                <div className="flex gap-3 w-full pt-2">
                  {!initialData && (
                    <button
                      onClick={onBack}
                      className="flex-1 py-3 border border-slate-200 rounded-xl font-bold text-slate-600 hover:bg-slate-50 transition-colors"
                    >
                      {t('noReturn')}
                    </button>
                  )}
                  <button
                    onClick={handleContinue}
                    className="flex-1 py-3 bg-red-600 text-white rounded-xl font-bold hover:bg-red-700 transition-colors shadow-lg shadow-red-200"
                  >
                    {initialData ? t('yesContinue') : t('yesContinue')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
        {/* 設備編號重複攔截提醒視窗 */}
        <CustomAlertModal
          isOpen={duplicateAlert.isOpen}
          type="alert"
          title="設備編號重複，無法儲存"
          message={`設備編號「${duplicateAlert.code}」已存在於系統中：\n\n• 既有設備：${duplicateAlert.conflictName}\n• 所在位置：${duplicateAlert.conflictLocation}\n\n每具設備編號必須唯一，請更換為其他編號後再儲存。`}
          confirmText="我知道了，修改編號"
          onConfirm={() => {
            setDuplicateAlert(prev => ({ ...prev, isOpen: false }));
            setTimeout(() => {
              barcodeInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              barcodeInputRef.current?.focus();
            }, 80);
          }}
        />
      </div>
    </div>
  );
};

export default EquipmentManager;