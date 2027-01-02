
import React, { useEffect, useState, useRef, Suspense, lazy } from 'react';
import { useSearchParams } from 'react-router-dom';

import {
    InspectionReport, EquipmentDefinition, EquipmentHierarchy, DeclarationSettings, DeclarationRecord, EquipmentMap, AbnormalRecord, InspectionStatus, EquipmentType, HealthIndicator,
    HealthHistoryRecord, UserProfile, LanguageCode, SystemSettings, DashboardCardId
} from '../types';
import { StorageService } from '../services/storageService';
// Fix: Use modular imports from firebase/auth
import { updateProfile, updatePassword } from 'firebase/auth';
import { Mail, Bell } from 'lucide-react';


import InspectionModeModal from './InspectionModeModal';
import AddEquipmentModeModal from './AddEquipmentModeModal';
import {
    DEMO_ORG_ID,
    DEMO_ORG_NAME,
    downloadDemoQrCode,
    resetDemoSandbox,
    isDemoSandboxOrg,
    isDemoSandboxSeeded,
    upgradeLegacyDemoPhotosIfNeeded,
} from '../utils/demoSeeder';
import CustomAlertModal from './CustomAlertModal';
import { NotificationBell } from './NotificationBell';
import CardOrderModal from './CardOrderModal';
import { SyncStatus, SyncStatusBadge } from './SyncStatus';

// Lazy-loaded heavy sub-views & modals to shrink initial Dashboard bundle
const BarcodeInputModal = lazy(() => import('./BarcodeInputModal'));
const EquipmentPassportModal = lazy(() => import('./EquipmentPassportModal'));
const AdminDashboard = lazy(() => import('./AdminDashboard'));
const GuestShareModal = lazy(() => import('./GuestShareModal'));
const EquipmentLocatorModal = lazy(() => import('./EquipmentLocatorModal'));
const MapViewInspection = lazy(() => import('./MapViewInspection'));
const ChecklistInspection = lazy(() => import('./ChecklistInspection'));
const AbnormalRecheckList = lazy(() => import('./AbnormalRecheckList'));
const HistoryTable = lazy(() => import('./HistoryTable'));
const EquipmentMapEditor = lazy(() => import('./EquipmentMapEditor'));
const OrganizationManager = lazy(() => import('./OrganizationManager').then(m => ({ default: m.OrganizationManager })));

import { useTheme, ThemeType } from '../contexts/ThemeContext'; // Import Theme Hook
import { formatLifespan } from '../utils/dateUtils';
import { getFrequencyStatus } from '../utils/inspectionUtils';
import {
    Plus,
    FileText,
    FileDown,
    FileSpreadsheet,
    Calendar,
    ChevronRight,
    ChevronUp,
    ChevronDown,
    ChevronsUpDown,
    AlertTriangle,
    CheckCircle,
    Search,
    Settings,
    ClipboardList,
    Ruler,
    Database,
    History,
    Clock,
    Building2,
    Tag,
    RefreshCw,
    PlayCircle,
    Wrench,
    X,
    Trash2,
    AlertCircle,
    Loader2,
    LogOut,
    Shield,
    ShieldCheck,
    Signal,
    Wifi,
    WifiOff,
    User,
    Lock,
    Globe,
    Camera,
    Check,
    UploadCloud,
    LayoutGrid,
    Info,
    Sun,
    Moon,
    Monitor,

    Activity,
    Palette,
    Eye,
    Leaf,
    Zap,
    Sparkles,
    Save,
    Edit2,

    Flame,
    BellRing,
    Droplets,
    BatteryCharging,
    Lightbulb,
    DoorOpen,
    Box,
    Filter,
    Heart,
    ScanLine,
    ClipboardCheck,
    AlertOctagon,
    Building,
    MapPinned,
    PlusCircle,
    ListPlus,
    PieChart,
    ScrollText,
    HeartPulse,
    QrCode
} from 'lucide-react';
import { THEME_COLORS } from '../constants';
import { auth, storage } from '../services/firebase';
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import { useLanguage } from '../contexts/LanguageContext';
import { useQueryClient } from '@tanstack/react-query';
import { useUpdateLightSettings, useLightSettings, useEquipment, useHistoryReports, HISTORY_KEYS, useAbnormalRecords } from '../hooks/useSystemData';
import { EquipmentStatsExpanded } from './dashboard/EquipmentStatsExpanded';

declare const __APP_UPDATE_TIME__: string;

interface DashboardProps {
    user: UserProfile;
    onCreateNew: (initialBarcode?: string, autoOpenScanner?: boolean) => void;
    onAddEquipment: () => void;
    onMyEquipment: (filter?: string) => void;
    onLogout: () => void;
    onUserUpdate: () => void;
    onManageHierarchy: () => void;
    onOpenMapEditor: () => void;
    onOrgSwitch: (orgId: string) => void;
    guestExpiry?: number | null;
    systemSettings?: SystemSettings;
    onSystemSettingsUpdate?: (settings: SystemSettings) => void;
}

const CARTOON_AVATARS = [
    "https://api.dicebear.com/9.x/avataaars/svg?seed=Felix",
    "https://api.dicebear.com/9.x/avataaars/svg?seed=Aneka",
    "https://api.dicebear.com/9.x/avataaars/svg?seed=Zoe",
    "https://api.dicebear.com/9.x/avataaars/svg?seed=Jack",
    "https://api.dicebear.com/9.x/avataaars/svg?seed=Ginger"
];

