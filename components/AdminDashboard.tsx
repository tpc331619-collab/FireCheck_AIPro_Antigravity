import React, { useState, useEffect } from 'react';
import { StorageService, WhitelistEntry } from '../services/storageService';
import { Organization, OrganizationRole, SystemSettings } from '../types';
import { ShieldCheck, User, Users, Check, X, Search, RefreshCw, LogOut, Clock, Building, Building2, Trash2, ChevronRight, Info, Settings, RotateCcw, Download, UserPlus, Eye, EyeOff, KeyRound } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import {
    DEMO_ORG_ID,
    DEMO_ORG_NAME,
    downloadDemoQrCode,
    resetDemoSandbox,
    getOrCreateDeviceDemoOrgId,
    cleanupAllDeviceDemoSandboxes,
    isDemoSandboxOrg,
} from '../utils/demoSeeder';
import { createAuthUserWithoutSignOut } from '../services/firebase';


interface AdminDashboardProps {
    currentUser: { email: string; uid: string };
    currentOrganizationId?: string | null;
    onClose: () => void;
}

const UserAvatar = ({ photoURL, name, size = 'md' }: { photoURL?: string | null, name?: string | null, size?: 'sm' | 'md' | 'lg' }) => {
    const [error, setError] = useState(false);

    if (error || !photoURL) {
        return (
            <div className={`rounded-full bg-slate-100 flex items-center justify-center text-slate-400 border border-slate-200 transition-all group-hover/avatar:scale-105 ${size === 'lg' ? 'w-12 h-12' : 'w-11 h-11'}`}>
                <User className={`${size === 'lg' ? 'w-6 h-6' : 'w-6 h-6'}`} />
            </div>
        );
    }

    return (
        <img
            src={photoURL}
            alt={name || 'User'}
            onError={() => setError(true)}
            className={`rounded-full object-cover border-2 border-white shadow-sm ring-1 ring-slate-200 transition-all group-hover/avatar:scale-105 ${size === 'lg' ? 'w-12 h-12' : 'w-11 h-11'}`}
        />
    );
};