// 100% 離線與防火牆免疫的本機向量字首頭像（當 Google lh3 頭像限流或外部圖床失敗時自動無縫接手，絕不破圖）
const buildLocalFallbackAvatar = (label?: string | null): string => {
    const ch = (label || 'U').trim().charAt(0).toUpperCase() || 'U';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#4f46e5"/><stop offset="100%" stop-color="#0284c7"/></linearGradient></defs><rect width="96" height="96" rx="48" fill="url(#g)"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="42" font-weight="800">${ch.replace(/[<>&"']/g, '')}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

const getEquipmentIcon = (name: string) => {
    if (!name) return <Box className="w-5 h-5 text-slate-400" />;
    if (name.includes('滅火')) return <Flame className="w-5 h-5 text-orange-500" />;
    if (name.includes('警報') || name.includes('廣播')) return <BellRing className="w-5 h-5 text-red-500" />;
    if (name.includes('栓') || name.includes('水')) return <Droplets className="w-5 h-5 text-blue-500" />;
    if (name.includes('電')) return <BatteryCharging className="w-5 h-5 text-yellow-500" />;
    if (name.includes('燈') || name.includes('照明')) return <Lightbulb className="w-5 h-5 text-amber-500" />;
    if (name.includes('出口') || name.includes('門')) return <DoorOpen className="w-5 h-5 text-green-500" />;
    return <Box className="w-5 h-5 text-slate-400" />;
};

const Dashboard: React.FC<DashboardProps> = ({ user, onCreateNew, onAddEquipment, onMyEquipment, onLogout, onUserUpdate, onManageHierarchy, onOpenMapEditor, onOrgSwitch, guestExpiry, systemSettings: systemSettingsFromProps, onSystemSettingsUpdate }) => {
    const { t, language, setLanguage } = useLanguage();
    const { theme, setTheme, styles } = useTheme(); // Use Theme Hook
    const [searchParams, setSearchParams] = useSearchParams();

    const [activeModal, setActiveModal] = useState<{ type: 'INSPECTION' | 'RECHECK', item: any } | null>(null);
    const { user: userFromContext } = useTheme(); // Access user from context if needed for role checks
    const queryClient = useQueryClient();



    // const [reports, setReports] = useState<InspectionReport[]>([]); // Removed: Handled by React Query
    // const [loading, setLoading] = useState(true); // Removed: Handled by React Query as isReportsLoading
    const currentCalendarYear = new Date().getFullYear();
    const [searchTerm, setSearchTerm] = useState(searchParams.get('q') || '');
    const [isSearchActive, setIsSearchActive] = useState(!!searchParams.get('q'));
    // 0 代表預設「近兩年（今年 + 去年）」跨年度合併檢視，避免每年 1 月初跨年時首頁與歷史資料瞬間歸零
    const [selectedYear, setSelectedYear] = useState<number>(0);
    const [selectedMonth, setSelectedMonth] = useState<number | ''>('');
    const [showArchived, setShowArchived] = useState(false); // Toggle for archived reports
    const [showAbnormalRecheck, setShowAbnormalRecheck] = useState(false);

    // Reports Fetching (React Query — 首頁僅載入報表標頭與 stats.total，點開歷史資料或快速搜尋時才按需展開 items 子集合)
    const needReportItems = showArchived || (isSearchActive && !!searchTerm.trim());
    const primaryQueryYear = selectedYear === 0 ? currentCalendarYear : selectedYear;
    const {
        data: primaryYearReports = [],
        isLoading: isPrimaryReportsLoading,
        refetch: refetchPrimaryReports
    } = useHistoryReports(user, primaryQueryYear, {
        enabled: !!user.uid,
        withItems: needReportItems
    });
    const {
        data: prevYearReports = [],
        isLoading: isPrevReportsLoading,
        refetch: refetchPrevReports
    } = useHistoryReports(user, currentCalendarYear - 1, {
        enabled: !!user.uid && selectedYear === 0,
        withItems: needReportItems
    });

    const reports = React.useMemo(() => {
        if (selectedYear !== 0) return primaryYearReports;
        return [...primaryYearReports, ...prevYearReports].sort((a, b) => (b.date || 0) - (a.date || 0));
    }, [selectedYear, primaryYearReports, prevYearReports]);

    const isReportsLoading = isPrimaryReportsLoading || (selectedYear === 0 && isPrevReportsLoading);
    const refetchReports = React.useCallback(async () => {
        await Promise.all([
            refetchPrimaryReports(),
            ...(selectedYear === 0 ? [refetchPrevReports()] : [])
        ]);
    }, [refetchPrimaryReports, refetchPrevReports, selectedYear]);

    const totalHistoryRecordsCount = React.useMemo(() => {
        return reports.reduce((acc, r) => acc + (Array.isArray(r.items) ? r.items.length : (r.stats?.total ?? 0)), 0);
    }, [reports]);

    // Real-time Abnormal Records Hook
    const { data: abnormalRecords = [], isLoading: isAbnormalLoading, isFetched: isAbnormalFetched } = useAbnormalRecords(user);
    // Calculate count of pending records locally
    const abnormalCount = abnormalRecords.filter(r => r.status === 'pending' && !r.fixedDate).length;
    const [alertConfig, setAlertConfig] = useState<{ isOpen: boolean; title?: string; message: string; type?: 'alert' | 'confirm' | 'success'; onConfirm?: () => void } | null>(null);

    // Sync isSearchActive with URL q parameter
    useEffect(() => {
        const q = searchParams.get('q');
        console.log('[useEffect] searchParams changed, q =', q);
        if (q) {
            setIsSearchActive(true);
            setSearchTerm(q);
            console.log('[useEffect] Set isSearchActive = true, searchTerm =', q);
        } else {
            setIsSearchActive(false);
            setSearchTerm('');
            console.log('[useEffect] Set isSearchActive = false, searchTerm = empty');
        }
    }, [searchParams]);

    const isAdmin = user.role === 'admin' || user.email?.toLowerCase() === 'b28803078@gmail.com';
    const [filterStatus, setFilterStatus] = useState<'ALL' | 'Pass' | 'Fail'>('ALL');
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [isHealthModalOpen, setIsHealthModalOpen] = useState(false);
    const [isResettingDemoBanner, setIsResettingDemoBanner] = useState(false);
    const [isAutoSeedingDemo, setIsAutoSeedingDemo] = useState(false);
    const autoSeedInFlightRef = useRef<Set<string>>(new Set());
    const [isEquipmentMapOpen, setIsEquipmentMapOpen] = useState(false); // Added
    const [selectedMap, setSelectedMap] = useState<EquipmentMap | null>(null); // Added
    const [isPermissionsModalOpen, setIsPermissionsModalOpen] = useState(false); // Added for separate permissions modal
    const [passportEquipment, setPassportEquipment] = useState<EquipmentDefinition | null>(null);

    // Card Order State
    const STANDARD_DEFAULT_CARD_ORDER: DashboardCardId[] = [
        'startInspection',
        'abnormalRecheck',
        'history',
        'myEquipment',
        'mapEditor',
        'addEquipment',
        'healthIndicators',
        'addNameList',
        'equipmentOverview'
    ];
    const [cardOrder, setCardOrder] = useState<DashboardCardId[]>([]);
    const [isCardOrderModalOpen, setIsCardOrderModalOpen] = useState(false);

    // Load Card Order（Demo 沙盒模式獨立儲存在本機沙盒 key，與其他評審及正式場域完全隔離，且支援一鍵恢復示範資料重置）
    useEffect(() => {
        const loadCardOrder = async () => {
            if (isDemoSandboxOrg(user.currentOrganizationId)) {
                try {
                    const raw = localStorage.getItem(`demo_card_order_${user.currentOrganizationId}`);
                    if (raw) {
                        const parsed = JSON.parse(raw);
                        if (Array.isArray(parsed) && parsed.length > 0) {
                            setCardOrder(parsed);
                            return;
                        }
                    }
                } catch {
                    // ignore
                }
                setCardOrder(STANDARD_DEFAULT_CARD_ORDER);
                return;
            }

            // 如果檢查員有權限,優先使用個人化順序
            if (!isAdmin && systemSettingsFromProps?.allowInspectorCustomizeCardOrder) {
                const personalOrder = await StorageService.getUserCardOrder(user.uid);
                if (personalOrder && personalOrder.length > 0) {
                    setCardOrder(personalOrder);
                    return;
                }
            }

            // 使用全域預設順序
            if (systemSettingsFromProps?.defaultCardOrder && systemSettingsFromProps.defaultCardOrder.length > 0) {
                setCardOrder(systemSettingsFromProps.defaultCardOrder);
            } else {
                setCardOrder(STANDARD_DEFAULT_CARD_ORDER);
            }
        };
        loadCardOrder();
    }, [systemSettingsFromProps, user.uid, user.currentOrganizationId, isAdmin]);

    const handleSaveCardOrder = async (newOrder: DashboardCardId[]) => {
        if (isDemoSandboxOrg(user.currentOrganizationId)) {
            localStorage.setItem(`demo_card_order_${user.currentOrganizationId}`, JSON.stringify(newOrder));
            setCardOrder(newOrder);
            setIsCardOrderModalOpen(false);
            return;
        }

        if (isAdmin) {
            // Admin saves global default
            if (window.confirm('是否要將此順序設為系統預設值? (所有未自訂順序的使用者將套用此順序)')) {
                const newSettings = systemSettingsFromProps ? { ...systemSettingsFromProps, defaultCardOrder: newOrder } : { allowGuestView: false, defaultCardOrder: newOrder };
                await StorageService.saveSystemSettings(newSettings);
            }
            setCardOrder(newOrder);
            setIsCardOrderModalOpen(false);
        } else {
            // User saves personal order
            await StorageService.saveUserCardOrder(user.uid, newOrder);
            setCardOrder(newOrder);
            setIsCardOrderModalOpen(false);
        }
    };

    const handleResetCardOrder = async () => {
        if (window.confirm(t('confirmResetCardOrder') || '確定要重置為預設順序嗎?')) {
            if (isDemoSandboxOrg(user.currentOrganizationId)) {
                localStorage.removeItem(`demo_card_order_${user.currentOrganizationId}`);
                setCardOrder(STANDARD_DEFAULT_CARD_ORDER);
                return;
            }

            if (isAdmin) {
                const newSettings = systemSettingsFromProps
                    ? { ...systemSettingsFromProps, defaultCardOrder: STANDARD_DEFAULT_CARD_ORDER }
                    : { allowGuestView: false, defaultCardOrder: STANDARD_DEFAULT_CARD_ORDER };
                await StorageService.saveSystemSettings(newSettings);
                setCardOrder(STANDARD_DEFAULT_CARD_ORDER);
            } else {
                await StorageService.saveUserCardOrder(user.uid, []);
                if (systemSettingsFromProps?.defaultCardOrder && systemSettingsFromProps.defaultCardOrder.length > 0) {
                    setCardOrder(systemSettingsFromProps.defaultCardOrder);
                } else {
                    setCardOrder(STANDARD_DEFAULT_CARD_ORDER);
                }
            }
        }
    };

    // Guest Timer Logic
    const [timeLeft, setTimeLeft] = useState<string>('');
    const [isExpiring, setIsExpiring] = useState(false);

    useEffect(() => {
        if (!guestExpiry) return;

        const timer = setInterval(() => {
            const now = Date.now();
            const diff = guestExpiry - now;

            if (diff <= 0) {
                // Time's up
                clearInterval(timer);
                onLogout(); // Trigger logout from parent App
                return;
            }

            // Format time left
            const minutes = Math.floor(diff / 60000);
            const seconds = Math.floor((diff % 60000) / 1000);
            setTimeLeft(`${minutes}:${seconds.toString().padStart(2, '0')}`);

            // Warn if last 1 minute
            if (diff <= 60000) setIsExpiring(true);
            else setIsExpiring(false);

        }, 1000);

        return () => clearInterval(timer);
    }, [guestExpiry, onLogout]);

    // Organization State
    const [showOrgManager, setShowOrgManager] = useState(false);
    const [currentOrgName, setCurrentOrgName] = useState('');

    useEffect(() => {
        const loadOrgName = async () => {
            if (user.currentOrganizationId) {
                if (isDemoSandboxOrg(user.currentOrganizationId)) {
                    setCurrentOrgName(DEMO_ORG_NAME);
                    return;
                }
                const org = await StorageService.getOrganization(user.currentOrganizationId);
                if (org) {
                    setCurrentOrgName(org.name);
                }
            } else {
                setCurrentOrgName('');
            }
        };
        loadOrgName();
    }, [user.currentOrganizationId, user.uid]);

    // 評審本機專屬沙盒首次進入自動初始化（訪客模式亦會自動將主模板舊版 SVG 照片無痛升級為真實照片）
    useEffect(() => {
        const orgId = user.currentOrganizationId;
        if (!user.uid || !orgId || !isDemoSandboxOrg(orgId)) return;
        if (autoSeedInFlightRef.current.has(orgId)) return;

        let cancelled = false;
        (async () => {
            if (user.isGuest) {
                const upgraded = await upgradeLegacyDemoPhotosIfNeeded(orgId);
                if (!cancelled && upgraded) {
                    await queryClient.invalidateQueries();
                }
                return;
            }
            const alreadySeeded = await isDemoSandboxSeeded(orgId);
            if (cancelled) return;
            if (alreadySeeded) {
                // 若既有沙盒仍是舊版 DEMO 藍框 SVG，背景無痛替換為真實消防設備照片（不洗掉既有測試進度）
                const upgraded = await upgradeLegacyDemoPhotosIfNeeded(orgId);
                if (!cancelled && upgraded) {
                    await queryClient.invalidateQueries();
                }
                return;
            }

            autoSeedInFlightRef.current.add(orgId);
            setIsAutoSeedingDemo(true);
            try {
                await resetDemoSandbox(
                    { uid: user.uid, email: user.email, displayName: user.displayName },
                    orgId
                );
                StorageService.clearCaches();
                await queryClient.invalidateQueries();
                const [settings, indicators] = await Promise.all([
                    StorageService.getDeclarationSettings(user.uid, orgId).catch(() => null),
                    StorageService.getHealthIndicators(user.uid, orgId).catch(() => []),
                ]);
                if (!cancelled) {
                    if (settings) setDeclarationSettings(settings);
                    setHealthIndicators(indicators);
                }
            } catch (err) {
                console.error('[Dashboard] Auto-init device demo sandbox failed:', err);
                autoSeedInFlightRef.current.delete(orgId);
            } finally {
                if (!cancelled) setIsAutoSeedingDemo(false);
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [user.uid, user.currentOrganizationId, user.isGuest]);

    // Declaration State
    const [declarationSettings, setDeclarationSettings] = useState<DeclarationSettings | null>(null);
    const [isDeclarationModalOpen, setIsDeclarationModalOpen] = useState(false);




    // Light Settings State
    const [pendingUsersCount, setPendingUsersCount] = useState(0);
    const [savingLights, setSavingLights] = useState(false);
    const { data: currentLightSettings } = useLightSettings(user);
    const [lightSettings, setLightSettings] = useState<any>(null);
    const updateLightSettingsMutation = useUpdateLightSettings(user);

    // Map State

    // Settings State
    const [settingsTab, setSettingsTab] = useState<'PROFILE' | 'LANGUAGE' | 'GENERAL' | 'LIGHTS' | 'DECLARATION' | 'ADMIN' | 'PERMISSIONS'>('PROFILE');
    const [settingsModalMode, setSettingsModalMode] = useState<'full' | 'focused'>('full');
    const [isAdminDashboardOpen, setIsAdminDashboardOpen] = useState(false);
    const [displayName, setDisplayName] = useState(user.displayName || '');
    const [selectedAvatar, setSelectedAvatar] = useState(() => {
        // Force cartoon version if it's one of the default paths or missing version query
        if (user.photoURL && user.photoURL.startsWith('/avatars/avatar_')) {
            return user.photoURL;
        }
        return user.photoURL || CARTOON_AVATARS[0];
    });
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [isUpdating, setIsUpdating] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    // Equipment Stats State
    const [isEquipmentExpanded, setIsEquipmentExpanded] = useState(false);
    const { data: equipment = [] } = useEquipment(user);
    const nameCount = equipment.length;
    const [isHealthExpanded, setIsHealthExpanded] = useState(false);

    // 彙整目前場域內所有自定義標籤（供首頁上方快速查詢框點擊 🏷️ 展開挑選）
    const dashboardTags = React.useMemo(() => {
        const counts = new Map<string, number>();
        equipment.forEach((d) => {
            (d.tags || []).forEach((t) => {
                const clean = (t || '').replace(/^#+/, '').trim();
                if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
            });
        });
        return Array.from(counts.entries())
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    }, [equipment]);

    // Dynamic Inspection Progress Stats for "開始檢查" card
    const quickSearchAllMatchesCount = React.useMemo(() => {
        const q = searchTerm.trim().toUpperCase();
        const cleanTagQ = q.replace(/^#+/, '');
        if (!q || equipment.length === 0) return 0;
        return equipment.filter(d =>
            d.barcode?.toUpperCase().includes(q) ||
            d.name?.toUpperCase().includes(q) ||
            (cleanTagQ && d.tags && d.tags.some(t => t.replace(/^#+/, '').toUpperCase().includes(cleanTagQ)))
        ).length;
    }, [equipment, searchTerm]);

    const quickSearchSuggestions = React.useMemo(() => {
        const q = searchTerm.trim().toUpperCase();
        const cleanTagQ = q.replace(/^#+/, '');
        if (!q || equipment.length === 0) return [];
        const matched = equipment.filter(d =>
            d.barcode?.toUpperCase().includes(q) ||
            d.name?.toUpperCase().includes(q) ||
            (cleanTagQ && d.tags && d.tags.some(t => t.replace(/^#+/, '').toUpperCase().includes(cleanTagQ)))
        );
        return matched
            .sort((a, b) => {
                const aExact = a.barcode?.toUpperCase() === q ? 0 : 1;
                const bExact = b.barcode?.toUpperCase() === q ? 0 : 1;
                if (aExact !== bExact) return aExact - bExact;
                const aStarts = a.barcode?.toUpperCase().startsWith(q) ? 0 : 1;
                const bStarts = b.barcode?.toUpperCase().startsWith(q) ? 0 : 1;
                return aStarts - bStarts;
            })
            .slice(0, 8);
    }, [equipment, searchTerm]);

    const handleQuickSearchSubmit = async (rawCode: string, fromScannerModal = false) => {
        const code = rawCode.trim();
        if (!code) return;
        const upper = code.toUpperCase();
        const cleanTagQ = upper.replace(/^#+/, '');
        setIsQuickSearchFocused(false);

        const definitions = equipment.length > 0
            ? equipment
            : await StorageService.getEquipmentDefinitions(user.uid, user.currentOrganizationId);
        const exactMatch = definitions.find(d => d.barcode?.toUpperCase() === upper);
        const tagMatches = cleanTagQ
            ? definitions.filter(d => d.tags && d.tags.some(t => t.replace(/^#+/, '').toUpperCase().includes(cleanTagQ)))
            : [];
        const matches = definitions.filter(
            d =>
                d.barcode?.toUpperCase() === upper ||
                d.name?.toUpperCase().includes(upper) ||
                (cleanTagQ && d.tags && d.tags.some(t => t.replace(/^#+/, '').toUpperCase().includes(cleanTagQ)))
        );

        if (exactMatch || matches.length === 1) {
            setPassportEquipment(exactMatch || matches[0]);
            return;
        }
        if (matches.length > 1) {
            // 若是搜尋自定義標籤命中多台設備，直接跳往「我的設備」列出所有帶該標籤的設備
            if (tagMatches.length > 1) {
                onMyEquipment(cleanTagQ);
                return;
            }
            setSearchParams({ q: code }, { replace: true });
            return;
        }

        const showNotFound = () => {
            setAlertConfig({
                isOpen: true,
                title: t('searchFailed') || '搜尋失敗',
                message: `找不到設備編號「${code}」\n\n請確認:\n1. 設備編號是否正確\n2. 設備是否屬於目前選擇的場所和建築物`,
                onConfirm: () => {
                    setIsSearchActive(false);
                    setSearchTerm('');
                    setAlertConfig(null);
                    setTimeout(() => {
                        setSearchParams({}, { replace: true });
                    }, 50);
                }
            });
        };

        if (fromScannerModal) {
            setTimeout(showNotFound, 100);
        } else {
            showNotFound();
        }
    };

    const inspectionProgress = React.useMemo(() => {
        if (equipment.length === 0) {
            return { pendingCount: 0, completedCount: 0, rate: 100 };
        }
        const pendingAbnormalIds = new Set(
            abnormalRecords
                .filter(r => r.status === 'pending' && !r.fixedDate)
                .map(r => r.equipmentId)
        );
        let pendingCount = 0;
        equipment.forEach(eq => {
            if (!pendingAbnormalIds.has(eq.id)) {
                const st = getFrequencyStatus(eq, currentLightSettings);
                if (st === 'PENDING') pendingCount++;
            }
        });
        const completedCount = equipment.length - pendingCount;
        const rate = Math.round((completedCount / equipment.length) * 100);
        return { pendingCount, completedCount, rate };
    }, [equipment, abnormalRecords, currentLightSettings]);

    // Expose Admin Dashboard open function to window for NotificationBell
    useEffect(() => {
        (window as any).openAdminDashboard = () => setIsAdminDashboardOpen(true);
        return () => {
            delete (window as any).openAdminDashboard;
        };
    }, []);

    // Health Renewal State

    // Health Renewal State
    const [renewalTarget, setRenewalTarget] = useState<HealthIndicator | null>(null);
    const [viewingHistory, setViewingHistory] = useState<HealthIndicator | null>(null);
    const [historyData, setHistoryData] = useState<HealthHistoryRecord[]>([]);
    const [isHistoryLoading, setIsHistoryLoading] = useState(false);
    const [historyCounts, setHistoryCounts] = useState<Record<string, number>>({});






    const [isInspectionModeOpen, setIsInspectionModeOpen] = useState(false);
    const [isQuickScanOpen, setIsQuickScanOpen] = useState(false);
    const [isOneOffScanOpen, setIsOneOffScanOpen] = useState(false);
    const [oneOffInspectBarcode, setOneOffInspectBarcode] = useState<string | null>(null);
    const [oneOffToast, setOneOffToast] = useState<string | null>(null);
    const [isQuickSearchFocused, setIsQuickSearchFocused] = useState(false);
    const [isQuickTagDrawerOpen, setIsQuickTagDrawerOpen] = useState(false);
    const quickSearchContainerRef = useRef<HTMLDivElement>(null);
    const quickSearchInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!isQuickTagDrawerOpen && !isQuickSearchFocused) return;
        const handleOutside = (ev: MouseEvent) => {
            if (quickSearchContainerRef.current && !quickSearchContainerRef.current.contains(ev.target as Node)) {
                setIsQuickTagDrawerOpen(false);
                setIsQuickSearchFocused(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, [isQuickTagDrawerOpen, isQuickSearchFocused]);
    const [isAddEquipmentModeOpen, setIsAddEquipmentModeOpen] = useState(false);
    // const [showAbnormalRecheck, setShowAbnormalRecheck] = useState(false); // Moved to top
    const [isMapViewInspectionOpen, setIsMapViewInspectionOpen] = useState(false);
    // const [showArchived, setShowArchived] = useState(false); // Moved to top
    // const [abnormalCount, setAbnormalCount] = useState(0); // Removed: Handled by Hook above
    const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set()); // Track expanded rows

    // Enhanced Filter States (Phase 2)
    const [dateRange, setDateRange] = useState({
        start: '', // 預設空白，顯示所有日期
        end: ''
    });
    const [locationFilter, setLocationFilter] = useState('');
    const [keywordSearch, setKeywordSearch] = useState('');
    const [showFilters, setShowFilters] = useState(false); // Control filter panel visibility
    const [showExportMenu, setShowExportMenu] = useState(false);
    const [loadingReports, setLoadingReports] = useState<Set<string>>(new Set());

    const [healthIndicators, setHealthIndicators] = useState<HealthIndicator[]>([]);
    const [editingHealthIndicator, setEditingHealthIndicator] = useState<HealthIndicator | null>(null);
    const [openHealthCombo, setOpenHealthCombo] = useState<'building' | 'equip' | null>(null);
    const [expandedHealthIds, setExpandedHealthIds] = useState<Set<string>>(new Set());
    const healthModalContentRef = useRef<HTMLDivElement>(null);

    // 開啟新增或編輯效期表單時，自動將彈窗平滑捲回頂部方便操作
    useEffect(() => {
        if (editingHealthIndicator && healthModalContentRef.current) {
            healthModalContentRef.current.scrollTo({ top: 0, behavior: 'smooth' });
        }
    }, [editingHealthIndicator?.id, !!editingHealthIndicator]);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [isGuestShareModalOpen, setIsGuestShareModalOpen] = useState(false);
    const [isEquipmentLocatorOpen, setIsEquipmentLocatorOpen] = useState(false);
    const systemSettings = systemSettingsFromProps || { allowGuestView: false };

    // 每次打開效期追蹤彈窗時，預設保持所有項目閉合不展開
    useEffect(() => {
        if (isHealthModalOpen) {
            setExpandedHealthIds(new Set());
            setEditingHealthIndicator(null);
            setOpenHealthCombo(null);
        }
    }, [isHealthModalOpen]);

    const handleManualRefresh = async () => {
        setIsRefreshing(true);
        try {
            StorageService.clearCaches();
            // Invalidate all queries to force refetch
            await queryClient.invalidateQueries();
            // Also manually refresh some local states that aren't managed by React Query yet
            if (user?.uid) {
                await fetchHistoryCounts();
                const indicators = await StorageService.getHealthIndicators(user.uid, user.currentOrganizationId);
                setHealthIndicators(indicators);
            }
            // Add a small delay for the animation to be visible
            await new Promise(resolve => setTimeout(resolve, 800));
        } catch (error) {
            console.error('[Dashboard] Manual refresh failed:', error);
        } finally {
            setIsRefreshing(false);
        }
    };

    const handleSaveSystemSettings = async (newSettings: SystemSettings) => {
        if (!user.uid) return;
        const prevSettings = systemSettings;
        if (onSystemSettingsUpdate) onSystemSettingsUpdate(newSettings); // Optimistic Update

        try {
            await StorageService.saveSystemSettings({
                ...newSettings
            });
            // Optional: Success feedback could be a toast instead of an alert to avoid blocking
            console.log('[Dashboard] System settings saved successfully');
        } catch (e) {
            console.error('[Dashboard] Failed to save system settings:', e);
            if (onSystemSettingsUpdate) onSystemSettingsUpdate(prevSettings); // Rollback
            alert(t('saveFailed') || '儲存失敗');
        }
    };
    const [savingHealth, setSavingHealth] = useState(false);

    // Effect: Invalidate queries when Guest Organization changes (Real-time update)
    useEffect(() => {
        if (user.isGuest && systemSettings?.guestOrganizationId) {
            console.log('[Dashboard] Guest Organization changed, refreshing data...');
            queryClient.invalidateQueries({ queryKey: ['history'] });
            queryClient.invalidateQueries({ queryKey: ['equipment'] });
            queryClient.invalidateQueries({ queryKey: ['abnormal_records'] });
        }
    }, [systemSettings?.guestOrganizationId, user.isGuest, queryClient]);

    // Check for expired health indicators requiring renewal
    useEffect(() => {
        if (!healthIndicators.length) return;

        const checkExpired = () => {
            const now = Date.now();
            const twelveHours = 12 * 60 * 60 * 1000;

            // Find the first expired indicator that hasn't been dismissed recently
            const target = healthIndicators.find(indicator => {
                const remainingDays = Math.ceil((new Date(indicator.endDate).getTime() - now) / (1000 * 60 * 60 * 24));
                const isExpired = remainingDays <= 0;
                const isDismissedRecently = indicator.lastPromptDismissed && (now - indicator.lastPromptDismissed < twelveHours);

                return isExpired && !isDismissedRecently;
            });

            if (target && renewalTarget?.id !== target.id) {
                setRenewalTarget(target);
            }
        };

        checkExpired();
    }, [healthIndicators]);

    // Notification Helper Function
    const addNotification = async (type: 'profile' | 'health' | 'declaration' | 'abnormal' | 'lights', title: string, message: string) => {
        if (!user?.uid) return;

        try {
            await StorageService.addNotification({
                type,
                title,
                message,
                timestamp: Date.now(),
                read: false
            }, user.uid, user.currentOrganizationId);

            // Trigger a custom event to notify the NotificationBell to reload
            window.dispatchEvent(new CustomEvent('notification-added'));
        } catch (error) {
            console.error('Failed to add notification:', error);
        }
    };


    const handleApplyReplacementCycle = (customDate?: string) => {
        if (!editingHealthIndicator) return;
        const targetDateStr = customDate || editingHealthIndicator.replacementDate;
        if (!targetDateStr) return;

        const rep = new Date(targetDateStr);
        if (isNaN(rep.getTime())) return;

        // 計算既有起始與到期之時間差 (週期)，若無則預設 3 年
        let yearDiff = 3;
        let monthDiff = 0;
        let dayDiff = 0;

        if (editingHealthIndicator.startDate && editingHealthIndicator.endDate) {
            const s = new Date(editingHealthIndicator.startDate);
            const e = new Date(editingHealthIndicator.endDate);
            if (!isNaN(s.getTime()) && !isNaN(e.getTime()) && e > s) {
                yearDiff = e.getFullYear() - s.getFullYear();
                monthDiff = e.getMonth() - s.getMonth();
                dayDiff = e.getDate() - s.getDate();
            }
        }

        const newEnd = new Date(rep);
        newEnd.setFullYear(newEnd.getFullYear() + yearDiff);
        newEnd.setMonth(newEnd.getMonth() + monthDiff);
        newEnd.setDate(newEnd.getDate() + dayDiff);

        const formatYMD = (d: Date) => {
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        };

        setEditingHealthIndicator(prev => {
            if (!prev) return null;
            return {
                ...prev,
                replacementDate: targetDateStr,
                startDate: targetDateStr,
                endDate: formatYMD(newEnd)
            };
        });
    };

    const handleSaveHealthIndicator = async () => {
        if (!user?.uid || !editingHealthIndicator.startDate || !editingHealthIndicator.endDate) {
            alert(t('fillAllFields'));
            return;
        }

        try {
            setSavingHealth(true);
            const indicatorData = {
                ...editingHealthIndicator,
                userId: user.uid,
                updatedAt: Date.now()
            };

            if (editingHealthIndicator.id) {
                // Update
                // Check if replacement date is provided to record history
                if (editingHealthIndicator.replacementDate) {
                    const original = healthIndicators.find(i => i.id === editingHealthIndicator.id);
                    if (original) {
                        const historyRecord: Omit<HealthHistoryRecord, 'id' | 'updatedAt'> = {
                            indicatorId: editingHealthIndicator.id,
                            userId: user.uid,
                            previousStartDate: original.startDate || '',
                            previousEndDate: original.endDate,
                            newStartDate: editingHealthIndicator.startDate || '',
                            newEndDate: editingHealthIndicator.endDate,
                            replacementDate: editingHealthIndicator.replacementDate
                        };
                        await StorageService.addHealthHistory(historyRecord, user.uid, user.currentOrganizationId);
                        setHistoryCounts((prev) => ({
                            ...prev,
                            [editingHealthIndicator.id]: (prev[editingHealthIndicator.id] || 0) + 1
                        }));
                    }
                    // Clear replacement date after saving to avoid carrying it over
                    delete indicatorData.replacementDate;
                }

                await StorageService.updateHealthIndicator(editingHealthIndicator.id, indicatorData, user.uid, user.currentOrganizationId);
                setHealthIndicators(prev => prev.map(i => i.id === editingHealthIndicator.id ? { ...i, ...indicatorData } : i));
            } else {
                // Add
                const newId = await StorageService.addHealthIndicator(indicatorData, user.uid, user.currentOrganizationId);
                setHealthIndicators(prev => [{ ...indicatorData, id: newId } as HealthIndicator, ...prev]);
            }

            setEditingHealthIndicator(null);

            // Add notification
            await addNotification(
                'health',
                t('healthIndicatorUpdated'),
                `「${indicatorData.equipmentName || t('equipment')}」${t('healthIndicatorUpdatedDesc')}`
            );

            alert(t('saveSuccess'));
        } catch (error) {
            console.error('Failed to save health indicator:', error);
            alert(t('saveFailed'));
        } finally {
            setSavingHealth(false);
        }
    };

    const handleDeleteHealthIndicator = async (id: string) => {
        if (!user?.uid || !confirm('確定要刪除此指標嗎？')) return;

        try {
            await StorageService.deleteHealthIndicator(id, user.uid, user.currentOrganizationId);
            setHealthIndicators(prev => prev.filter(i => i.id !== id));
        } catch (error) {
            console.error('Failed to delete health indicator:', error);
            alert('刪除失敗');
        }
    };

    const handleRenewalSubmit = async (replacementDate: string, newEndDate: string) => {
        if (!user?.uid || !renewalTarget) return;

        try {
            const updatedIndicator: HealthIndicator = {
                ...renewalTarget,
                startDate: replacementDate, // New start date is replacement date
                replacementDate: replacementDate,
                endDate: newEndDate,
                updatedAt: Date.now()
            };

            const historyRecord: Omit<HealthHistoryRecord, 'id' | 'updatedAt'> = {
                indicatorId: renewalTarget.id,
                userId: user.uid,
                previousStartDate: renewalTarget.startDate,
                previousEndDate: renewalTarget.endDate,
                newStartDate: replacementDate,
                newEndDate: newEndDate,
                replacementDate: replacementDate
            };

            await StorageService.addHealthHistory(historyRecord, user.uid, user.currentOrganizationId);
            await StorageService.updateHealthIndicator(renewalTarget.id, updatedIndicator, user.uid, user.currentOrganizationId);
            setHealthIndicators(prev => prev.map(i => i.id === renewalTarget.id ? updatedIndicator : i));
            setHistoryCounts((prev) => ({
                ...prev,
                [renewalTarget.id]: (prev[renewalTarget.id] || 0) + 1
            }));
            setRenewalTarget(null);
            alert('設備狀態已更新');
        } catch (error) {
            console.error('Failed to renew indicator:', error);
            alert('更新失敗');
        }
    };

    const handleRenewalCancel = async () => {
        if (!user?.uid || !renewalTarget) return;

        // Set 12-hour dismissal
        try {
            const updatedIndicator: HealthIndicator = {
                ...renewalTarget,
                lastPromptDismissed: Date.now()
            };
            await StorageService.updateHealthIndicator(renewalTarget.id, updatedIndicator, user.uid, user.currentOrganizationId);
            setHealthIndicators(prev => prev.map(i => i.id === renewalTarget.id ? updatedIndicator : i));
            setRenewalTarget(null);
        } catch (error) {
            console.error('Failed to dismiss renewal:', error);
            setRenewalTarget(null); // Close anyway
        }
    };

    const handleViewHistory = async (indicator: HealthIndicator) => {
        if (!user?.uid) return;
        setViewingHistory(indicator);
        setHistoryData([]); // Reset first
        setIsHistoryLoading(true);
        try {
            const history = await StorageService.getHealthHistory(indicator.id, user.uid, user.currentOrganizationId);
            setHistoryData(history);
            if (history.length === 0) {
                // Optional: Helper log
                console.log(`No history found for indicator ${indicator.id}`);
            }
        } catch (error) {
            console.error('Failed to fetch history:', error);
            alert('讀取歷史記錄失敗');
        } finally {
            setIsHistoryLoading(false);
        }
    };

    // Column Visibility State (Lifted from HistoryTable)
    const [showColumns, setShowColumns] = useState(false);
    const [visibleColumns, setVisibleColumns] = useState(() => {
        try {
            const saved = localStorage.getItem('history_visibleColumns');
            return saved ? JSON.parse(saved) : {
                index: true,
                date: true,
                building: true,
                equipment: true,
                barcode: true,
                result: true,
                notes: true,
                inspector: true,
                actions: true
            };
        } catch {
            return {
                index: true,
                date: true,
                building: true,
                equipment: true,
                barcode: true,
                result: true,
                notes: true,
                inspector: true,
                actions: true
            };
        }
    });

    const [columnOrder, setColumnOrder] = useState<string[]>(() => {
        try {
            const saved = localStorage.getItem('history_columnOrder');
            return saved ? JSON.parse(saved) : [
                'index', 'date', 'building', 'equipment', 'barcode', 'result', 'notes', 'inspector', 'actions'
            ];
        } catch {
            return [
                'index', 'date', 'building', 'equipment', 'barcode', 'result', 'notes', 'inspector', 'actions'
            ];
        }
    });

    // Persist column settings
    useEffect(() => {
        localStorage.setItem('history_visibleColumns', JSON.stringify(visibleColumns));
    }, [visibleColumns]);

    useEffect(() => {
        localStorage.setItem('history_columnOrder', JSON.stringify(columnOrder));
    }, [columnOrder]);

    const toggleColumn = (key: keyof typeof visibleColumns) => {
        setVisibleColumns(prev => ({ ...prev, [key]: !prev[key] }));
    };

    const moveColumn = (index: number, direction: 'left' | 'right') => {
        const newOrder = [...columnOrder];
        const targetIndex = direction === 'left' ? index - 1 : index + 1;

        if (targetIndex >= 0 && targetIndex < newOrder.length) {
            [newOrder[index], newOrder[targetIndex]] = [newOrder[targetIndex], newOrder[index]];
            setColumnOrder(newOrder);
        }
    };

    const columnLabels: Record<keyof typeof visibleColumns, string> = {
        index: t('index'),
        date: t('checkDate'),
        building: t('buildingName'),
        equipment: t('equipmentName'),
        barcode: t('barcode'),
        result: t('result'),
        notes: t('notes'),
        inspector: t('inspector'),
        actions: t('checkItems')
    };






    const handleInspectionModeSelect = (mode: 'CHECKLIST' | 'MAP_VIEW' | 'RECHECK') => {
        console.log('[Dashboard] handleInspectionModeSelect called with mode:', mode);
        setIsInspectionModeOpen(false);
        switch (mode) {
            case 'CHECKLIST':
                onCreateNew();
                break;
            case 'MAP_VIEW':
                setIsMapViewInspectionOpen(true);
                break;
            case 'RECHECK':
                console.log('[Dashboard] Setting showAbnormalRecheck to true');
                setShowAbnormalRecheck(true);
                break;
        }
    };

    const handleAddEquipmentModeSelect = (mode: 'ADD_NAME' | 'ADD_INSTANCE') => {
        setIsAddEquipmentModeOpen(false);
        switch (mode) {
            case 'ADD_NAME':
                onManageHierarchy();
                break;
            case 'ADD_INSTANCE':
                onAddEquipment();
                break;
        }
    };




    const scrollToHistory = () => {
        setShowArchived(true); // Open history table directly
    };

    const handleDeleteReport = async (item: any) => {
        if (!user.uid) return;

        try {
            // Delete specific item from storage/database
            const targetId = item.equipmentId || item.id;
            await StorageService.deleteInspectionItem(item.reportId, item.date, user.uid, targetId);

            // Invalidate queries to refresh data (跨年度與單一年度快取一併更新)
            queryClient.invalidateQueries({ queryKey: ['history', user.uid, user.currentOrganizationId || 'PERSONAL'] });
            // Also invalidate equipment overview if needed, though history table is primary concern here
            queryClient.invalidateQueries({ queryKey: ['equipment', user.uid] }); // Optional: refresh equipment if status changed

        } catch (error) {
            console.error('Failed to delete item:', error);
            alert(t('deleteFailed') || '刪除失敗');
        }
    };

    useEffect(() => {
        console.log('[Dashboard] initial render');
    }, []);

    // Orphaned calls fix - Wrap in Effect
    useEffect(() => {
        if (user?.uid) {
            const scopeKey = `${user.uid}_${user.currentOrganizationId || 'PERSONAL'}`;
            try {
                const cachedDecl = localStorage.getItem(`cached_decl_${scopeKey}`);
                setDeclarationSettings(cachedDecl ? JSON.parse(cachedDecl) : null);
            } catch {
                setDeclarationSettings(null);
            }
            try {
                const cachedHealth = localStorage.getItem(`cached_health_${scopeKey}`);
                if (cachedHealth) setHealthIndicators(JSON.parse(cachedHealth));
            } catch { }

            fetchDeclarationSettings();
            fetchHistoryCounts();
            StorageService.getHealthIndicators(user.uid, user.currentOrganizationId).then((data) => {
                setHealthIndicators(data);
                try {
                    localStorage.setItem(`cached_health_${scopeKey}`, JSON.stringify(data));
                } catch { }
            });
        }
    }, [user?.uid, user?.currentOrganizationId]);

    useEffect(() => {
        if (isSettingsOpen && settingsTab === 'LIGHTS' && currentLightSettings) {
            setLightSettings(JSON.parse(JSON.stringify(currentLightSettings)));
        }
    }, [isSettingsOpen, settingsTab, currentLightSettings]);

    const handleSaveLightSettings = async () => {
        if (!lightSettings) return;
        setSavingLights(true);
        try {
            await updateLightSettingsMutation.mutateAsync(lightSettings);
            // Non-blocking notification write so saving finishes in a single round-trip
            addNotification('lights', t('lightsUpdated'), t('lightsUpdatedDesc')).catch(console.error);
            setIsSettingsOpen(false);
            setSettingsModalMode('full');
            alert(t('settingsSaved'));
        } catch (e) {
            console.error(e);
            alert(t('saveFailed'));
        } finally {
            setSavingLights(false);
        }
    };

    const fetchDeclarationSettings = async () => {
        if (user?.uid) {
            const settings = await StorageService.getDeclarationSettings(user.uid, user.currentOrganizationId);
            setDeclarationSettings(settings);
            try {
                localStorage.setItem(`cached_decl_${user.uid}_${user.currentOrganizationId || 'PERSONAL'}`, JSON.stringify(settings));
            } catch { }
        }
    };



    // Declaration Records & Config Draft State
    const [isAddingRecord, setIsAddingRecord] = useState(false);
    const [isDeclConfigExpanded, setIsDeclConfigExpanded] = useState(false);
    const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
    const [draftDeclCycle, setDraftDeclCycle] = useState<'6_MONTHS' | '1_YEAR'>('1_YEAR');
    const [draftDeclBaseDate, setDraftDeclBaseDate] = useState<string>('');
    const [isSavingDeclConfig, setIsSavingDeclConfig] = useState(false);
    const [declConfigSavedNotice, setDeclConfigSavedNotice] = useState(false);

    useEffect(() => {
        if (isSettingsOpen) {
            // 預設將「週期與基準日設定」收折（僅在尚未設定基準日時自動展開引導設定）
            setIsDeclConfigExpanded(!declarationSettings?.nextDate);
            setDraftDeclCycle(declarationSettings?.cycle || '1_YEAR');
            setDraftDeclBaseDate(declarationSettings?.nextDate || '');
            setDeclConfigSavedNotice(false);
            setIsAddingRecord(false);
            setEditingRecordId(null);
        }
    }, [isSettingsOpen]);

    useEffect(() => {
        if (!isDeclConfigExpanded) {
            setDraftDeclCycle(declarationSettings?.cycle || '1_YEAR');
            setDraftDeclBaseDate(declarationSettings?.nextDate || '');
        }
    }, [declarationSettings?.cycle, declarationSettings?.nextDate, isDeclConfigExpanded]);
    const [recordForm, setRecordForm] = useState<{
        periodLabel: string;
        targetDeadline: string;
        actualDate: string;
        inspectorAgency: string;
        docNumber: string;
        notes: string;
    }>({
        periodLabel: '',
        targetDeadline: '',
        actualDate: new Date().toISOString().slice(0, 10),
        inspectorAgency: '',
        docNumber: '',
        notes: ''
    });

    const handleOpenAddRecord = (defaultPeriod?: string, defaultDeadline?: string) => {
        const currentYear = new Date().getFullYear();
        const isHalfYear = declarationSettings?.cycle === '6_MONTHS';
        const defaultLabel = defaultPeriod || (isHalfYear ? `${currentYear}年 下半年` : `${currentYear}年度`);
        setRecordForm({
            periodLabel: defaultLabel,
            targetDeadline: defaultDeadline || declarationSettings?.nextDate || `${currentYear}-10-31`,
            actualDate: new Date().toISOString().slice(0, 10),
            inspectorAgency: '',
            docNumber: '',
            notes: ''
        });
        setEditingRecordId(null);
        setIsAddingRecord(true);
    };

    const handleEditRecord = (record: DeclarationRecord) => {
        setRecordForm({
            periodLabel: record.periodLabel,
            targetDeadline: record.targetDeadline,
            actualDate: record.actualDate,
            inspectorAgency: record.inspectorAgency || '',
            docNumber: record.docNumber || '',
            notes: record.notes || ''
        });
        setEditingRecordId(record.id);
        setIsAddingRecord(true);
    };

    const handleSaveRecord = (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        if (!recordForm.actualDate) {
            alert('請輸入申報日期！');
            return;
        }
        const currentRecords = declarationSettings?.records || [];
        let updatedRecords: DeclarationRecord[];
        if (editingRecordId) {
            updatedRecords = currentRecords.map(r => r.id === editingRecordId ? {
                ...r,
                periodLabel: recordForm.periodLabel || r.periodLabel,
                targetDeadline: recordForm.targetDeadline || r.targetDeadline,
                actualDate: recordForm.actualDate,
                inspectorAgency: recordForm.inspectorAgency,
                docNumber: recordForm.docNumber,
                notes: recordForm.notes,
                status: 'COMPLETED'
            } : r);
        } else {
            const newRecord: DeclarationRecord = {
                id: `dec_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
                periodLabel: recordForm.periodLabel || `${new Date(recordForm.actualDate).getFullYear()}年度`,
                targetDeadline: recordForm.targetDeadline || declarationSettings?.nextDate || recordForm.actualDate,
                actualDate: recordForm.actualDate,
                inspectorAgency: recordForm.inspectorAgency,
                docNumber: recordForm.docNumber,
                notes: recordForm.notes,
                status: 'COMPLETED',
                createdAt: Date.now()
            };
            updatedRecords = [newRecord, ...currentRecords];
        }
        updatedRecords.sort((a, b) => new Date(b.actualDate).getTime() - new Date(a.actualDate).getTime());

        const newSettings: DeclarationSettings = {
            ...declarationSettings || { nextDate: '', lastModified: Date.now(), emailNotificationsEnabled: false, emailRecipients: [] },
            records: updatedRecords,
            lastModified: Date.now()
        };
        handleSaveSettings(newSettings);
        setIsAddingRecord(false);
        setEditingRecordId(null);
    };

    const handleDeleteRecord = (recordId: string) => {
        if (!confirm('確定要刪除此筆申報紀錄嗎？')) return;
        const currentRecords = declarationSettings?.records || [];
        const updatedRecords = currentRecords.filter(r => r.id !== recordId);
        const newSettings: DeclarationSettings = {
            ...declarationSettings || { nextDate: '', lastModified: Date.now(), emailNotificationsEnabled: false, emailRecipients: [] },
            records: updatedRecords,
            lastModified: Date.now()
        };
        handleSaveSettings(newSettings);
    };

    const handleSaveSettings = async (settings: DeclarationSettings) => {
        if (user?.uid) {
            try {
                await StorageService.saveDeclarationSettings(settings, user.uid, user.currentOrganizationId);
                setDeclarationSettings(settings); // Update local state
                try {
                    localStorage.setItem(`cached_decl_${user.uid}_${user.currentOrganizationId || 'PERSONAL'}`, JSON.stringify(settings));
                } catch { }
            } catch (error) {
                console.error("Error saving settings:", error);
                alert("設定儲存失敗");
                throw error;
            }
        }
    };

    const handleSaveDeclCycleAndBaseDate = async () => {
        if (isSavingDeclConfig) return;
        setIsSavingDeclConfig(true);
        try {
            const newSettings: DeclarationSettings = {
                ...(declarationSettings || {
                    lastModified: Date.now(),
                    emailNotificationsEnabled: false,
                    emailRecipients: [],
                }),
                cycle: draftDeclCycle,
                nextDate: draftDeclBaseDate,
                lastModified: Date.now(),
            };
            await handleSaveSettings(newSettings);
            setIsDeclConfigExpanded(false);
            setDeclConfigSavedNotice(true);
            window.setTimeout(() => setDeclConfigSavedNotice(false), 3000);
        } catch {
            // error handled in handleSaveSettings
        } finally {
            setIsSavingDeclConfig(false);
        }
    };

    // Track pending users for Admin Notification Badge（Demo 測試帳號不接收正式站外部人員申請通知）
    useEffect(() => {
        const isSuperOwner = user.email?.toLowerCase() === 'b28803078@gmail.com';
        const isDemoSession =
            !isSuperOwner &&
            (/^demo\d*@/i.test(user.email || '') || isDemoSandboxOrg(user.currentOrganizationId));
        if (!isAdmin || isDemoSession) {
            setPendingUsersCount(0);
            return;
        }

        console.log('[Dashboard] Subscribing to whitelist for pending count');
        const unsubscribe = StorageService.onWhitelistChange((entries) => {
            const pending = entries.filter(e => e.status === 'pending');
            console.log(`[Dashboard] Pending users updated: ${pending.length}`);
            setPendingUsersCount(pending.length);
        });

        return () => unsubscribe();
    }, [isAdmin, user.email, user.currentOrganizationId]);




    // Calculate Declaration Deadline & Auto-Rollover
    const [declarationDeadline, setDeclarationDeadline] = useState<string>('');
    useEffect(() => {
        if (!declarationSettings?.nextDate || !declarationSettings?.cycle) {
            // Fallback: if no cycle, use nextDate as deadline (legacy behavior)
            if (declarationSettings?.nextDate) {
                setDeclarationDeadline(declarationSettings.nextDate);
            } else {
                setDeclarationDeadline(''); // Reset if no settings at all
            }
            return;
        }

        const baseDate = new Date(declarationSettings.nextDate);
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        let nextDeadline = new Date(baseDate);

        // Add cycle to base date
        if (declarationSettings.cycle === '6_MONTHS') {
            nextDeadline.setMonth(nextDeadline.getMonth() + 6);
        } else if (declarationSettings.cycle === '1_YEAR') {
            nextDeadline.setFullYear(nextDeadline.getFullYear() + 1);
        }

        // Auto-Rollover Logic: If deadline passed, move base date forward
        const originalBase = new Date(baseDate); // Clone to compare if changed
        let newBase = new Date(baseDate);

        if (nextDeadline <= today) {
            while (nextDeadline <= today) {
                // Move base forward by cycle
                if (declarationSettings.cycle === '6_MONTHS') {
                    newBase.setMonth(newBase.getMonth() + 6);
                } else if (declarationSettings.cycle === '1_YEAR') {
                    newBase.setFullYear(newBase.getFullYear() + 1);
                }

                // Recalculate deadline based on new base
                nextDeadline = new Date(newBase);
                if (declarationSettings.cycle === '6_MONTHS') {
                    nextDeadline.setMonth(nextDeadline.getMonth() + 6);
                } else if (declarationSettings.cycle === '1_YEAR') {
                    nextDeadline.setFullYear(nextDeadline.getFullYear() + 1);
                }
            }

            // Only update if base date actually changed (to prevent infinite loops)
            if (newBase.getTime() !== originalBase.getTime()) {
                const newSettings: DeclarationSettings = {
                    ...declarationSettings,
                    nextDate: newBase.toISOString().split('T')[0], // Format YYYY-MM-DD
                    lastModified: Date.now()
                };
                handleSaveSettings(newSettings);
            }
        } else {
            setDeclarationDeadline(nextDeadline.toISOString().split('T')[0]);
        }

    }, [declarationSettings, user?.uid, user?.currentOrganizationId]); // Added organizationId dependency

    const fetchHistoryCounts = async () => {
        if (user?.uid) {
            try {
                const history = await StorageService.getAllHealthHistory(user.uid, user.currentOrganizationId);
                // Group by indicatorId
                const counts: Record<string, number> = {};
                history.forEach(h => {
                    counts[h.indicatorId] = (counts[h.indicatorId] || 0) + 1;
                });
                setHistoryCounts(counts);
            } catch (e) {
                console.error("Failed to fetch history counts", e);
            }
        }
    };












    const calculateCountdown = () => {
        // Use the calculated deadline from state (which handles cycle logic)
        if (!declarationDeadline) return null;

        const now = new Date();
        now.setHours(0, 0, 0, 0);

        let target = new Date(declarationDeadline);
        if (isNaN(target.getTime())) return null;

        const diff = target.getTime() - now.getTime();
        const days = Math.ceil(diff / (1000 * 60 * 60 * 24));

        return days;
    };

    const countdownDays = calculateCountdown();

    // Declaration countdown notification
    useEffect(() => {
        if (countdownDays === null || !user?.uid) return;

        // Notify at 30, 7, and 1 days
        if (countdownDays === 30 || countdownDays === 7 || countdownDays === 1) {
            const notificationKey = `declaration_${countdownDays}_${declarationDeadline}`;
            const sent = localStorage.getItem(notificationKey);

            if (!sent) {
                addNotification(
                    'declaration',
                    '申報倒數提醒',
                    `距離下次申報還有 ${countdownDays} 天`
                );
                localStorage.setItem(notificationKey, 'true');
            }
        }
    }, [countdownDays, user?.uid, declarationDeadline]);


    // Loading state alias for backward compatibility logic (if any)
    const loading = isReportsLoading; // Use derived loading state

    const prevShowAbnormalRecheckRef = useRef(showAbnormalRecheck);
    useEffect(() => {
        // 僅在從「異常複檢」畫面返回時重新同步報表，避免在搜尋框每打一個字 (searchTerm) 都觸發全量重抓
        const wasOpen = prevShowAbnormalRecheckRef.current;
        prevShowAbnormalRecheckRef.current = showAbnormalRecheck;
        if (wasOpen && !showAbnormalRecheck) {
            refetchReports();
        }
    }, [showAbnormalRecheck, refetchReports]);



    // Real-time Notification for New Abnormal Records (Deduplicated by Record ID)
    useEffect(() => {
        if (!user?.uid || isAbnormalLoading || !isAbnormalFetched) return;

        const storageKey = `notified_abnormal_ids_${user.uid}_${user.currentOrganizationId || 'personal'}`;
        let notifiedIds: string[] = [];
        try {
            notifiedIds = JSON.parse(localStorage.getItem(storageKey) || '[]');
            if (!Array.isArray(notifiedIds)) notifiedIds = [];
        } catch {
            notifiedIds = [];
        }

        const pendingRecords = abnormalRecords.filter(r => r.status === 'pending' && !r.fixedDate);
        const pendingIds = pendingRecords.map(r => r.id);
        const newPendingIds = pendingIds.filter(id => !notifiedIds.includes(id));

        if (newPendingIds.length > 0) {
            addNotification(
                'abnormal',
                '新的異常複檢',
                `有 ${newPendingIds.length} 筆新的異常項目需要處理`
            );
        }

        // Keep only active pending IDs + newly notified IDs so resolved ones are cleaned up
        localStorage.setItem(storageKey, JSON.stringify(pendingIds));
    }, [abnormalRecords, isAbnormalLoading, isAbnormalFetched, user?.uid, user?.currentOrganizationId]);

    // Update avatar state if user changes (e.g. after update)
    useEffect(() => {
        if (user.photoURL) {
            setSelectedAvatar(user.photoURL);
        }
    }, [user.photoURL]);

    // Extract unique locations from reports
    const uniqueLocations = React.useMemo(() => {
        const locations = new Set<string>();
        reports.forEach(r => {
            if (r.buildingName) locations.add(r.buildingName);
        });
        return Array.from(locations).sort();
    }, [reports]);

    const filteredReports = React.useMemo(() => {
        const startTs = dateRange.start ? new Date(dateRange.start).getTime() : null;
        let endTs: number | null = null;
        if (dateRange.end) {
            const endDate = new Date(dateRange.end);
            endDate.setHours(23, 59, 59, 999);
            endTs = endDate.getTime();
        }

        return reports.filter(r => {
            if (selectedMonth !== '') {
                const reportDate = new Date(r.date);
                if (reportDate.getMonth() + 1 !== selectedMonth) return false;
            }
            if (startTs !== null && r.date < startTs) return false;
            if (endTs !== null && r.date > endTs) return false;
            return true;
        });
    }, [reports, selectedMonth, dateRange.start, dateRange.end]);

    // 取得單具設備實際完成點檢的精確時間戳（若該異常紀錄日後曾複檢修復，避免誤拿修復時間覆蓋原始點檢時間）
    const resolveItemInspectionTime = React.useCallback((item: any, reportDate: any): number => {
        const fallbackTs = typeof reportDate === 'number' ? reportDate : new Date(reportDate).getTime();
        if (typeof item?.inspectionDate === 'number' && item.inspectionDate > 0) return item.inspectionDate;
        if (typeof item?.timestamp === 'number' && item.timestamp > 0) return item.timestamp;
        if (
            typeof item?.lastUpdated === 'number' &&
            item.lastUpdated > 0 &&
            (!item.repairDate || item.lastUpdated !== item.repairDate)
        ) {
            return item.lastUpdated;
        }
        return fallbackTs;
    }, []);

    // 同一天、同一棟別、同一設備去重（保留最後更新時間最新的一筆），防止跨報表或舊重複子集合造成同日重複列
    const dedupeSameDayHistoryRows = React.useCallback((rows: any[]) => {
        if (rows.length <= 1) return rows;
        const byDayEquip = new globalThis.Map<string, any>();
        for (const row of rows) {
            const d = new Date(row.date);
            const dayKey = !isNaN(d.getTime())
                ? `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
                : String(row.date || '');
            const eqKey = String(row.equipmentId || row.barcode || row.id || '').trim();
            const compositeKey = `${dayKey}__${row.buildingName || ''}__${eqKey}`;
            const existing = byDayEquip.get(compositeKey);
            if (!existing) {
                byDayEquip.set(compositeKey, row);
            } else {
                const newTs = Number(row.lastUpdated || new Date(row.date).getTime() || 0);
                const oldTs = Number(existing.lastUpdated || new Date(existing.date).getTime() || 0);
                if (newTs >= oldTs) {
                    byDayEquip.set(compositeKey, row);
                }
            }
        }
        return Array.from(byDayEquip.values());
    }, []);

    const flattenedHistory = React.useMemo(() => {
        const flattened: any[] = [];
        const itemSearchTerm = (searchTerm || '').trim().toLowerCase();
        const itemLocationFilter = (locationFilter || '').trim().toLowerCase();
        const itemKeywordSearch = (keywordSearch || '').trim().toLowerCase();

        filteredReports.forEach(report => {
            if (!report.items || report.items.length === 0) return;
            const reportBuildingLower = report.buildingName?.toLowerCase() || '';
            const reportInspectorLower = report.inspectorName?.toLowerCase() || '';

            report.items.forEach(item => {
                const itemNameLower = item.name?.toLowerCase() || '';
                const itemBarcodeLower = item.barcode?.toLowerCase() || '';

                const matchesHeaderSearch = !itemSearchTerm ||
                    itemNameLower.includes(itemSearchTerm) ||
                    itemBarcodeLower.includes(itemSearchTerm);

                if (!matchesHeaderSearch) return;

                const matchesNameFilter = !itemLocationFilter ||
                    itemNameLower.includes(itemLocationFilter);

                if (!matchesNameFilter) return;

                const matchesKeyword = !itemKeywordSearch ||
                    itemNameLower.includes(itemKeywordSearch) ||
                    itemBarcodeLower.includes(itemKeywordSearch) ||
                    (item.notes?.toLowerCase() || '').includes(itemKeywordSearch) ||
                    reportBuildingLower.includes(itemKeywordSearch) ||
                    reportInspectorLower.includes(itemKeywordSearch) ||
                    (item.tags && item.tags.some(tag => tag.toLowerCase().includes(itemKeywordSearch)));

                if (!matchesKeyword) return;

                const matchesStatus = filterStatus === 'ALL' ||
                    ((item.status as any) === filterStatus) ||
                    (filterStatus === 'Pass' && ((item.status as string) === 'OK' || (item.status as string) === 'Normal' || item.status === InspectionStatus.Normal)) ||
                    (filterStatus === 'Fail' && ((item.status as string) === 'Abnormal' || item.status === InspectionStatus.Abnormal));

                if (matchesStatus) {
                    flattened.push({
                        ...item,
                        reportId: report.id,
                        date: resolveItemInspectionTime(item, report.date),
                        buildingName: report.buildingName,
                        inspectorName: report.inspectorName,
                        overallStatus: report.overallStatus
                    });
                }
            });
        });

        return dedupeSameDayHistoryRows(flattened);
    }, [filteredReports, searchTerm, locationFilter, keywordSearch, filterStatus, dedupeSameDayHistoryRows, resolveItemInspectionTime]);

    const handleExportFiltered = async () => {
        if (!flattenedHistory || flattenedHistory.length === 0) {
            alert('目前篩選條件下無任何紀錄可供匯出！');
            return;
        }
        const filterParts: string[] = [];
        filterParts.push(selectedYear ? `${selectedYear}年` : '近兩年');
        if (selectedMonth !== '') filterParts.push(`${selectedMonth}月`);
        if (locationFilter) filterParts.push(locationFilter);
        if (keywordSearch) filterParts.push(keywordSearch);
        if (dateRange.start || dateRange.end) {
            filterParts.push(`${dateRange.start || '起'}~${dateRange.end || '迄'}`);
        }
        const filterDesc = filterParts.length > 0 ? `_${filterParts.join('_')}` : '';
        const now = new Date();
        const dateStamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
        const fileName = `歷史紀錄_篩選結果${filterDesc}_共${flattenedHistory.length}筆_${dateStamp}`;
        const { exportToExcel } = await import('../utils/exportUtils');
        exportToExcel(flattenedHistory, fileName, visibleColumns, columnOrder);
        setShowExportMenu(false);
    };

    const handleExportAll = async () => {
        const hydratedReports = await StorageService.ensureReportsHydrated(selectedYear || undefined, reports);
        const allReportsFlattened: any[] = [];
        hydratedReports.forEach(report => {
            if (!report.items || report.items.length === 0) return;
            report.items.forEach(item => {
                allReportsFlattened.push({
                    ...item,
                    reportId: report.id,
                    date: resolveItemInspectionTime(item, report.date),
                    buildingName: report.buildingName,
                    inspectorName: report.inspectorName,
                    overallStatus: report.overallStatus
                });
            });
        });
        const dedupedAll = dedupeSameDayHistoryRows(allReportsFlattened);
        if (dedupedAll.length === 0) {
            alert('目前年度無任何紀錄可供匯出！');
            return;
        }
        const now = new Date();
        const dateStamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
        const fileName = `歷史紀錄_${selectedYear ? `${selectedYear}年度` : '近兩年'}全資料_共${dedupedAll.length}筆_${dateStamp}`;
        const { exportToExcel } = await import('../utils/exportUtils');
        exportToExcel(dedupedAll, fileName, visibleColumns, columnOrder);
        setShowExportMenu(false);
    };

    const handleExportMonthly = async () => {
        const hydratedReports = await StorageService.ensureReportsHydrated(selectedYear || undefined, reports);
        const allReportsFlattened: any[] = [];
        hydratedReports.forEach(report => {
            if (!report.items || report.items.length === 0) return;
            report.items.forEach(item => {
                allReportsFlattened.push({
                    ...item,
                    reportId: report.id,
                    date: resolveItemInspectionTime(item, report.date),
                    buildingName: report.buildingName,
                    inspectorName: report.inspectorName,
                    overallStatus: report.overallStatus
                });
            });
        });
        const { generateMonthlyReport } = await import('../utils/exportUtils');
        generateMonthlyReport(dedupeSameDayHistoryRows(allReportsFlattened));
        setShowExportMenu(false);
    };

    const getStatusColor = (status: string) => {
        switch (status) {
            case 'Pass': return 'text-green-600 bg-green-100 border-green-200';
            case 'Fail': return 'text-red-600 bg-red-100 border-red-200';
            default: return 'text-yellow-600 bg-yellow-100 border-yellow-200';
        }
    };

    const getStatusIcon = (status: string) => {
        switch (status) {
            case 'Pass': return <CheckCircle className="w-5 h-5 text-green-600" />;
            case 'Fail': return (
                <div className="w-5 h-5 rounded-full bg-orange-500 flex items-center justify-center shadow-lg shadow-orange-300" />
            );
            default: return <FileText className="w-5 h-5 text-yellow-600" />;
        }
    };



    const handleClearCache = () => {
        if (window.confirm(t('clearCache') + '?')) {
            localStorage.clear();
            window.location.reload();
        }
    };

    const getTimeGreeting = (now = new Date()) => {
        const hour = now.getHours();
        if (hour < 12) return t('morning');
        if (hour < 18) return t('afternoon');
        return t('evening');
    };

    const formatDateOnly = (date: Date) => {
        const yyyy = date.getFullYear();
        const mm = String(date.getMonth() + 1).padStart(2, '0');
        const dd = String(date.getDate()).padStart(2, '0');
        return `${yyyy}/${mm}/${dd}`;
    };

    // 僅在「日期跨日」或「早／午／晚問候時段切換」時才觸發重繪，消除原本每秒 setCurrentDateTime(new Date()) 造成的每小時 3,600 次整頁無效重繪
    const [dateGreetingSnap, setDateGreetingSnap] = useState(() => {
        const now = new Date();
        const slot = now.getHours() < 12 ? 'M' : now.getHours() < 18 ? 'A' : 'E';
        return { dateStr: formatDateOnly(now), slot };
    });

    useEffect(() => {
        const timer = setInterval(() => {
            const now = new Date();
            const dateStr = formatDateOnly(now);
            const slot = now.getHours() < 12 ? 'M' : now.getHours() < 18 ? 'A' : 'E';
            setDateGreetingSnap((prev) =>
                prev.dateStr === dateStr && prev.slot === slot ? prev : { dateStr, slot }
            );
        }, 60_000);
        return () => clearInterval(timer);
    }, []);

    // --- Setting Handlers ---
    const handleUpdateProfile = async () => {
        if (user.isGuest) return;
        setIsUpdating(true);
        try {
            if (auth?.currentUser) {
                const isLocal = selectedAvatar.startsWith('data:');

                // Only update photoURL in firebase if it's NOT a huge data url
                const shouldUpdateFirebasePhoto = !isLocal || selectedAvatar.length < 2000;

                // Fix: Use standard modular updateProfile function
                await updateProfile(auth.currentUser, {
                    displayName: displayName,
                    ...(shouldUpdateFirebasePhoto ? { photoURL: selectedAvatar } : {})
                });

                // If we successfully saved a real URL, clear the local fallback
                if (!isLocal) {
                    localStorage.removeItem(`avatar_${auth.currentUser.uid}`);
                } else {
                    // Ensure it is saved locally if we are using local fallback
                    localStorage.setItem(`avatar_${auth.currentUser.uid}`, selectedAvatar);
                }

                onUserUpdate();
                alert(t('profileUpdated'));
            }
        } catch (error) {
            console.error(error);
            alert('Update failed');
        } finally {
            setIsUpdating(false);
        }
    };

    const handleUpdatePassword = async () => {
        if (user.isGuest) return;
        if (newPassword !== confirmPassword) {
            alert(t('passwordMismatch'));
            return;
        }
        if (newPassword.length < 6) {
            alert('Password too short');
            return;
        }
        setIsUpdating(true);
        try {
            if (auth?.currentUser) {
                // Fix: Use standard modular updatePassword function
                await updatePassword(auth.currentUser, newPassword);
                alert(t('passwordUpdated'));
                setNewPassword('');
                setConfirmPassword('');
            }
        } catch (error: any) {
            console.error(error);
            alert('Error: ' + error.message);
        } finally {
            setIsUpdating(false);
        }
    };



    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        if (file.size > 1 * 1024 * 1024) {
            alert("\u4F60\u8D85\u904E\u4E86\uFF01\u4E0A\u50B3\u6A94\u6848\u4E0D\u5F97\u8D85\u904E 1MB");
            return;
        }

        setIsUpdating(true);

        // Helper to read file as Data URL
        const readFile = (f: File): Promise<string> => new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(f);
        });

        const oldAvatar = selectedAvatar;

        try {
            if (!auth?.currentUser || !storage) throw new Error("Storage not available");

            // Race condition: Upload vs Timeout (10s)
            const storageRef = ref(storage, `avatars/${auth.currentUser.uid}/${Date.now()}_${file.name}`);

            const uploadPromise = uploadBytes(storageRef, file);
            const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout")), 10000));

            await Promise.race([uploadPromise, timeoutPromise]);

            const downloadURL = await getDownloadURL(storageRef);
            setSelectedAvatar(downloadURL);

            if (auth?.currentUser) {
                await updateProfile(auth.currentUser, { photoURL: downloadURL });
            }

            // Cleanup old avatar from storage if it was a real URL
            if (oldAvatar && oldAvatar.includes('firebasestorage')) {
                try {
                    const oldRef = ref(storage, oldAvatar);
                    await deleteObject(oldRef);
                } catch (err) {
                    console.warn("Failed to delete old avatar", err);
                }
            }

            alert("\u4E0A\u50B3\u6210\u529F\uFF01");

        } catch (error: any) {
            console.warn("Upload failed or timed out, falling back to local", error);

            if (error.message && error.message.includes('1MB')) {
                alert("\u4F60\u8D85\u904E\u4E86\uFF01\u4E0A\u50B3\u5931\u6557\uFF1A" + error.message);
            } else {
                alert("\u4E0A\u50B3\u81F3\u96F2\u7AEF\u5931\u6557\uFF08\u53EF\u80FD\u662F\u6B0A\u9650\u6216\u7DB2\u8DEF\u554F\u984C\uFF09\uFF0C\u5DF2\u5207\u63DB\u70BA\u672C\u6A5F\u9810\u89BD\u6A21\u5F0F\u3002");
            }

            try {
                // Fallback: Read local file and display it
                const dataUrl = await readFile(file);
                setSelectedAvatar(dataUrl);

                if (auth?.currentUser) {
                    localStorage.setItem(`avatar_${auth.currentUser.uid}`, dataUrl);
                }

            } catch (readError) {
                alert("\u5716\u7247\u8B80\u53D6\u5931\u6557");
            }
        } finally {
            setIsUpdating(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };
    const handleDeleteAvatar = async () => {
        if (!selectedAvatar || selectedAvatar.includes('dicebear.com')) return;

        if (!confirm('確定要刪除大頭照嗎？')) return;

        setIsUpdating(true);
        try {
            // 1. Delete from Storage if it's a real URL
            if (selectedAvatar.includes('firebasestorage')) {
                const avatarRef = ref(storage, selectedAvatar);
                await deleteObject(avatarRef);
            }

            // 2. Clear from Firebase Profile
            if (auth?.currentUser) {
                await updateProfile(auth.currentUser, { photoURL: '' });
                localStorage.removeItem(`avatar_${auth.currentUser.uid}`);
            }

            setSelectedAvatar(CARTOON_AVATARS[0]);
            onUserUpdate();
            alert('大頭照已刪除');
        } catch (error) {
            console.error("Delete avatar failed", error);
            alert('刪除失敗');
        } finally {
            setIsUpdating(false);
        }
    };

    const handleRestoreGooglePhoto = () => {
        if (!auth?.currentUser) return;

        // Find Google provider data
        const googleProvider = auth.currentUser.providerData.find(p => p.providerId === 'google.com' || p.photoURL);

        if (googleProvider?.photoURL) {
            setSelectedAvatar(googleProvider.photoURL);
            alert(t('originalPhotoRestored'));
        } else {
            alert(t('originalPhotoNotFound'));
        }
    };

    // Render Abnormal Recheck Logic (early return - after all hooks)
    if (showAbnormalRecheck) {
        return (
            <Suspense fallback={<div className="h-screen flex items-center justify-center bg-slate-50"><div className="animate-spin rounded-full h-10 w-10 border-b-2 border-orange-500"></div></div>}>
                <AbnormalRecheckList
                    user={user}
                    onBack={() => setShowAbnormalRecheck(false)}
                    lightSettings={currentLightSettings}
                    onRecordsUpdated={undefined}
                    systemSettings={systemSettings}
                />
            </Suspense>
        );
    }



    return (
        <div className={`flex flex-col h-full w-full max-w-full overflow-x-hidden ${styles.bg} ${styles.text} transition-colors duration-300`}>
            {/* Modern Gradient Header */}
            <div className="bg-gradient-to-r from-slate-700 via-slate-800 to-slate-900 text-white py-3 sm:py-4 px-3 sm:px-4 shadow-xl flex-shrink-0">
                <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 sm:gap-3 group sm:px-2 min-w-0 shrink-0">
                        <div className="relative flex items-center justify-center shrink-0">
                            {/* American Badge Styled Container */}
                            <div className="relative p-0.5 bg-gradient-to-b from-amber-200 via-amber-500 to-amber-700 rounded-lg border border-amber-300 transform group-hover:scale-105 transition-all duration-300">
                                <span className="sr-only">Badge Logo</span>
                                <svg viewBox="0 0 24 24" className="w-7 h-7 sm:w-8 sm:h-8 fill-none stroke-slate-900 stroke-[1]" strokeLinecap="round" strokeLinejoin="round">
                                    {/* 7-Point Star (Classic Badge Component) */}
                                    <path d="M12 2l2.5 5.5 6 .5-4.5 4.5 1.5 6-5.5-3-5.5 3 1.5-6-4.5-4.5 6-.5z" className="fill-amber-400/90" />
                                    {/* Central Shield Seal */}
                                    <circle cx="12" cy="12" r="3.5" className="fill-slate-800" />
                                    {/* Protection Icon on Seal */}
                                    <path d="M12 10.5v3M10.5 12h3" className="stroke-amber-400 stroke-[1.5]" />
                                    {/* Outer Decorative Elements */}
                                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" className="stroke-slate-900/10 stroke-[0.2]" />
                                </svg>
                            </div>
                        </div>
                        <div className="flex flex-col">
                            <span className="font-bold text-xl sm:text-2xl tracking-tight bg-gradient-to-r from-amber-100 via-white to-amber-300 bg-clip-text text-transparent drop-shadow-[0_2px_4px_rgba(0,0,0,0.5)] uppercase italic leading-none pr-1" style={{ fontFamily: "'Outfit', sans-serif" }}>
                                {t('appName')}
                            </span>
                            <span
                                className="text-[10px] sm:text-[11px] font-bold bg-gradient-to-r from-amber-200 via-amber-400 to-amber-200 bg-clip-text text-transparent tracking-[0.22em] sm:tracking-[0.26em] -mt-0.5 leading-none ml-0.5 drop-shadow-sm whitespace-nowrap"
                                style={{ fontFamily: "'Noto Serif TC', 'Noto Sans TC', serif" }}
                            >
                                消防安全檢查系統
                            </span>
                        </div>
                        {/* Guest Timer Display */}
                        {user?.isGuest && guestExpiry && (
                            <div className={`hidden sm:flex ml-4 px-3 py-1 rounded-full text-xs font-mono font-bold items-center gap-2 border animate-in fade-in ${isExpiring ? 'bg-red-500/20 text-red-200 border-red-500/30 animate-pulse' : 'bg-white/10 text-slate-200 border-white/10'}`}>
                                <Clock className="w-3.5 h-3.5" />
                                {t('guestTimer')}: {timeLeft}
                            </div>
                        )}
                    </div>
                    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                        <button
                            onClick={handleManualRefresh}
                            className={`p-2 hover:bg-white/20 rounded-xl transition-all backdrop-blur-sm ${isRefreshing ? 'opacity-50' : ''}`}
                            disabled={isRefreshing}
                            title={t('refresh') || '重新整理'}
                        >
                            <RefreshCw className={`w-5 h-5 ${isRefreshing ? 'animate-spin' : ''}`} />
                        </button>
                        {!user.isGuest && (
                            <>

                                <button
                                    onClick={() => setShowOrgManager(true)}
                                    className="hidden sm:flex px-3 py-1.5 bg-white/10 hover:bg-white/20 rounded-lg items-center gap-2 transition-all mr-1"
                                    title={t('switchOrganization')}
                                >
                                    <span className="text-sm font-medium inline-block max-w-[140px] sm:max-w-[240px] truncate">
                                        {user.currentOrganizationId ? currentOrgName : t('personalOrganization')}
                                    </span>
                                    <Building className="w-4 h-4" />
                                </button>
                                <button
                                    onClick={() => setIsGuestShareModalOpen(true)}
                                    className="p-2 sm:p-2.5 hover:bg-white/20 rounded-xl transition-all backdrop-blur-sm"
                                    title="消防稽查／訪客通行碼 (QR Code)"
                                >
                                    <QrCode className="w-5 h-5" />
                                </button>
                                {/* Management Button Removed */}
                                {(isAdmin || systemSettings?.allowInspectorProfile !== false) && (
                                    <button onClick={() => { setSettingsModalMode('full'); setSettingsTab('PROFILE'); setIsSettingsOpen(true); }} className="p-2 sm:p-2.5 hover:bg-white/20 rounded-xl transition-all backdrop-blur-sm" title={t('settings')}>
                                        <Settings className="w-5 h-5" />
                                    </button>
                                )}
                                <NotificationBell
                                    userId={user.uid}
                                    organizationId={user.currentOrganizationId}
                                    className="p-2 sm:p-2.5 hover:bg-white/20 rounded-xl transition-all backdrop-blur-sm"
                                    iconClassName="text-white w-5 h-5"
                                    systemSettings={systemSettings}
                                    isAdmin={isAdmin}
                                    pendingUsersCount={pendingUsersCount}
                                    onNotificationNavigate={(type) => {
                                        if (type === 'abnormal') {
                                            setShowAbnormalRecheck(true);
                                        } else if (type === 'health') {
                                            setIsHealthModalOpen(true);
                                        } else if (type === 'declaration') {
                                            setSettingsModalMode('declaration');
                                            setSettingsTab('DECLARATION');
                                            setIsSettingsOpen(true);
                                        } else if (type === 'lights') {
                                            setSettingsModalMode('lights');
                                            setSettingsTab('LIGHTS');
                                            setIsSettingsOpen(true);
                                        } else if (type === 'profile') {
                                            setIsAdminDashboardOpen(true);
                                        }
                                    }}
                                />
                            </>
                        )}
                        <button
                            onClick={onLogout}
                            className={`${!user.isGuest ? 'hidden sm:inline-flex' : 'inline-flex'} p-2 sm:p-2.5 hover:bg-white/20 rounded-xl transition-all backdrop-blur-sm`}
                            title="登出"
                        >
                            <LogOut className="w-5 h-5" />
                        </button>
                    </div>
                </div>
            </div>

            {/* Main Content Area */}
            <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-x-none pb-24 custom-scrollbar transition-colors duration-300" style={styles.patternStyle}>
                <div className="max-w-7xl mx-auto w-full p-4 sm:p-6 space-y-4 sm:space-y-6">

                    {/* User Info & Quick Search Row */}
                    <div className="flex items-center justify-between gap-2.5 sm:gap-4 mb-3 min-w-0">
                        <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
                            <div>
                                <p className={`text-sm font-bold transition-colors ${styles.isDark ? 'text-white drop-shadow-sm' : 'text-slate-800'}`}>{getTimeGreeting()}，{user.displayName || t('guest')}</p>
                                <p className={`text-xs mt-0.5 transition-colors ${styles.isDark ? 'text-slate-300' : 'text-slate-500'}`}>{dateGreetingSnap.dateStr}</p>
                            </div>
                            <div
                                className={`relative w-12 h-12 rounded-full p-[3px] shadow-md transition-all ${!user.isGuest ? 'hover:scale-105 cursor-pointer' : ''}`}
                                style={{
                                    background: user.isGuest ? `conic-gradient(
                                        ${systemSettings?.allowGuestView ? '#10b981' : '#e5e7eb'} 0deg 90deg,
                                        ${systemSettings?.allowGuestRecheck ? '#3b82f6' : '#e5e7eb'} 90deg 180deg,
                                        ${systemSettings?.allowGuestEquipmentOverview ? '#f59e0b' : '#e5e7eb'} 180deg 270deg,
                                        ${systemSettings?.allowGuestHistory ? '#8b5cf6' : '#e5e7eb'} 270deg 360deg
                                    )` : `linear-gradient(135deg, ${THEME_COLORS.primary}, ${THEME_COLORS.secondary})`,
                                    padding: '3px'
                                }}
                                title={user.isGuest ? `訪客權限狀態:\n1. 檢視: ${systemSettings?.allowGuestView ? '開啟' : '關閉'}\n2. 複檢: ${systemSettings?.allowGuestRecheck ? '開啟' : '關閉'}\n3. 概覽: ${systemSettings?.allowGuestEquipmentOverview ? '開啟' : '關閉'}\n4. 歷史: ${systemSettings?.allowGuestHistory ? '開啟' : '關閉'}` : t('sectionCardOrder')}
                                onClick={() => {
                                    if (!user.isGuest && (isAdmin || systemSettings?.allowInspectorCustomizeCardOrder)) {
                                        setIsCardOrderModalOpen(true);
                                    }
                                }}
                            >
                                <div className="w-full h-full rounded-full bg-white p-[2px] overflow-hidden">
                                    <img
                                        src={user.photoURL || CARTOON_AVATARS[0]}
                                        alt=""
                                        referrerPolicy="no-referrer"
                                        onError={(e) => {
                                            const img = e.currentTarget;
                                            const fallback = buildLocalFallbackAvatar(user.displayName || user.email);
                                            if (img.src !== fallback) {
                                                img.src = fallback;
                                            }
                                        }}
                                        className="w-full h-full object-cover rounded-full"
                                    />
                                </div>
                                <SyncStatusBadge className="sm:hidden" />
                            </div>
                        </div>

                        {/* Compact Quick Search with Scanner Viewfinder & Sweep */}
                        {((!user.isGuest && (isAdmin || systemSettings?.allowInspectorQuickSearch !== false)) || (user.isGuest && systemSettings?.allowGuestQuickSearch !== false)) && (
                            <div ref={quickSearchContainerRef} className="relative flex-1 min-w-0 max-w-md group">
                                <style>{`
                                    @keyframes scannerSweepX {
                                        0% { transform: translateX(-120%) skewX(-18deg); opacity: 0; }
                                        15% { opacity: 1; }
                                        55% { opacity: 1; }
                                        70% { transform: translateX(340%) skewX(-18deg); opacity: 0; }
                                        100% { transform: translateX(340%) skewX(-18deg); opacity: 0; }
                                    }
                                    @keyframes scannerLaserY {
                                        0%, 100% { transform: translateY(-6px); opacity: 0.45; }
                                        50% { transform: translateY(6px); opacity: 1; }
                                    }
                                `}</style>

                                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none z-10">
                                    <Search className="h-4 w-4 text-slate-400 group-focus-within:text-cyan-600 transition-colors" />
                                </div>
                                <input
                                    ref={quickSearchInputRef}
                                    type="text"
                                    className="block w-full pl-9 pr-28 py-2 border border-slate-200/90 bg-white/95 rounded-lg text-slate-700 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-400/50 focus:border-cyan-400 text-base sm:text-sm font-medium transition-all shadow-sm uppercase"
                                    placeholder={t('quickSearchPlaceholder')}
                                    style={{ fontSize: '16px', textTransform: 'uppercase' }}
                                    value={searchTerm}
                                    onFocus={() => setIsQuickSearchFocused(true)}
                                    onBlur={() => setTimeout(() => setIsQuickSearchFocused(false), 180)}
                                    onChange={(e) => {
                                        const val = e.target.value.toUpperCase();
                                        setSearchTerm(val);
                                        setIsQuickSearchFocused(true);
                                        if (val.trim() === '#') {
                                            setIsQuickTagDrawerOpen(true);
                                        } else if (val.trim().length > 1) {
                                            setIsQuickTagDrawerOpen(false);
                                        }
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && searchTerm.trim()) {
                                            handleQuickSearchSubmit(searchTerm);
                                        }
                                    }}
                                />

                                {/* 微掃光橫掃光束 */}
                                <div className="pointer-events-none absolute inset-0 rounded-lg overflow-hidden z-10">
                                    <div
                                        className="h-full w-1/3 bg-gradient-to-r from-transparent via-cyan-400/20 to-transparent"
                                        style={{ animation: 'scannerSweepX 4.2s ease-in-out infinite' }}
                                    />
                                </div>

                                <div className="absolute inset-y-0 right-0 pr-1.5 flex items-center gap-1 z-20">
                                    {searchTerm.trim() ? (
                                        <>
                                            <button
                                                type="button"
                                                onMouseDown={(e) => e.preventDefault()}
                                                onClick={() => {
                                                    setSearchTerm('');
                                                    setIsQuickTagDrawerOpen(false);
                                                }}
                                                title="清除"
                                                className="p-1 text-slate-400 hover:text-slate-600 rounded transition-colors"
                                            >
                                                <X className="h-3.5 w-3.5" />
                                            </button>
                                            <button
                                                type="button"
                                                onMouseDown={(e) => e.preventDefault()}
                                                onClick={() => handleQuickSearchSubmit(searchTerm)}
                                                title="查詢設備或標籤"
                                                className="px-2 py-1 bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-bold rounded-md transition-colors shadow-sm"
                                            >
                                                查詢
                                            </button>
                                        </>
                                    ) : (
                                        dashboardTags.length > 0 && (
                                            <button
                                                type="button"
                                                onMouseDown={(e) => e.preventDefault()}
                                                onClick={() => setIsQuickTagDrawerOpen((prev) => !prev)}
                                                title={`依自定義標籤快速查詢 (${dashboardTags.length})`}
                                                className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                                                    isQuickTagDrawerOpen
                                                        ? 'bg-teal-600 text-white border-teal-700 shadow-xs'
                                                        : 'bg-teal-50 hover:bg-teal-100 text-teal-700 border-teal-200'
                                                }`}
                                            >
                                                <Tag className="h-3.5 w-3.5" />
                                            </button>
                                        )
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => setIsQuickScanOpen(true)}
                                        title="開啟相機掃描條碼"
                                        className="flex items-center"
                                    >
                                        <div className="relative p-1.5 bg-slate-800 hover:bg-cyan-600 text-cyan-300 hover:text-white rounded-md transition-colors overflow-hidden shadow-sm">
                                            <ScanLine className="h-4 w-4 relative z-10" />
                                            <span
                                                className="pointer-events-none absolute inset-x-1 top-1/2 h-[1.5px] bg-cyan-300 shadow-[0_0_6px_rgba(34,211,238,0.95)]"
                                                style={{ animation: 'scannerLaserY 1.8s ease-in-out infinite' }}
                                            />
                                        </div>
                                    </button>
                                </div>

                                {/* 標籤抽屜：點擊搜尋框右側 🏷️ 或輸入 # 時展開本場域所有自定義標籤 */}
                                {isQuickTagDrawerOpen && dashboardTags.length > 0 && (
                                    <div className="absolute left-0 right-0 top-full mt-1.5 bg-white text-slate-800 border border-slate-200 rounded-xl shadow-xl overflow-hidden z-50">
                                        <div className="px-3 py-2 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                                            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-700">
                                                <Tag className="w-3.5 h-3.5 text-teal-600" />
                                                點選本場域標籤快速查詢 ({dashboardTags.length})
                                            </span>
                                            <button
                                                type="button"
                                                onMouseDown={(e) => e.preventDefault()}
                                                onClick={() => setIsQuickTagDrawerOpen(false)}
                                                className="p-0.5 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
                                            >
                                                <X className="w-3.5 h-3.5" />
                                            </button>
                                        </div>
                                        <div className="p-2.5 max-h-48 overflow-y-auto flex items-center gap-1.5 flex-wrap">
                                            {dashboardTags.map(({ name, count }) => (
                                                <button
                                                    key={name}
                                                    type="button"
                                                    onMouseDown={(e) => e.preventDefault()}
                                                    onClick={() => {
                                                        setSearchTerm(`#${name.toUpperCase()}`);
                                                        setIsQuickTagDrawerOpen(false);
                                                        setIsQuickSearchFocused(true);
                                                        quickSearchInputRef.current?.focus();
                                                    }}
                                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-teal-50 hover:bg-teal-600 text-teal-800 hover:text-white border border-teal-200 hover:border-teal-700 transition-colors cursor-pointer"
                                                >
                                                    <span>#{name}</span>
                                                    <span className="text-[10px] opacity-80">({count})</span>
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {/* 即時快查下拉選單 */}
                                {!isQuickTagDrawerOpen && isQuickSearchFocused && searchTerm.trim() && searchTerm.trim() !== '#' && (
                                    <div className="absolute left-0 right-0 top-full mt-1.5 bg-white text-slate-800 border border-slate-200 rounded-xl shadow-xl overflow-hidden z-50">
                                        {quickSearchSuggestions.length > 0 ? (
                                            <>
                                                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                                                    {quickSearchSuggestions.map((eq) => (
                                                        <button
                                                            key={eq.id}
                                                            type="button"
                                                            onMouseDown={(e) => e.preventDefault()}
                                                            onClick={() => {
                                                                setIsQuickSearchFocused(false);
                                                                setPassportEquipment(eq);
                                                            }}
                                                            className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-cyan-50 transition-colors"
                                                        >
                                                            <div className="min-w-0 flex items-center gap-2.5">
                                                                <span className="px-2 py-0.5 rounded bg-slate-800 text-cyan-300 font-mono text-xs font-bold shrink-0">
                                                                    {eq.barcode || 'NO-ID'}
                                                                </span>
                                                                <div className="min-w-0">
                                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                                        <span className="text-sm font-bold text-slate-800 truncate">{eq.name}</span>
                                                                        {eq.tags && eq.tags.map((tg) => {
                                                                            const clean = (tg || '').replace(/^#+/, '').trim();
                                                                            return clean ? (
                                                                                <span key={tg} className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200 text-[10px] font-extrabold leading-none">
                                                                                    #{clean}
                                                                                </span>
                                                                            ) : null;
                                                                        })}
                                                                    </div>
                                                                    <div className="text-xs text-slate-400 truncate">
                                                                        {[eq.siteName, eq.buildingName].filter(Boolean).join(' / ')}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                            <span className="text-xs font-semibold text-cyan-600 shrink-0">開啟快查卡 →</span>
                                                        </button>
                                                    ))}
                                                </div>
                                                {quickSearchAllMatchesCount > 1 && !user.isGuest && (
                                                    <button
                                                        type="button"
                                                        onMouseDown={(e) => e.preventDefault()}
                                                        onClick={() => {
                                                            setIsQuickSearchFocused(false);
                                                            onMyEquipment(searchTerm.trim().replace(/^#+/, ''));
                                                        }}
                                                        className="w-full px-3 py-2 bg-slate-50 hover:bg-teal-50 border-t border-slate-200 text-xs font-extrabold text-teal-700 flex items-center justify-center gap-1 transition-colors cursor-pointer"
                                                    >
                                                        <span>在「我的設備」列出全部 {quickSearchAllMatchesCount} 筆符合結果 →</span>
                                                    </button>
                                                )}
                                            </>
                                        ) : (
                                            <div className="px-3 py-2.5 text-xs text-slate-500 text-center space-y-1.5">
                                                <div>此場域找不到符合「{searchTerm.trim()}」的設備或標籤</div>
                                                {dashboardTags.length > 0 && (
                                                    <button
                                                        type="button"
                                                        onMouseDown={(e) => e.preventDefault()}
                                                        onClick={() => {
                                                            setSearchTerm('');
                                                            setIsQuickTagDrawerOpen(true);
                                                        }}
                                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 font-bold cursor-pointer"
                                                    >
                                                        <Tag className="w-3 h-3" />
                                                        查看本場域現有 {dashboardTags.length} 個標籤
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>



                    {/* 評審 Demo 沙盒專用工具列（各裝置獨立沙盒皆顯示，正式組織完全隱藏） */}
                    {!user.isGuest && isDemoSandboxOrg(user.currentOrganizationId) && (
                        <div className="w-full max-w-full bg-indigo-950/85 border border-indigo-400/40 rounded-xl p-3 sm:px-4 sm:py-2.5 flex flex-col md:flex-row md:flex-wrap md:items-center justify-between gap-2.5 text-white shadow-md overflow-hidden">
                            <div className="flex items-center gap-2 text-xs min-w-0">
                                <span className="px-2 py-0.5 rounded bg-indigo-500/30 border border-indigo-300/40 text-indigo-200 font-bold shrink-0">
                                    評審體驗專區
                                </span>
                                <span className="text-slate-200 font-medium leading-snug break-words min-w-0">
                                    已在本裝置啟用測試，操作與重置皆不影響其他評審
                                </span>
                            </div>
                            <div className="grid grid-cols-2 md:flex md:flex-wrap items-center gap-2 w-full md:w-auto">
                                <button
                                    type="button"
                                    onClick={() => downloadDemoQrCode('DN42')}
                                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 md:py-1.5 bg-white/10 hover:bg-white/20 border border-white/20 rounded-lg text-xs font-bold text-white transition-colors truncate"
                                    title="下載範例條碼 DN42 QR Code 圖檔，供無鏡頭桌機上傳掃碼測試"
                                >
                                    <QrCode className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                                    <span className="truncate">下載測試 QR (DN42)</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => downloadDemoQrCode('DN23')}
                                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 md:py-1.5 bg-white/10 hover:bg-white/20 border border-white/20 rounded-lg text-xs font-bold text-white transition-colors truncate"
                                    title="下載範例條碼 DN23 QR Code 圖檔，供無鏡頭桌機上傳掃碼測試"
                                >
                                    <QrCode className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                                    <span className="truncate">下載測試 QR (DN23)</span>
                                </button>
                                <button
                                    type="button"
                                    disabled={isResettingDemoBanner || isAutoSeedingDemo}
                                    onClick={async () => {
                                        const targetSandboxId = user.currentOrganizationId || DEMO_ORG_ID;
                                        if (!window.confirm('確定要將本裝置的示範資料恢復為初始狀態嗎？（不會影響其他評審，完成後將自動重新整理）')) return;
                                        setIsResettingDemoBanner(true);
                                        try {
                                            await resetDemoSandbox(
                                                { uid: user.uid, email: user.email, displayName: user.displayName },
                                                targetSandboxId
                                            );
                                            await queryClient.invalidateQueries();
                                            window.location.reload();
                                        } catch (err: any) {
                                            alert(`重置失敗：${err?.message || '請稍後再試'}`);
                                            setIsResettingDemoBanner(false);
                                        }
                                    }}
                                    className="col-span-2 md:col-span-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 md:py-1.5 bg-indigo-500 hover:bg-indigo-400 text-white rounded-lg text-xs font-bold shadow-sm transition-all active:scale-95 disabled:opacity-50"
                                >
                                    <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isResettingDemoBanner ? 'animate-spin' : ''}`} />
                                    <span>{isResettingDemoBanner ? '恢復中...' : '一鍵恢復示範資料'}</span>
                                </button>
                            </div>
                        </div>
                    )}

                    {/* 一鍵恢復／首次自動準備示範資料全螢幕讀取視窗 */}
                    {(isResettingDemoBanner || isAutoSeedingDemo) && (
                        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm">
                            <div className="w-full max-w-sm rounded-2xl bg-white text-slate-800 shadow-2xl border border-indigo-100 p-6 flex flex-col items-center text-center space-y-4">
                                <div className="relative flex items-center justify-center w-14 h-14 rounded-full bg-indigo-50 border border-indigo-200">
                                    <RefreshCw className="w-7 h-7 text-indigo-600 animate-spin" />
                                </div>
                                <div className="space-y-1.5">
                                    <h3 className="text-base font-extrabold text-slate-900">
                                        {isAutoSeedingDemo ? '正在準備本裝置專屬示範資料，請稍候...' : '正在恢復示範資料，請稍候...'}
                                    </h3>
                                    <p className="text-xs text-slate-500 leading-relaxed">
                                        {isAutoSeedingDemo
                                            ? '系統正在為本裝置建立獨立測試沙盒（設備、平面圖與歷史報表），操作與重置皆不影響其他評審。'
                                            : '系統正在清除本裝置測試紀錄並重建示範設備、平面圖與歷史報表，完成後將自動重新整理畫面（請勿關閉視窗）。'}
                                    </p>
                                </div>
                                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                    <div className="h-full w-2/3 bg-gradient-to-r from-indigo-500 via-cyan-500 to-indigo-500 rounded-full animate-pulse" />
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Stats Strip (Compact Frosted Pods - Visually distinct from tall pastel action cards below) */}
                    {!user.isGuest && (
                        <div className={`grid grid-cols-2 gap-2 ${isAdmin ? 'lg:grid-cols-6 md:grid-cols-3' : 'md:grid-cols-4'}`}>
                            {/* 1. Total Equipment (KPI) */}
                            <div className="bg-white/95 rounded-xl px-3.5 py-2.5 border border-white/70 shadow-sm flex items-center justify-between min-h-[4.4rem] h-full transition-colors hover:bg-white group">
                                <div className="flex flex-col justify-between h-full min-w-0 flex-1 pr-2">
                                    <div className="flex items-center gap-1 whitespace-nowrap">
                                        <p className="text-[10px] sm:text-[11px] font-bold text-blue-900/85 uppercase tracking-wider" style={{ fontFamily: "'Outfit', sans-serif" }}>
                                            {t('totalEquipment')}
                                        </p>
                                        <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-blue-50 text-blue-700 border border-blue-200/60 shrink-0">
                                            列管
                                        </span>
                                    </div>
                                    <div className="flex items-baseline gap-1 min-w-0 my-0.5">
                                        <p className="text-xl sm:text-2xl font-extrabold text-slate-800 tracking-tight truncate leading-none" style={{ fontFamily: "'Outfit', sans-serif" }}>
                                            {nameCount}
                                        </p>
                                        <span className="text-[10px] font-bold text-blue-900/70 shrink-0">具</span>
                                    </div>
                                        <p className="text-[11px] font-semibold text-blue-950 truncate">
                                            全區列管消防設備
                                        </p>
                                </div>
                                <div className="p-2 bg-blue-50/80 border border-blue-100 rounded-lg shrink-0 group-hover:bg-blue-100/80 transition-colors">
                                    <Database className="w-4 h-4 text-blue-600 group-hover:scale-110 transition-transform" />
                                </div>
                            </div>

                            {/* 2. Abnormal Pending (KPI) */}
                            <div className={`rounded-xl px-3.5 py-2.5 border shadow-sm flex items-center justify-between min-h-[4.4rem] h-full transition-colors group ${abnormalCount > 0 ? 'bg-red-50/90 hover:bg-red-50 border-red-200' : 'bg-white/95 hover:bg-white border-white/70'}`}>
                                <div className="flex flex-col justify-between h-full min-w-0 flex-1 pr-2">
                                    <div className="flex items-center gap-1 whitespace-nowrap">
                                        <p className={`text-[10px] sm:text-[11px] font-bold uppercase tracking-wider ${abnormalCount > 0 ? 'text-red-800' : 'text-emerald-900/85'}`} style={{ fontFamily: "'Outfit', sans-serif" }}>
                                            {t('pendingAbnormal')}
                                        </p>
                                        <span className={`px-1.5 py-0.5 text-[9px] font-bold rounded border shrink-0 ${abnormalCount > 0 ? 'bg-red-100 text-red-700 border-red-200/80' : 'bg-emerald-50 text-emerald-700 border-emerald-200/70'}`}>
                                            {abnormalCount > 0 ? '待複檢' : '正常'}
                                        </span>
                                    </div>
                                    <div className="flex items-baseline gap-1 min-w-0 my-0.5">
                                        <p className={`text-xl sm:text-2xl font-extrabold tracking-tight truncate leading-none ${abnormalCount > 0 ? 'text-red-600' : 'text-slate-800'}`} style={{ fontFamily: "'Outfit', sans-serif" }}>
                                            {abnormalCount}
                                        </p>
                                        <span className={`text-[10px] font-bold shrink-0 ${abnormalCount > 0 ? 'text-red-700/80' : 'text-emerald-900/70'}`}>件</span>
                                    </div>
                                        <p className={`text-[11px] font-semibold truncate ${abnormalCount > 0 ? 'text-red-700' : 'text-emerald-950'}`}>
                                            {abnormalCount > 0 ? '尚有待改善異常項目' : '目前無待處理異常'}
                                        </p>
                                </div>
                                <div className={`p-2 rounded-lg border shrink-0 transition-all ${abnormalCount > 0 ? 'bg-red-100/80 border-red-200 group-hover:bg-red-100' : 'bg-emerald-50/80 border-emerald-100 group-hover:bg-emerald-100/70'}`}>
                                    <AlertOctagon className={`w-4 h-4 transition-transform group-hover:scale-110 ${abnormalCount > 0 ? 'text-red-500' : 'text-emerald-600'}`} />
                                </div>
                            </div>

                            {/* 3. Declaration Countdown & Cycle Quick Access (KPI) */}
                            <button
                                onClick={() => {
                                    if (!user.isGuest && (isAdmin || systemSettings?.allowInspectorDeclaration !== false)) {
                                        setSettingsTab('DECLARATION');
                                        setSettingsModalMode('focused');
                                        setIsSettingsOpen(true);
                                    }
                                }}
                                disabled={user.isGuest || (!isAdmin && systemSettings?.allowInspectorDeclaration === false)}
                                className="bg-white/95 hover:bg-white rounded-xl px-3.5 py-2.5 border border-white/70 shadow-sm flex items-center justify-between min-h-[4.4rem] h-full transition-colors text-left group cursor-pointer disabled:cursor-default"
                                title={!user.isGuest && (isAdmin || systemSettings?.allowInspectorDeclaration !== false) ? "點擊設定申報週期與基準日" : undefined}
                            >
                                <div className="flex flex-col justify-between h-full min-w-0 flex-1 pr-2">
                                    <div className="flex items-center gap-1 whitespace-nowrap">
                                        <p className="text-[10px] sm:text-[11px] font-bold text-amber-900/85 uppercase tracking-wider" style={{ fontFamily: "'Outfit', sans-serif" }}>
                                            {t('declarationCountdown')}
                                        </p>
                                        <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-amber-100/90 text-amber-800 border border-amber-200/60 shrink-0">
                                            {declarationSettings?.cycle === '6_MONTHS' ? '每半年' : '每年'}
                                        </span>
                                    </div>
                                    <div className="flex items-baseline gap-1 min-w-0 my-0.5">
                                        {countdownDays !== null ? (
                                            <>
                                                <span className={`text-xl sm:text-2xl font-extrabold tracking-tight truncate leading-none ${countdownDays <= 30 ? 'text-amber-600' : 'text-slate-800'}`} style={{ fontFamily: "'Outfit', sans-serif" }}>
                                                    {countdownDays}
                                                </span>
                                                <span className="text-[10px] font-bold text-amber-900/70 shrink-0 uppercase tracking-wider">{t('days')}</span>
                                            </>
                                        ) : (
                                            <span className="text-xl sm:text-2xl font-bold text-slate-300 tracking-tight italic" style={{ fontFamily: "'Outfit', sans-serif" }}>--</span>
                                        )}
                                    </div>
                                        <p className="text-[11px] font-semibold text-amber-950 group-hover:text-amber-800 transition-colors truncate">
                                            {declarationSettings?.records && declarationSettings.records.length > 0 && declarationSettings.records[0]?.actualDate
                                                ? `上次申報: ${declarationSettings.records[0].actualDate.replace(/-/g, '/')}${declarationSettings.records[0].periodLabel ? ` (${declarationSettings.records[0].periodLabel})` : ''}`
                                                : (declarationDeadline ? `下次截止: ${declarationDeadline.replace(/-/g, '/')}` : '點此設定申報日')}
                                        </p>
                                </div>
                                <div className="p-2 rounded-lg border bg-amber-50/80 border-amber-100 shrink-0 transition-all group-hover:bg-amber-100/80">
                                    <Calendar className="w-4 h-4 transition-transform group-hover:scale-110 text-amber-600" />
                                </div>
                            </button>

                            {/* 4. Light Settings Card (System Control) */}
                            {!user.isGuest && (isAdmin || systemSettings?.allowInspectorLightSettings) && (
                                <button
                                    onClick={() => {
                                        setSettingsTab('LIGHTS');
                                        setSettingsModalMode('focused');
                                        setIsSettingsOpen(true);
                                    }}
                                    className="bg-slate-100/90 hover:bg-white rounded-xl px-3.5 py-2.5 border border-white/70 shadow-sm flex items-center justify-between min-h-[4.4rem] h-full transition-colors group"
                                >
                                    <div className="flex flex-col justify-between h-full text-left min-w-0 flex-1 pr-2">
                                        <div className="flex items-center gap-1 whitespace-nowrap">
                                            <p className="text-[10px] sm:text-[11px] font-bold text-orange-900/85 uppercase tracking-wider" style={{ fontFamily: "'Outfit', sans-serif" }}>
                                                {t('lightSettings')}
                                            </p>
                                            <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-orange-100/80 text-orange-700 border border-orange-200/60 shrink-0">
                                                規則
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-1.5 min-w-0 my-0.5">
                                            <p className="text-sm sm:text-base font-extrabold text-slate-800 group-hover:text-orange-600 transition-colors truncate" style={{ fontFamily: "'Outfit', sans-serif" }}>
                                                {t('lights')}
                                            </p>
                                            <span className="flex items-center gap-0.5 shrink-0">
                                                <span className="w-1.5 h-1.5 rounded-full shadow-sm" style={{ backgroundColor: currentLightSettings?.red?.color || '#ef4444' }} />
                                                <span className="w-1.5 h-1.5 rounded-full shadow-sm" style={{ backgroundColor: currentLightSettings?.yellow?.color || '#f59e0b' }} />
                                                <span className="w-1.5 h-1.5 rounded-full shadow-sm" style={{ backgroundColor: currentLightSettings?.green?.color || '#10b981' }} />
                                            </span>
                                        </div>
                                            <p className="text-[11px] font-semibold text-orange-950 group-hover:text-orange-800 transition-colors truncate">
                                                紅 · 黃 · 綠燈預警週期
                                            </p>
                                    </div>
                                    <div className="p-2 bg-orange-50/90 border border-orange-200/70 rounded-lg shrink-0 transition-all group-hover:bg-orange-100/80">
                                        {/* Custom Traffic Signal Light Icon */}
                                        <svg className="w-4 h-4 transition-transform group-hover:scale-110" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                                            {/* Side Visors */}
                                            <path d="M4.5 6.5H6.5M17.5 6.5H19.5M4.5 12H6.5M17.5 12H19.5M4.5 17.5H6.5M17.5 17.5H19.5" stroke="#EA580C" strokeWidth="1.75" strokeLinecap="round" />
                                            {/* Signal Housing */}
                                            <rect x="6.5" y="2" width="11" height="20" rx="4" fill="#FFF7ED" stroke="#EA580C" strokeWidth="1.75" />
                                            {/* Red / Amber / Green Lights */}
                                            <circle cx="12" cy="6.5" r="2.1" fill={currentLightSettings?.red?.color || '#EF4444'} />
                                            <circle cx="12" cy="12" r="2.1" fill={currentLightSettings?.yellow?.color || '#F59E0B'} />
                                            <circle cx="12" cy="17.5" r="2.1" fill={currentLightSettings?.green?.color || '#10B981'} />
                                        </svg>
                                    </div>
                                </button>
                            )}

                            {/* 5. Permissions Card (Admin Only - System Control) */}
                            {isAdmin && (
                                <button
                                    onClick={() => setIsPermissionsModalOpen(true)}
                                    className="bg-slate-100/90 hover:bg-white rounded-xl px-3.5 py-2.5 border border-white/70 shadow-sm flex items-center justify-between min-h-[4.4rem] h-full transition-colors group"
                                >
                                    <div className="flex flex-col justify-between h-full text-left min-w-0 flex-1 pr-2">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                            <p className="text-[10px] sm:text-[11px] font-bold text-indigo-900/85 uppercase tracking-widest" style={{ fontFamily: "'Outfit', sans-serif" }}>
                                                {t('permissions')}
                                            </p>
                                            <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-indigo-50 text-indigo-700 border border-indigo-200/60">
                                                權限
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 my-0.5">
                                            <p className="text-sm sm:text-base font-extrabold text-slate-800 group-hover:text-indigo-600 transition-colors truncate" style={{ fontFamily: "'Outfit', sans-serif" }}>
                                                {t('onOff')}
                                            </p>
                                            <div className="flex gap-0.5 sm:gap-1 shrink-0">
                                                <span className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full shadow-sm transition-all ${systemSettings?.allowGuestView ? 'bg-green-500 scale-110' : 'bg-slate-300'}`} />
                                                <span className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full shadow-sm transition-all ${systemSettings?.allowCloudGallery ? 'bg-blue-500 scale-110' : 'bg-slate-300'}`} />
                                            </div>
                                        </div>
                                            <p className="text-[11px] font-semibold text-indigo-950 group-hover:text-indigo-800 transition-colors truncate">
                                                檢查員權限與訪客模式
                                            </p>
                                    </div>
                                    <div className="p-2 bg-indigo-50/90 border border-indigo-100 rounded-lg shrink-0 transition-all group-hover:bg-indigo-100/80">
                                        <ShieldCheck className="w-4 h-4 text-indigo-600 transition-transform group-hover:scale-110" />
                                    </div>
                                </button>
                            )}

                            {/* 6. System Management Card (Admin Only - System Control) */}
                            {isAdmin && (
                                <button
                                    onClick={() => setIsAdminDashboardOpen(true)}
                                    className="bg-slate-100/90 hover:bg-white rounded-xl px-3.5 py-2.5 border border-white/70 shadow-sm flex items-center justify-between min-h-[4.4rem] h-full transition-colors group"
                                >
                                    <div className="flex flex-col justify-between h-full text-left min-w-0 flex-1 pr-2">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                            <p className="text-[10px] sm:text-[11px] font-bold text-rose-900/85 uppercase tracking-widest" style={{ fontFamily: "'Outfit', sans-serif" }}>
                                                {t('systemManagement')}
                                            </p>
                                            <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-rose-50 text-rose-700 border border-rose-200/60">
                                                後台
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-1.5 min-w-0 my-0.5">
                                            <p className="text-sm sm:text-base font-extrabold text-slate-800 group-hover:text-rose-600 transition-colors truncate" style={{ fontFamily: "'Outfit', sans-serif" }}>
                                                {t('coreAdmin')}
                                            </p>
                                        </div>
                                            <p className="text-[11px] font-semibold text-rose-950 group-hover:text-rose-800 transition-colors truncate">
                                                白名單審核與組織管理
                                            </p>
                                    </div>
                                    <div className="p-2 bg-rose-50/90 border border-rose-100 rounded-lg shrink-0 transition-all group-hover:bg-rose-100/80 relative">
                                        <Settings className="w-4 h-4 text-rose-500 transition-transform group-hover:scale-110" />
                                        {pendingUsersCount > 0 && (
                                            <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4">
                                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                                                <span className="relative inline-flex rounded-full h-4 w-4 bg-red-600 border-2 border-white shadow-sm flex items-center justify-center">
                                                    <span className="text-[8px] font-bold text-white leading-none">{pendingUsersCount}</span>
                                                </span>
                                            </span>
                                        )}
                                    </div>
                                </button>
                            )}
                        </div>
                    )}

                    {/* Main Actions Grid (Industrial Safety / Control Room HUD Style) */}
                    <div className={`grid gap-3 ${!user.isGuest ? 'pt-4 mt-1 border-t border-white/15' : ''} ${user.isGuest
                        ? 'grid-cols-2'
                        : 'grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                        }`}>
                        {cardOrder.map(cardId => {
                            switch (cardId) {
                                case 'startInspection':
                                    return (!user.isGuest ? (isAdmin || (systemSettings?.allowInspectorStartInspection !== false && (systemSettings?.allowInspectorListInspection !== false || systemSettings?.allowInspectorMapInspection !== false))) : systemSettings?.allowGuestStartInspection === true) && (
                                        <button
                                            key={cardId}
                                            onClick={() => setIsInspectionModeOpen(true)}
                                            className="group relative overflow-hidden rounded-lg bg-white/95 hover:bg-white p-4 pl-5 text-left border border-slate-300/90 shadow-sm transition-all duration-200 hover:border-blue-500 hover:shadow-md active:scale-[0.99]"
                                        >
                                            <div className={`absolute inset-y-0 left-0 w-1.5 ${inspectionProgress.pendingCount > 0 ? 'bg-blue-600' : 'bg-emerald-500'}`} />
                                            <div className="flex items-start justify-between mb-3">
                                                <div className="relative p-2 bg-blue-50 border border-blue-200/80 rounded-md w-fit text-blue-600 shadow-xs group-hover:bg-blue-600 group-hover:text-white group-hover:border-blue-600 transition-colors">
                                                    {/* 消防查檢表 + 火苗 */}
                                                    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                        <rect x="5" y="4" width="14" height="17" rx="2" />
                                                        <path d="M9 4V2h6v2" />
                                                        <path d="M12 9c1.5 1.8 2.5 3.1 2.5 4.5a2.5 2.5 0 0 1-5 0c0-1.4 1-2.7 2.5-4.5z" fill="currentColor" fillOpacity="0.25" />
                                                        <path d="M9 17.5h6" />
                                                    </svg>
                                                    {inspectionProgress.pendingCount > 0 && (
                                                        <span className="absolute -top-1.5 -right-1.5 flex h-3.5 w-3.5">
                                                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                                                            <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-red-500 border-2 border-white shadow-sm"></span>
                                                        </span>
                                                    )}
                                                </div>
                                                {nameCount > 0 && (
                                                    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-bold border tabular-nums ${inspectionProgress.pendingCount > 0
                                                        ? 'bg-red-50 text-red-700 border-red-300'
                                                        : 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                                        }`}>
                                                        <span className={`w-1.5 h-1.5 rounded-full ${inspectionProgress.pendingCount > 0 ? 'bg-red-500 animate-pulse' : 'bg-emerald-500'}`} />
                                                        達成率 {inspectionProgress.rate}%
                                                    </span>
                                                )}
                                            </div>
                                            <h3 className="font-extrabold text-slate-900 text-[15px] tracking-tight mb-1" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('startInspectionTitle')}</h3>
                                            {nameCount > 0 ? (
                                                <div className="space-y-1.5">
                                                    <p className={`text-xs font-bold leading-snug tabular-nums ${inspectionProgress.pendingCount > 0 ? 'text-red-600' : 'text-emerald-700'
                                                        }`} style={{ fontFamily: "'Outfit', sans-serif" }}>
                                                        {inspectionProgress.pendingCount > 0
                                                            ? `尚有 ${inspectionProgress.pendingCount} 具設備需檢查`
                                                            : `✓ 本期 ${nameCount} 具設備皆已定檢`}
                                                    </p>
                                                    <div className="w-full h-1.5 bg-slate-200 rounded-sm overflow-hidden">
                                                        <div
                                                            className={`h-full transition-all duration-500 ${inspectionProgress.pendingCount > 0 ? 'bg-blue-600' : 'bg-emerald-500'
                                                                }`}
                                                            style={{ width: `${inspectionProgress.rate}%` }}
                                                        />
                                                    </div>
                                                </div>
                                            ) : (
                                                <p className="text-xs font-semibold text-slate-600 leading-snug" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('startInspectionDesc')}</p>
                                            )}
                                        </button>
                                    );

                                case 'abnormalRecheck':
                                    return (!user.isGuest || (user.isGuest && systemSettings?.allowGuestRecheck)) && (isAdmin || systemSettings?.allowInspectorAbnormalRecheck !== false) && (
                                        <button
                                            key={cardId}
                                            onClick={() => setShowAbnormalRecheck(true)}
                                            className={`group relative overflow-hidden rounded-lg bg-white/95 hover:bg-white p-4 pl-5 text-left border shadow-sm transition-all duration-200 hover:shadow-md active:scale-[0.99] flex items-center justify-between gap-3 ${abnormalCount > 0 ? 'border-red-300 hover:border-red-500' : 'border-slate-300/90 hover:border-amber-500'}`}
                                        >
                                            <div className={`absolute inset-y-0 left-0 w-1.5 ${abnormalCount > 0 ? 'bg-red-600' : 'bg-amber-500'}`} />
                                            <div className="min-w-0">
                                                <div className={`relative p-2 rounded-md w-fit mb-3 border shadow-xs transition-colors ${abnormalCount > 0 ? 'bg-red-50 border-red-200/80 text-red-600 group-hover:bg-red-600 group-hover:text-white group-hover:border-red-600' : 'bg-amber-50 border-amber-200/80 text-amber-600 group-hover:bg-amber-500 group-hover:text-white group-hover:border-amber-500'}`}>
                                                    {/* 消防警鈴 / 異常復歸 */}
                                                    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
                                                        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                                                        <path d="M12 7v4" />
                                                        <circle cx="12" cy="13.5" r="0.6" fill="currentColor" />
                                                    </svg>
                                                    {abnormalCount > 0 && (
                                                        <span className="absolute -top-1.5 -right-1.5 flex h-3.5 w-3.5">
                                                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                                                            <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-red-500 border-2 border-white shadow-sm"></span>
                                                        </span>
                                                    )}
                                                </div>
                                                <h3 className="font-extrabold text-slate-900 text-[15px] tracking-tight mb-1" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('abnormalRecheck')}</h3>
                                                <p className={`text-xs font-bold leading-snug ${abnormalCount > 0 ? 'text-red-600' : 'text-slate-600'}`} style={{ fontFamily: "'Outfit', sans-serif" }}>
                                                    {abnormalCount > 0 ? `${abnormalCount}${t('pendingCountSuffix')}` : t('noAbnormalItems')}
                                                </p>
                                            </div>

                                            {/* 右側戰情儀表計數盒 */}
                                            <div className={`relative z-10 shrink-0 flex flex-col items-center justify-center min-w-[70px] px-3 py-2 rounded-lg border transition-all ${abnormalCount > 0
                                                ? 'bg-red-50 border-red-300 group-hover:bg-red-100/70'
                                                : 'bg-slate-50 border-slate-200'
                                                }`}>
                                                <div className="flex items-baseline gap-0.5">
                                                    <span className={`text-2xl font-black tabular-nums leading-none tracking-tight ${abnormalCount > 0 ? 'text-red-600' : 'text-emerald-600'
                                                        }`} style={{ fontFamily: "'Outfit', sans-serif" }}>
                                                        {abnormalCount}
                                                    </span>
                                                    <span className={`text-xs font-extrabold ${abnormalCount > 0 ? 'text-red-600' : 'text-emerald-600'
                                                        }`}>
                                                        筆
                                                    </span>
                                                </div>
                                                <span className={`inline-flex items-center gap-1 text-[10px] font-bold mt-1 tracking-wide ${abnormalCount > 0 ? 'text-red-700' : 'text-emerald-700'
                                                    }`}>
                                                    <span className={`w-1.5 h-1.5 rounded-full ${abnormalCount > 0 ? 'bg-red-500 animate-pulse' : 'bg-emerald-500'}`} />
                                                    {abnormalCount > 0 ? '待複檢' : '全數正常'}
                                                </span>
                                            </div>
                                        </button>
                                    );

                                case 'history':
                                    return (!user.isGuest || (user.isGuest && systemSettings?.allowGuestHistory)) && (isAdmin || systemSettings?.allowInspectorHistory !== false) && (
                                        <button
                                            key={cardId}
                                            onClick={scrollToHistory}
                                            className="group relative overflow-hidden rounded-lg bg-white/95 hover:bg-white p-4 pl-5 text-left border border-slate-300/90 shadow-sm transition-all duration-200 hover:border-indigo-500 hover:shadow-md active:scale-[0.99]"
                                        >
                                            <div className="absolute inset-y-0 left-0 w-1.5 bg-indigo-600" />
                                            <div className="flex items-start justify-between mb-3">
                                                <div className="p-2 bg-indigo-50 border border-indigo-200/80 rounded-md w-fit text-indigo-600 shadow-xs group-hover:bg-indigo-600 group-hover:text-white group-hover:border-indigo-600 transition-colors">
                                                    {/* 消防安檢紀錄簿 + 認證章 */}
                                                    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                        <path d="M6 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
                                                        <path d="M8 7h6M8 11h6" />
                                                        <path d="M12.5 15.5l1.2 1.2 2.3-2.5" />
                                                    </svg>
                                                </div>
                                                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600 font-mono tabular-nums">
                                                    LOG
                                                </span>
                                            </div>
                                            <h3 className="font-extrabold text-slate-900 text-[15px] tracking-tight mb-1" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('history')}</h3>
                                            <p className="text-xs font-semibold text-slate-600 leading-snug tabular-nums" style={{ fontFamily: "'Outfit', sans-serif" }}>{totalHistoryRecordsCount} {t('historyRecordsCount')}</p>
                                        </button>
                                    );

                                case 'myEquipment':
                                    return !user.isGuest && (isAdmin || systemSettings?.allowInspectorMyEquipment !== false) && (
                                        <button
                                            key={cardId}
                                            onClick={() => onMyEquipment()}
                                            className="group relative overflow-hidden rounded-lg bg-white/95 hover:bg-white p-4 pl-5 text-left border border-slate-300/90 shadow-sm transition-all duration-200 hover:border-teal-500 hover:shadow-md active:scale-[0.99]"
                                        >
                                            <div className="absolute inset-y-0 left-0 w-1.5 bg-teal-600" />
                                            <div className="flex items-start justify-between mb-3">
                                                <div className="p-2 bg-teal-50 border border-teal-200/80 rounded-md w-fit text-teal-600 shadow-xs group-hover:bg-teal-600 group-hover:text-white group-hover:border-teal-600 transition-colors">
                                                    {/* 滅火器圖示 */}
                                                    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                        <path d="M15 6.5V4a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v2.5" />
                                                        <path d="M9 6.5h6l1.5 2.5v10a2 2 0 0 1-2 2h-5a2 2 0 0 1-2-2V9L9 6.5z" />
                                                        <path d="M15 4h3.5a1.5 1.5 0 0 1 1.5 1.5V9" />
                                                        <path d="M10.5 12h3" />
                                                    </svg>
                                                </div>
                                                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600 font-mono">
                                                    LIST
                                                </span>
                                            </div>
                                            <h3 className="font-extrabold text-slate-900 text-[15px] tracking-tight mb-1" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('myEquipment')}</h3>
                                            <p className="text-xs font-semibold text-slate-600 leading-snug" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('myEquipmentDesc')}</p>
                                        </button>
                                    );

                                case 'mapEditor':
                                    return !user.isGuest && (isAdmin || systemSettings?.allowInspectorMyMap !== false) && (
                                        <button
                                            key={cardId}
                                            onClick={() => setIsEquipmentMapOpen(true)}
                                            className="group relative overflow-hidden rounded-lg bg-white/95 hover:bg-white p-4 pl-5 text-left border border-slate-300/90 shadow-sm transition-all duration-200 hover:border-purple-500 hover:shadow-md active:scale-[0.99]"
                                        >
                                            <div className="absolute inset-y-0 left-0 w-1.5 bg-purple-600" />
                                            <div className="flex items-start justify-between mb-3">
                                                <div className="p-2 bg-purple-50 border border-purple-200/80 rounded-md w-fit text-purple-600 shadow-xs group-hover:bg-purple-600 group-hover:text-white group-hover:border-purple-600 transition-colors">
                                                    {/* 消防點位平面圖 */}
                                                    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                        <path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2V6z" />
                                                        <path d="M12 8.5c1.3 1.4 2 2.4 2 3.5a2 2 0 1 1-4 0c0-1.1.7-2.1 2-3.5z" fill="currentColor" fillOpacity="0.25" />
                                                    </svg>
                                                </div>
                                                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600 font-mono">
                                                    MAP
                                                </span>
                                            </div>
                                            <h3 className="font-extrabold text-slate-900 text-[15px] tracking-tight mb-1" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('mapEditor')}</h3>
                                            <p className="text-xs font-semibold text-slate-600 leading-snug" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('mapEditorDesc')}</p>
                                        </button>
                                    );

                                case 'addEquipment':
                                    return !user.isGuest && (isAdmin || systemSettings?.allowInspectorAddEquipment === true) && (
                                        <div
                                            key={cardId}
                                            onClick={onAddEquipment}
                                            className="group relative overflow-hidden rounded-lg bg-white/95 hover:bg-white p-4 pl-5 text-left border border-slate-300/90 shadow-sm transition-all duration-200 hover:border-emerald-500 hover:shadow-md active:scale-[0.99] cursor-pointer"
                                        >
                                            <div className="absolute inset-y-0 left-0 w-1.5 bg-emerald-600" />
                                            <div className="flex items-start justify-between mb-3">
                                                <div className="p-2 bg-emerald-50 border border-emerald-200/80 rounded-md w-fit text-emerald-600 shadow-xs group-hover:bg-emerald-600 group-hover:text-white group-hover:border-emerald-600 transition-colors">
                                                    {/* 消防栓 / 設備建檔 + 加號 */}
                                                    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                        <path d="M12 3v3M8 6h8v3a4 4 0 0 1-8 0V6z" />
                                                        <path d="M7 10h10v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-7z" />
                                                        <path d="M12 12v4M10 14h4" />
                                                    </svg>
                                                </div>
                                                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600 font-mono">
                                                    +NEW
                                                </span>
                                            </div>
                                            <h3 className="font-extrabold text-slate-900 text-[15px] tracking-tight mb-1" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('addEquipment')}</h3>
                                            <p className="text-xs font-semibold text-slate-600 leading-snug" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('addEquipmentDesc')}</p>
                                        </div>
                                    );

                                case 'healthIndicators':
                                    return (!user.isGuest) && (isAdmin || systemSettings?.allowInspectorHealthIndicators !== false) && (
                                        <button
                                            key={cardId}
                                            onClick={() => setIsHealthModalOpen(true)}
                                            className="group relative overflow-hidden rounded-lg bg-white/95 hover:bg-white p-4 pl-5 text-left border border-slate-300/90 shadow-sm transition-all duration-200 hover:border-rose-500 hover:shadow-md active:scale-[0.99]"
                                        >
                                            <div className="absolute inset-y-0 left-0 w-1.5 bg-rose-600" />
                                            <div className="flex items-start justify-between mb-3">
                                                <div className="p-2 bg-rose-50 border border-rose-200/80 rounded-md w-fit text-rose-600 shadow-xs group-hover:bg-rose-600 group-hover:text-white group-hover:border-rose-600 transition-colors">
                                                    {/* 壓力表效期追蹤儀表 */}
                                                    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                        <circle cx="12" cy="12" r="9" />
                                                        <path d="M12 12l3.5-3.5" />
                                                        <path d="M8 15.5a5 5 0 0 1 8 0" strokeOpacity="0.6" />
                                                        <circle cx="12" cy="12" r="1.2" fill="currentColor" />
                                                    </svg>
                                                </div>
                                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-[10px] font-bold text-rose-700 font-mono tabular-nums">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                                                    EXP
                                                </span>
                                            </div>
                                            <h3 className="font-extrabold text-slate-900 text-[15px] tracking-tight mb-1" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('healthIndicators')}</h3>
                                            <p className="text-xs font-semibold text-slate-600 leading-snug tabular-nums" style={{ fontFamily: "'Outfit', sans-serif" }}>{Object.keys(healthIndicators || {}).length} {t('indicatorCountSuffix')}</p>
                                        </button>
                                    );

                                case 'addNameList':
                                    return !user.isGuest && (isAdmin || systemSettings?.allowInspectorManageHierarchy === true) && (
                                        <button
                                            key={cardId}
                                            onClick={onManageHierarchy}
                                            className="group relative overflow-hidden rounded-lg bg-white/95 hover:bg-white p-4 pl-5 text-left border border-slate-300/90 shadow-sm transition-all duration-200 hover:border-orange-500 hover:shadow-md active:scale-[0.99]"
                                        >
                                            <div className="absolute inset-y-0 left-0 w-1.5 bg-orange-500" />
                                            <div className="flex items-start justify-between mb-3">
                                                <div className="p-2 bg-orange-50 border border-orange-200/80 rounded-md w-fit text-orange-600 shadow-xs group-hover:bg-orange-500 group-hover:text-white group-hover:border-orange-500 transition-colors">
                                                    {/* 消防器材分類標籤樹 */}
                                                    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                        <path d="M4 6h7l2 2h7v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6z" />
                                                        <path d="M12 11c1 1.1 1.6 2 1.6 2.9a1.6 1.6 0 0 1-3.2 0c0-.9.6-1.8 1.6-2.9z" fill="currentColor" fillOpacity="0.25" />
                                                    </svg>
                                                </div>
                                                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600 font-mono">
                                                    TREE
                                                </span>
                                            </div>
                                            <h3 className="font-extrabold text-slate-900 text-[15px] tracking-tight mb-1" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('addNameList')}</h3>
                                            <p className="text-xs font-semibold text-slate-600 leading-snug" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('addNameListDescShort')}</p>
                                        </button>
                                    );

                                case 'equipmentOverview':
                                    return (!user.isGuest || systemSettings?.allowGuestEquipmentOverview) && (isAdmin || systemSettings?.allowInspectorEquipmentOverview !== false) && (
                                        <button
                                            key={cardId}
                                            onClick={() => setIsEquipmentExpanded(!isEquipmentExpanded)}
                                            className={`group relative overflow-hidden rounded-lg bg-white/95 hover:bg-white p-4 pl-5 text-left border shadow-sm transition-all duration-200 hover:shadow-md active:scale-[0.99] ${isEquipmentExpanded ? 'border-slate-600 ring-2 ring-slate-300/60 shadow-md' : 'border-slate-300/90 hover:border-slate-500'}`}
                                        >
                                            <div className="absolute inset-y-0 left-0 w-1.5 bg-slate-700" />
                                            <div className="flex items-start justify-between mb-3">
                                                <div className="p-2 bg-slate-100 border border-slate-200 rounded-md w-fit text-slate-700 shadow-xs group-hover:bg-slate-700 group-hover:text-white group-hover:border-slate-700 transition-colors">
                                                    {/* 消防設備安全總覽盾牌圖表 */}
                                                    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                        <path d="M12 2l7 3v6c0 5-3.5 9-7 11-3.5-2-7-6-7-11V5l7-3z" />
                                                        <path d="M9 14v-3M12 14V9M15 14v-2" />
                                                    </svg>
                                                </div>
                                                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600 font-mono">
                                                    STAT
                                                </span>
                                            </div>
                                            <h3 className="font-extrabold text-slate-900 text-[15px] tracking-tight mb-1" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('equipmentOverview')}</h3>
                                            <p className="text-xs font-semibold text-slate-600 leading-snug" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('equipmentOverviewDesc')}</p>
                                        </button>
                                    );

                                default:
                                    return null;
                            }
                        })}
                    </div>

                    {/* Equipment Overview Stats (Expanded) */}
                    <EquipmentStatsExpanded
                        user={user}
                        systemSettings={systemSettings}
                        onMyEquipment={onMyEquipment}
                        isOpen={isEquipmentExpanded}
                    />

                    {/* 底部版權與版本資訊 (Footer) */}
                    {(() => {
                        const isDarkBg = !!styles.isDark;
                        return (
                            <footer className={`mt-12 pt-6 pb-6 border-t flex items-center justify-center gap-2 text-xs select-none flex-wrap ${isDarkBg ? 'border-white/25 text-white/90' : 'border-slate-300 text-slate-600'
                                }`}>
                                <span className={`font-bold tracking-wide ${isDarkBg ? 'text-white' : 'text-slate-700'
                                    }`}>
                                    V 3.1.1
                                </span>
                                <span className={isDarkBg ? 'text-white/60' : 'text-slate-400'}>·</span>
                                <span className="font-medium tracking-wide">
                                    © 2026 FSIPPRO Team. All Rights Reserved.
                                </span>
                            </footer>
                        );
                    })()}

                    {(showArchived || (isSearchActive && searchTerm.trim())) && (
                        <div className="fixed inset-0 z-[60] bg-slate-50 dark:bg-slate-900 overflow-y-auto animate-in fade-in duration-200">
                            <div className="max-w-7xl mx-auto p-4 md:p-6 space-y-4 md:space-y-6">
                                {/* Header */}
                                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between bg-white dark:bg-slate-800 p-3 md:p-4 rounded-2xl shadow-sm border-l-4 border-blue-500 sticky top-4 z-30 gap-4 sm:gap-0">
                                    <div className="flex items-center gap-3">
                                        <div className="bg-blue-100 dark:bg-blue-900/50 p-2 rounded-xl">
                                            {searchTerm ? <Search className="w-6 h-6 text-blue-600 dark:text-blue-400" /> : <History className="w-6 h-6 text-blue-600 dark:text-blue-400" />}
                                        </div>
                                        <div>
                                            <h1 className="text-xl font-bold text-slate-800 dark:text-white">{searchTerm ? t('searchResults') : t('historyRecords')}</h1>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">{searchTerm ? `${t('keywordPrefix')}: "${searchTerm}"` : t('allRecords')}</p>
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap sm:flex-nowrap">
                                        {/* Year Selector */}
                                        <select
                                            value={selectedYear}
                                            onChange={(e) => setSelectedYear(Number(e.target.value))}
                                            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-sm font-bold text-slate-700 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 w-28"
                                        >
                                            <option value={0}>近兩年</option>
                                            {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i).map(year => (
                                                <option key={year} value={year}>{year}年</option>
                                            ))}
                                        </select>

                                        {/* Month Selector */}
                                        <select
                                            value={selectedMonth}
                                            onChange={(e) => setSelectedMonth(e.target.value === '' ? '' : Number(e.target.value))}
                                            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-sm font-bold text-slate-700 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 w-32"
                                        >
                                            <option value="">{t('allMonths') || '全年'}</option>
                                            {Array.from({ length: 12 }, (_, i) => i + 1).map(month => (
                                                <option key={month} value={month}>{month}月</option>
                                            ))}
                                        </select>



                                        {/* Filter Toggle */}
                                        {(isAdmin || systemSettings?.allowInspectorHistoryFilter !== false) && (
                                            <button
                                                onClick={() => {
                                                    setShowFilters(!showFilters);
                                                    if (showColumns) setShowColumns(false); // Close columns if opening filters
                                                }}
                                                className={`flex items-center gap-2 px-3 py-2 rounded-xl font-bold transition-all whitespace-nowrap text-sm border ${showFilters ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-700' : 'bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-600'}`}
                                            >
                                                <Filter className="w-4 h-4" />
                                                {showFilters ? t('hideFilters') : t('showFilters')}
                                            </button>
                                        )}

                                        {/* Column Toggle */}
                                        {(isAdmin || systemSettings?.allowInspectorHistoryShowHideFields !== false) && (
                                            <button
                                                onClick={() => {
                                                    setShowColumns(!showColumns);
                                                    if (showFilters) setShowFilters(false); // Close filters if opening columns
                                                }}
                                                className={`flex items-center gap-2 px-3 py-2 rounded-xl font-bold transition-all whitespace-nowrap text-sm border ${showColumns ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-700' : 'bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-600'}`}
                                            >
                                                <LayoutGrid className="w-4 h-4" />
                                                {showColumns ? t('hideColumns') : t('showColumns')}
                                            </button>
                                        )}

                                        <div className="hidden sm:block w-px h-8 bg-slate-200 mx-1"></div>

                                        {/* Export Buttons */}
                                        <div className="flex items-center gap-2">
                                            <div className="relative">
                                                <button
                                                    onClick={() => setShowExportMenu(!showExportMenu)}
                                                    className="flex items-center gap-2 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-xl font-bold transition-all whitespace-nowrap text-sm shadow-md shadow-emerald-200"
                                                    title="點選展開匯出選項"
                                                >
                                                    <FileDown className="w-4 h-4" />
                                                    <span>{t('export')}</span>
                                                    <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${showExportMenu ? 'rotate-180' : ''}`} />
                                                </button>

                                                {/* Export Options Modal (Centered) */}
                                                {showExportMenu && (
                                                    <div
                                                        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
                                                        onClick={() => setShowExportMenu(false)}
                                                    >
                                                        <div
                                                            className="bg-white dark:bg-slate-800 rounded-3xl w-full max-w-sm shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden transform animate-in zoom-in-95 duration-150"
                                                            onClick={(e) => e.stopPropagation()}
                                                        >
                                                            {/* Modal Header */}
                                                            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70">
                                                                <div className="flex items-center gap-2.5">
                                                                    <div className="p-2 bg-emerald-100 dark:bg-emerald-900/50 rounded-xl text-emerald-600 dark:text-emerald-400">
                                                                        <FileDown className="w-5 h-5" />
                                                                    </div>
                                                                    <div>
                                                                        <h3 className="font-bold text-base text-slate-800 dark:text-white">選擇匯出格式</h3>
                                                                        <p className="text-xs text-slate-500 dark:text-slate-400">請點選欲下載的資料範圍</p>
                                                                    </div>
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setShowExportMenu(false)}
                                                                    className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 dark:hover:bg-slate-700 transition-colors"
                                                                >
                                                                    <X className="w-5 h-5" />
                                                                </button>
                                                            </div>

                                                            {/* Options List */}
                                                            <div className="p-4 space-y-2.5">
                                                                {/* Option 1: Export Filtered (Highlighted) */}
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        handleExportFiltered();
                                                                    }}
                                                                    className="flex flex-col w-full p-3.5 bg-emerald-50/80 hover:bg-emerald-100 active:scale-[0.98] dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 rounded-2xl transition-all text-left border-2 border-emerald-300 dark:border-emerald-700/60 shadow-xs cursor-pointer"
                                                                >
                                                                    <div className="flex items-center justify-between w-full">
                                                                        <div className="flex items-center gap-2 font-bold text-emerald-900 dark:text-emerald-300 text-sm">
                                                                            <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                                                            <span>匯出篩選結果</span>
                                                                        </div>
                                                                        <span className="px-2.5 py-0.5 text-xs font-black bg-emerald-600 text-white rounded-full">
                                                                            {flattenedHistory.length} 筆
                                                                        </span>
                                                                    </div>
                                                                    <p className="text-xs text-emerald-700/90 dark:text-emerald-400/80 mt-1 pl-6">
                                                                        只匯出目前符合條件之資料（含自訂欄位）
                                                                    </p>
                                                                </button>

                                                                {/* Option 2: Export All in Year */}
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        handleExportAll();
                                                                    }}
                                                                    className="flex flex-col w-full p-3.5 bg-slate-50 hover:bg-slate-100 active:scale-[0.98] dark:bg-slate-700/50 dark:hover:bg-slate-700 rounded-2xl transition-all text-left border border-slate-200 dark:border-slate-600 cursor-pointer"
                                                                >
                                                                    <div className="flex items-center justify-between w-full">
                                                                        <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-200 text-sm">
                                                                            <Database className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                                                                            <span>匯出全年度全部資料</span>
                                                                        </div>
                                                                        <span className="px-2.5 py-0.5 text-xs font-semibold bg-slate-200 dark:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-full">
                                                                            {totalHistoryRecordsCount} 筆
                                                                        </span>
                                                                    </div>
                                                                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 pl-6">
                                                                        {selectedYear ? `${selectedYear} 年度` : '近兩年'}所有巡檢資料（不限篩選）
                                                                    </p>
                                                                </button>

                                                                {/* Option 3: Official Monthly Report */}
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        handleExportMonthly();
                                                                    }}
                                                                    className="flex flex-col w-full p-3.5 bg-blue-50/70 hover:bg-blue-100/80 active:scale-[0.98] dark:bg-blue-950/40 dark:hover:bg-blue-900/50 rounded-2xl transition-all text-left border border-blue-200 dark:border-blue-800 cursor-pointer"
                                                                >
                                                                    <div className="flex items-center gap-2 font-bold text-blue-900 dark:text-blue-300 text-sm">
                                                                        <Calendar className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                                                                        <span>本月官方月報 (Excel)</span>
                                                                    </div>
                                                                    <p className="text-xs text-blue-700/80 dark:text-blue-400/80 mt-1 pl-6">
                                                                        標準格式月度巡檢統計與報表
                                                                    </p>
                                                                </button>
                                                            </div>

                                                            {/* Cancel Button */}
                                                            <div className="p-4 pt-0">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setShowExportMenu(false)}
                                                                    className="w-full py-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-2xl text-sm font-bold transition-colors cursor-pointer"
                                                                >
                                                                    取消
                                                                </button>
                                                            </div>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        <div className="hidden sm:block w-px h-8 bg-slate-200 mx-1"></div>

                                        <button
                                            onClick={() => {
                                                setShowArchived(false);
                                                setSearchParams({}, { replace: true });
                                                // useEffect will catch this and set isSearchActive(false) and searchTerm('')
                                            }}
                                            className="flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl font-bold transition-colors whitespace-nowrap text-sm shadow-md shadow-slate-200"
                                        >
                                            <ChevronRight className="w-4 h-4 rotate-180" />
                                            {t('backToDashboard')}
                                        </button>
                                    </div>
                                </div>

                                {/* Filter Controls */}
                                {showFilters && (
                                    <div className="bg-white p-4 md:p-6 rounded-2xl shadow-sm border border-slate-200 animate-in fade-in slide-in-from-top-2 duration-200">
                                        <h3 className="text-sm font-bold text-slate-700 mb-4 flex items-center gap-2">
                                            <Filter className="w-4 h-4" />
                                            {t('filterCriteria')}
                                        </h3>

                                        <div className="flex flex-col gap-4">
                                            {/* Date Range Start */}
                                            <div className="w-full overflow-hidden">
                                                <label className="text-xs font-bold text-slate-700 mb-1 block">{t('startDate')}</label>
                                                <input
                                                    type="date"
                                                    value={dateRange.start}
                                                    onChange={(e) => setDateRange(prev => ({ ...prev, start: e.target.value }))}
                                                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-base font-bold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                                                    style={{ fontSize: '16px', boxSizing: 'border-box' }}
                                                />
                                            </div>
                                            {/* Date Range End */}
                                            <div className="w-full overflow-hidden">
                                                <label className="text-xs font-bold text-slate-700 mb-1 block">{t('endDate')}</label>
                                                <input
                                                    type="date"
                                                    value={dateRange.end}
                                                    onChange={(e) => setDateRange(prev => ({ ...prev, end: e.target.value }))}
                                                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-base font-bold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                                                    style={{ fontSize: '16px', boxSizing: 'border-box' }}
                                                />
                                            </div>

                                            {/* Equipment Name Filter */}
                                            <div className="w-full overflow-hidden">
                                                <label className="text-xs font-bold text-slate-700 mb-1 block">{t('equipmentName')}</label>
                                                <input
                                                    type="text"
                                                    placeholder={t('searchEquipmentName')}
                                                    value={locationFilter}
                                                    onChange={(e) => setLocationFilter(e.target.value.toUpperCase())}
                                                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-base font-bold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 uppercase"
                                                    style={{ fontSize: '16px', boxSizing: 'border-box' }}
                                                />
                                            </div>

                                            {/* Keyword Search */}
                                            <div className="w-full overflow-hidden">
                                                <label className="text-xs font-bold text-slate-700 mb-1 block">{t('keywordSearch')}</label>
                                                <input
                                                    type="text"
                                                    placeholder="搜尋條碼、備註、建築物、檢查員、標籤..."
                                                    value={keywordSearch}
                                                    onChange={(e) => setKeywordSearch(e.target.value.toUpperCase())}
                                                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-base font-bold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 uppercase"
                                                    style={{ fontSize: '16px', boxSizing: 'border-box' }}
                                                />
                                            </div>
                                        </div>

                                        {/* Bottom Action Bar: Filter Stats + Clear Button + Export Filtered Button */}
                                        <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3">
                                            <div className="text-xs text-slate-600 dark:text-slate-400 font-medium flex items-center gap-2">
                                                <span>當前篩選結果：</span>
                                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-black bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300">
                                                    共 {flattenedHistory.length} 筆
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                {(dateRange.start || dateRange.end || locationFilter || keywordSearch) && (
                                                    <button
                                                        onClick={() => {
                                                            setDateRange({ start: '', end: '' });
                                                            setLocationFilter('');
                                                            setKeywordSearch('');
                                                        }}
                                                        className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition-colors"
                                                    >
                                                        <X className="w-3.5 h-3.5" />
                                                        {t('clearFilters')}
                                                    </button>
                                                )}
                                                <button
                                                    onClick={handleExportFiltered}
                                                    className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-emerald-200 dark:shadow-none"
                                                    title="只匯出目前篩選之紀錄"
                                                >
                                                    <FileSpreadsheet className="w-4 h-4" />
                                                    <span>匯出篩選結果 (共 {flattenedHistory.length} 筆)</span>
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {/* Column Visibility Panel */}
                                {showColumns && (
                                    <div className="bg-white p-4 md:p-6 rounded-2xl shadow-sm border border-slate-200 animate-in fade-in slide-in-from-top-2 duration-200">
                                        <h3 className="text-sm font-bold text-slate-700 mb-4 flex items-center gap-2">
                                            <LayoutGrid className="w-4 h-4" />
                                            {t('adjustColumns')}
                                        </h3>
                                        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3">
                                            {columnOrder.map((key, index) => {
                                                const label = columnLabels[key as keyof typeof visibleColumns];
                                                const isVisible = visibleColumns[key as keyof typeof visibleColumns];

                                                return (
                                                    <div key={key} className={`flex items-center justify-between px-2 py-2 rounded-xl border transition-all text-sm font-bold ${isVisible
                                                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                                                        : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                                                        }`}>

                                                        {/* Reorder Left */}
                                                        <button
                                                            onClick={(e) => { e.stopPropagation(); moveColumn(index, 'left'); }}
                                                            disabled={index === 0}
                                                            className="p-1 hover:bg-black/10 rounded disabled:opacity-30 disabled:hover:bg-transparent"
                                                        >
                                                            <ChevronRight className="w-3 h-3 rotate-180" />
                                                        </button>

                                                        {/* Toggle Visibility */}
                                                        <button
                                                            onClick={() => toggleColumn(key as keyof typeof visibleColumns)}
                                                            className="flex-1 flex items-center justify-center gap-2 text-center truncate px-2"
                                                        >
                                                            <span>{label}</span>
                                                            {isVisible && <Check className="w-3 h-3" />}
                                                        </button>

                                                        {/* Reorder Right */}
                                                        <button
                                                            onClick={(e) => { e.stopPropagation(); moveColumn(index, 'right'); }}
                                                            disabled={index === columnOrder.length - 1}
                                                            className="p-1 hover:bg-black/10 rounded disabled:opacity-30 disabled:hover:bg-transparent"
                                                        >
                                                            <ChevronRight className="w-3 h-3" />
                                                        </button>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

                                {/* Table */}
                                <div className="flex-1 overflow-y-auto custom-scrollbar">
                                    <Suspense fallback={<div className="py-20 flex justify-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div></div>}>
                                        <HistoryTable
                                            data={flattenedHistory}
                                            onViewDetails={(item) => setActiveModal({ type: 'INSPECTION', item })}
                                            onViewRecheck={(item) => setActiveModal({ type: 'RECHECK', item })}
                                            visibleColumns={visibleColumns}
                                            systemSettings={systemSettings}
                                            isAdmin={isAdmin}
                                            isGuest={user.isGuest}
                                            onDelete={handleDeleteReport}
                                        />
                                    </Suspense>
                                </div>
                            </div>
                        </div>
                    )}


                    {/* Active Details Modal */}
                    {
                        activeModal && (
                            <div className="fixed inset-0 bg-slate-900/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-200">
                                <div className={`bg-white rounded-3xl w-full ${settingsTab === 'DECLARATION' ? 'max-w-2xl' : 'max-w-lg'} shadow-2xl overflow-hidden transform transition-all scale-100 flex flex-col max-h-[88vh]`}>
                                    {/* Modal Header */}
                                    <div className={`p-6 border-b flex justify-between items-center shrink-0 ${activeModal.type === 'INSPECTION' ? 'bg-blue-50 border-blue-100' : 'bg-red-50 border-red-100'}`}>
                                        <h3 className={`font-bold text-lg flex items-center gap-2 flex-wrap ${activeModal.type === 'INSPECTION' ? 'text-blue-800' : 'text-red-800'}`}>
                                            {activeModal.type === 'INSPECTION' ? <ClipboardList className="w-6 h-6" /> : <AlertTriangle className="w-6 h-6" />}
                                            <span>{activeModal.type === 'INSPECTION' ? '詳細查檢紀錄' : '異常複檢資訊'}</span>
                                            {activeModal.item?.isForced && (
                                                <span
                                                    className="px-2.5 py-0.5 bg-amber-500/10 text-amber-700 border border-amber-300 rounded-full text-xs font-bold"
                                                    title={activeModal.item.forcedFromDueDate ? `原定到期日: ${new Date(activeModal.item.forcedFromDueDate).toLocaleDateString('zh-TW')}` : '提前強制檢查'}
                                                >
                                                    ⚡提前
                                                </span>
                                            )}
                                        </h3>
                                        <button
                                            onClick={() => setActiveModal(null)}
                                            className={`p-2 rounded-full transition-colors ${activeModal.type === 'INSPECTION' ? 'hover:bg-blue-100 text-blue-500' : 'hover:bg-red-100 text-red-500'}`}
                                        >
                                            <X className="w-6 h-6" />
                                        </button>
                                    </div>

                                    {/* Modal Content */}
                                    <div className="p-0 overflow-y-auto custom-scrollbar flex-1">
                                        {activeModal.item?.isForced && (
                                            <div className="m-4 p-3 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-800 font-medium flex items-center gap-2">
                                                <span>⚡ <strong>提前強制檢查紀錄</strong>：此設備在週期未到期前執行提前檢查{activeModal.item.forcedFromDueDate ? `（原定到期日：${new Date(activeModal.item.forcedFromDueDate).toLocaleDateString('zh-TW')}）` : ''}，下次檢查週期已依當天重算。</span>
                                            </div>
                                        )}
                                        {activeModal.type === 'INSPECTION' ? (
                                            <div className="p-0">
                                                {/* Inspection Table View */}
                                                <table className="w-full text-sm">
                                                    <thead className="bg-slate-50 text-slate-700 font-bold sticky top-0 z-10 shadow-sm">
                                                        <tr>
                                                            <th className="px-4 py-3 text-left border-b border-slate-200 whitespace-nowrap bg-slate-50">查檢項目</th>
                                                            <th className="px-4 py-3 text-center border-b border-slate-200 whitespace-nowrap bg-slate-50">標準</th>
                                                            <th className="px-4 py-3 text-center border-b border-slate-200 whitespace-nowrap bg-slate-50">結果</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-slate-100">
                                                        {activeModal.item.checkResults
                                                            ?.filter((res: any) => res.name && res.name.trim()) // Only show items with valid names
                                                            .map((res: any, idx: number) => {
                                                                let displayValue = '';
                                                                if (res.value === 'true' || res.value === true) displayValue = '正常';
                                                                else if (res.value === 'false' || res.value === false) displayValue = '異常';
                                                                else if (res.threshold) displayValue = `${res.value}${res.unit || ''}`;
                                                                else displayValue = res.value === 'true' ? '正常' : res.value === 'false' ? '異常' : res.value;

                                                                if (displayValue === 'true') displayValue = '正常';
                                                                if (displayValue === 'false') displayValue = '異常';
                                                                if (!isNaN(Number(res.value)) && res.unit && !displayValue.includes(res.unit)) displayValue += res.unit;
                                                                if (res.status === 'Normal') {
                                                                    displayValue = res.value ? '正常' : '異常';
                                                                    if (res.value && !isNaN(Number(res.value))) displayValue = `${res.value}${res.unit || ''}`;
                                                                }

                                                                const isRed = res.value === false || res.status === 'Abnormal' || res.status === '異常';

                                                                return (
                                                                    <tr key={idx} className="hover:bg-slate-50 transition-colors">
                                                                        <td className="px-4 py-3 text-slate-800 font-medium">{res.name}</td>
                                                                        <td className="px-4 py-3 text-center text-slate-600 font-mono text-xs bg-slate-50/50 align-middle">
                                                                            {(() => {
                                                                                if (!res.threshold || res.threshold === '-') return '-';
                                                                                // Convert text operators to symbols
                                                                                let formatted = res.threshold
                                                                                    .replace(/\blt\b/gi, '<')
                                                                                    .replace(/\blte\b/gi, '≤')
                                                                                    .replace(/\bgt\b/gi, '>')
                                                                                    .replace(/\bgte\b/gi, '≥')
                                                                                    .replace(/&lt;/g, '<')
                                                                                    .replace(/&gt;/g, '>')
                                                                                    .replace(/&le;/g, '≤')
                                                                                    .replace(/&ge;/g, '≥');
                                                                                return formatted;
                                                                            })()}
                                                                        </td>
                                                                        <td className={`px-4 py-3 text-center font-bold align-middle ${isRed ? 'text-red-700' : 'text-emerald-700'}`}>
                                                                            <div className="flex justify-center items-center gap-2">
                                                                                {isRed && <AlertTriangle className="w-4 h-4" />}
                                                                                {displayValue}
                                                                                {!isRed && <CheckCircle className="w-4 h-4 opacity-50" />}
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                );
                                                            })}
                                                    </tbody>
                                                </table>
                                            </div>
                                        ) : (
                                            <div className="p-6 space-y-4">
                                                {/* Recheck Info View */}
                                                {/* Recheck Info View */}
                                                {/* Recheck Info View */}
                                                {(() => {
                                                    const isFixed = activeModal.item.status === 'Fixed' || activeModal.item.status === '已改善' || !!activeModal.item.repairDate;

                                                    // Match corresponding abnormalRecord as fallback for photos/notes
                                                    const matchedAbnormalRecord = abnormalRecords.find(r =>
                                                        r.equipmentId === activeModal.item.equipmentId &&
                                                        (isFixed ? r.status === 'fixed' : r.status === 'pending')
                                                    ) || abnormalRecords.find(r => r.equipmentId === activeModal.item.equipmentId);

                                                    const abnormalPhoto = activeModal.item.abnormalPhotoUrl || activeModal.item.photoUrl || matchedAbnormalRecord?.abnormalPhotoUrl || matchedAbnormalRecord?.photoUrl;
                                                    const repairPhoto = activeModal.item.repairPhotoUrl || matchedAbnormalRecord?.fixedPhotoUrl;

                                                    // Use preserved abnormalItems if available, otherwise try to detect from checkResults
                                                    const abnormalItems = activeModal.item.abnormalItems?.join('、') ||
                                                        matchedAbnormalRecord?.abnormalItems?.join('、') ||
                                                        activeModal.item.checkResults
                                                            ?.filter((res: any) => res.value === false || res.value === 'false' || res.status === 'Abnormal' || res.status === '異常')
                                                            .map((res: any) => res.name)
                                                            .join('、') || '未指定異常項目';

                                                    return (
                                                        <div className="space-y-4">
                                                            {/* Status Banner */}
                                                            <div className={`${isFixed ? 'bg-emerald-50 border-emerald-100' : 'bg-red-50 border-red-100'} p-4 rounded-xl border flex items-start gap-3`}>
                                                                <Info className={`w-5 h-5 ${isFixed ? 'text-emerald-500' : 'text-red-500'} shrink-0 mt-0.5`} />
                                                                <div>
                                                                    <p className={`font-bold ${isFixed ? 'text-emerald-800' : 'text-red-800'} mb-1`}>異常處理狀態</p>
                                                                    <p className={`text-sm ${isFixed ? 'text-emerald-700' : 'text-red-700'}`}>
                                                                        {isFixed ? '已完成改善' : '待處理'}
                                                                    </p>
                                                                </div>
                                                            </div>

                                                            {/* Single Unified Card */}
                                                            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-4">
                                                                {/* Discovery Date */}
                                                                <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
                                                                    <Calendar className="w-4 h-4 text-slate-400 mt-1 shrink-0" />
                                                                    <div className="flex-1">
                                                                        <label className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">發現日期</label>
                                                                        <div className="font-mono text-sm font-bold text-slate-700">
                                                                            {activeModal.item.inspectionDate
                                                                                ? new Date(activeModal.item.inspectionDate).toLocaleDateString(language)
                                                                                : new Date(activeModal.item.date).toLocaleDateString(language)
                                                                            }
                                                                        </div>
                                                                    </div>
                                                                </div>

                                                                {/* Abnormal Items */}
                                                                <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
                                                                    <AlertTriangle className="w-4 h-4 text-red-500 mt-1 shrink-0" />
                                                                    <div className="flex-1">
                                                                        <label className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">異常項目歸類</label>
                                                                        <div className="text-sm font-bold text-slate-700">{abnormalItems}</div>
                                                                    </div>
                                                                </div>

                                                                {/* Abnormal Description */}
                                                                <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
                                                                    <FileText className="w-4 h-4 text-slate-400 mt-1 shrink-0" />
                                                                    <div className="flex-1">
                                                                        <label className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">異常情況描述</label>
                                                                        <div className="text-sm text-slate-700 leading-relaxed">{activeModal.item.notes || '-'}</div>
                                                                    </div>
                                                                </div>

                                                                {/* Repair Date */}
                                                                <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
                                                                    <Calendar className={`w-4 h-4 mt-1 shrink-0 ${activeModal.item.repairDate ? 'text-emerald-500' : 'text-slate-400'}`} />
                                                                    <div className="flex-1">
                                                                        <label className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">修復完成日期</label>
                                                                        <div className={`font-mono text-sm font-bold ${activeModal.item.repairDate ? 'text-emerald-600' : 'text-slate-400'}`}>
                                                                            {activeModal.item.repairDate
                                                                                ? new Date(activeModal.item.repairDate).toLocaleDateString(language)
                                                                                : '尚未修復'
                                                                            }
                                                                        </div>
                                                                    </div>
                                                                </div>

                                                                {/* Repair Notes */}
                                                                <div className="flex items-start gap-3">
                                                                    <FileText className="w-4 h-4 text-slate-400 mt-1 shrink-0" />
                                                                    <div className="flex-1">
                                                                        <label className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">修復處置說明</label>
                                                                        <div className="text-sm text-slate-700 leading-relaxed">{activeModal.item.repairNotes || '-'}</div>
                                                                    </div>
                                                                </div>

                                                                {/* 異常現場照片 & 改善後照片對比 (固定顯示) */}
                                                                <div className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-3">
                                                                    <div className="bg-red-50/50 border border-red-200 rounded-xl p-2.5 text-center">
                                                                        <span className="block text-[11px] font-extrabold text-red-700 mb-1.5">異常現場照片</span>
                                                                        {abnormalPhoto ? (
                                                                            <a href={abnormalPhoto} target="_blank" rel="noreferrer" title="點擊放大檢視">
                                                                                <img
                                                                                    src={abnormalPhoto}
                                                                                    alt="異常現場照片"
                                                                                    className="w-full h-28 object-contain rounded-lg bg-white border border-red-100 mx-auto hover:opacity-90 transition-opacity"
                                                                                />
                                                                            </a>
                                                                        ) : (
                                                                            <div className="h-28 flex items-center justify-center text-xs font-bold text-slate-400 bg-white/70 rounded-lg border border-dashed border-red-200">
                                                                                無照片
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                    <div className="bg-emerald-50/50 border border-emerald-200 rounded-xl p-2.5 text-center">
                                                                        <span className="block text-[11px] font-extrabold text-emerald-700 mb-1.5">改善後照片</span>
                                                                        {repairPhoto ? (
                                                                            <a href={repairPhoto} target="_blank" rel="noreferrer" title="點擊放大檢視">
                                                                                <img
                                                                                    src={repairPhoto}
                                                                                    alt="改善後照片"
                                                                                    className="w-full h-28 object-contain rounded-lg bg-white border border-emerald-100 mx-auto hover:opacity-90 transition-opacity"
                                                                                />
                                                                            </a>
                                                                        ) : (
                                                                            <div className="h-28 flex items-center justify-center text-xs font-bold text-slate-400 bg-white/70 rounded-lg border border-dashed border-emerald-200">
                                                                                {isFixed ? '無照片' : '待修復上傳'}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    );
                                                })()}
                                            </div>
                                        )}
                                    </div>

                                    {/* Modal Footer */}
                                    <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end shrink-0">
                                        <button
                                            onClick={() => setActiveModal(null)}
                                            className="px-6 py-2.5 bg-slate-800 text-white rounded-xl font-bold hover:bg-slate-700 active:scale-95 transition-all shadow-lg shadow-slate-200"
                                        >
                                            關閉視窗
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )
                    }

                    {/* FAB (Quick Equipment Map Locator - Positioned right above Barcode Scan FAB) */}
                    {(!user.isGuest ? (isAdmin || systemSettings?.allowInspectorEquipmentLocator !== false) : systemSettings?.allowGuestEquipmentLocator === true) && (
                        <button
                            onClick={() => setIsEquipmentLocatorOpen(true)}
                            className="fixed bottom-[6.5rem] right-8 w-14 h-14 rounded-full shadow-2xl flex items-center justify-center text-white bg-gradient-to-br from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 hover:scale-105 active:scale-95 transition-all z-30 ring-4 ring-white/50 cursor-pointer"
                            title="找尋設備"
                            aria-label="找尋設備"
                        >
                            <MapPinned className="w-6 h-6" />
                        </button>
                    )}

                    {/* FAB (One-Off Barcode Scan -> Single Equipment Inspection Modal -> Return directly to Dashboard) */}
                    {(!user.isGuest
                        ? (isAdmin || (systemSettings?.allowInspectorStartInspection !== false && systemSettings?.allowInspectorListInspection !== false))
                        : systemSettings?.allowGuestStartInspection === true) && (
                        <button
                            onClick={() => setIsOneOffScanOpen(true)}
                            className="fixed bottom-8 right-8 w-14 h-14 rounded-full shadow-2xl flex items-center justify-center text-white hover:scale-105 active:scale-95 transition-all z-30 ring-4 ring-white/50 cursor-pointer"
                            style={{ backgroundColor: THEME_COLORS.primary }}
                            title="單次掃描條碼點檢"
                            aria-label="單次掃描條碼點檢"
                        >
                            <ScanLine className="w-6 h-6" />
                        </button>
                    )}

                    {/* Health Modal */}
                    {
                        isHealthModalOpen && (() => {
                            const canEditHealth = !user.isGuest && (isAdmin || systemSettings?.allowInspectorEditHealth !== false);
                            const canDeleteHealth = !user.isGuest && (isAdmin || systemSettings?.allowInspectorDeleteHealth !== false);
                            const todayStart = new Date();
                            todayStart.setHours(0, 0, 0, 0);
                            const todayYMD = `${todayStart.getFullYear()}-${String(todayStart.getMonth() + 1).padStart(2, '0')}-${String(todayStart.getDate()).padStart(2, '0')}`;

                            const enrichedHealthIndicators = healthIndicators
                                .map((indicator) => {
                                    const end = new Date(indicator.endDate);
                                    end.setHours(0, 0, 0, 0);
                                    const diffMs = end.getTime() - todayStart.getTime();
                                    const remainingDays = isNaN(diffMs) ? 0 : Math.ceil(diffMs / (1000 * 60 * 60 * 24));
                                    const tier: 'EXPIRED' | 'WARNING' | 'SAFE' =
                                        remainingDays < 0 ? 'EXPIRED' : remainingDays <= 90 ? 'WARNING' : 'SAFE';

                                    let remainingPct = tier === 'EXPIRED' ? 0 : Math.min(100, Math.max(4, Math.round((remainingDays / 1095) * 100)));
                                    if (indicator.startDate) {
                                        const start = new Date(indicator.startDate);
                                        start.setHours(0, 0, 0, 0);
                                        const totalMs = end.getTime() - start.getTime();
                                        if (!isNaN(totalMs) && totalMs > 0) {
                                            remainingPct = Math.min(100, Math.max(0, Math.round((diffMs / totalMs) * 100)));
                                        }
                                    }

                                    return { indicator, remainingDays, tier, remainingPct };
                                })
                                .sort((a, b) => a.remainingDays - b.remainingDays);

                            const expiredCount = enrichedHealthIndicators.filter(x => x.tier === 'EXPIRED').length;
                            const warningCount = enrichedHealthIndicators.filter(x => x.tier === 'WARNING').length;
                            const safeCount = enrichedHealthIndicators.filter(x => x.tier === 'SAFE').length;

                            const buildingSuggestions = Array.from(
                                new Set([
                                    ...equipment.map(e => e.buildingName).filter(Boolean),
                                    ...healthIndicators.map(h => h.buildingName).filter(Boolean)
                                ])
                            );
                            const equipNameSuggestions = Array.from(
                                new Set([
                                    ...equipment.map(e => e.name).filter(Boolean),
                                    ...healthIndicators.map(h => h.equipmentName).filter(Boolean)
                                ])
                            );

                            const applyPresetYears = (yearsToAdd: number) => {
                                const baseStr = editingHealthIndicator?.startDate || todayYMD;
                                const base = new Date(baseStr);
                                if (isNaN(base.getTime())) return;
                                const nextEnd = new Date(base);
                                nextEnd.setFullYear(nextEnd.getFullYear() + yearsToAdd);
                                const endStr = `${nextEnd.getFullYear()}-${String(nextEnd.getMonth() + 1).padStart(2, '0')}-${String(nextEnd.getDate()).padStart(2, '0')}`;
                                setEditingHealthIndicator(prev => ({
                                    ...prev!,
                                    startDate: baseStr,
                                    endDate: endStr
                                }));
                            };

                            return (
                            <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-200">
                                <div className="bg-slate-50 border border-slate-300 rounded-xl w-full max-w-lg shadow-2xl overflow-hidden transform transition-all scale-100 flex flex-col max-h-[85vh]">
                                    {/* Header */}
                                    <div className="p-5 border-b border-slate-200 flex justify-between items-center bg-white shrink-0">
                                        <h3 className="font-extrabold text-lg text-slate-900 flex items-center gap-2.5 tracking-tight">
                                            <span className="w-8 h-8 rounded-lg bg-rose-50 border border-rose-200/80 text-rose-600 flex items-center justify-center">
                                                <Clock className="w-4 h-4" />
                                            </span>
                                            {t('healthIndicatorSettings')}
                                        </h3>
                                        <button onClick={() => setIsHealthModalOpen(false)} className="p-1.5 hover:bg-slate-100 rounded-lg transition-colors">
                                            <X className="w-5 h-5 text-slate-500" />
                                        </button>
                                    </div>

                                    {/* Content */}
                                    <div ref={healthModalContentRef} className="p-5 sm:p-6 overflow-y-auto custom-scrollbar flex-1">
                                        <div className="space-y-5">
                                            <div className="flex flex-wrap justify-between items-center gap-2">
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    <h4 className="font-bold text-slate-700 mr-1">{t('indicatorList')}</h4>
                                                    {expiredCount > 0 && (
                                                        <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-red-50 text-red-600 border border-red-200">
                                                            逾期 {expiredCount}
                                                        </span>
                                                    )}
                                                    {warningCount > 0 && (
                                                        <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-50 text-amber-700 border border-amber-300">
                                                            即將到期 {warningCount}
                                                        </span>
                                                    )}
                                                    {safeCount > 0 && (
                                                        <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                            正常 {safeCount}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    {healthIndicators.length > 0 && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                if (expandedHealthIds.size === healthIndicators.length) {
                                                                    setExpandedHealthIds(new Set());
                                                                } else {
                                                                    setExpandedHealthIds(new Set(healthIndicators.map(i => i.id)));
                                                                }
                                                            }}
                                                            className="px-2.5 py-1 text-xs font-bold text-slate-600 hover:text-slate-800 hover:bg-slate-100 bg-white rounded-lg transition-all border border-slate-200 cursor-pointer"
                                                        >
                                                            {expandedHealthIds.size === healthIndicators.length ? '全部閉合' : '全部展開'}
                                                        </button>
                                                    )}
                                                    {canEditHealth && (
                                                        <button
                                                            onClick={() => setEditingHealthIndicator({ startDate: todayYMD } as HealthIndicator)}
                                                            className="px-3.5 py-1.5 bg-red-600 text-white rounded-xl text-xs md:text-sm font-bold hover:bg-red-700 transition-colors flex items-center gap-1 shadow-sm shadow-red-200 cursor-pointer"
                                                        >
                                                            <Plus className="w-4 h-4" /> {t('addIndicator')}
                                                        </button>
                                                    )}
                                                </div>
                                            </div>

                                            {editingHealthIndicator && (
                                                <div className="bg-white p-5 md:p-6 rounded-3xl border border-slate-200 shadow-xl mb-4 animate-in fade-in slide-in-from-top-2 relative space-y-4">
                                                    {/* Header */}
                                                    <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                                                        <h5 className="font-bold text-slate-800 flex items-center gap-2 text-base">
                                                            <Edit2 className="w-4 h-4 text-indigo-600" />
                                                            {editingHealthIndicator.id ? t('editIndicator') : t('addIndicator')}
                                                        </h5>
                                                        <span className="text-xs px-2.5 py-1 rounded-full bg-slate-100 font-bold text-slate-500">
                                                            {editingHealthIndicator.id ? '編修中' : '新增中'}
                                                        </span>
                                                    </div>

                                                    {/* 區域 1: 基本資料與效期 */}
                                                    <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4">
                                                        <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
                                                            <div className="flex items-center gap-2">
                                                                <div className="w-2 h-2 rounded-full bg-blue-500" />
                                                                <span className="font-bold text-slate-700 text-sm">基本資料與效期</span>
                                                            </div>
                                                            <span className="text-[11px] font-semibold text-slate-400">
                                                                場所與設備名稱皆可自由輸入或下拉快選
                                                            </span>
                                                        </div>

                                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                                                            {/* 查檢場所名稱：支援自由輸入 + 下拉快選 */}
                                                            <div className="space-y-1 relative">
                                                                <label className="text-xs font-bold text-slate-600 flex items-center gap-1">
                                                                    <Building2 className="w-3.5 h-3.5 text-slate-400" />
                                                                    {t('buildingName')}
                                                                </label>
                                                                <div className="relative">
                                                                    <input
                                                                        type="text"
                                                                        autoComplete="off"
                                                                        value={editingHealthIndicator.buildingName || ''}
                                                                        onFocus={() => setOpenHealthCombo('building')}
                                                                        onBlur={() => setTimeout(() => setOpenHealthCombo(prev => (prev === 'building' ? null : prev)), 160)}
                                                                        onChange={e => {
                                                                            setEditingHealthIndicator(prev => ({ ...prev!, buildingName: e.target.value }));
                                                                            setOpenHealthCombo('building');
                                                                        }}
                                                                        className="w-full pl-3 pr-14 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-bold text-slate-700 text-sm"
                                                                        placeholder="可自行輸入或下拉選擇"
                                                                    />
                                                                    <div className="absolute inset-y-0 right-1.5 flex items-center gap-0.5">
                                                                        {editingHealthIndicator.buildingName && (
                                                                            <button
                                                                                type="button"
                                                                                onMouseDown={e => e.preventDefault()}
                                                                                onClick={() => setEditingHealthIndicator(prev => ({ ...prev!, buildingName: '' }))}
                                                                                className="p-1 text-slate-400 hover:text-slate-600 rounded-md cursor-pointer"
                                                                                title="清除重填"
                                                                            >
                                                                                <X className="w-3.5 h-3.5" />
                                                                            </button>
                                                                        )}
                                                                        {buildingSuggestions.length > 0 && (
                                                                            <button
                                                                                type="button"
                                                                                onMouseDown={e => e.preventDefault()}
                                                                                onClick={() => setOpenHealthCombo(prev => (prev === 'building' ? null : 'building'))}
                                                                                className="p-1 text-slate-400 hover:text-blue-600 rounded-md cursor-pointer"
                                                                                title="展開既有場所快選"
                                                                            >
                                                                                <ChevronDown className={`w-4 h-4 transition-transform duration-150 ${openHealthCombo === 'building' ? 'rotate-180 text-blue-600' : ''}`} />
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                                {openHealthCombo === 'building' && buildingSuggestions.length > 0 && (
                                                                    <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden z-30">
                                                                        <div className="px-2.5 py-1.5 bg-slate-50 border-b border-slate-100 text-[10px] font-bold text-slate-400">
                                                                            點選既有場所，或直接在框內輸入新名稱
                                                                        </div>
                                                                        <div className="max-h-40 overflow-y-auto divide-y divide-slate-50">
                                                                            {buildingSuggestions.map((b) => (
                                                                                <button
                                                                                    key={b}
                                                                                    type="button"
                                                                                    onMouseDown={e => e.preventDefault()}
                                                                                    onClick={() => {
                                                                                        setEditingHealthIndicator(prev => ({ ...prev!, buildingName: b }));
                                                                                        setOpenHealthCombo(null);
                                                                                    }}
                                                                                    className={`w-full px-3 py-2 text-left text-xs font-bold transition-colors cursor-pointer ${
                                                                                        editingHealthIndicator.buildingName === b
                                                                                            ? 'bg-blue-50 text-blue-700'
                                                                                            : 'text-slate-700 hover:bg-slate-50'
                                                                                    }`}
                                                                                >
                                                                                    {b}
                                                                                </button>
                                                                            ))}
                                                                        </div>
                                                                    </div>
                                                                )}
                                                            </div>

                                                            {/* 設備名稱：支援自由輸入（如藥劑效期、校正項目）+ 下拉快選 */}
                                                            <div className="space-y-1 relative">
                                                                <label className="text-xs font-bold text-slate-600 flex items-center gap-1">
                                                                    <Tag className="w-3.5 h-3.5 text-slate-400" />
                                                                    {t('equipmentName')}
                                                                </label>
                                                                <div className="relative">
                                                                    <input
                                                                        type="text"
                                                                        autoComplete="off"
                                                                        value={editingHealthIndicator.equipmentName || ''}
                                                                        onFocus={() => setOpenHealthCombo('equip')}
                                                                        onBlur={() => setTimeout(() => setOpenHealthCombo(prev => (prev === 'equip' ? null : prev)), 160)}
                                                                        onChange={e => {
                                                                            setEditingHealthIndicator(prev => ({ ...prev!, equipmentName: e.target.value }));
                                                                            setOpenHealthCombo('equip');
                                                                        }}
                                                                        className="w-full pl-3 pr-14 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-bold text-slate-700 text-sm"
                                                                        placeholder="可自行輸入或下拉選擇"
                                                                    />
                                                                    <div className="absolute inset-y-0 right-1.5 flex items-center gap-0.5">
                                                                        {editingHealthIndicator.equipmentName && (
                                                                            <button
                                                                                type="button"
                                                                                onMouseDown={e => e.preventDefault()}
                                                                                onClick={() => setEditingHealthIndicator(prev => ({ ...prev!, equipmentName: '' }))}
                                                                                className="p-1 text-slate-400 hover:text-slate-600 rounded-md cursor-pointer"
                                                                                title="清除重填"
                                                                            >
                                                                                <X className="w-3.5 h-3.5" />
                                                                            </button>
                                                                        )}
                                                                        {equipNameSuggestions.length > 0 && (
                                                                            <button
                                                                                type="button"
                                                                                onMouseDown={e => e.preventDefault()}
                                                                                onClick={() => setOpenHealthCombo(prev => (prev === 'equip' ? null : 'equip'))}
                                                                                className="p-1 text-slate-400 hover:text-blue-600 rounded-md cursor-pointer"
                                                                                title="展開既有項目快選"
                                                                            >
                                                                                <ChevronDown className={`w-4 h-4 transition-transform duration-150 ${openHealthCombo === 'equip' ? 'rotate-180 text-blue-600' : ''}`} />
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                                {openHealthCombo === 'equip' && equipNameSuggestions.length > 0 && (
                                                                    <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden z-30">
                                                                        <div className="px-2.5 py-1.5 bg-slate-50 border-b border-slate-100 text-[10px] font-bold text-slate-400">
                                                                            點選既有設備，或直接輸入自訂項目（如：水帶耐壓測試）
                                                                        </div>
                                                                        <div className="max-h-40 overflow-y-auto divide-y divide-slate-50">
                                                                            {equipNameSuggestions.map((n) => (
                                                                                <button
                                                                                    key={n}
                                                                                    type="button"
                                                                                    onMouseDown={e => e.preventDefault()}
                                                                                    onClick={() => {
                                                                                        setEditingHealthIndicator(prev => ({ ...prev!, equipmentName: n }));
                                                                                        setOpenHealthCombo(null);
                                                                                    }}
                                                                                    className={`w-full px-3 py-2 text-left text-xs font-bold transition-colors cursor-pointer ${
                                                                                        editingHealthIndicator.equipmentName === n
                                                                                            ? 'bg-blue-50 text-blue-700'
                                                                                            : 'text-slate-700 hover:bg-slate-50'
                                                                                    }`}
                                                                                >
                                                                                    {n}
                                                                                </button>
                                                                            ))}
                                                                        </div>
                                                                    </div>
                                                                )}
                                                            </div>
                                                            <div className="space-y-1">
                                                                <label className="text-xs font-bold text-slate-600 flex items-center gap-1">
                                                                    <Calendar className="w-3.5 h-3.5 text-blue-500" />
                                                                    {t('validityStartDate')}（起始日）
                                                                </label>
                                                                <input
                                                                    type="date"
                                                                    value={editingHealthIndicator.startDate || ''}
                                                                    onChange={e => setEditingHealthIndicator(prev => ({ ...prev!, startDate: e.target.value }))}
                                                                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-bold text-slate-700 text-sm"
                                                                />
                                                            </div>
                                                            <div className="space-y-1">
                                                                <div className="flex items-center justify-between gap-1 flex-wrap">
                                                                    <label className="text-xs font-bold text-slate-600 flex items-center gap-1">
                                                                        <Calendar className="w-3.5 h-3.5 text-rose-500" />
                                                                        {t('validityEndDate')}（到期日）
                                                                    </label>
                                                                    <div className="flex items-center gap-1">
                                                                        {[1, 3, 5, 10].map((yr) => (
                                                                            <button
                                                                                key={yr}
                                                                                type="button"
                                                                                onClick={() => applyPresetYears(yr)}
                                                                                className="px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 transition-colors cursor-pointer"
                                                                                title={`從起始日往後自動推算 ${yr} 年`}
                                                                            >
                                                                                +{yr}年
                                                                            </button>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                                <input
                                                                    type="date"
                                                                    value={editingHealthIndicator.endDate || ''}
                                                                    onChange={e => setEditingHealthIndicator(prev => ({ ...prev!, endDate: e.target.value }))}
                                                                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition-all font-bold text-slate-700 text-sm"
                                                                />
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* 區域 2: 設備更換 / 效期更新 */}
                                                    {editingHealthIndicator.id ? (
                                                        <div className="bg-gradient-to-br from-emerald-50/80 via-white to-teal-50/40 border-2 border-emerald-300 rounded-2xl p-4 shadow-sm relative">
                                                            <div className="flex items-center justify-between mb-3">
                                                                <div className="flex items-center gap-2">
                                                                    <RefreshCw className="w-4 h-4 text-emerald-600" />
                                                                    <span className="font-bold text-emerald-800 text-sm">
                                                                        設備更換 / 效期更新
                                                                    </span>
                                                                </div>
                                                                <span className="text-[10px] bg-emerald-100 text-emerald-700 font-bold px-2 py-0.5 rounded-full">
                                                                    自動留存履歷
                                                                </span>
                                                            </div>

                                                            <div className="space-y-2">
                                                                <div className="flex flex-wrap items-center gap-2">
                                                                    <div className="flex-1 min-w-[180px]">
                                                                        <input
                                                                            type="date"
                                                                            value={editingHealthIndicator.replacementDate || ''}
                                                                            onChange={e => {
                                                                                const val = e.target.value;
                                                                                setEditingHealthIndicator(prev => ({ ...prev!, replacementDate: val }));
                                                                            }}
                                                                            className="w-full px-3 py-2 rounded-xl border-2 border-emerald-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition-all font-bold text-slate-800 text-sm shadow-inner"
                                                                        />
                                                                    </div>

                                                                    {/* 設為今日按鈕 */}
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleApplyReplacementCycle(todayYMD)}
                                                                        className="px-3 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 active:scale-95 transition-all flex items-center gap-1 shadow-sm shrink-0 cursor-pointer"
                                                                    >
                                                                        <Calendar className="w-3.5 h-3.5" /> 設為今日
                                                                    </button>

                                                                    {/* 清除更換日 */}
                                                                    {editingHealthIndicator.replacementDate && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => setEditingHealthIndicator(prev => ({ ...prev!, replacementDate: '' }))}
                                                                            className="px-2.5 py-2 text-slate-400 hover:text-slate-600 text-xs font-semibold hover:bg-slate-100 rounded-xl transition-all shrink-0 cursor-pointer"
                                                                        >
                                                                            清除
                                                                        </button>
                                                                    )}
                                                                </div>

                                                                {editingHealthIndicator.replacementDate && (
                                                                    <div className="mt-2 text-xs bg-emerald-100/70 border border-emerald-200 text-emerald-800 rounded-xl p-2.5 flex items-center justify-between">
                                                                        <span className="flex items-center gap-1.5 font-bold">
                                                                            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                                                                            已設更換日：{editingHealthIndicator.replacementDate}
                                                                        </span>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleApplyReplacementCycle()}
                                                                            className="text-[11px] underline font-bold text-emerald-700 hover:text-emerald-900 shrink-0 cursor-pointer"
                                                                        >
                                                                            重新推算起訖
                                                                        </button>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                    ) : null}

                                                    {/* Buttons */}
                                                    <div className="flex justify-end items-center gap-2.5 pt-2 border-t border-slate-100">
                                                        <button
                                                            type="button"
                                                            onClick={() => setEditingHealthIndicator(null)}
                                                            className="px-4 py-2 text-slate-500 hover:bg-slate-100 rounded-xl font-bold transition-colors text-sm cursor-pointer"
                                                        >
                                                            {t('cancel')}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                if (!editingHealthIndicator.buildingName || !editingHealthIndicator.equipmentName || !editingHealthIndicator.startDate || !editingHealthIndicator.endDate) {
                                                                    alert(t('fillAllFields'));
                                                                    return;
                                                                }
                                                                handleSaveHealthIndicator();
                                                            }}
                                                            className="px-6 py-2 bg-emerald-600 text-white rounded-xl font-bold hover:bg-emerald-700 active:scale-95 transition-all shadow-md shadow-emerald-200 text-sm flex items-center gap-1.5 cursor-pointer"
                                                        >
                                                            <Save className="w-4 h-4" /> {t('saveSettings')}
                                                        </button>
                                                    </div>
                                                </div>
                                            )}

                                            {/* List View（自動依緊急程度由近到遠排序：已逾期 ➔ 90天內即將到期 ➔ 效期正常） */}
                                            <div className="space-y-3">
                                                {enrichedHealthIndicators.length === 0 ? (
                                                    <div className="text-center py-8 text-slate-400 bg-slate-50 rounded-xl border border-slate-200 border-dashed">
                                                        {t('noHealthIndicators')}
                                                    </div>
                                                ) : (
                                                    <div className="space-y-3">
                                                        {enrichedHealthIndicators.map(({ indicator, remainingDays, tier, remainingPct }, index) => {
                                                            const isExpired = tier === 'EXPIRED';
                                                            const isWarning = tier === 'WARNING';

                                                            const cycleFormatted = formatLifespan(indicator.endDate, t, indicator.startDate);
                                                            const remainingFormatted = formatLifespan(indicator.endDate, t);
                                                            const isExpanded = expandedHealthIds.has(indicator.id);

                                                            const toggleExpand = () => {
                                                                setExpandedHealthIds(prev => {
                                                                    const next = new Set(prev);
                                                                    if (next.has(indicator.id)) {
                                                                        next.delete(indicator.id);
                                                                    } else {
                                                                        next.add(indicator.id);
                                                                    }
                                                                    return next;
                                                                });
                                                            };

                                                            const cardBorderClass = isExpanded
                                                                ? isExpired
                                                                    ? 'border-red-300 ring-2 ring-red-100'
                                                                    : isWarning
                                                                        ? 'border-amber-300 ring-2 ring-amber-100'
                                                                        : 'border-emerald-300 ring-2 ring-emerald-100/70'
                                                                : isExpired
                                                                    ? 'border-red-200 hover:border-red-300'
                                                                    : isWarning
                                                                        ? 'border-amber-300/90 hover:border-amber-400'
                                                                        : 'border-slate-200 hover:border-slate-300';

                                                            const badgeBgClass = isExpired
                                                                ? 'bg-gradient-to-br from-red-500 to-rose-600'
                                                                : isWarning
                                                                    ? 'bg-gradient-to-br from-amber-500 to-orange-500'
                                                                    : 'bg-gradient-to-br from-emerald-500 to-teal-600';

                                                            const statusPillClass = isExpired
                                                                ? 'bg-red-50 border border-red-300 text-red-600'
                                                                : isWarning
                                                                    ? 'bg-amber-50 border border-amber-300 text-amber-800'
                                                                    : 'bg-emerald-50 border border-emerald-200 text-emerald-700';

                                                            const progressBarColor = isExpired
                                                                ? 'bg-red-500'
                                                                : isWarning
                                                                    ? 'bg-amber-500'
                                                                    : 'bg-emerald-500';

                                                            return (
                                                                <div
                                                                    key={indicator.id}
                                                                    className={`bg-white rounded-2xl border transition-all duration-200 overflow-hidden shadow-sm hover:shadow ${cardBorderClass}`}
                                                                >
                                                                    {/* Summary Header (點擊整行展開/閉合) */}
                                                                    <div
                                                                        onClick={toggleExpand}
                                                                        className="p-3.5 flex items-center justify-between gap-2.5 cursor-pointer select-none hover:bg-slate-50/80 transition-colors"
                                                                    >
                                                                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                                                            <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-white font-black text-xs shadow-sm ${badgeBgClass}`}>
                                                                                {index + 1}
                                                                            </div>
                                                                            <div className="flex items-baseline gap-1.5 min-w-0">
                                                                                <span className="font-black text-slate-800 text-sm md:text-base truncate">
                                                                                    {indicator.buildingName}
                                                                                </span>
                                                                                <span className="text-slate-300 shrink-0 text-xs font-bold">/</span>
                                                                                <span className="truncate text-slate-600 text-xs md:text-sm font-bold">
                                                                                    {indicator.equipmentName}
                                                                                </span>
                                                                            </div>
                                                                        </div>

                                                                        {/* 右側：三色預警膠囊 + 折疊箭頭 */}
                                                                        <div className="flex items-center gap-1.5 shrink-0">
                                                                            <span className={`px-2.5 py-1 rounded-lg text-xs font-extrabold transition-all inline-flex items-center gap-1.5 tabular-nums ${statusPillClass}`}>
                                                                                {isWarning && (
                                                                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse shrink-0" />
                                                                                )}
                                                                                {isExpired
                                                                                    ? `逾期 ${Math.abs(remainingDays)} 天`
                                                                                    : remainingDays === 0
                                                                                        ? '今日到期'
                                                                                        : `剩 ${remainingFormatted}`}
                                                                            </span>

                                                                            <div className={`w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 transition-transform duration-200 ${isExpanded ? 'rotate-180 bg-slate-100 text-slate-700' : ''}`}>
                                                                                <ChevronDown className="w-4 h-4" />
                                                                            </div>
                                                                        </div>
                                                                    </div>

                                                                    {/* 展開之細節區塊（去除重複剩餘天數，改顯示壽命進度條＋清楚具名操作按鈕） */}
                                                                    {isExpanded && (
                                                                        <div className="px-4 pb-3.5 pt-2.5 border-t border-slate-100 bg-slate-50/50 animate-in fade-in duration-150 space-y-2.5">
                                                                            {/* 效期壽命進度條 */}
                                                                            <div className="space-y-1">
                                                                                <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                                                                                    <span>
                                                                                        {indicator.startDate ? `效期區間：${indicator.startDate} ~ ${indicator.endDate}` : `到期日：${indicator.endDate}`}
                                                                                    </span>
                                                                                    <span className={`tabular-nums font-extrabold ${isExpired ? 'text-red-600' : isWarning ? 'text-amber-700' : 'text-emerald-700'}`}>
                                                                                        {isExpired ? '效期已屆滿 (0%)' : `剩餘壽命 ${remainingPct}%`}
                                                                                    </span>
                                                                                </div>
                                                                                <div className="w-full h-1.5 bg-slate-200/80 rounded-full overflow-hidden">
                                                                                    <div
                                                                                        className={`h-full rounded-full transition-all duration-300 ${progressBarColor}`}
                                                                                        style={{ width: `${isExpired ? 100 : Math.max(4, remainingPct)}%` }}
                                                                                    />
                                                                                </div>
                                                                            </div>

                                                                            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                                                                <div className="inline-flex items-center gap-1.5 bg-white border border-slate-200 px-2.5 py-1 rounded-lg">
                                                                                    <span className="text-[10px] text-slate-500 font-bold">{t('lifespanCycle')}：</span>
                                                                                    <span className="text-xs font-extrabold text-slate-700">{cycleFormatted}</span>
                                                                                </div>

                                                                                {/* 具名操作按鈕（突顯更換履歷亮點，手機與滑鼠皆好按） */}
                                                                                <div className="flex items-center gap-1.5">
                                                                                    <button
                                                                                        type="button"
                                                                                        onClick={(e) => {
                                                                                            e.stopPropagation();
                                                                                            handleViewHistory(indicator);
                                                                                        }}
                                                                                        className="px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:text-blue-700 bg-white hover:bg-blue-50 border border-slate-200 hover:border-blue-200 rounded-lg transition-all flex items-center gap-1 cursor-pointer"
                                                                                        title={t('viewHistory')}
                                                                                    >
                                                                                        <History className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                                                                                        <span>履歷</span>
                                                                                        {historyCounts[indicator.id] > 0 && (
                                                                                            <span className="px-1.5 py-0.2 bg-blue-600 text-white rounded-full text-[10px] font-black leading-tight tabular-nums">
                                                                                                {historyCounts[indicator.id]}
                                                                                            </span>
                                                                                        )}
                                                                                    </button>

                                                                                    {canEditHealth && (
                                                                                        <button
                                                                                            type="button"
                                                                                            onClick={(e) => {
                                                                                                e.stopPropagation();
                                                                                                setEditingHealthIndicator(indicator);
                                                                                            }}
                                                                                            className="px-2.5 py-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-all flex items-center gap-1 cursor-pointer"
                                                                                            title={t('edit')}
                                                                                        >
                                                                                            <Edit2 className="w-3.5 h-3.5 shrink-0" />
                                                                                            <span>更新/編輯</span>
                                                                                        </button>
                                                                                    )}

                                                                                    {canDeleteHealth && (
                                                                                        <button
                                                                                            type="button"
                                                                                            onClick={(e) => {
                                                                                                e.stopPropagation();
                                                                                                handleDeleteHealthIndicator(indicator.id);
                                                                                            }}
                                                                                            className="px-2 py-1.5 text-xs font-bold text-slate-500 hover:text-red-600 bg-white hover:bg-red-50 border border-slate-200 hover:border-red-200 rounded-lg transition-all flex items-center gap-1 cursor-pointer"
                                                                                            title={t('delete')}
                                                                                        >
                                                                                            <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                                                                            <span>刪除</span>
                                                                                        </button>
                                                                                    )}
                                                                                </div>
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
                                    </div>

                                    {/* Modal Footer */}
                                    {!editingHealthIndicator && (
                                        <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end shrink-0">
                                            <button
                                                onClick={() => setIsHealthModalOpen(false)}
                                                className="px-6 py-2.5 bg-white text-slate-500 border border-slate-200 rounded-xl font-bold hover:text-slate-700 hover:border-slate-300 hover:bg-slate-50 active:scale-95 transition-all shadow-sm cursor-pointer"
                                            >
                                                {t('close')}
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>
                            );
                        })()}

                    {/* History Modal */}
                    {viewingHistory && (
                        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-200">
                            <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden transform transition-all scale-100 flex flex-col max-h-[85vh]">
                                {/* Header */}
                                <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50 shrink-0">
                                    <div className="flex flex-col">
                                        <h3 className="font-bold text-lg text-slate-800 flex items-center">
                                            <History className="w-5 h-5 mr-2 text-indigo-500" />
                                            {t('replacementHistory')}
                                        </h3>
                                        <p className="text-xs text-slate-500 mt-1 flex items-center gap-2">
                                            <span className="font-bold bg-slate-200 px-1.5 py-0.5 rounded text-slate-700">{viewingHistory.buildingName}</span>
                                            <span className="text-slate-300">/</span>
                                            <span className="font-bold bg-slate-200 px-1.5 py-0.5 rounded text-slate-700">{viewingHistory.equipmentName}</span>
                                        </p>
                                    </div>
                                    <button onClick={() => setViewingHistory(null)} className="p-1 hover:bg-slate-200 rounded-full transition-colors">
                                        <X className="w-5 h-5 text-slate-500" />
                                    </button>
                                </div>

                                {/* Content */}
                                <div className="p-0 overflow-y-auto custom-scrollbar flex-1">
                                    {isHistoryLoading ? (
                                        <div className="flex flex-col items-center justify-center h-40">
                                            <Loader2 className="w-8 h-8 text-indigo-500 animate-spin mb-2" />
                                            <span className="text-sm text-slate-400">{t('loading')}</span>
                                        </div>
                                    ) : historyData.length === 0 ? (
                                        <div className="flex flex-col items-center justify-center h-48 text-slate-400">
                                            <History className="w-12 h-12 mb-3 opacity-20" />
                                            <p>{t('noHistoryRecords')}</p>
                                        </div>
                                    ) : (
                                        <div className="divide-y divide-slate-100">
                                            {historyData.slice().sort((a, b) => new Date(b.replacementDate).getTime() - new Date(a.replacementDate).getTime()).map((record, index) => (
                                                <div key={record.id} className="p-4 hover:bg-slate-50 transition-colors group">
                                                    <div className="flex items-start gap-4">
                                                        <div className="flex flex-col items-center gap-1 shrink-0 pt-1">
                                                            <div className="w-8 h-8 rounded-full bg-indigo-50 flex items-center justify-center text-indigo-600 font-bold text-xs ring-4 ring-white shadow-sm border border-indigo-100">
                                                                {historyData.length - index}
                                                            </div>
                                                            <div className={`w-0.5 h-full bg-slate-100 ${index === historyData.length - 1 ? 'hidden' : ''}`}></div>
                                                        </div>
                                                        <div className="flex-1 space-y-3">
                                                            <div className="flex items-center justify-between">
                                                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 text-slate-600 text-xs font-bold">
                                                                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                                                                    {t('replacementDate')}: {record.replacementDate}
                                                                </span>
                                                                {(isAdmin || systemSettings?.allowInspectorDeleteHealth !== false) && (
                                                                    <button
                                                                        onClick={async () => {
                                                                            if (confirm(t('confirmDelete'))) {
                                                                                await StorageService.deleteHealthHistory(record.id, user.uid, user.currentOrganizationId);
                                                                                setHistoryData(prev => prev.filter(r => r.id !== record.id));
                                                                                setHistoryCounts(prev => ({
                                                                                    ...prev,
                                                                                    [record.indicatorId]: Math.max(0, (prev[record.indicatorId] || 1) - 1)
                                                                                }));
                                                                            }
                                                                        }}
                                                                        className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors opacity-0 group-hover:opacity-100"
                                                                        title={t('delete')}
                                                                    >
                                                                        <Trash2 className="w-4 h-4" />
                                                                    </button>
                                                                )}
                                                            </div>

                                                            <div className="grid grid-cols-2 gap-3 text-sm">
                                                                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                                                                    <div className="text-[10px] text-slate-400 uppercase font-bold tracking-wider mb-1">{t('previousPeriod')}</div>
                                                                    <div className="font-mono text-slate-600 font-bold">
                                                                        {record.previousStartDate || '?'} <span className="text-slate-300 mx-1">→</span> {record.previousEndDate}
                                                                    </div>
                                                                </div>
                                                                <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-100">
                                                                    <div className="text-[10px] text-emerald-600/60 uppercase font-bold tracking-wider mb-1">{t('newPeriod')}</div>
                                                                    <div className="font-mono text-emerald-700 font-bold">
                                                                        {record.newStartDate} <span className="text-emerald-300 mx-1">→</span> {record.newEndDate}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}


                    {
                        isSettingsOpen && (
                            <div className={`fixed inset-0 z-50 flex items-center justify-center p-4 animate-in fade-in duration-200 transition-all ${settingsTab === 'GENERAL' ? 'bg-black/20 backdrop-blur-[1px]' : 'bg-slate-900/60 backdrop-blur-sm'}`}>
                                <div className="bg-white text-slate-900 rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden transform transition-all scale-100 flex flex-col max-h-[90vh] max-h-[90dvh]">
                                    {/* Header */}
                                    <div className={`${settingsTab === 'DECLARATION' ? 'px-5 py-3.5' : 'p-6'} border-b border-slate-100 flex justify-between items-center bg-slate-50 shrink-0`}>
                                        <h3 className="font-bold text-base sm:text-lg text-slate-800 flex items-center">
                                            {settingsModalMode === 'focused' && settingsTab === 'DECLARATION' ? (
                                                <>
                                                    <Calendar className="w-5 h-5 mr-2 text-slate-700" />
                                                    檢修申報紀錄
                                                </>
                                            ) : settingsModalMode === 'focused' && settingsTab === 'LIGHTS' ? (
                                                <>
                                                    <svg className="w-5 h-5 mr-2 shrink-0" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                                                        <path d="M4.5 6.5H6.5M17.5 6.5H19.5M4.5 12H6.5M17.5 12H19.5M4.5 17.5H6.5M17.5 17.5H19.5" stroke="#EA580C" strokeWidth="1.75" strokeLinecap="round" />
                                                        <rect x="6.5" y="2" width="11" height="20" rx="4" fill="#FFF7ED" stroke="#EA580C" strokeWidth="1.75" />
                                                        <circle cx="12" cy="6.5" r="2.1" fill="#EF4444" />
                                                        <circle cx="12" cy="12" r="2.1" fill="#F59E0B" />
                                                        <circle cx="12" cy="17.5" r="2.1" fill="#10B981" />
                                                    </svg>
                                                    {t('lightSettings')}
                                                </>
                                            ) : (
                                                <>
                                                    <Settings className="w-5 h-5 mr-2" />
                                                    {t('systemSettings')}
                                                </>
                                            )}
                                        </h3>
                                        <button onClick={() => { setIsSettingsOpen(false); setSettingsModalMode('full'); }} className="p-1 hover:bg-slate-200 rounded-full transition-colors">
                                            <X className="w-5 h-5 text-slate-500" />
                                        </button>
                                    </div>

                                    {/* Tabs */}
                                    {settingsModalMode === 'full' && (
                                        <div className="flex border-b border-slate-100 shrink-0 overflow-x-auto no-scrollbar">
                                            {(isAdmin || systemSettings?.allowInspectorProfile !== false) && (
                                                <button
                                                    onClick={() => setSettingsTab('PROFILE')}
                                                    className={`flex-1 min-w-[100px] py-3 text-sm font-bold border-b-2 transition-colors flex items-center justify-center ${settingsTab === 'PROFILE' ? 'border-red-600 text-red-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
                                                >
                                                    <User className="w-4 h-4 mr-2" /> {t('profile')}
                                                </button>
                                            )}

                                            {(isAdmin || systemSettings?.allowInspectorLanguage !== false) && (
                                                <button
                                                    onClick={() => setSettingsTab('LANGUAGE')}
                                                    className={`flex-1 min-w-[100px] py-3 text-sm font-bold border-b-2 transition-colors flex items-center justify-center ${settingsTab === 'LANGUAGE' ? 'border-red-600 text-red-600' : 'border-transparent text-slate-500 hover:text-slate-800'} `}
                                                >
                                                    <Globe className="w-4 h-4 mr-2" /> {t('language')}
                                                </button>
                                            )}

                                            {(isAdmin || systemSettings?.allowInspectorBackground !== false) && (
                                                <button
                                                    onClick={() => setSettingsTab('GENERAL')}
                                                    className={`flex-1 min-w-[100px] py-3 text-sm font-bold border-b-2 transition-colors flex items-center justify-center ${settingsTab === 'GENERAL' ? 'border-red-600 text-red-600' : 'border-transparent text-slate-500 hover:text-slate-800'} `}
                                                >
                                                    <Palette className="w-4 h-4 mr-2" /> {t('background')}
                                                </button>
                                            )}





                                        </div>
                                    )}

                                    {/* Content */}
                                    <div className={`${settingsTab === 'DECLARATION' ? 'px-5 py-3.5' : 'p-6'} overflow-y-auto custom-scrollbar flex-1`}>

                                        {/* PROFILE TAB */}
                                        {settingsTab === 'PROFILE' && (
                                            <div className="space-y-3.5">
                                                <div className="flex items-center justify-center">
                                                    <div className="w-14 h-14 rounded-full border-2 border-slate-200 overflow-hidden shadow-sm relative group">
                                                        <img
                                                            src={selectedAvatar || CARTOON_AVATARS[0]}
                                                            alt=""
                                                            referrerPolicy="no-referrer"
                                                            onError={(e) => {
                                                                const img = e.currentTarget;
                                                                const fallback = buildLocalFallbackAvatar(user.displayName || user.email);
                                                                if (img.src !== fallback) {
                                                                    img.src = fallback;
                                                                }
                                                            }}
                                                            className="w-full h-full object-cover"
                                                        />
                                                        {isUpdating && <div className="absolute inset-0 bg-black/50 flex items-center justify-center text-white text-[8px] text-center z-10 px-0.5">{t('uploading')}</div>}

                                                        {selectedAvatar && !selectedAvatar.includes('dicebear.com') && !isUpdating && (
                                                            <button
                                                                onClick={handleDeleteAvatar}
                                                                className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                                                            >
                                                                <Trash2 className="w-4 h-4 text-white" />
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                                <div className="space-y-2.5 px-1">
                                                    <div className="flex items-center justify-center gap-3">
                                                        {CARTOON_AVATARS.map((url, idx) => (
                                                            <button
                                                                key={idx}
                                                                onClick={() => setSelectedAvatar(url)}
                                                                className={`w-11 h-11 rounded-full overflow-hidden border-2 transition-all shrink-0 ${selectedAvatar === url ? 'border-red-600 ring-2 ring-red-100 scale-105' : 'border-slate-100 hover:border-red-400 opacity-85 hover:opacity-100'}`}
                                                            >
                                                                <img
                                                                    src={url}
                                                                    alt={`Avatar ${idx}`}
                                                                    referrerPolicy="no-referrer"
                                                                    onError={(e) => {
                                                                        const img = e.currentTarget;
                                                                        const fallback = `/avatars/avatar_${['jp', 'us', 'uk', 'de', 'br'][idx % 5]}.png`;
                                                                        if (!img.src.endsWith(fallback)) {
                                                                            img.src = fallback;
                                                                        }
                                                                    }}
                                                                    className="w-full h-full object-cover"
                                                                />
                                                            </button>
                                                        ))}
                                                    </div>
                                                    {!user.isGuest && (
                                                        <div className="pt-0.5 flex gap-2">
                                                            <input
                                                                type="file"
                                                                ref={fileInputRef}
                                                                onChange={handleFileUpload}
                                                                accept="image/*"
                                                                className="hidden"
                                                            />
                                                            <button
                                                                onClick={() => fileInputRef.current?.click()}
                                                                disabled={isUpdating}
                                                                className="flex-1 py-2 border border-dashed border-slate-300 rounded-xl text-slate-600 text-xs font-bold hover:bg-slate-50 hover:text-red-600 hover:border-red-200 transition-all flex items-center justify-center gap-1.5 group"
                                                            >
                                                                <UploadCloud className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                                                                {t('uploadPhoto')}
                                                            </button>
                                                            <button
                                                                onClick={handleRestoreGooglePhoto}
                                                                disabled={isUpdating}
                                                                className="flex-1 py-2 border border-slate-200 rounded-xl text-slate-600 text-xs font-bold hover:bg-slate-50 hover:text-blue-600 hover:border-blue-200 transition-all flex items-center justify-center gap-1.5 group"
                                                                title={t('restoreOriginalPhoto')}
                                                            >
                                                                <RefreshCw className="w-3.5 h-3.5 group-hover:rotate-180 transition-transform duration-500" />
                                                                {t('originalPhoto')}
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>

                                                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                                                    <label className="text-xs font-bold text-slate-500 uppercase">{t('displayName')}</label>
                                                    <input
                                                        type="text"
                                                        value={displayName}
                                                        onChange={(e) => setDisplayName(e.target.value)}
                                                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:border-red-500 focus:outline-none text-sm font-medium"
                                                        disabled={user.isGuest}
                                                    />
                                                </div>

                                                {!user.isGuest && (
                                                    <div className="space-y-3 pt-1">
                                                        <button
                                                            onClick={handleUpdateProfile}
                                                            disabled={isUpdating}
                                                            className="w-full py-3 bg-red-600 text-white font-bold rounded-xl hover:bg-red-700 active:scale-[0.99] transition-all shadow-md shadow-red-200/80 text-sm sm:text-base"
                                                        >
                                                            {isUpdating ? 'Updating...' : t('saveChanges')}
                                                        </button>
                                                        <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100">
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setIsSettingsOpen(false);
                                                                    setShowOrgManager(true);
                                                                }}
                                                                className="w-full py-3.5 px-3 bg-blue-50 hover:bg-blue-100/90 active:scale-[0.99] text-blue-700 border border-blue-200 font-bold rounded-xl transition-all text-sm sm:text-base flex items-center justify-center gap-2 shadow-sm truncate"
                                                            >
                                                                <Building className="w-5 h-5 shrink-0 text-blue-600" />
                                                                <span className="truncate">{user.currentOrganizationId ? currentOrgName : t('personalOrganization')}</span>
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setIsSettingsOpen(false);
                                                                    onLogout();
                                                                }}
                                                                className="w-full py-3.5 px-3 bg-slate-100 hover:bg-rose-50 active:scale-[0.99] text-slate-700 hover:text-rose-600 border border-slate-200/90 hover:border-rose-200 font-bold rounded-xl transition-all text-sm sm:text-base flex items-center justify-center gap-2 shadow-sm"
                                                            >
                                                                <LogOut className="w-5 h-5 shrink-0" />
                                                                <span>登出帳號</span>
                                                            </button>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {/* Permissions Content Removed */}

                                        {/* NOTIFICATIONS TAB */}
                                        {settingsTab === 'NOTIFICATIONS' && (
                                            <div className="space-y-6">
                                                <div className="bg-blue-50 border-l-4 border-blue-500 p-3 rounded-r-lg">
                                                    <div className="flex items-start">
                                                        <Info className="w-5 h-5 text-blue-600 mr-2 shrink-0 mt-0.5" />
                                                        <p className="text-sm text-blue-700">
                                                            設定接收檢查報告和異常通知的電子郵件地址。
                                                        </p>
                                                    </div>
                                                </div>

                                                <div className="space-y-4">
                                                    <div className="flex items-center justify-between p-4 bg-slate-50 rounded-xl border border-slate-200">
                                                        <div>
                                                            <h4 className="font-bold text-slate-800">{t('enableEmailNotifications')}</h4>
                                                            <p className="text-xs text-slate-500 mt-1">{t('emailNotificationsDesc')}</p>
                                                        </div>
                                                        <label className="relative inline-flex items-center cursor-pointer">
                                                            <input
                                                                type="checkbox"
                                                                checked={declarationSettings.emailNotificationsEnabled}
                                                                onChange={(e) => setDeclarationSettings(prev => ({
                                                                    ...prev,
                                                                    emailNotificationsEnabled: e.target.checked
                                                                }))}
                                                                className="sr-only peer"
                                                            />
                                                            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-red-100 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-red-600"></div>
                                                        </label>
                                                    </div>

                                                    {declarationSettings.emailNotificationsEnabled && (
                                                        <div className="space-y-3 animate-in fade-in slide-in-from-top-2 duration-200">
                                                            <label className="text-xs font-bold text-slate-500 uppercase">{t('recipientEmails')}</label>
                                                            <textarea
                                                                value={declarationSettings.emailRecipients.join(', ')}
                                                                onChange={(e) => setDeclarationSettings(prev => ({
                                                                    ...prev,
                                                                    emailRecipients: e.target.value.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean)
                                                                }))}
                                                                placeholder="example@company.com, manager@company.com"
                                                                rows={3}
                                                                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-100"
                                                            />
                                                            <p className="text-xs text-slate-400">
                                                                {t('emailNote')}
                                                            </p>
                                                        </div>
                                                    )}

                                                    <button
                                                        onClick={() => {
                                                            // Trigger existing save logic
                                                            handleSaveSettings(declarationSettings);
                                                            alert(t('notificationSettingsSaved'));
                                                        }}
                                                        className="w-full py-3 bg-red-600 text-white font-bold rounded-xl hover:bg-red-700 transition-colors shadow-lg shadow-red-200 flex items-center justify-center gap-2"
                                                    >
                                                        <Save className="w-4 h-4" />
                                                        {t('saveNotificationSettings')}
                                                    </button>
                                                </div>
                                            </div>
                                        )}

                                        {settingsTab === 'LANGUAGE' && (
                                            <div className="space-y-6">
                                                <div className="space-y-2">
                                                    <label className="text-xs font-bold text-slate-500 uppercase">{t('language')}</label>
                                                    <div className="grid grid-cols-1 gap-3">
                                                        {[
                                                            { code: 'zh-TW', name: '繁體中文' },
                                                            { code: 'en', name: 'English' },
                                                            { code: 'ko', name: '\uD55C\uAD6D\uC5B4' },
                                                            { code: 'ja', name: '\u65E5\u672C\u8A9E' }
                                                        ].map((lang) => (
                                                            <button
                                                                key={lang.code}
                                                                onClick={() => {
                                                                    const newLang = lang.code as LanguageCode;
                                                                    setLanguage(newLang);
                                                                }}
                                                                className={`p-4 rounded-xl border-2 flex items-center justify-center gap-2 transition-all ${language === lang.code ? 'border-red-600 bg-red-50 text-red-700' : 'border-slate-100 hover:border-slate-200 text-slate-700'} `}
                                                            >
                                                                <span className="font-bold text-base">{lang.name}</span>
                                                                {language === lang.code && <Check className="w-5 h-5 text-red-600" />}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            </div>
                                        )}

                                        {/* GENERAL TAB */}
                                        {settingsTab === 'GENERAL' && (
                                            <div className="space-y-4">
                                                {/* Live Background Preview */}
                                                <div
                                                    className={`rounded-2xl p-3.5 border border-slate-200 shadow-inner transition-colors duration-300 ${styles.text}`}
                                                    style={styles.patternStyle}
                                                >
                                                    <div className="flex items-center justify-between mb-2">
                                                        <span className="text-xs font-extrabold tracking-wide">背景即時預覽 · FSIPPRO</span>
                                                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-black/15 backdrop-blur-sm">
                                                            {theme.startsWith('#') ? theme.toUpperCase() : '預設淺色'}
                                                        </span>
                                                    </div>
                                                    <div className="grid grid-cols-2 gap-2">
                                                        <div className="bg-white/95 rounded-lg p-2 text-slate-800 shadow-sm">
                                                            <div className="w-4 h-1 rounded bg-blue-500 mb-1" />
                                                            <div className="text-[11px] font-bold">開始檢查</div>
                                                        </div>
                                                        <div className="bg-white/95 rounded-lg p-2 text-slate-800 shadow-sm">
                                                            <div className="w-4 h-1 rounded bg-amber-500 mb-1" />
                                                            <div className="text-[11px] font-bold">異常複檢</div>
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* Solid Background Color Picker */}
                                                <div className="space-y-3">
                                                    <div className="flex items-center justify-between">
                                                        <label className="text-sm font-bold text-slate-700">選擇您的背景色彩</label>
                                                        {theme.startsWith('#') && (
                                                            <span className="text-xs font-mono font-semibold text-slate-500 uppercase">
                                                                {theme}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="grid grid-cols-8 gap-1.5">
                                                        {[
                                                            '#ff8c00', '#e81123', '#d13438', '#c30052', '#bf0077', '#9a0089', '#881798', '#744da9',
                                                            '#10893e', '#107c10', '#008575', '#2d7d9a', '#0063b1', '#6b69d6', '#8e8cd8', '#8764b8',
                                                            '#038387', '#486860', '#525e54', '#7e735f', '#4c4a48', '#515c6b', '#4a5459', '#000000',
                                                        ].map((hex) => {
                                                            const isSelected = theme.toLowerCase() === hex.toLowerCase();
                                                            return (
                                                                <button
                                                                    key={hex}
                                                                    type="button"
                                                                    onClick={() => setTheme(hex as ThemeType)}
                                                                    className={`relative aspect-square rounded-sm transition-transform hover:scale-105 focus:outline-none ${isSelected ? 'ring-2 ring-slate-900 ring-offset-1' : 'hover:ring-1 hover:ring-slate-400'}`}
                                                                    style={{ backgroundColor: hex }}
                                                                    title={hex}
                                                                    aria-label={`選擇背景色 ${hex}`}
                                                                >
                                                                    {isSelected && (
                                                                        <Check className="w-3.5 h-3.5 text-white absolute top-1 right-1 drop-shadow" strokeWidth={3} />
                                                                    )}
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                    <div className="pt-2 flex items-center justify-between border-t border-slate-100">
                                                        <label className="flex items-center gap-2.5 text-xs font-bold text-slate-600 cursor-pointer hover:text-slate-900">
                                                            <input
                                                                type="color"
                                                                value={theme.startsWith('#') ? theme : '#0f172a'}
                                                                onChange={(e) => setTheme(e.target.value as ThemeType)}
                                                                className="w-7 h-7 rounded cursor-pointer border border-slate-200 p-0 bg-transparent"
                                                            />
                                                            <span>自訂單純底色</span>
                                                        </label>
                                                        <button
                                                            type="button"
                                                            onClick={() => setTheme('light')}
                                                            className="text-xs font-bold text-slate-500 hover:text-slate-800 underline cursor-pointer"
                                                        >
                                                            恢復預設淺色
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        )}

                                        {/* LIGHTS TAB */}
                                        {settingsTab === 'LIGHTS' && (
                                            <div className="space-y-6">
                                                <div className="bg-blue-50 rounded-2xl p-4 border border-blue-100 flex gap-3">
                                                    <Zap className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                                                    <div className="space-y-1">
                                                        <p className="text-sm font-bold text-blue-900">{t('lightSettings')}</p>
                                                        <p className="text-xs text-blue-700 leading-relaxed">
                                                            {t('lightSettingsDesc')}
                                                        </p>
                                                    </div>
                                                </div>

                                                {!lightSettings ? (
                                                    <div className="py-10 text-center flex justify-center">
                                                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
                                                    </div>
                                                ) : (
                                                    <div className="space-y-3">
                                                        {/* Grid Layout for Light Settings */}
                                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                                            {/* Abnormal Recheck */}
                                                            <div className="bg-orange-50 p-3 rounded-lg border border-orange-100">
                                                                <div className="flex items-center justify-between mb-2">
                                                                    <span className="text-sm font-bold text-orange-700 flex items-center gap-1.5">
                                                                        <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: lightSettings.abnormal?.color || '#f97316' }}></div>
                                                                        {t('abnormalLight')}
                                                                    </span>
                                                                    <input
                                                                        type="color"
                                                                        value={lightSettings.abnormal?.color || '#f97316'}
                                                                        onChange={e => setLightSettings({ ...lightSettings, abnormal: { color: e.target.value } })}
                                                                        className="w-7 h-7 rounded cursor-pointer border-0 p-0 overflow-hidden"
                                                                    />
                                                                </div>
                                                                <div className="text-xs text-slate-500">
                                                                    {t('abnormalColorDesc')}
                                                                </div>
                                                            </div>

                                                            {/* Red */}
                                                            <div className="bg-red-50 p-3 rounded-lg border border-red-100">
                                                                <div className="flex items-center justify-between mb-2">
                                                                    <span className="text-sm font-bold text-red-700 flex items-center gap-1.5">
                                                                        <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: lightSettings.red.color }}></div>
                                                                        {t('needCheck')}
                                                                    </span>
                                                                    <input type="color" value={lightSettings.red.color} onChange={e => setLightSettings({ ...lightSettings, red: { ...lightSettings.red, color: e.target.value } })} className="w-7 h-7 rounded cursor-pointer border-0 p-0 overflow-hidden" />
                                                                </div>
                                                                <div className="flex items-center gap-2">
                                                                    <span className="text-xs text-slate-600 font-medium">{t('remainingDaysLe')}</span>
                                                                    <input type="number" value={lightSettings.red.days} onChange={e => setLightSettings({ ...lightSettings, red: { ...lightSettings.red, days: parseInt(e.target.value) || 0 } })} className="w-16 px-2 py-1 text-sm bg-white border border-red-200 rounded text-center font-bold text-red-700 focus:outline-none focus:border-red-500" />
                                                                    <span className="text-xs text-slate-600 font-medium">{t('days')}</span>
                                                                </div>
                                                            </div>

                                                            {/* Yellow */}
                                                            <div className="bg-amber-50 p-3 rounded-lg border border-amber-100">
                                                                <div className="flex items-center justify-between mb-2">
                                                                    <span className="text-sm font-bold text-amber-700 flex items-center gap-1.5">
                                                                        <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: lightSettings.yellow.color }}></div>
                                                                        {t('canCheck')}
                                                                    </span>
                                                                    <input type="color" value={lightSettings.yellow.color} onChange={e => setLightSettings({ ...lightSettings, yellow: { ...lightSettings.yellow, color: e.target.value } })} className="w-7 h-7 rounded cursor-pointer border-0 p-0 overflow-hidden" />
                                                                </div>
                                                                <div className="flex items-center gap-2 flex-wrap">
                                                                    <span className="text-xs text-slate-600 font-medium">{t('remainingDaysLe')}</span>
                                                                    <input type="number" value={lightSettings.yellow.days} onChange={e => setLightSettings({ ...lightSettings, yellow: { ...lightSettings.yellow, days: parseInt(e.target.value) || 0 } })} className="w-16 px-2 py-1 text-sm bg-white border border-amber-200 rounded text-center font-bold text-amber-700 focus:outline-none focus:border-amber-500" />
                                                                    <span className="text-xs text-slate-600 font-medium">{t('days')}</span>
                                                                </div>
                                                            </div>

                                                            {/* Green */}
                                                            <div className="bg-emerald-50 p-3 rounded-lg border border-emerald-100">
                                                                <div className="flex items-center justify-between mb-2">
                                                                    <span className="text-sm font-bold text-emerald-700 flex items-center gap-1.5">
                                                                        <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: lightSettings.green.color }}></div>
                                                                        {t('noNeedCheck')}
                                                                    </span>
                                                                    <input type="color" value={lightSettings.green.color} onChange={e => setLightSettings({ ...lightSettings, green: { ...lightSettings.green, color: e.target.value } })} className="w-7 h-7 rounded cursor-pointer border-0 p-0 overflow-hidden" />
                                                                </div>
                                                                <div className="flex items-center gap-2 flex-wrap">
                                                                    <span className="text-xs text-slate-600 font-medium">{t('remainingDaysGe')}</span>
                                                                    <input type="number" value={lightSettings.green.days} onChange={e => setLightSettings({ ...lightSettings, green: { ...lightSettings.green, days: parseInt(e.target.value) || 0 } })} className="w-16 px-2 py-1 text-sm bg-white border border-emerald-200 rounded text-center font-bold text-emerald-700 focus:outline-none focus:border-emerald-500" />
                                                                    <span className="text-xs text-slate-600 font-medium">{t('days')}</span>
                                                                </div>
                                                            </div>

                                                            {/* Completed (Normal) */}
                                                            <div className="bg-blue-50 p-3 rounded-lg border border-blue-100 md:col-span-2">
                                                                <div className="flex items-center justify-between">
                                                                    <div className="flex items-center gap-2">
                                                                        <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: lightSettings.completed?.color || '#10b981' }}></div>
                                                                        <span className="text-sm font-bold text-blue-700">{t('completedCheck')}</span>
                                                                        <span className="text-xs text-slate-500">{t('completedCheckDesc')}</span>
                                                                    </div>
                                                                    <input
                                                                        type="color"
                                                                        value={lightSettings.completed?.color || '#10b981'}
                                                                        onChange={e => setLightSettings({ ...lightSettings, completed: { color: e.target.value } })}
                                                                        className="w-7 h-7 rounded cursor-pointer border-0 p-0 overflow-hidden"
                                                                    />
                                                                </div>
                                                            </div>
                                                        </div>

                                                        <button
                                                            onClick={handleSaveLightSettings}
                                                            disabled={savingLights}
                                                            className="w-full py-3.5 bg-blue-600 text-white font-bold rounded-xl hover:bg-blue-700 active:scale-[0.98] transition-all shadow-lg flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed mt-4"
                                                        >
                                                            {savingLights ? (
                                                                <div className="flex items-center gap-2">
                                                                    <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></div>
                                                                    {t('saving')}
                                                                </div>
                                                            ) : (
                                                                <>
                                                                    <Save className="w-4 h-4" />
                                                                    {t('saveSettings')}
                                                                </>
                                                            )}
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        )}



                                        {/* DECLARATION TAB（極簡重點視覺：歷次申報日期為主體，週期與基準日設定預設收折） */}
                                        {settingsTab === 'DECLARATION' && (() => {
                                            const renderRecordEditorCard = () => (
                                                <div className="p-3.5 bg-slate-50 rounded-xl border-2 border-slate-400 space-y-2.5 shadow-xs animate-in fade-in duration-150">
                                                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                                                        <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                                                            <Calendar className="w-3.5 h-3.5 text-slate-700" />
                                                            {editingRecordId ? '編輯申報紀錄' : '新增申報紀錄'}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => { setIsAddingRecord(false); setEditingRecordId(null); }}
                                                            className="p-1 text-slate-500 hover:text-slate-800 rounded-lg"
                                                        >
                                                            <X className="w-4 h-4" />
                                                        </button>
                                                    </div>
                                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                                                        <div>
                                                            <label className="font-bold text-slate-800 mb-1 block">申報日期 *</label>
                                                            <input
                                                                type="date"
                                                                value={recordForm.actualDate}
                                                                onChange={(e) => setRecordForm({ ...recordForm, actualDate: e.target.value })}
                                                                className="w-full p-2 bg-white border border-slate-300 rounded-lg font-bold text-slate-900 focus:ring-2 focus:ring-slate-300 focus:border-slate-600 outline-none"
                                                                required
                                                            />
                                                        </div>
                                                        <div>
                                                            <label className="font-bold text-slate-800 mb-1 block">申報年度 *</label>
                                                            <input
                                                                type="text"
                                                                placeholder="例如：2026年度 或 2026下半年"
                                                                value={recordForm.periodLabel}
                                                                onChange={(e) => setRecordForm({ ...recordForm, periodLabel: e.target.value })}
                                                                className="w-full p-2 bg-white border border-slate-300 rounded-lg font-bold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:ring-2 focus:ring-slate-300 focus:border-slate-600 outline-none"
                                                            />
                                                        </div>
                                                        <div>
                                                            <label className="font-bold text-slate-700 mb-1 block">法定截止日</label>
                                                            <input
                                                                type="date"
                                                                value={recordForm.targetDeadline}
                                                                onChange={(e) => setRecordForm({ ...recordForm, targetDeadline: e.target.value })}
                                                                className="w-full p-2 bg-white border border-slate-300 rounded-lg font-semibold text-slate-900 focus:ring-2 focus:ring-slate-300 focus:border-slate-600 outline-none"
                                                            />
                                                        </div>
                                                        <div>
                                                            <label className="font-bold text-slate-700 mb-1 block">檢修機構 / 人員</label>
                                                            <input
                                                                type="text"
                                                                placeholder="例如：九州消防"
                                                                value={recordForm.inspectorAgency}
                                                                onChange={(e) => setRecordForm({ ...recordForm, inspectorAgency: e.target.value })}
                                                                className="w-full p-2 bg-white border border-slate-300 rounded-lg font-semibold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:ring-2 focus:ring-slate-300 focus:border-slate-600 outline-none"
                                                            />
                                                        </div>
                                                        <div className="sm:col-span-2">
                                                            <label className="font-bold text-slate-700 mb-1 block">備註</label>
                                                            <input
                                                                type="text"
                                                                placeholder="輸入備註事項..."
                                                                value={recordForm.notes}
                                                                onChange={(e) => setRecordForm({ ...recordForm, notes: e.target.value })}
                                                                className="w-full p-2 bg-white border border-slate-300 rounded-lg font-semibold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:ring-2 focus:ring-slate-300 focus:border-slate-600 outline-none"
                                                            />
                                                        </div>
                                                    </div>
                                                    <div className="flex justify-end gap-2 pt-1.5 border-t border-slate-200/80">
                                                        <button
                                                            type="button"
                                                            onClick={() => { setIsAddingRecord(false); setEditingRecordId(null); }}
                                                            className="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 rounded-lg text-xs font-bold hover:bg-slate-100 transition-colors"
                                                        >
                                                            取消
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={handleSaveRecord}
                                                            className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 active:scale-95 text-white rounded-lg text-xs font-bold transition-all"
                                                        >
                                                            儲存紀錄
                                                        </button>
                                                    </div>
                                                </div>
                                            );

                                            return (
                                            <div className="space-y-3.5 animate-in fade-in duration-200">
                                                {/* 1. 頂部摘要：下次法定申報截止日 & 紅字倒數天數 */}
                                                <div className="rounded-xl bg-slate-50 border border-slate-200/90 px-3.5 py-2.5 flex items-center justify-between gap-3">
                                                    <div className="min-w-0">
                                                        <div className="flex items-center gap-1.5 mb-0.5">
                                                            <span className="text-[11px] font-bold text-slate-500">下次申報截止日</span>
                                                            <span className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[10px] font-bold">
                                                                {declarationSettings?.cycle === '6_MONTHS' ? '每半年' : '每年'}
                                                            </span>
                                                        </div>
                                                        <p className="text-base sm:text-lg font-black text-slate-900 tracking-tight tabular-nums leading-snug">
                                                            {declarationDeadline ? declarationDeadline.replace(/-/g, '/') : '尚未設定基準日'}
                                                        </p>
                                                    </div>
                                                    {countdownDays !== null && (
                                                        <div className="text-right shrink-0">
                                                            <span className="text-[11px] font-bold text-red-600/85 block mb-0.5">距離截止</span>
                                                            <div className="flex items-baseline justify-end gap-1">
                                                                <span className="text-lg sm:text-xl font-black tabular-nums leading-none text-red-600">
                                                                    {countdownDays}
                                                                </span>
                                                                <span className="text-xs font-bold text-red-600">天</span>
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>

                                                {/* 2. 核心主視覺：歷次申報紀錄（高對比色帶卡片，清楚凸顯每次申報年度、日期與檢修機構） */}
                                                <div className="space-y-2.5">
                                                    <div className="flex items-center justify-between px-0.5">
                                                        <div className="flex items-center gap-2">
                                                            <span className="w-1.5 h-4 rounded-full bg-emerald-600" />
                                                            <h4 className="text-sm sm:text-[15px] font-black text-slate-900">歷次申報紀錄</h4>
                                                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-extrabold">
                                                                {declarationSettings?.records?.length || 0} 筆
                                                            </span>
                                                        </div>
                                                        {!isAddingRecord && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleOpenAddRecord()}
                                                                className="flex items-center gap-1 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 active:scale-95 text-white rounded-lg text-xs font-bold transition-all shadow-xs"
                                                            >
                                                                <Plus className="w-3.5 h-3.5" />
                                                                登記申報
                                                            </button>
                                                        )}
                                                    </div>

                                                    {/* 新增紀錄表單（僅在「新增」而非編輯既有項目時置頂顯示） */}
                                                    {isAddingRecord && !editingRecordId && renderRecordEditorCard()}

                                                    {/* 歷次紀錄清單（編輯時不鎖死低矮高度，避免切到下方儲存按鈕） */}
                                                    {declarationSettings?.records && declarationSettings.records.length > 0 ? (
                                                        <div className={`space-y-2.5 ${isAddingRecord ? '' : 'max-h-72 overflow-y-auto custom-scrollbar pr-0.5'}`}>
                                                            {declarationSettings.records.map((rec) => {
                                                                // 若正在編輯這一筆，直接原位展開編輯表單，不再重複顯示舊卡片
                                                                if (isAddingRecord && editingRecordId === rec.id) {
                                                                    return (
                                                                        <React.Fragment key={rec.id}>
                                                                            {renderRecordEditorCard()}
                                                                        </React.Fragment>
                                                                    );
                                                                }

                                                                return (
                                                                    <div
                                                                        key={rec.id}
                                                                        className="p-3.5 bg-white hover:bg-emerald-50/20 rounded-xl border-2 border-emerald-500/45 border-l-[6px] border-l-emerald-600 shadow-sm transition-colors"
                                                                    >
                                                                        <div className="flex items-start justify-between gap-2">
                                                                            <div className="min-w-0 flex items-center gap-2 flex-wrap">
                                                                                <span className="px-2.5 py-0.5 rounded-md bg-slate-900 text-white text-xs font-extrabold tracking-wide shrink-0">
                                                                                    {rec.periodLabel || '定期申報'}
                                                                                </span>
                                                                                <div className="flex items-baseline gap-1.5">
                                                                                    <span className="text-[11px] font-bold text-slate-500">申報日期</span>
                                                                                    <span className="text-lg sm:text-xl font-black text-emerald-700 tabular-nums tracking-tight leading-none">
                                                                                        {rec.actualDate ? rec.actualDate.replace(/-/g, '/') : '未填寫'}
                                                                                    </span>
                                                                                </div>
                                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-extrabold">
                                                                                    <CheckCircle className="w-3 h-3 text-emerald-600" />
                                                                                    已申報
                                                                                </span>
                                                                            </div>
                                                                            <div className="flex items-center gap-0.5 shrink-0 -mt-0.5">
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => handleEditRecord(rec)}
                                                                                    className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors"
                                                                                    title="編輯此紀錄"
                                                                                >
                                                                                    <Edit2 className="w-3.5 h-3.5" />
                                                                                </button>
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => handleDeleteRecord(rec.id)}
                                                                                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                                                                    title="刪除"
                                                                                >
                                                                                    <Trash2 className="w-3.5 h-3.5" />
                                                                                </button>
                                                                            </div>
                                                                        </div>

                                                                        <div className="mt-2.5 pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
                                                                            <div className="flex items-center gap-1.5">
                                                                                <span className="text-slate-500 font-semibold shrink-0">法定截止日：</span>
                                                                                <span className="font-bold text-slate-800 tabular-nums">
                                                                                    {rec.targetDeadline ? rec.targetDeadline.replace(/-/g, '/') : '未定'}
                                                                                </span>
                                                                            </div>
                                                                            {rec.inspectorAgency && (
                                                                                <div className="flex items-center gap-1.5 min-w-0">
                                                                                    <span className="text-slate-500 font-semibold shrink-0">檢修機構：</span>
                                                                                    <span className="font-bold text-slate-800 truncate">
                                                                                        {rec.inspectorAgency}
                                                                                    </span>
                                                                                </div>
                                                                            )}
                                                                            {rec.notes && (
                                                                                <div className="sm:col-span-2 flex items-start gap-1.5 pt-0.5">
                                                                                    <span className="text-slate-500 font-semibold shrink-0">備註：</span>
                                                                                    <span className="font-semibold text-slate-700">
                                                                                        {rec.notes}
                                                                                    </span>
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    ) : (
                                                        !isAddingRecord && (
                                                            <div className="py-6 px-4 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-400 font-medium">
                                                                尚無申報紀錄，點擊右上角「登記申報」即可新增每次申報時間。
                                                            </div>
                                                        )
                                                    )}
                                                </div>

                                                {/* 3. 低頻設定區：週期與基準日設定（改為明確點擊「儲存設定」才送出，給足確認感） */}
                                                <div className="rounded-xl border border-slate-200/90 bg-slate-50/60 overflow-hidden">
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setIsDeclConfigExpanded((prev) => {
                                                                const next = !prev;
                                                                if (next) {
                                                                    setDraftDeclCycle(declarationSettings?.cycle || '1_YEAR');
                                                                    setDraftDeclBaseDate(declarationSettings?.nextDate || '');
                                                                }
                                                                return next;
                                                            });
                                                        }}
                                                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-100/80 transition-colors cursor-pointer"
                                                    >
                                                        <span className="flex items-center gap-2 text-xs font-bold text-slate-600">
                                                            <Settings className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                                            申報週期與基準日設定
                                                        </span>
                                                        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                                                            {declConfigSavedNotice && (
                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-extrabold animate-in fade-in duration-150">
                                                                    <Check className="w-3 h-3 text-emerald-600" />
                                                                    已儲存
                                                                </span>
                                                            )}
                                                            <span>
                                                                {declarationSettings?.cycle === '6_MONTHS' ? '每半年' : '每年'}
                                                                {declarationSettings?.nextDate ? ` · 基準 ${declarationSettings.nextDate.replace(/-/g, '/')}` : ' · 未設定'}
                                                            </span>
                                                            <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${isDeclConfigExpanded ? 'rotate-180' : ''}`} />
                                                        </span>
                                                    </button>

                                                    {isDeclConfigExpanded && (() => {
                                                        const savedCycle = declarationSettings?.cycle || '1_YEAR';
                                                        const savedDate = declarationSettings?.nextDate || '';
                                                        const hasUnsavedDeclChanges =
                                                            draftDeclCycle !== savedCycle || draftDeclBaseDate !== savedDate;

                                                        return (
                                                            <div className="p-3.5 border-t border-slate-200/80 bg-white space-y-3 animate-in fade-in duration-150">
                                                                <div>
                                                                    <label className="text-xs font-bold text-slate-600 block mb-1.5">
                                                                        {t('declarationCycle')}
                                                                    </label>
                                                                    <div className="grid grid-cols-2 gap-2">
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => setDraftDeclCycle('6_MONTHS')}
                                                                            className={`py-2 px-3 rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${draftDeclCycle === '6_MONTHS'
                                                                                ? 'bg-slate-900 border-slate-900 text-white'
                                                                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                                                                }`}
                                                                        >
                                                                            <span>{t('halfYear')}</span>
                                                                            {draftDeclCycle === '6_MONTHS' && <Check className="w-3.5 h-3.5" />}
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => setDraftDeclCycle('1_YEAR')}
                                                                            className={`py-2 px-3 rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${draftDeclCycle === '1_YEAR'
                                                                                ? 'bg-slate-900 border-slate-900 text-white'
                                                                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                                                                }`}
                                                                        >
                                                                            <span>{t('oneYear')}</span>
                                                                            {draftDeclCycle === '1_YEAR' && <Check className="w-3.5 h-3.5" />}
                                                                        </button>
                                                                    </div>
                                                                </div>

                                                                <div>
                                                                    <label className="text-xs font-bold text-slate-600 block mb-1.5">
                                                                        {t('declarationBaseDate')}
                                                                    </label>
                                                                    <div className="flex items-center gap-2">
                                                                        <input
                                                                            type="date"
                                                                            value={draftDeclBaseDate}
                                                                            onChange={(e) => setDraftDeclBaseDate(e.target.value)}
                                                                            className="flex-1 py-1.5 px-3 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-slate-300 focus:border-slate-500 transition-all outline-none font-bold text-slate-900"
                                                                        />
                                                                        {draftDeclBaseDate && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => setDraftDeclBaseDate('')}
                                                                                className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-red-500 rounded-lg transition-colors shrink-0 cursor-pointer"
                                                                                title={t('clear')}
                                                                            >
                                                                                <X className="w-3.5 h-3.5" />
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                    <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                                                                        {t('declarationAutoCalc')}
                                                                    </p>
                                                                </div>

                                                                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                                                                    <span className="text-[11px] font-bold">
                                                                        {hasUnsavedDeclChanges ? (
                                                                            <span className="text-amber-600">● 尚未儲存變更</span>
                                                                        ) : (
                                                                            <span className="text-slate-400">設定與目前同步</span>
                                                                        )}
                                                                    </span>
                                                                    <div className="flex items-center gap-2">
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setDraftDeclCycle(savedCycle);
                                                                                setDraftDeclBaseDate(savedDate);
                                                                                setIsDeclConfigExpanded(false);
                                                                            }}
                                                                            className="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 rounded-lg text-xs font-bold hover:bg-slate-100 transition-colors cursor-pointer"
                                                                        >
                                                                            取消
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            onClick={handleSaveDeclCycleAndBaseDate}
                                                                            disabled={isSavingDeclConfig}
                                                                            className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all disabled:opacity-60 cursor-pointer"
                                                                        >
                                                                            {isSavingDeclConfig ? (
                                                                                <>
                                                                                    <div className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-white border-t-transparent" />
                                                                                    <span>儲存中...</span>
                                                                                </>
                                                                            ) : (
                                                                                <>
                                                                                    <Save className="w-3.5 h-3.5" />
                                                                                    <span>儲存設定</span>
                                                                                </>
                                                                            )}
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        );
                                                    })()}
                                                </div>

                                                {/* 4. 法規備註（紅字醒目精簡提示） */}
                                                <p className="text-[11px] sm:text-xs font-bold text-red-600 leading-relaxed px-1 flex items-start gap-1.5">
                                                    <Info className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                                                    <span>消防法第 9 條：甲類場所每半年申報一次；甲類以外場所每年申報一次。</span>
                                                </p>
                                            </div>
                                            );
                                        })()}



                                    </div>
                                </div>
                            </div>
                        )
                    }


                    <InspectionModeModal
                        isOpen={isInspectionModeOpen}
                        onClose={() => setIsInspectionModeOpen(false)}
                        onSelectMode={handleInspectionModeSelect}
                        t={t}
                        systemSettings={systemSettings}
                        isAdmin={isAdmin}
                    />

                    <AddEquipmentModeModal
                        isOpen={isAddEquipmentModeOpen}
                        onClose={() => setIsAddEquipmentModeOpen(false)}
                        onSelectMode={handleAddEquipmentModeSelect}
                        t={t}
                    />

                    {/* Assuming EquipmentMapEditor is a new component to be added */}
                    {isEquipmentMapOpen && (
                        <Suspense fallback={null}>
                            <EquipmentMapEditor
                                user={user}
                                isOpen={isEquipmentMapOpen}
                                onClose={() => setIsEquipmentMapOpen(false)}
                                existingMap={selectedMap}
                                systemSettings={systemSettings}
                                isAdmin={isAdmin}
                            />
                        </Suspense>
                    )}

                    {/* Admin Dashboard Overlay */}
                    {isAdminDashboardOpen && (user.role === 'admin' || user.email?.toLowerCase() === 'b28803078@gmail.com') && (
                        <Suspense fallback={null}>
                            <AdminDashboard
                                currentUser={{ email: user.email!, uid: user.uid }}
                                currentOrganizationId={user.currentOrganizationId}
                                onClose={() => {
                                    setIsAdminDashboardOpen(false);
                                    // Reset search state when returning from admin dashboard
                                    setIsSearchActive(false);
                                    setSearchTerm('');
                                    setSearchParams({}, { replace: true });
                                }}
                            />
                        </Suspense>
                    )}


                    {isQuickScanOpen && (
                        <Suspense fallback={null}>
                            <BarcodeInputModal
                                isOpen={isQuickScanOpen}
                                onScan={async (code) => {
                                    // Close the scanner modal FIRST to prevent backdrop conflicts
                                    setIsQuickScanOpen(false);
                                    await handleQuickSearchSubmit(code, true);
                                }}
                                onCancel={() => setIsQuickScanOpen(false)}
                            // No expectedBarcode provided implies Search Mode
                            />
                        </Suspense>
                    )}

                    {/* 首頁右下角單次掃碼點檢：1. 開啟掃碼 -> 2. 直接在首頁上層彈出檢查項目視窗 -> 3. 完成或取消後直接回首頁 */}
                    {isOneOffScanOpen && (
                        <Suspense fallback={null}>
                            <BarcodeInputModal
                                isOpen={isOneOffScanOpen}
                                customTitle="掃描條碼點檢"
                                customSubtitle="掃描或輸入設備條碼，完成單次檢查後自動返回首頁"
                                onScan={async (code) => {
                                    const clean = (code || '').trim().toUpperCase();
                                    setIsOneOffScanOpen(false);
                                    if (!clean) return;

                                    const list =
                                        equipment.length > 0
                                            ? equipment
                                            : await StorageService.getEquipmentDefinitions(
                                                  user.uid,
                                                  user.currentOrganizationId
                                              );
                                    const matched = list.find(
                                        (e) =>
                                            (e.barcode || '').trim().toUpperCase() === clean ||
                                            e.id.trim().toUpperCase() === clean
                                    );
                                    if (!matched) {
                                        setAlertConfig({
                                            isOpen: true,
                                            title: '查無此設備編號',
                                            message: `找不到條碼編號「${clean}」對應的設備，請確認條碼是否正確或是否屬於目前組織場域。`,
                                            type: 'alert',
                                            onConfirm: () => setAlertConfig(null),
                                        });
                                        return;
                                    }
                                    setOneOffInspectBarcode(matched.barcode || matched.id);
                                }}
                                onCancel={() => setIsOneOffScanOpen(false)}
                            />
                        </Suspense>
                    )}

                    {oneOffInspectBarcode && (
                        <Suspense fallback={null}>
                            <ChecklistInspection
                                user={user}
                                singleInspectBarcode={oneOffInspectBarcode}
                                onSingleInspectCompleted={(eqName) => {
                                    setOneOffToast(`檢查完成：${eqName}`);
                                    window.setTimeout(() => setOneOffToast(null), 2800);
                                }}
                                onBack={() => {
                                    setOneOffInspectBarcode(null);
                                    refetchReports();
                                }}
                            />
                        </Suspense>
                    )}

                    {oneOffToast && (
                        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[120] animate-in fade-in slide-in-from-bottom-4 duration-200 pointer-events-none">
                            <div className="bg-slate-900 text-white px-5 py-2.5 rounded-full shadow-xl flex items-center gap-2.5 border border-white/15">
                                <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                                <span className="text-sm font-bold tracking-wide">{oneOffToast}</span>
                            </div>
                        </div>
                    )}



                    {isMapViewInspectionOpen && (
                        <Suspense fallback={null}>
                            <MapViewInspection
                                user={user}
                                isOpen={isMapViewInspectionOpen}
                                onClose={() => {
                                    setIsMapViewInspectionOpen(false);
                                    refetchReports(); // Refresh data when map view closes
                                }}
                            />
                        </Suspense>
                    )}

                    {/* Forced Renewal Modal */}
                    {
                        renewalTarget && (
                            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
                                <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 animate-in zoom-in-95 duration-200 border-t-4 border-red-500">
                                    <div className="flex items-start gap-4 mb-5">
                                        <div className="p-3 bg-red-100 rounded-full shrink-0">
                                            <AlertTriangle className="w-8 h-8 text-red-600" />
                                        </div>
                                        <div>
                                            <h3 className="text-lg sm:text-xl font-black text-slate-800 leading-snug">
                                                <span className="text-blue-700">
                                                    "{renewalTarget.buildingName ? `${renewalTarget.buildingName} ` : ''}{renewalTarget.equipmentName || renewalTarget.name || '設備'}"
                                                </span>
                                                <span className="text-slate-900 ml-1.5">使用期限已到</span>
                                            </h3>
                                            <p className="text-xs text-slate-500 mt-1 font-medium">
                                                以下項目之使用效期已屆滿，請更換並填寫新的起訖日期
                                            </p>
                                        </div>
                                    </div>

                                    {/* 查檢場所名稱與設備資訊卡 */}
                                    <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/90 mb-5 space-y-2.5 text-xs shadow-inner">
                                        {/* 查檢場所名稱 */}
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-slate-500 font-bold flex items-center gap-1.5 shrink-0">
                                                <Building2 className="w-4 h-4 text-blue-600" />
                                                查檢場所名稱：
                                            </span>
                                            <span className="font-black text-blue-700 text-sm bg-blue-100/70 px-2.5 py-0.5 rounded-lg border border-blue-200 truncate max-w-[200px]" title={renewalTarget.buildingName || '全區 / 未指定場所'}>
                                                {renewalTarget.buildingName || '全區 / 未指定場所'}
                                            </span>
                                        </div>

                                        {/* 設備 / 追蹤項目 */}
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-slate-500 font-bold flex items-center gap-1.5 shrink-0">
                                                <Tag className="w-4 h-4 text-amber-600" />
                                                設備 / 追蹤項目：
                                            </span>
                                            <span className="font-black text-slate-900 text-sm truncate max-w-[200px]" title={renewalTarget.equipmentName || renewalTarget.name || '未指定設備'}>
                                                {renewalTarget.equipmentName || renewalTarget.name || '未指定設備'}
                                            </span>
                                        </div>

                                        {/* 原定到期日 */}
                                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                                            <span className="text-slate-500 font-bold flex items-center gap-1.5 shrink-0">
                                                <Calendar className="w-4 h-4 text-rose-500" />
                                                原定到期日：
                                            </span>
                                            <span className="font-black text-rose-600 font-mono text-xs bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                                                {renewalTarget.endDate ? renewalTarget.endDate.replace(/-/g, '/') : '已到期'}
                                            </span>
                                        </div>
                                    </div>

                                    <form onSubmit={(e) => {
                                        e.preventDefault();
                                        const formData = new FormData(e.currentTarget);
                                        const replacementDate = formData.get('replacementDate') as string;
                                        const newEndDate = formData.get('newEndDate') as string;
                                        handleRenewalSubmit(replacementDate, newEndDate);
                                    }} className="space-y-5">
                                        <div className="space-y-4 bg-slate-50 p-4 rounded-xl border border-slate-100">
                                            <div>
                                                <label className="block text-sm font-bold text-slate-700 mb-1.5 flex items-center gap-2">
                                                    <Calendar className="w-4 h-4 text-emerald-500" />
                                                    {t('replacementDate')}
                                                </label>
                                                <input
                                                    type="date"
                                                    name="replacementDate"
                                                    defaultValue={new Date().toISOString().split('T')[0]}
                                                    required
                                                    className="w-full p-2.5 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none font-bold text-slate-700"
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-sm font-bold text-slate-700 mb-1.5 flex items-center gap-2">
                                                    <Calendar className="w-4 h-4 text-rose-500" />
                                                    {t('newExpiryDate')}
                                                </label>
                                                <input
                                                    type="date"
                                                    name="newEndDate"
                                                    required
                                                    className="w-full p-2.5 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 outline-none font-bold text-slate-700"
                                                />
                                            </div>
                                        </div>

                                        <div className="flex gap-3 justify-end pt-2 border-t border-slate-100">
                                            <button
                                                type="button"
                                                onClick={handleRenewalCancel}
                                                className="px-5 py-2.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700 rounded-xl font-bold transition-colors cursor-pointer"
                                            >
                                                {t('remindLater')}
                                            </button>
                                            <button
                                                type="submit"
                                                className="px-5 py-2.5 bg-red-600 text-white hover:bg-red-700 rounded-xl font-bold shadow-lg shadow-red-200 transition-all hover:scale-105 active:scale-95 cursor-pointer"
                                            >
                                                {t('confirmUpdate')}
                                            </button>
                                        </div>
                                    </form>
                                </div>
                            </div>
                        )
                    }

                    {/* History Modal */}
                    {
                        viewingHistory && (
                            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
                                <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl p-6 animate-in zoom-in-95 duration-200">
                                    <div className="flex justify-between items-start mb-6">
                                        <div>
                                            <h3 className="text-xl font-black text-slate-800 flex items-center gap-2">
                                                <Clock className="w-6 h-6 text-slate-400" />
                                                {t('replacementHistory')}
                                            </h3>
                                            <p className="text-sm text-slate-500 mt-1 font-bold">
                                                {viewingHistory.equipmentName || viewingHistory.name}
                                            </p>
                                        </div>
                                        <button
                                            onClick={() => setViewingHistory(null)}
                                            className="p-2 hover:bg-slate-100 rounded-xl transition-colors"
                                        >
                                            <X className="w-6 h-6 text-slate-400" />
                                        </button>
                                    </div>

                                    <div className="max-h-[60vh] overflow-y-auto custom-scrollbar space-y-4">
                                        {isHistoryLoading ? (
                                            <div className="py-12 flex justify-center items-center">
                                                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-slate-400"></div>
                                            </div>
                                        ) : historyData.length === 0 ? (
                                            <div className="text-center py-12 text-slate-400 font-bold">
                                                {t('noReplacementRecords')}
                                            </div>
                                        ) : (
                                            <div className="relative border-l-2 border-slate-100 ml-4 space-y-8 py-2">
                                                {historyData.map((record, index) => (
                                                    <div key={record.id} className="relative pl-6">
                                                        <div className="absolute -left-[9px] top-0 w-4 h-4 rounded-full bg-white border-4 border-emerald-500" />
                                                        <div className="space-y-2">
                                                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                                                                <span className="inline-flex items-center gap-1.5 font-extrabold text-slate-900">
                                                                    <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                                                                        替換時間
                                                                    </span>
                                                                    {(() => {
                                                                        const repStr = (record.replacementDate || '').trim();
                                                                        const updDate = record.updatedAt ? new Date(record.updatedAt) : null;
                                                                        const validUpd = updDate && !isNaN(updDate.getTime()) ? updDate : null;

                                                                        const fmtDateTime = (dt: Date) =>
                                                                            dt.toLocaleString('zh-TW', {
                                                                                year: 'numeric',
                                                                                month: '2-digit',
                                                                                day: '2-digit',
                                                                                hour: '2-digit',
                                                                                minute: '2-digit',
                                                                                hour12: false
                                                                            });

                                                                        // 純日期字串 YYYY-MM-DD（HTML <input type="date">）若直接丟 new Date() 會被當成 UTC 00:00，在台灣時區永遠變成 08:00
                                                                        if (/^\d{4}-\d{2}-\d{2}$/.test(repStr)) {
                                                                            if (validUpd) {
                                                                                const updYmd = `${validUpd.getFullYear()}-${String(validUpd.getMonth() + 1).padStart(2, '0')}-${String(validUpd.getDate()).padStart(2, '0')}`;
                                                                                // 若替換日為操作當天，直接顯示實際儲存當下的精確時分（如 18:35）
                                                                                if (updYmd === repStr) {
                                                                                    return fmtDateTime(validUpd);
                                                                                }
                                                                            }
                                                                            // 若為補登過去/未來其他日期，僅顯示該日期，不硬印假時區 08:00
                                                                            return repStr.replace(/-/g, '/');
                                                                        }

                                                                        if (repStr) {
                                                                            const parsed = new Date(repStr);
                                                                            if (!isNaN(parsed.getTime())) return fmtDateTime(parsed);
                                                                        }
                                                                        if (validUpd) {
                                                                            return fmtDateTime(validUpd);
                                                                        }
                                                                        return (record.newStartDate || '').replace(/-/g, '/');
                                                                    })()}
                                                                </span>
                                                                <span className="px-2 py-0.5 bg-slate-100 text-slate-600 rounded text-xs font-bold">
                                                                    {t('replacementOperation')}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )
                    }
                </div>
            </div>


            {/* Permissions Modal */}
            {
                isPermissionsModalOpen && (
                    <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-200">
                        <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden transform transition-all scale-100 flex flex-col max-h-[85vh]">
                            {/* Header */}
                            <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50 shrink-0">
                                <h3 className="font-bold text-lg text-slate-800 flex items-center">
                                    <ShieldCheck className="w-5 h-5 mr-2" />
                                    {t('permissionsTitle')}
                                </h3>
                                <button onClick={() => setIsPermissionsModalOpen(false)} className="p-1 hover:bg-slate-200 rounded-full transition-colors">
                                    <X className="w-5 h-5 text-slate-500" />
                                </button>
                            </div>

                            {/* Content */}
                            <div className="p-6 overflow-y-auto custom-scrollbar flex-1">
                                <div className="space-y-4">
                                    <div className="bg-slate-50 rounded-2xl p-4 border border-slate-100 flex gap-3 mb-2">
                                        <ShieldCheck className="w-6 h-6 text-blue-600 shrink-0 mt-0.5" />
                                        <div className="space-y-1">
                                            <p className="text-sm font-bold text-slate-900">{t('permissionsTitle')}</p>
                                            <p className="text-xs text-slate-500 leading-relaxed">
                                                {t('permissionsDesc')}
                                            </p>
                                        </div>
                                    </div>

                                    <div className="space-y-6">
                                        {/* (0) 訪客權限 (Guest Access) Block */}
                                        <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                            <div className="flex items-center justify-between gap-2 px-1">
                                                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
                                                    <User className="w-3.5 h-3.5" />
                                                    {t('sectionGuestAccess')}
                                                </label>
                                            </div>
                                            <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-slate-300">
                                                <div>
                                                    <div className="font-bold text-slate-700 text-sm">{t('allowGuestQuickSearch')}</div>
                                                    <div className="text-[10px] text-slate-400 mt-0.5">{t('allowGuestQuickSearchDesc')}</div>
                                                </div>
                                                <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                    <input
                                                        type="checkbox"
                                                        checked={systemSettings?.allowGuestQuickSearch ?? true}
                                                        onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowGuestQuickSearch: e.target.checked })}
                                                        className="sr-only peer"
                                                    />
                                                    <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-slate-600"></div>
                                                </label>
                                            </div>
                                            <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-slate-300">
                                                <div>
                                                    <div className="font-bold text-slate-700 text-sm">允許訪客使用找尋設備</div>
                                                    <div className="text-[10px] text-slate-400 mt-0.5">允許訪客透過右下角定位按鈕輸入條碼查看設備平面圖位置</div>
                                                </div>
                                                <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                    <input
                                                        type="checkbox"
                                                        checked={systemSettings?.allowGuestEquipmentLocator ?? false}
                                                        onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowGuestEquipmentLocator: e.target.checked })}
                                                        className="sr-only peer"
                                                    />
                                                    <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-slate-600"></div>
                                                </label>
                                            </div>
                                            <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-slate-300">
                                                <div>
                                                    <div className="font-bold text-slate-700 text-sm">{t('allowGuestStartInspection')}</div>
                                                    <div className="text-[10px] text-slate-400 mt-0.5">{t('allowGuestStartInspectionDesc')}</div>
                                                </div>
                                                <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                    <input
                                                        type="checkbox"
                                                        checked={systemSettings?.allowGuestStartInspection ?? false}
                                                        onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowGuestStartInspection: e.target.checked })}
                                                        className="sr-only peer"
                                                    />
                                                    <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-slate-600"></div>
                                                </label>
                                            </div>
                                            <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-slate-300">
                                                <div>
                                                    <div className="font-bold text-slate-700 text-sm">{t('allowGuestRecheck')}</div>
                                                    <div className="text-[10px] text-slate-400 mt-0.5">{t('allowGuestRecheckDesc')}</div>
                                                </div>
                                                <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                    <input
                                                        type="checkbox"
                                                        checked={systemSettings?.allowGuestRecheck ?? false}
                                                        onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowGuestRecheck: e.target.checked })}
                                                        className="sr-only peer"
                                                    />
                                                    <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-slate-600"></div>
                                                </label>
                                            </div>
                                            <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-slate-300">
                                                <div>
                                                    <div className="font-bold text-slate-700 text-sm">{t('allowGuestEquipmentOverview')}</div>
                                                    <div className="text-[10px] text-slate-400 mt-0.5">{t('allowGuestEquipmentOverviewDesc')}</div>
                                                </div>
                                                <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                    <input
                                                        type="checkbox"
                                                        checked={systemSettings?.allowGuestEquipmentOverview ?? false}
                                                        onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowGuestEquipmentOverview: e.target.checked })}
                                                        className="sr-only peer"
                                                    />
                                                    <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-slate-600"></div>
                                                </label>
                                            </div>
                                            <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-slate-300">
                                                <div>
                                                    <div className="font-bold text-slate-700 text-sm">{t('allowGuestHistory')}</div>
                                                    <div className="text-[10px] text-slate-400 mt-0.5">{t('allowGuestHistoryDesc')}</div>
                                                </div>
                                                <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                    <input
                                                        type="checkbox"
                                                        checked={systemSettings?.allowGuestHistory ?? true}
                                                        onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowGuestHistory: e.target.checked })}
                                                        className="sr-only peer"
                                                    />
                                                    <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-slate-600"></div>
                                                </label>
                                            </div>
                                        </div>
                                        {/* (1) 系統設定 (System Settings) Block */}
                                        <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                            <label className="text-xs font-bold text-blue-600 uppercase tracking-wider flex items-center gap-2 px-1">
                                                <Settings className="w-3.5 h-3.5" />
                                                {t('sectionSystemSettings')}
                                            </label>
                                            <div className="grid grid-cols-1 gap-2">
                                                {['Profile', 'Language', 'Background', 'Declaration', 'Notifications', 'QuickSearch', 'LightSettings'].map((item) => (
                                                    <div key={item} className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-blue-200">
                                                        <div>
                                                            <div className="font-bold text-slate-700 text-sm">{t(`allowInspector${item}`)}</div>
                                                            <div className="text-[10px] text-slate-400 mt-0.5">{t(`allowInspector${item}Desc`)}</div>
                                                        </div>
                                                        <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                            <input
                                                                type="checkbox"
                                                                checked={systemSettings?.[`allowInspector${item}` as keyof typeof systemSettings] as boolean ?? true}
                                                                onChange={(e) => handleSaveSystemSettings({ ...systemSettings, [`allowInspector${item}`]: e.target.checked })}
                                                                className="sr-only peer"
                                                            />
                                                            <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600"></div>
                                                        </label>
                                                    </div>
                                                ))}
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-blue-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">找尋設備</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">允許檢查員使用右下角定位按鈕輸入條碼查詢平面圖位置</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowInspectorEquipmentLocator ?? true}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorEquipmentLocator: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600"></div>
                                                    </label>
                                                </div>
                                            </div>
                                        </div>

                                        {/* (1.5) 卡片順序設定 (Card Order Settings) Block */}
                                        <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                            <label className="text-xs font-bold text-indigo-600 uppercase tracking-wider flex items-center gap-2 px-1">
                                                <LayoutGrid className="w-3.5 h-3.5" />
                                                {t('sectionCardOrder')}
                                            </label>
                                            <div className="grid grid-cols-1 gap-2">
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-indigo-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('allowInspectorCustomizeCardOrder')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorCustomizeCardOrderDesc')}</div>
                                                    </div>
                                                    {isAdmin && (
                                                        <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                            <input
                                                                type="checkbox"
                                                                checked={systemSettings?.allowInspectorCustomizeCardOrder ?? false}
                                                                onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorCustomizeCardOrder: e.target.checked })}
                                                                className="sr-only peer"
                                                            />
                                                            <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-indigo-600"></div>
                                                        </label>
                                                    )}
                                                </div>

                                                {/* Button to open Card Order Modal */}
                                                {(isAdmin || systemSettings?.allowInspectorCustomizeCardOrder) && (
                                                    <button
                                                        onClick={() => setIsCardOrderModalOpen(true)}
                                                        className="w-full flex items-center justify-center gap-2 p-3 bg-white border border-dashed border-indigo-300 text-indigo-600 rounded-xl hover:bg-indigo-50 font-bold text-sm transition-all group"
                                                    >
                                                        <LayoutGrid className="w-4 h-4 group-hover:scale-110 transition-transform" />
                                                        {t('cardOrderDesc') || '設定顯示順序'}
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {/* (2) 開始檢查 (Start Inspection) Block */}
                                        <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                            <label className="text-xs font-bold text-red-600 uppercase tracking-wider flex items-center gap-2 px-1">
                                                <PlayCircle className="w-3.5 h-3.5" />
                                                {t('sectionStartInspection')}
                                            </label>
                                            <div className="grid grid-cols-1 gap-2">
                                                {['StartInspection', 'ListInspection', 'MapInspection'].map((item) => (
                                                    <div key={item} className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-red-200">
                                                        <div>
                                                            <div className="font-bold text-slate-700 text-sm">{t(`allowInspector${item}`)}</div>
                                                            <div className="text-[10px] text-slate-400 mt-0.5">{t(`allowInspector${item}Desc`)}</div>
                                                        </div>
                                                        <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                            <input
                                                                type="checkbox"
                                                                checked={systemSettings?.[`allowInspector${item}` as keyof typeof systemSettings] as boolean ?? true}
                                                                onChange={(e) => handleSaveSystemSettings({ ...systemSettings, [`allowInspector${item}`]: e.target.checked })}
                                                                className="sr-only peer"
                                                            />
                                                            <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-red-600"></div>
                                                        </label>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>

                                        {/* (3) 異常複檢 (Abnormal Recheck) Block */}
                                        <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                            <label className="text-xs font-bold text-orange-600 uppercase tracking-wider flex items-center gap-2 px-1">
                                                <AlertTriangle className="w-3.5 h-3.5" />
                                                {t('sectionAbnormalRecheck')}
                                            </label>
                                            <div className="grid grid-cols-1 gap-2">
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-orange-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('allowInspectorAbnormalRecheck')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorAbnormalRecheckDesc')}</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowInspectorAbnormalRecheck ?? true}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorAbnormalRecheck: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-orange-600"></div>
                                                    </label>
                                                </div>
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-orange-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('allowInspectorViewCompletedRechecks')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorViewCompletedRechecksDesc')}</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowInspectorViewCompletedRechecks ?? true}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorViewCompletedRechecks: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-orange-600"></div>
                                                    </label>
                                                </div>
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-orange-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('allowInspectorDeleteAbnormal')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorDeleteAbnormalDesc')}</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowInspectorDeleteAbnormal ?? false}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorDeleteAbnormal: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-orange-600"></div>
                                                    </label>
                                                </div>
                                            </div>
                                        </div>

                                        {/* (4) 我的設備 (My Equipment) Block */}
                                        <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                            <label className="text-xs font-bold text-emerald-600 uppercase tracking-wider flex items-center gap-2 px-1">
                                                <Database className="w-3.5 h-3.5" />
                                                {t('sectionMyEquipment')}
                                            </label>
                                            <div className="grid grid-cols-1 gap-2">
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-emerald-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('allowInspectorMyEquipment')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorMyEquipmentDesc')}</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowInspectorMyEquipment ?? true}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorMyEquipment: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
                                                    </label>
                                                </div>
                                                {['EditEquipment', 'CopyEquipment', 'DeleteEquipment', 'BatchOperations', 'ShowBarcode', 'ShowImage'].map((perm) => (
                                                    <div key={perm} className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-emerald-200">
                                                        <div>
                                                            <div className="font-bold text-slate-700 text-sm">{t(`allowInspector${perm}`)}</div>
                                                            <div className="text-[10px] text-slate-400 mt-0.5">{t(`allowInspector${perm}Desc`)}</div>
                                                        </div>
                                                        <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                            <input
                                                                type="checkbox"
                                                                checked={systemSettings?.[`allowInspector${perm}` as keyof typeof systemSettings] as boolean ?? (perm.includes('Show') ? true : false)}
                                                                onChange={(e) => handleSaveSystemSettings({ ...systemSettings, [`allowInspector${perm}`]: e.target.checked })}
                                                                className="sr-only peer"
                                                            />
                                                            <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
                                                        </label>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>

                                        {/* (5) 我的地圖 (My Map) Block */}
                                        <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                            <label className="text-xs font-bold text-sky-600 uppercase tracking-wider flex items-center gap-2 px-1">
                                                <MapPinned className="w-3.5 h-3.5" />
                                                {t('sectionMyMap')}
                                            </label>
                                            <div className="grid grid-cols-1 gap-2">
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-sky-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('allowInspectorMyMap')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorMyMapDesc')}</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowInspectorMyMap ?? true}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorMyMap: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-sky-600"></div>
                                                    </label>
                                                </div>
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-sky-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('cloudGallery')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('cloudGalleryDesc')}</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowCloudGallery ?? true}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowCloudGallery: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-sky-600"></div>
                                                    </label>
                                                </div>
                                            </div>
                                        </div>

                                        {/* (6) 歷史資料 (History) Block */}
                                        <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                            <label className="text-xs font-bold text-indigo-600 uppercase tracking-wider flex items-center gap-2 px-1">
                                                <History className="w-3.5 h-3.5" />
                                                {t('sectionHistory')}
                                            </label>
                                            <div className="grid grid-cols-1 gap-2">
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-indigo-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('allowInspectorHistory')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorHistoryDesc')}</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowInspectorHistory ?? true}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorHistory: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-indigo-600"></div>
                                                    </label>
                                                </div>
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-indigo-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('allowInspectorDeleteHistory')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorDeleteHistoryDesc')}</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowInspectorDeleteHistory ?? false}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorDeleteHistory: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-indigo-600"></div>
                                                    </label>
                                                </div>
                                                {['HistoryFilter', 'HistoryShowHideFields'].map((item) => (
                                                    <div key={item} className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-indigo-200">
                                                        <div>
                                                            <div className="font-bold text-slate-700 text-sm">{t(`allowInspector${item}`)}</div>
                                                            <div className="text-[10px] text-slate-400 mt-0.5">{t(`allowInspector${item}Desc`)}</div>
                                                        </div>
                                                        <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                            <input
                                                                type="checkbox"
                                                                checked={systemSettings?.[`allowInspector${item}` as keyof typeof systemSettings] as boolean ?? true}
                                                                onChange={(e) => handleSaveSystemSettings({ ...systemSettings, [`allowInspector${item}`]: e.target.checked })}
                                                                className="sr-only peer"
                                                            />
                                                            <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-indigo-600"></div>
                                                        </label>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>

                                        {/* (7) 設備概覽 (Equipment Overview) Block */}
                                        <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                            <label className="text-xs font-bold text-slate-600 uppercase tracking-wider flex items-center gap-2 px-1">
                                                <PieChart className="w-3.5 h-3.5" />
                                                {t('sectionEquipmentOverview')}
                                            </label>
                                            <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-slate-200">
                                                <div>
                                                    <div className="font-bold text-slate-700 text-sm">{t('allowInspectorEquipmentOverview')}</div>
                                                    <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorEquipmentOverviewDesc')}</div>
                                                </div>
                                                <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                    <input
                                                        type="checkbox"
                                                        checked={systemSettings?.allowInspectorEquipmentOverview ?? true}
                                                        onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorEquipmentOverview: e.target.checked })}
                                                        className="sr-only peer"
                                                    />
                                                    <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-slate-600"></div>
                                                </label>
                                            </div>
                                        </div>

                                        {/* (8) 健康指標 (Health Indicators) Block */}
                                        <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                            <label className="text-xs font-bold text-rose-600 uppercase tracking-wider flex items-center gap-2 px-1">
                                                <HeartPulse className="w-3.5 h-3.5" />
                                                {t('sectionHealthIndicators')}
                                            </label>
                                            <div className="grid grid-cols-1 gap-2">
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-rose-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('allowInspectorHealthIndicators')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorHealthIndicatorsDesc')}</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowInspectorHealthIndicators ?? true}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorHealthIndicators: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-rose-600"></div>
                                                    </label>
                                                </div>
                                                {['EditHealth', 'DeleteHealth'].map((item) => (
                                                    <div key={item} className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-rose-200">
                                                        <div>
                                                            <div className="font-bold text-slate-700 text-sm">{t(`allowInspector${item}`)}</div>
                                                            <div className="text-[10px] text-slate-400 mt-0.5">{t(`allowInspector${item}Desc`)}</div>
                                                        </div>
                                                        <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                            <input
                                                                type="checkbox"
                                                                checked={systemSettings?.[`allowInspector${item}` as keyof typeof systemSettings] as boolean ?? false}
                                                                onChange={(e) => handleSaveSystemSettings({ ...systemSettings, [`allowInspector${item}`]: e.target.checked })}
                                                                className="sr-only peer"
                                                            />
                                                            <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-rose-600"></div>
                                                        </label>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>

                                        {/* (8) 新增設備 (Add Equipment) Block */}
                                        <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                            <label className="text-xs font-bold text-teal-600 uppercase tracking-wider flex items-center gap-2 px-1">
                                                <PlusCircle className="w-3.5 h-3.5" />
                                                {t('sectionAddEquipment')}
                                            </label>
                                            <div className="grid grid-cols-1 gap-2">
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-teal-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('allowInspectorAddEquipment')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorAddEquipmentDesc')}</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowInspectorAddEquipment ?? false}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorAddEquipment: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-teal-600"></div>
                                                    </label>
                                                </div>
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-teal-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('allowInspectorEquipmentPhoto')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorEquipmentPhotoDesc')}</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowInspectorEquipmentPhoto ?? true}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorEquipmentPhoto: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-teal-600"></div>
                                                    </label>
                                                </div>
                                            </div>
                                        </div>

                                        {/* (9) 新增清單/階層 (Add List / Hierarchy) Block */}
                                        <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                            <label className="text-xs font-bold text-purple-600 uppercase tracking-wider flex items-center gap-2 px-1">
                                                <ShieldCheck className="w-3.5 h-3.5" />
                                                {t('sectionAddList')}
                                            </label>
                                            <div className="grid grid-cols-1 gap-2">
                                                <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-purple-200">
                                                    <div>
                                                        <div className="font-bold text-slate-700 text-sm">{t('allowInspectorManageHierarchy')}</div>
                                                        <div className="text-[10px] text-slate-400 mt-0.5">{t('allowInspectorManageHierarchyDesc')}</div>
                                                    </div>
                                                    <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                        <input
                                                            type="checkbox"
                                                            checked={systemSettings?.allowInspectorManageHierarchy ?? false}
                                                            onChange={(e) => handleSaveSystemSettings({ ...systemSettings, allowInspectorManageHierarchy: e.target.checked })}
                                                            className="sr-only peer"
                                                        />
                                                        <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-purple-600"></div>
                                                    </label>
                                                </div>
                                                {['ResetDefaults', 'EditHierarchy', 'DeleteHierarchy'].map((perm) => (
                                                    <div key={perm} className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-100 transition-colors hover:border-purple-200">
                                                        <div>
                                                            <div className="font-bold text-slate-700 text-sm">{t(`allowInspector${perm}`)}</div>
                                                            <div className="text-[10px] text-slate-400 mt-0.5">{t(`allowInspector${perm}Desc`)}</div>
                                                        </div>
                                                        <label className="relative inline-flex items-center cursor-pointer ml-4">
                                                            <input
                                                                type="checkbox"
                                                                checked={systemSettings?.[`allowInspector${perm}` as keyof typeof systemSettings] as boolean ?? false}
                                                                onChange={(e) => handleSaveSystemSettings({ ...systemSettings, [`allowInspector${perm}`]: e.target.checked })}
                                                                className="sr-only peer"
                                                            />
                                                            <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-purple-600"></div>
                                                        </label>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                )
            }

            {/* Organization Manager Modal */}
            {
                showOrgManager && (
                    <Suspense fallback={null}>
                        <OrganizationManager
                            user={user}
                            currentOrgId={user.currentOrganizationId || null}
                            onClose={() => setShowOrgManager(false)}
                            onOrgSwitch={(orgId) => {
                                onOrgSwitch(orgId);
                            }}
                            systemSettings={systemSettings}
                        />
                    </Suspense>
                )
            }

            {/* Custom Alert Modal for Dashboard */}
            {alertConfig && (
                <CustomAlertModal
                    isOpen={alertConfig.isOpen}
                    title={alertConfig.title}
                    message={alertConfig.message}
                    type={alertConfig.type || 'alert'}
                    onConfirm={() => {
                        if (alertConfig.onConfirm) {
                            alertConfig.onConfirm();
                        } else {
                            setAlertConfig(null);
                        }
                    }}
                    onCancel={() => {
                        if (alertConfig.onCancel) {
                            alertConfig.onCancel();
                        } else {
                            setAlertConfig(null);
                        }
                    }}
                />
            )}

            {/* Equipment Passport Quick Card Modal */}
            {passportEquipment && (
                <Suspense fallback={null}>
                    <EquipmentPassportModal
                        isOpen={!!passportEquipment}
                        onClose={() => setPassportEquipment(null)}
                        equipment={passportEquipment}
                        user={user}
                        lightSettings={currentLightSettings}
                        onStartInspection={(!user.isGuest ? (isAdmin || systemSettings?.allowInspectorStartInspection !== false) : systemSettings?.allowGuestStartInspection === true) ? () => onCreateNew(passportEquipment.barcode || passportEquipment.id) : undefined
                        }
                        onViewFullHistory={(!user.isGuest ? (isAdmin || systemSettings?.allowInspectorHistory !== false) : systemSettings?.allowGuestHistory !== false) ? (code) => {
                            setSearchTerm(code.toUpperCase());
                            setSearchParams({ q: code.toUpperCase() }, { replace: true });
                        } : undefined}
                    />
                </Suspense>
            )}

            {/* Card Order Modal */}
            <CardOrderModal
                isOpen={isCardOrderModalOpen}
                onClose={() => setIsCardOrderModalOpen(false)}
                currentOrder={cardOrder}
                onSave={handleSaveCardOrder}
                onReset={handleResetCardOrder}
            />

            {/* Quick Equipment Map Locator Modal */}
            {isEquipmentLocatorOpen && (
                <Suspense fallback={null}>
                    <EquipmentLocatorModal
                        isOpen={isEquipmentLocatorOpen}
                        onClose={() => setIsEquipmentLocatorOpen(false)}
                        user={user}
                        equipmentList={equipment}
                    />
                </Suspense>
            )}

            {/* Guest Share Pass QR Code Modal */}
            {isGuestShareModalOpen && (
                <Suspense fallback={null}>
                    <GuestShareModal
                        isOpen={isGuestShareModalOpen}
                        onClose={() => setIsGuestShareModalOpen(false)}
                        organizationId={user.currentOrganizationId}
                        organizationName={user.currentOrganizationId ? currentOrgName : t('personalOrganization')}
                        systemSettings={systemSettings}
                        isAdmin={isAdmin}
                        onEnableGuestForCurrentOrg={async () => {
                            if (!user.currentOrganizationId) return;
                            await handleSaveSystemSettings({
                                ...systemSettings,
                                allowGuestView: true,
                                guestOrganizationId: user.currentOrganizationId,
                                guestOrganizationName: currentOrgName
                            });
                        }}
                    />
                </Suspense>
            )}
        </div>
    );
};

export default Dashboard;