const AdminDashboard: React.FC<AdminDashboardProps> = ({ currentUser, currentOrganizationId, onClose }) => {
    const isSuperOwner = currentUser.email?.toLowerCase() === 'b28803078@gmail.com';
    const isDemoAdminSession =
        !isSuperOwner &&
        (/^demo\d*@/i.test(currentUser.email || '') || isDemoSandboxOrg(currentOrganizationId));

    const isDemoUserEntry = (u: WhitelistEntry) =>
        /^demo\d*@/i.test(u.email || '') || isDemoSandboxOrg(u.orgId);
    const [users, setUsers] = useState<WhitelistEntry[]>([]);
    const [organizations, setOrganizations] = useState<Organization[]>([]);
    const [loading, setLoading] = useState(true);
    const [filterStatus, setFilterStatus] = useState<'all' | 'pending' | 'approved' | 'blocked' | 'settings'>('all');
    const [expandedEmails, setExpandedEmails] = useState<Set<string>>(new Set());
    const [systemSettings, setSystemSettings] = useState<SystemSettings>({ allowGuestView: false });
    const [isResettingDemo, setIsResettingDemo] = useState(false);
    const [demoStatusMsg, setDemoStatusMsg] = useState<string>('');
    const [showAddWhitelist, setShowAddWhitelist] = useState(false);
    const [newWhitelistEmail, setNewWhitelistEmail] = useState('');
    const [newWhitelistPassword, setNewWhitelistPassword] = useState('');
    const [newWhitelistName, setNewWhitelistName] = useState('');
    const [newWhitelistOrgId, setNewWhitelistOrgId] = useState<string>(DEMO_ORG_ID);
    const [isAddingWhitelist, setIsAddingWhitelist] = useState(false);
    const [revealedPasswordEmails, setRevealedPasswordEmails] = useState<Set<string>>(new Set());
    const [guestOrgSavedMsg, setGuestOrgSavedMsg] = useState('');
    const initialLoadRef = React.useRef(true);

    const handleManualAddWhitelist = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = newWhitelistEmail.trim().toLowerCase();
        if (!trimmed || !trimmed.includes('@')) {
            alert('請輸入正確的 Email 格式');
            return;
        }
        if (newWhitelistPassword && newWhitelistPassword.length < 6) {
            alert('密碼至少需要 6 個字元（若帳號已存在可留空）');
            return;
        }
        setIsAddingWhitelist(true);
        try {
            let createdUid: string | undefined;
            if (newWhitelistPassword) {
                createdUid = await createAuthUserWithoutSignOut(trimmed, newWhitelistPassword);
            }
            const targetOrg = organizations.some(o => o.id === newWhitelistOrgId) ? newWhitelistOrgId : (newWhitelistOrgId || null);
            await StorageService.addApprovedWhitelistEntry(trimmed, newWhitelistName, 'user', targetOrg, createdUid, newWhitelistPassword || undefined);
            setNewWhitelistEmail('');
            setNewWhitelistPassword('');
            setNewWhitelistName('');
            setShowAddWhitelist(false);
            await loadData();
        } catch (err: any) {
            console.error('Manual add whitelist failed:', err);
            if (err?.code === 'auth/email-already-in-use') {
                alert('此 Email 已存在於 Firebase 帳號中，請將密碼欄位留空後再按「確認核准」即可直接加入白名單。');
            } else {
                alert(`新增失敗：${err?.message || '請稍後再試'}`);
            }
        } finally {
            setIsAddingWhitelist(false);
        }
    };

    const handleResetDemoSandbox = async () => {
        if (!window.confirm(`確定要初始化 / 重置「${DEMO_ORG_NAME}」主模板與本裝置測試沙盒嗎？\n（此操作僅影響 Demo 測試環境，不會動到任何正式場域資料）`)) {
            return;
        }
        setIsResettingDemo(true);
        setDemoStatusMsg('');
        try {
            const res = await resetDemoSandbox({
                uid: currentUser.uid,
                email: currentUser.email,
            }, DEMO_ORG_ID);
            const myDeviceSandbox = getOrCreateDeviceDemoOrgId();
            if (myDeviceSandbox !== DEMO_ORG_ID) {
                await resetDemoSandbox({
                    uid: currentUser.uid,
                    email: currentUser.email,
                }, myDeviceSandbox);
            }
            await loadData();
            setDemoStatusMsg(`✅ 已重置完成！共建立 ${res.equipmentCount} 具設備（含 6 紅燈待檢）、${res.abnormalPendingCount} 筆待複檢異常、${res.mapCount} 張示範平面圖與近 3 個月歷史報表。`);
        } catch (err: any) {
            console.error('Demo sandbox reset failed:', err);
            setDemoStatusMsg(`❌ 重置失敗：${err?.message || '請確認權限'}`);
        } finally {
            setIsResettingDemo(false);
        }
    };

    const handleCleanupDeviceSandboxes = async () => {
        if (!window.confirm('確定要清除所有評審裝置產生的暫存測試沙盒嗎？\n（清除後，評審下次開啟時會自動重新取得一套全新示範資料；正式場域資料完全不受影響）')) {
            return;
        }
        setIsResettingDemo(true);
        setDemoStatusMsg('');
        try {
            const { deletedDocs } = await cleanupAllDeviceDemoSandboxes();
            setDemoStatusMsg(`🧹 已清理完成！共清除 ${deletedDocs} 筆各裝置測試沙盒暫存紀錄（下次開啟任何測試裝置將自動產生全新示範資料）。`);
        } catch (err: any) {
            console.error('Cleanup device sandboxes failed:', err);
            setDemoStatusMsg(`❌ 清理失敗：${err?.message || '請確認權限'}`);
        } finally {
            setIsResettingDemo(false);
        }
    };

    const toggleExpand = (email: string) => {
        setExpandedEmails(prev => {
            const next = new Set(prev);
            if (next.has(email)) next.delete(email);
            else next.add(email);
            return next;
        });
    };

    const { t } = useLanguage();

    useEffect(() => {
        console.log('[AdminDashboard] Mounted');
        loadData();

        // Subscribe to real-time updates for the whitelist
        const unsubscribe = StorageService.onWhitelistChange((updatedUsers) => {
            console.log('[AdminDashboard] Real-time whitelist update received, count:', updatedUsers.length);
            setUsers(updatedUsers);

            // Auto-switch to pending on first load if pending users exist
            if (initialLoadRef.current && updatedUsers.some(u => u.status === 'pending')) {
                setFilterStatus('pending');
            }
            initialLoadRef.current = false;

            setLoading(false);
        });

        return () => {
            console.log('[AdminDashboard] Unmounting, unsubscribing');
            unsubscribe();
        };
    }, []);

    // Demo 管理員登入時僅顯示 Demo 示範帳號與 Demo 組織，完全隱藏正式場域（如北部儲運中心）人員與組織清單
    const visibleUsers = isDemoAdminSession ? users.filter(isDemoUserEntry) : users;
    const visibleOrganizations = isDemoAdminSession
        ? organizations.filter((o) => isDemoSandboxOrg(o.id))
        : organizations;

    const getStatusCount = (status: 'all' | 'pending' | 'approved' | 'blocked') => {
        if (status === 'all') return visibleUsers.length;
        return visibleUsers.filter(u => u.status === status).length;
    };

    const loadData = async () => {
        setLoading(true);
        try {
            // Fetch initial whitelist (subscriber will also trigger, but we fetch initially for immediate display if possible)
            const whitelist = await StorageService.getWhitelist();
            setUsers(whitelist);

            // Fetch all orgs (and merge user's orgs as fallback) so admin always sees Demo & all orgs
            const [allOrgs, adminOrgs] = await Promise.all([
                StorageService.getAllOrganizations(),
                StorageService.getUserOrganizations(currentUser.uid, currentUser.email)
            ]);
            const orgMap = new Map<string, Organization>();
            [...allOrgs, ...adminOrgs].forEach(o => orgMap.set(o.id, o));
            setOrganizations(Array.from(orgMap.values()));

            await loadSystemSettings();

        } catch (error) {
            console.error("Failed to load admin data", error);
        } finally {
            setLoading(false);
        }
    };

    const loadSystemSettings = async () => {
        const settings = await StorageService.getSystemSettings();
        if (settings) {
            setSystemSettings(settings);
        }
    };

    const handleUpdateSystemSettings = async (key: keyof SystemSettings, value: any) => {
        const newSettings = { ...systemSettings, [key]: value };
        setSystemSettings(newSettings);
        setGuestOrgSavedMsg('');
        try {
            await StorageService.saveSystemSettings(newSettings);
            setGuestOrgSavedMsg('✅ 已儲存至雲端');
            setTimeout(() => setGuestOrgSavedMsg(''), 3000);
        } catch (error) {
            console.error("Failed to save system settings", error);
            // Revert on error
            setSystemSettings(systemSettings);
            alert(t('saveFailed') || '儲存失敗');
        }
    };

    const handleUpdateGuestOrganization = async (orgId: string) => {
        const org = organizations.find(o => o.id === orgId);
        const newSettings = {
            ...systemSettings,
            guestOrganizationId: orgId,
            guestOrganizationName: org?.name || ''
        };
        setSystemSettings(newSettings);
        setGuestOrgSavedMsg('');
        try {
            await StorageService.saveSystemSettings(newSettings);
            setGuestOrgSavedMsg('✅ 已儲存至雲端');
        } catch (error: any) {
            console.error("Failed to save system settings", error);
            setSystemSettings(systemSettings);
            setGuestOrgSavedMsg(`❌ 儲存失敗: ${error?.code || error?.message || '權限不足'}`);
            alert(`儲存失敗：${error?.message || '請確認網路或 Firestore 權限'}`);
        }
    };

    const handleUpdateStatus = async (email: string, status: 'approved' | 'blocked' | 'pending') => {
        try {
            await StorageService.updateWhitelistEntry(email, { status });
            setUsers(prev => prev.map(u => u.email === email ? { ...u, status } : u));
        } catch (error) {
            alert('更新失敗');
        }
    };

    const handleUpdateRole = async (email: string, role: 'admin' | 'user') => {
        try {
            await StorageService.updateWhitelistEntry(email, { role });
            setUsers(prev => prev.map(u => u.email === email ? { ...u, role } : u));
        } catch (error) {
            alert('更新失敗');
        }
    };

    const handleAssignOrg = async (email: string, orgId: string) => {
        try {
            await StorageService.updateWhitelistEntry(email, { orgId: orgId || null });
            setUsers(prev => prev.map(u => u.email === email ? { ...u, orgId: orgId || null } : u));
        } catch (error) {
            alert('更新失敗');
        }
    };

    const handleUpdatePermission = async (email: string, field: 'allowCreateOrg' | 'allowPersonalWorkspace', value: boolean) => {
        try {
            await StorageService.updateWhitelistEntry(email, { [field]: value });
            setUsers(prev => prev.map(u => u.email === email ? { ...u, [field]: value } : u));
        } catch (error) {
            alert('更新失敗');
        }
    };

    const handleDeleteUser = async (email: string) => {
        if (!confirm(t('deleteConfirm') || '確定要刪除此用戶嗎？此動作無法復原。')) return;

        try {
            await StorageService.deleteWhitelistEntry(email);
            setUsers(prev => prev.filter(u => u.email !== email));
        } catch (error) {
            console.error('Delete failed:', error);
            alert('刪除失敗');
        }
    };

    const filteredUsers = visibleUsers.filter(user => {
        const matchesStatus = filterStatus === 'all' || user.status === filterStatus;
        return matchesStatus;
    });

    const isProtectedAccount = (u: WhitelistEntry) =>
        isDemoAdminSession ||
        u.email?.toLowerCase() === currentUser.email?.toLowerCase();

    return (
        <div
            className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-3 sm:p-5 backdrop-blur-sm animate-in fade-in duration-200 font-sans text-slate-900"
            onClick={onClose}
        >
            <div
                className="bg-white rounded-3xl w-full max-w-[1080px] shadow-2xl border border-slate-200/80 overflow-hidden transform transition-all scale-100 flex flex-col max-h-[88vh]"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Modal Header */}
                <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-gradient-to-r from-slate-50 via-white to-slate-50 shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-rose-50 to-orange-50 border border-rose-200/70 flex items-center justify-center shadow-inner shrink-0">
                            <Settings className="w-5 h-5 text-rose-500" />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h3 className="font-extrabold text-lg text-slate-800 leading-tight" style={{ fontFamily: "'Outfit', sans-serif" }}>
                                    {t('adminDashboard') || '管理員後台'}
                                </h3>
                                <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-rose-50 text-rose-600 border border-rose-200/60">
                                    ADMIN
                                </span>
                            </div>
                            <p className="text-[11px] text-slate-400 font-medium tracking-wider mt-0.5">
                                帳號白名單審核 · 角色權限 · 組織空間指派
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-3">
                        {/* Segmented Tab Switcher in Header */}
                        <div className="hidden sm:flex bg-slate-100/90 p-1 rounded-xl border border-slate-200/70">
                            <button
                                onClick={() => setFilterStatus('all')}
                                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${filterStatus !== 'settings'
                                    ? 'bg-white text-blue-600 shadow-sm ring-1 ring-slate-200/60'
                                    : 'text-slate-500 hover:text-slate-800'
                                    }`}
                                style={{ fontFamily: "'Outfit', sans-serif" }}
                            >
                                <Users className="w-3.5 h-3.5" />
                                {t('userManagement') || '用戶管理'}
                            </button>
                            <button
                                onClick={() => setFilterStatus('settings')}
                                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${filterStatus === 'settings'
                                    ? 'bg-white text-blue-600 shadow-sm ring-1 ring-slate-200/60'
                                    : 'text-slate-500 hover:text-slate-800'
                                    }`}
                                style={{ fontFamily: "'Outfit', sans-serif" }}
                            >
                                <Settings className="w-3.5 h-3.5" />
                                {t('globalSettings') || '全域設定'}
                            </button>
                        </div>

                        <button
                            onClick={onClose}
                            className="p-2 hover:bg-slate-100 text-slate-400 hover:text-slate-600 rounded-xl transition-colors"
                            title={t('close')}
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                </div>

                {/* Mobile Tabs (Only visible on small screens) */}
                <div className="flex sm:hidden border-b border-slate-100 bg-white shrink-0">
                    <button
                        onClick={() => setFilterStatus('all')}
                        className={`flex-1 py-3 text-xs font-bold border-b-2 transition-colors flex items-center justify-center gap-1.5 ${filterStatus !== 'settings'
                            ? 'border-blue-600 text-blue-600 bg-blue-50/40'
                            : 'border-transparent text-slate-500'
                            }`}
                    >
                        <Users className="w-3.5 h-3.5" />
                        {t('userManagement') || '用戶管理'}
                    </button>
                    <button
                        onClick={() => setFilterStatus('settings')}
                        className={`flex-1 py-3 text-xs font-bold border-b-2 transition-colors flex items-center justify-center gap-1.5 ${filterStatus === 'settings'
                            ? 'border-blue-600 text-blue-600 bg-blue-50/40'
                            : 'border-transparent text-slate-500'
                            }`}
                    >
                        <Settings className="w-3.5 h-3.5" />
                        {t('globalSettings') || '全域設定'}
                    </button>
                </div>

                {/* Modal Scrollable Content */}
                <main className="p-5 sm:p-6 overflow-y-auto custom-scrollbar flex-1 bg-slate-50/50 space-y-4">
                    {/* Status Filters Bar (Only shown in User Management tab) */}
                    {filterStatus !== 'settings' && (
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0 scrollbar-hide">
                                {(['all', 'pending', 'approved', 'blocked'] as const).map(status => (
                                    <button
                                        key={status}
                                        onClick={() => setFilterStatus(status)}
                                        className={`px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all border flex items-center gap-1.5 ${filterStatus === status
                                            ? 'bg-blue-600 text-white border-blue-600 shadow-sm shadow-blue-200'
                                            : 'bg-white text-slate-600 border-slate-200/90 hover:bg-slate-50 hover:border-slate-300'
                                            }`}
                                        style={{ fontFamily: "'Outfit', sans-serif" }}
                                    >
                                        <span>
                                            {status === 'all' && (t('all') || '全部顯示')}
                                            {status === 'pending' && (t('statusPending') || '待審核')}
                                            {status === 'approved' && (t('statusApproved') || '已核准')}
                                            {status === 'blocked' && (t('statusBlocked') || '已停用')}
                                        </span>
                                        <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-extrabold ${filterStatus === status ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'}`}>
                                            {getStatusCount(status)}
                                        </span>
                                    </button>
                                ))}
                            </div>

                            <div className="flex items-center gap-2">
                                {!isDemoAdminSession && (
                                    <button
                                        type="button"
                                        onClick={() => setShowAddWhitelist(v => !v)}
                                        className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-colors shadow-2xs active:scale-95"
                                    >
                                        <UserPlus className="w-3.5 h-3.5" />
                                        <span>手動新增白名單</span>
                                    </button>
                                )}
                                <button
                                    onClick={loadData}
                                    className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200/90 rounded-xl text-xs font-bold text-slate-600 hover:text-blue-600 hover:border-blue-200 transition-colors shadow-2xs active:scale-95"
                                    title={t('refresh') || "重新整理"}
                                >
                                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-600' : ''}`} />
                                    <span className="hidden sm:inline">重新整理</span>
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Manual Add Whitelist Inline Panel */}
                    {filterStatus !== 'settings' && showAddWhitelist && (
                        <form
                            onSubmit={handleManualAddWhitelist}
                            className="bg-white rounded-xl p-4 border border-blue-200 shadow-xs flex flex-col sm:flex-row items-stretch sm:items-end gap-3 animate-in fade-in duration-150"
                        >
                            <div className="flex-1 min-w-0">
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">帳號 Email（自動設為已核准）</label>
                                <input
                                    type="email"
                                    required
                                    value={newWhitelistEmail}
                                    onChange={(e) => setNewWhitelistEmail(e.target.value)}
                                    placeholder="例如 demomode03@gmail.com"
                                    className="w-full px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-blue-500"
                                />
                            </div>
                            <div className="sm:w-40">
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">登入密碼（選填，≥6碼）</label>
                                <input
                                    type="text"
                                    value={newWhitelistPassword}
                                    onChange={(e) => setNewWhitelistPassword(e.target.value)}
                                    placeholder="留空則僅開白名單"
                                    className="w-full px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-blue-500"
                                />
                            </div>
                            <div className="sm:w-32">
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">顯示名稱（選填）</label>
                                <input
                                    type="text"
                                    value={newWhitelistName}
                                    onChange={(e) => setNewWhitelistName(e.target.value)}
                                    placeholder="Demo 評審"
                                    className="w-full px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-blue-500"
                                />
                            </div>
                            <div className="sm:w-52">
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">指派組織</label>
                                <select
                                    value={newWhitelistOrgId}
                                    onChange={(e) => setNewWhitelistOrgId(e.target.value)}
                                    className="w-full px-3 py-2 text-xs font-bold text-slate-800 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-blue-500"
                                >
                                    <option value="">不指定組織</option>
                                    {visibleOrganizations.map(org => (
                                        <option key={org.id} value={org.id}>{org.name}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <button
                                    type="submit"
                                    disabled={isAddingWhitelist}
                                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg transition-colors disabled:opacity-50"
                                >
                                    {isAddingWhitelist ? '新增中...' : '確認核准'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowAddWhitelist(false)}
                                    className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-bold rounded-lg transition-colors"
                                >
                                    取消
                                </button>
                            </div>
                        </form>
                    )}

                {filterStatus === 'settings' ? (
                    <div className="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden p-6 animate-in fade-in duration-200">
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                            <h2 className="text-base font-bold text-slate-800 flex items-center gap-2">
                                <Settings className="w-5 h-5 text-blue-600" />
                                {t('guestModeSettings') || '訪客模式設定'}
                            </h2>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="bg-slate-50/70 rounded-2xl p-5 border border-slate-200/80 flex flex-col justify-between">
                                <div className="flex items-center justify-between gap-4">
                                    <div>
                                        <h3 className="text-sm font-bold text-slate-800">{t('allowGuestView') || '允許訪客瀏覽'}</h3>
                                        <p className="text-xs text-slate-500 mt-1 leading-relaxed">{t('allowGuestViewDesc') || '啟用後，未登入的訪客可以查看公開資料。'}</p>
                                    </div>
                                    <label className={`relative inline-flex items-center shrink-0 ${isDemoAdminSession ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
                                        <input
                                            type="checkbox"
                                            disabled={isDemoAdminSession}
                                            checked={systemSettings.allowGuestView}
                                            onChange={(e) => !isDemoAdminSession && handleUpdateSystemSettings('allowGuestView', e.target.checked)}
                                            className="sr-only peer"
                                        />
                                        <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-100 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                                    </label>
                                </div>
                            </div>

                            <div className="bg-slate-50/70 rounded-2xl p-5 border border-slate-200/80">
                                <div className="flex items-center justify-between gap-2 mb-1">
                                    <h3 className="text-sm font-bold text-slate-800">{t('guestOrganization') || '訪客公開組織'}</h3>
                                    {guestOrgSavedMsg && (
                                        <span className="text-[11px] font-bold text-emerald-600">{guestOrgSavedMsg}</span>
                                    )}
                                </div>
                                <p className="text-xs text-slate-500 mb-3">{t('guestOrganizationDesc') || '選擇一個組織，訪客模式將會顯示該組織的資料。'}</p>
                                <div className="relative">
                                    <select
                                        value={systemSettings.guestOrganizationId || ''}
                                        disabled={isDemoAdminSession}
                                        onChange={(e) => !isDemoAdminSession && handleUpdateGuestOrganization(e.target.value)}
                                        className={`appearance-none w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs font-bold text-slate-700 ${isDemoAdminSession ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
                                    >
                                        <option value="">{t('selectOrganization') || '請選擇組織...'}</option>
                                        {visibleOrganizations.map(org => (
                                            <option key={org.id} value={org.id}>
                                                {org.name}
                                            </option>
                                        ))}
                                    </select>
                                    <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-slate-400">
                                        <Building2 className="h-4 w-4" />
                                    </div>
                                </div>
                                {systemSettings.guestOrganizationId && (
                                    <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-blue-600 font-bold bg-blue-50/80 px-3 py-1.5 rounded-lg border border-blue-100 truncate">
                                        <Info className="w-3.5 h-3.5 shrink-0" />
                                        <span className="truncate">{t('currentPublicOrg') || '目前公開組織'}: {systemSettings.guestOrganizationName}</span>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* 評審 Demo 體驗環境（獨立沙盒） */}
                        <div className="mt-6 pt-6 border-t border-slate-200">
                            <div className="bg-slate-50 rounded-xl p-5 border border-slate-300/90 border-l-[6px] border-l-indigo-600 flex flex-col gap-4">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div>
                                        <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                                            <span>評審 Demo 體驗環境（獨立沙盒）</span>
                                            <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                                安全隔離
                                            </span>
                                        </h3>
                                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                                            每位評審開啟「{DEMO_ORG_NAME}」時皆會依其瀏覽器裝置自動分配獨立沙盒（首次開啟自動鋪好 24 具設備、3 筆待複檢與 2 筆已修復異常、2 張平面圖、近 3 個月歷史報表），<strong>多人共用同一組測試帳號也不會互相干擾，且絕對不影響正式場域資料</strong>。
                                        </p>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                                        <button
                                            type="button"
                                            onClick={handleResetDemoSandbox}
                                            disabled={isResettingDemo}
                                            className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg shadow-sm transition-all active:scale-95 disabled:opacity-50"
                                            title="只重置你目前這台電腦的 Demo 資料，不會影響其他評審"
                                        >
                                            <RotateCcw className={`w-4 h-4 ${isResettingDemo ? 'animate-spin' : ''}`} />
                                            <span>{isResettingDemo ? '處理中...' : '重置本機 Demo'}</span>
                                        </button>
                                        {!isDemoAdminSession && (
                                            <button
                                                type="button"
                                                onClick={handleCleanupDeviceSandboxes}
                                                disabled={isResettingDemo}
                                                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 hover:border-rose-300 text-xs font-bold rounded-lg shadow-xs transition-all active:scale-95 disabled:opacity-50"
                                                title="彩排結束或決審賽後，一鍵清除所有評審裝置留在雲端的測試紀錄"
                                            >
                                                <Trash2 className="w-3.5 h-3.5" />
                                                <span>賽後清空所有評審紀錄</span>
                                            </button>
                                        )}
                                    </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/80">
                                    <span className="text-xs font-bold text-slate-700 mr-1">無鏡頭桌機評審測試用 QR 圖檔：</span>
                                    <button
                                        type="button"
                                        onClick={() => downloadDemoQrCode('DN42')}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg text-xs font-bold transition-colors"
                                    >
                                        <Download className="w-3.5 h-3.5 text-indigo-600" />
                                        下載 DN42 QR Code
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => downloadDemoQrCode('DN23')}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg text-xs font-bold transition-colors"
                                    >
                                        <Download className="w-3.5 h-3.5 text-indigo-600" />
                                        下載 DN23 QR Code
                                    </button>
                                </div>

                                {demoStatusMsg && (
                                    <div className="text-xs font-semibold px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-800">
                                        {demoStatusMsg}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                ) : (
                    /* User List - Mobile Cards & Desktop Table */
                    <div className="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">

                        {/* Desktop Table View (Zero horizontal scroll, well-proportioned columns) */}
                        <div className="hidden md:block">
                            <table className="w-full text-left text-xs border-collapse">
                                <thead>
                                    <tr className="bg-slate-50/90 border-b border-slate-200/70 text-slate-500">
                                        <th className="pl-5 pr-3 py-3 font-bold uppercase tracking-wider text-xs" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('user') || '使用者'}</th>
                                        <th className="px-2.5 py-3 font-bold uppercase tracking-wider text-xs whitespace-nowrap" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('status') || '狀態'}</th>
                                        <th className="px-2.5 py-3 font-bold uppercase tracking-wider text-xs whitespace-nowrap" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('rolePermission') || '身分 / 權限'}</th>
                                        <th className="px-2 py-3 font-bold uppercase tracking-wider text-xs whitespace-nowrap text-center" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('allowCreateOrg') || '建立組織'}</th>
                                        <th className="px-2 py-3 font-bold uppercase tracking-wider text-xs whitespace-nowrap text-center" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('allowPersonalWorkspace') || '個人空間'}</th>
                                        <th className="px-2.5 py-3 font-bold uppercase tracking-wider text-xs whitespace-nowrap min-w-[148px]" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('assignOrg') || '指派組織'}</th>
                                        <th className="px-2.5 py-3 font-bold uppercase tracking-wider text-xs whitespace-nowrap" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('applyTime') || '申請時間'}</th>
                                        <th className="pl-2.5 pr-5 py-3 font-bold uppercase tracking-wider text-xs whitespace-nowrap text-right" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('operation') || '操作'}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {loading ? (
                                        <tr>
                                            <td colSpan={8} className="px-6 py-12 text-center text-slate-500 font-medium">
                                                <div className="flex flex-col items-center justify-center gap-2">
                                                    <RefreshCw className="w-7 h-7 animate-spin text-blue-500 opacity-60" />
                                                    <span>{t('loading') || '載入中...'}</span>
                                                </div>
                                            </td>
                                        </tr>
                                    ) : filteredUsers.length === 0 ? (
                                        <tr>
                                            <td colSpan={8} className="px-6 py-14 text-center text-slate-400">
                                                <div className="flex flex-col items-center justify-center gap-2">
                                                    <User className="w-10 h-10 text-slate-200" />
                                                    <span className="font-bold text-xs">{t('noMatchingUsers') || '沒有找到符合的用戶'}</span>
                                                </div>
                                            </td>
                                        </tr>
                                    ) : (
                                        filteredUsers.map(user => (
                                            <tr key={user.email} className="hover:bg-blue-50/30 transition-colors group">
                                                {/* 1. User Avatar + Name & Email */}
                                                <td className="pl-5 pr-3 py-3.5 max-w-[210px]">
                                                    <div className="flex items-center gap-3 min-w-0">
                                                        <div
                                                            className="relative cursor-pointer group/avatar shrink-0"
                                                            onClick={() => toggleExpand(user.email)}
                                                            title={user.email}
                                                        >
                                                            <UserAvatar photoURL={user.photoURL} name={user.name} />
                                                        </div>
                                                        <div className="min-w-0 flex-1">
                                                            <div className="font-bold text-slate-800 text-xs sm:text-sm leading-tight truncate" style={{ fontFamily: "'Outfit', sans-serif" }}>
                                                                {user.name || user.email.split('@')[0] || 'Unknown User'}
                                                            </div>
                                                            <div className="text-[11px] text-slate-400 font-mono truncate mt-0.5" title={user.email}>
                                                                {user.email}
                                                            </div>
                                                            {!isDemoAdminSession && user.initialPassword && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setRevealedPasswordEmails(prev => {
                                                                            const next = new Set(prev);
                                                                            if (next.has(user.email)) next.delete(user.email);
                                                                            else next.add(user.email);
                                                                            return next;
                                                                        });
                                                                    }}
                                                                    className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 border border-slate-200 text-[10px] font-mono font-semibold text-slate-700 transition-colors"
                                                                    title="點擊顯示 / 隱藏手動建立的初始密碼"
                                                                >
                                                                    <KeyRound className="w-2.5 h-2.5 text-amber-600 shrink-0" />
                                                                    <span>
                                                                        {revealedPasswordEmails.has(user.email) ? user.initialPassword : '••••••'}
                                                                    </span>
                                                                    {revealedPasswordEmails.has(user.email) ? (
                                                                        <EyeOff className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                                                                    ) : (
                                                                        <Eye className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                                                                    )}
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                </td>

                                                {/* 2. Status Badge */}
                                                <td className="px-2.5 py-3.5 whitespace-nowrap">
                                                    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold border whitespace-nowrap ${user.status === 'approved'
                                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200/70'
                                                        : user.status === 'pending'
                                                            ? 'bg-amber-50 text-amber-700 border-amber-200/80 shadow-2xs'
                                                            : 'bg-red-50 text-red-700 border-red-200/70'
                                                        }`} style={{ fontFamily: "'Outfit', sans-serif" }}>
                                                        <span className={`w-1.5 h-1.5 rounded-full mr-1.5 shrink-0 ${user.status === 'approved' ? 'bg-emerald-500' : user.status === 'pending' ? 'bg-amber-500 animate-pulse' : 'bg-red-500'}`} />
                                                        {user.status === 'approved' && (t('statusApproved') || '已核准')}
                                                        {user.status === 'pending' && (t('statusPending') || '待審核')}
                                                        {user.status === 'blocked' && (t('statusBlocked') || '已停用')}
                                                    </span>
                                                </td>

                                                {/* 3. Role Switcher */}
                                                <td className="px-2.5 py-3.5 whitespace-nowrap">
                                                    <div className={`inline-flex bg-slate-100 rounded-xl p-1 border border-slate-200/60 ${isProtectedAccount(user) ? 'opacity-75' : ''}`}>
                                                        <button
                                                            disabled={isProtectedAccount(user)}
                                                            onClick={() => !isProtectedAccount(user) && handleUpdateRole(user.email, 'user')}
                                                            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${isProtectedAccount(user) ? 'cursor-not-allowed ' : ''}${user.role !== 'admin'
                                                                ? 'bg-white text-slate-800 shadow-2xs ring-1 ring-slate-200/70'
                                                                : 'text-slate-400 hover:text-slate-600'
                                                                }`}
                                                            style={{ fontFamily: "'Outfit', sans-serif" }}
                                                        >
                                                            <Users className={`w-3.5 h-3.5 ${user.role !== 'admin' ? 'text-blue-600' : 'text-slate-400'}`} />
                                                            {t('roleMember') || '檢查員'}
                                                        </button>
                                                        <button
                                                            disabled={isProtectedAccount(user)}
                                                            onClick={() => !isProtectedAccount(user) && handleUpdateRole(user.email, 'admin')}
                                                            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${isProtectedAccount(user) ? 'cursor-not-allowed ' : ''}${user.role === 'admin'
                                                                ? 'bg-gradient-to-br from-indigo-500 to-blue-600 text-white shadow-xs'
                                                                : 'text-slate-400 hover:text-slate-600'
                                                                }`}
                                                            style={{ fontFamily: "'Outfit', sans-serif" }}
                                                        >
                                                            <ShieldCheck className={`w-3.5 h-3.5 ${user.role === 'admin' ? 'text-white' : 'text-slate-400'}`} />
                                                            {t('roleAdmin') || '管理員'}
                                                        </button>
                                                    </div>
                                                </td>

                                                {/* 4. Allow Create Org */}
                                                <td className="px-2 py-3.5 text-center">
                                                    <input
                                                        type="checkbox"
                                                        checked={user.role === 'admin' ? true : !!user.allowCreateOrg}
                                                        disabled={user.role === 'admin' || isProtectedAccount(user)}
                                                        onChange={(e) => !isProtectedAccount(user) && handleUpdatePermission(user.email, 'allowCreateOrg', e.target.checked)}
                                                        className={`w-4 h-4 accent-blue-600 text-blue-600 border-slate-300 rounded focus:ring-blue-500 cursor-pointer ${(user.role === 'admin' || isProtectedAccount(user)) ? 'opacity-50 cursor-not-allowed' : ''}`}
                                                    />
                                                </td>

                                                {/* 5. Allow Personal Workspace */}
                                                <td className="px-2 py-3.5 text-center">
                                                    <input
                                                        type="checkbox"
                                                        checked={user.role === 'admin' ? true : !!user.allowPersonalWorkspace}
                                                        disabled={user.role === 'admin' || isProtectedAccount(user)}
                                                        onChange={(e) => !isProtectedAccount(user) && handleUpdatePermission(user.email, 'allowPersonalWorkspace', e.target.checked)}
                                                        className={`w-4 h-4 accent-blue-600 text-blue-600 border-slate-300 rounded focus:ring-blue-500 cursor-pointer ${(user.role === 'admin' || isProtectedAccount(user)) ? 'opacity-50 cursor-not-allowed' : ''}`}
                                                    />
                                                </td>

                                                {/* 6. Assign Organization */}
                                                <td className="px-2.5 py-3.5 min-w-[148px]">
                                                    <div className="relative">
                                                        <select
                                                            value={user.orgId || ''}
                                                            disabled={isProtectedAccount(user)}
                                                            onChange={(e) => !isProtectedAccount(user) && handleAssignOrg(user.email, e.target.value)}
                                                            className={`appearance-none bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 block w-full min-w-[136px] pl-3 pr-8 py-2 transition-colors ${isProtectedAccount(user) ? 'opacity-70 cursor-not-allowed' : 'hover:border-blue-400 cursor-pointer'}`}
                                                        >
                                                            <option value="">{t('unassigned') || '(未指派)'}</option>
                                                            {visibleOrganizations.map(org => (
                                                                <option key={org.id} value={org.id}>
                                                                    {org.name}
                                                                </option>
                                                            ))}
                                                        </select>
                                                        <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2.5 text-slate-400">
                                                            <Building className="h-3.5 w-3.5" />
                                                        </div>
                                                    </div>
                                                </td>

                                                {/* 7. Apply Date */}
                                                <td className="px-2.5 py-3.5 whitespace-nowrap">
                                                    <div className="inline-flex items-center gap-1.5 bg-slate-50 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 border border-slate-200/70">
                                                        <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                                        {new Date(user.requestedAt).toLocaleDateString()}
                                                    </div>
                                                </td>

                                                {/* 8. Action Buttons */}
                                                <td className="pl-2.5 pr-5 py-3.5 text-right whitespace-nowrap">
                                                    {isProtectedAccount(user) ? (
                                                        <span
                                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-500 border border-slate-200/80 text-[11px] font-bold select-none"
                                                            title={isDemoAdminSession ? '評審示範專用帳號受保護中，無法停用或刪除' : '目前登入本人帳號受保護中'}
                                                        >
                                                            <ShieldCheck className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                                                            <span>{isDemoAdminSession ? '示範保護' : '本人帳號'}</span>
                                                        </span>
                                                    ) : (
                                                        <div className="inline-flex items-center justify-end gap-1.5">
                                                            {user.status === 'pending' && (
                                                                <button
                                                                    onClick={() => handleUpdateStatus(user.email, 'approved')}
                                                                    className="flex items-center justify-center w-8 h-8 bg-emerald-50 text-emerald-600 font-bold rounded-xl hover:bg-emerald-100 hover:shadow-xs transition-all border border-emerald-200 active:scale-95"
                                                                    title={t('approve') || "核准"}
                                                                >
                                                                    <Check className="w-4 h-4" />
                                                                </button>
                                                            )}

                                                            {user.status !== 'blocked' && (
                                                                <button
                                                                    onClick={() => handleUpdateStatus(user.email, 'blocked')}
                                                                    className="flex items-center justify-center w-8 h-8 bg-rose-50 text-rose-600 font-bold rounded-xl hover:bg-rose-100 hover:shadow-xs transition-all border border-rose-200 active:scale-95"
                                                                    title={t('block') || "拒絕"}
                                                                >
                                                                    <X className="w-4 h-4" />
                                                                </button>
                                                            )}

                                                            {user.status === 'blocked' && (
                                                                <button
                                                                    onClick={() => handleUpdateStatus(user.email, 'approved')}
                                                                    className="flex items-center justify-center w-8 h-8 bg-slate-50 text-slate-600 font-bold rounded-xl hover:bg-slate-100 hover:shadow-xs transition-all border border-slate-200 active:scale-95"
                                                                    title={t('reactivate') || "重新啟用"}
                                                                >
                                                                    <RefreshCw className="w-3.5 h-3.5" />
                                                                </button>
                                                            )}

                                                            <button
                                                                onClick={() => handleDeleteUser(user.email)}
                                                                className="flex items-center justify-center w-8 h-8 bg-slate-50 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition-all border border-slate-200 hover:border-red-200 active:scale-95"
                                                                title={t('delete') || "刪除"}
                                                            >
                                                                <Trash2 className="w-3.5 h-3.5" />
                                                            </button>
                                                        </div>
                                                    )}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile Card View (Visible on Mobile) */}
                        <div className="block md:hidden bg-transparent p-4 space-y-4">
                            {loading ? (
                                <div className="text-center py-12 text-slate-500">
                                    <RefreshCw className="w-8 h-8 mx-auto animate-spin mb-2 opacity-50" />
                                    <span style={{ fontFamily: "'Outfit', sans-serif" }}>{t('loading') || '載入中...'}</span>
                                </div>
                            ) : filteredUsers.length === 0 ? (
                                <div className="text-center py-16 text-slate-400">
                                    <User className="w-12 h-12 mx-auto mb-2 text-slate-100" />
                                    <span className="font-medium" style={{ fontFamily: "'Outfit', sans-serif" }}>{t('noMatchingUsers') || '沒有找到符合的用戶'}</span>
                                </div>
                            ) : (
                                filteredUsers.map(user => (
                                    <div key={user.email} className="bg-white/70 backdrop-blur-md rounded-2xl shadow-lg shadow-blue-900/5 border border-white/50 overflow-hidden active:scale-[0.98] transition-all">
                                        <div className="p-4">
                                            {/* Mobile Header: Avatar, Info, Status */}
                                            <div className="flex items-start justify-between gap-3 mb-4">
                                                <div className="flex items-center gap-3">
                                                    <UserAvatar photoURL={user.photoURL} name={user.name} size="lg" />
                                                    <div>
                                                        <div className="font-bold text-slate-800 text-base">{user.name || 'Unknown User'}</div>
                                                        <div className="text-xs text-slate-500 font-mono break-all">{user.email}</div>
                                                        <div className="flex items-center gap-1 mt-1 text-xs text-slate-400">
                                                            <Clock className="w-3 h-3" />
                                                            {new Date(user.requestedAt).toLocaleDateString()}
                                                        </div>
                                                    </div>
                                                </div>
                                                <span className={`flex-shrink-0 inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold border ${user.status === 'approved' ? 'bg-green-100 text-green-700 border-green-200' :
                                                    user.status === 'pending' ? 'bg-amber-100 text-amber-700 border-amber-200 animate-pulse' :
                                                        'bg-red-100 text-red-700 border-red-200'
                                                    }`}>
                                                    {user.status === 'approved' && (t('statusApproved') || '已核准')}
                                                    {user.status === 'pending' && (t('statusPending') || '待審核')}
                                                    {user.status === 'blocked' && (t('statusBlocked') || '已停用')}
                                                </span>
                                            </div>

                                            {/* Mobile Body: Role & Org */}
                                            <div className="grid grid-cols-1 gap-4 mb-4">
                                                {/* Role & Permissions */}
                                                <div className="space-y-3 p-3 bg-slate-50 rounded-lg border border-slate-100">
                                                    <div className={`flex bg-white rounded-lg p-1 border border-slate-200 w-full shadow-sm ${isProtectedAccount(user) ? 'opacity-75' : ''}`}>
                                                        <button
                                                            disabled={isProtectedAccount(user)}
                                                            onClick={() => !isProtectedAccount(user) && handleUpdateRole(user.email, 'user')}
                                                            className={`flex-1 py-1.5 rounded-md text-xs font-bold transition-all text-center ${isProtectedAccount(user) ? 'cursor-not-allowed ' : ''}${user.role !== 'admin'
                                                                ? 'bg-slate-100 text-slate-800 shadow-inner'
                                                                : 'text-slate-500 hover:text-slate-700'
                                                                }`}
                                                        >
                                                            {t('roleMember') || '成員'}
                                                        </button>
                                                        <button
                                                            disabled={isProtectedAccount(user)}
                                                            onClick={() => !isProtectedAccount(user) && handleUpdateRole(user.email, 'admin')}
                                                            className={`flex-1 py-1.5 rounded-md text-xs font-bold transition-all text-center ${isProtectedAccount(user) ? 'cursor-not-allowed ' : ''}${user.role === 'admin'
                                                                ? 'bg-indigo-50 text-indigo-700 shadow-inner'
                                                                : 'text-slate-500 hover:text-slate-700'
                                                                }`}
                                                        >
                                                            {t('roleAdmin') || '管理員'}
                                                        </button>
                                                    </div>

                                                    <div className="flex items-center justify-between gap-2">
                                                        <label className={`flex items-center gap-2 text-xs font-bold text-slate-700 select-none ${(user.role === 'admin' || isProtectedAccount(user)) ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'}`}>
                                                            <input
                                                                type="checkbox"
                                                                checked={user.role === 'admin' ? true : !!user.allowCreateOrg}
                                                                disabled={user.role === 'admin' || isProtectedAccount(user)}
                                                                onChange={(e) => !isProtectedAccount(user) && handleUpdatePermission(user.email, 'allowCreateOrg', e.target.checked)}
                                                                className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500 shadow-sm"
                                                            />
                                                            {t('allowCreateOrg') || '建立組織'}
                                                        </label>
                                                        <label className={`flex items-center gap-2 text-xs font-bold text-slate-700 select-none ${(user.role === 'admin' || isProtectedAccount(user)) ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'}`}>
                                                            <input
                                                                type="checkbox"
                                                                checked={user.role === 'admin' ? true : !!user.allowPersonalWorkspace}
                                                                disabled={user.role === 'admin' || isProtectedAccount(user)}
                                                                onChange={(e) => !isProtectedAccount(user) && handleUpdatePermission(user.email, 'allowPersonalWorkspace', e.target.checked)}
                                                                className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500 shadow-sm"
                                                            />
                                                            {t('allowPersonalWorkspace') || '個人空間'}
                                                        </label>
                                                    </div>
                                                </div>

                                                {/* Org Dropdown */}
                                                <div className="relative">
                                                    <select
                                                        value={user.orgId || ''}
                                                        disabled={isProtectedAccount(user)}
                                                        onChange={(e) => !isProtectedAccount(user) && handleAssignOrg(user.email, e.target.value)}
                                                        className={`appearance-none bg-slate-50 border border-slate-200 text-slate-700 text-sm font-medium rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 block w-full pl-3 pr-8 py-3 transition-colors ${isProtectedAccount(user) ? 'opacity-70 cursor-not-allowed' : 'hover:border-blue-400 cursor-pointer'}`}
                                                    >
                                                        <option value="">{t('unassigned') || '(未指派)'}</option>
                                                        {visibleOrganizations.map(org => (
                                                            <option key={org.id} value={org.id}>
                                                                {org.name}
                                                            </option>
                                                        ))}
                                                    </select>
                                                    <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-slate-500">
                                                        <Building2 className="h-4 w-4" />
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Mobile Footer: Action Buttons */}
                                            <div className="flex gap-2 pt-3 border-t border-slate-100 mt-2">
                                                {isProtectedAccount(user) ? (
                                                    <div className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-slate-100 text-slate-500 border border-slate-200 text-xs font-bold select-none">
                                                        <ShieldCheck className="w-4 h-4 text-indigo-500" />
                                                        <span>{isDemoAdminSession ? '示範保護帳號（禁止停用或刪除）' : '本人登入帳號（受保護）'}</span>
                                                    </div>
                                                ) : (
                                                    <>
                                                        {user.status === 'pending' && (
                                                            <button
                                                                onClick={() => handleUpdateStatus(user.email, 'approved')}
                                                                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-green-100 text-green-700 font-bold text-sm rounded-lg hover:bg-green-200 border border-green-200 active:scale-95 transition-all"
                                                            >
                                                                <Check className="w-4 h-4" />
                                                                {t('approve') || '核准'}
                                                            </button>
                                                        )}

                                                        {user.status !== 'blocked' && (
                                                            <button
                                                                onClick={() => handleUpdateStatus(user.email, 'blocked')}
                                                                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-red-50 text-red-600 font-bold text-sm rounded-lg hover:bg-red-100 border border-red-200 active:scale-95 transition-all"
                                                            >
                                                                <X className="w-4 h-4" />
                                                                {t('block') || '停用'}
                                                            </button>
                                                        )}

                                                        {user.status === 'blocked' && (
                                                            <button
                                                                onClick={() => handleUpdateStatus(user.email, 'approved')}
                                                                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-100 text-slate-600 font-bold text-sm rounded-lg hover:bg-slate-200 border border-slate-200 active:scale-95 transition-all"
                                                            >
                                                                <RefreshCw className="w-4 h-4" />
                                                                {t('reactivate') || '重新啟用'}
                                                            </button>
                                                        )}

                                                        <button
                                                            onClick={() => handleDeleteUser(user.email)}
                                                            className="flex items-center justify-center px-4 py-2.5 bg-slate-100 text-slate-500 font-bold text-sm rounded-lg hover:bg-red-100 hover:text-red-600 border border-slate-200 hover:border-red-200 active:scale-95 transition-all"
                                                            title={t('delete') || "刪除"}
                                                        >
                                                            <Trash2 className="w-4 h-4" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>

                        <div className="px-6 py-4 bg-slate-900/[0.03] border-t border-slate-100 text-[10px] text-slate-500 font-bold uppercase tracking-wider flex justify-between items-center" style={{ fontFamily: "'Outfit', sans-serif" }}>
                            <div>{t('totalUsers', { count: filteredUsers.length.toString() }) || `總計 ${filteredUsers.length} 位用戶`}</div>
                            <div className="hidden md:flex items-center gap-2">
                                <span className="inline-block w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></span>
                                {t('assignOrgNote') || '可指派組織必須先由管理員創建'}
                            </div>
                        </div>
                    </div>
                )}
            </main>
            </div>
        </div>
    );
};

export default AdminDashboard;
