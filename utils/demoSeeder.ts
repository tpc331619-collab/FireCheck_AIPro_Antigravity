import {
    collection,
    doc,
    deleteDoc,
    getDoc,
    getDocs,
    query,
    setDoc,
    where,
    writeBatch,
    addDoc,
} from 'firebase/firestore';
import QRCode from 'qrcode';
import { db } from '../services/firebase';
import { StorageService } from '../services/storageService';
import {
    AbnormalRecord,
    CustomCheckItem,
    EquipmentDefinition,
    EquipmentHierarchy,
    EquipmentMap,
    HealthIndicator,
    InspectionItem,
    InspectionStatus,
    LightSettings,
} from '../types';

/** 評審專用獨立沙盒組織 ID（硬性鎖定，絕對不會影響正式組織資料） */
export const DEMO_ORG_ID = 'demo-judge-sandbox';
export const DEMO_SANDBOX_PREFIX = 'demo-judge-sandbox-';
export const DEMO_ORG_NAME = '評審體驗示範中心 (Demo)';
export const DEVICE_SANDBOX_STORAGE_KEY = 'fsippro_device_demo_sandbox_id';

/** 判斷是否為評審 Demo 沙盒組織（含主模板 ID 與各裝置自動派發之獨立沙盒 ID） */
export function isDemoSandboxOrg(orgId?: string | null): boolean {
    if (!orgId) return false;
    return orgId === DEMO_ORG_ID || orgId.startsWith(DEMO_SANDBOX_PREFIX);
}

/** 判斷兩個組織 ID 是否屬於同一個邏輯組織（將各裝置獨立沙盒視為「評審體驗示範中心 (Demo)」） */
export function isSameLogicalOrg(a?: string | null, b?: string | null): boolean {
    if (!a && !b) return true;
    if (!a || !b) return false;
    if (a === b) return true;
    return isDemoSandboxOrg(a) && isDemoSandboxOrg(b);
}

/** 取得或建立本瀏覽器裝置專屬的獨立 Demo 沙盒 ID（永久存於 localStorage，關閉視窗或登出重登皆保留進度） */
export function getOrCreateDeviceDemoOrgId(): string {
    try {
        const existing = localStorage.getItem(DEVICE_SANDBOX_STORAGE_KEY);
        if (existing && existing.startsWith(DEMO_SANDBOX_PREFIX) && existing.length >= DEMO_SANDBOX_PREFIX.length + 6) {
            return existing;
        }
        const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
        let token = '';
        for (let i = 0; i < 8; i++) {
            token += chars[Math.floor(Math.random() * chars.length)];
        }
        const created = `${DEMO_SANDBOX_PREFIX}${token}`;
        localStorage.setItem(DEVICE_SANDBOX_STORAGE_KEY, created);
        return created;
    } catch {
        return DEMO_ORG_ID;
    }
}

/** 若目標組織為評審 Demo 區，自動轉發至本裝置專屬獨立沙盒 ID；正式組織則原封不動回傳 */
export function mapOrgIdForDevice(orgId?: string | null): string | undefined {
    if (!orgId) return undefined;
    if (isDemoSandboxOrg(orgId)) {
        return getOrCreateDeviceDemoOrgId();
    }
    return orgId;
}

/** 檢查指定裝置沙盒是否已在雲端完成初始化（僅花費 1 次單文件讀取） */
export async function isDemoSandboxSeeded(targetOrgId: string): Promise<boolean> {
    if (!db || !isDemoSandboxOrg(targetOrgId)) return true;
    try {
        const snap = await getDoc(doc(db, 'declarations', targetOrgId));
        return snap.exists();
    } catch {
        return false;
    }
}

// 產生乾淨的 SVG 平面圖 Data URI（無外部圖床與 CORS 風險）
const buildDemoFloorPlanSvg = (title: string, subTitle: string): string => {
    const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 620" width="1000" height="620">
  <rect width="1000" height="620" fill="#ffffff"/>
  <rect x="60" y="50" width="880" height="500" fill="#f8fafc" stroke="#1e293b" stroke-width="6"/>
  <rect x="60" y="50" width="240" height="310" fill="#f1f5f9" stroke="#334155" stroke-width="4"/>
  <text x="180" y="195" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="bold" fill="#475569">${subTitle}</text>
  <g fill="#cbd5e1" stroke="#64748b" stroke-width="2">
    <rect x="420" y="140" width="20" height="20"/><rect x="580" y="140" width="20" height="20"/><rect x="740" y="140" width="20" height="20"/>
    <rect x="420" y="280" width="20" height="20"/><rect x="580" y="280" width="20" height="20"/><rect x="740" y="280" width="20" height="20"/>
    <rect x="420" y="420" width="20" height="20"/><rect x="580" y="420" width="20" height="20"/><rect x="740" y="420" width="20" height="20"/>
  </g>
  <line x1="300" y1="360" x2="940" y2="360" stroke="#94a3b8" stroke-width="2" stroke-dasharray="10 8"/>
  <text x="620" y="240" text-anchor="middle" font-family="sans-serif" font-size="28" font-weight="bold" fill="#94a3b8">${title}</text>
  <text x="500" y="592" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="bold" fill="#334155">FSIPPRO 評審示範場域平面圖（去識別化合成圖資）</text>
</svg>`.trim();
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

// 依據設備類型對應真實消防設備現場實景照片（置於 public/demo-photos/，去識別化且免外部圖床與 CORS 風險）
export function getDemoEquipmentPhotoUrl(name: string): string {
    const clean = (name || '').trim();
    if (clean.includes('二氧化碳')) return '/demo-photos/co2_extinguisher.jpg';
    if (clean.includes('消防栓')) return '/demo-photos/fire_hydrant.jpg';
    if (clean.includes('緊急照明') || clean.includes('照明燈')) return '/demo-photos/emergency_light.jpg';
    if (clean.includes('出口') || clean.includes('標示燈')) return '/demo-photos/exit_sign.jpg';
    if (clean.includes('火警') || clean.includes('警報')) return '/demo-photos/fire_alarm.jpg';
    return '/demo-photos/dry_powder.jpg';
}

const DEFAULT_EXTINGUISHER_CHECKS: CustomCheckItem[] = [
    { id: 'chk_gauge', name: '壓力錶指針位於綠色區域', category: 'visual', inputType: 'boolean' },
    { id: 'chk_pin', name: '安全插梢與封條完整', category: 'visual', inputType: 'boolean' },
    { id: 'chk_hose', name: '噴嘴及皮管無龜裂阻塞', category: 'visual', inputType: 'boolean' },
    { id: 'chk_pressure', name: '蓄壓壓力值 (MPa)', category: 'performance', inputType: 'number', unit: 'MPa', thresholdMode: 'range', val1: 0.7, val2: 0.98 },
];

const DEFAULT_HYDRANT_CHECKS: CustomCheckItem[] = [
    { id: 'chk_box', name: '箱體外觀無鏽蝕變形', category: 'visual', inputType: 'boolean' },
    { id: 'chk_hose_h', name: '水帶與瞄子接頭完整', category: 'visual', inputType: 'boolean' },
    { id: 'chk_valve', name: '制水閥開關靈活無漏水', category: 'performance', inputType: 'boolean' },
];

const DEFAULT_CO2_CHECKS: CustomCheckItem[] = [
    { id: 'chk_co2_body', name: '鋼瓶外觀無鏽蝕變形', category: 'visual', inputType: 'boolean' },
    { id: 'chk_co2_pin', name: '安全插梢與封條完整', category: 'visual', inputType: 'boolean' },
    { id: 'chk_co2_horn', name: '喇叭噴管及軟管無龜裂損壞', category: 'visual', inputType: 'boolean' },
];

const DEFAULT_EMERGENCY_LIGHT_CHECKS: CustomCheckItem[] = [
    { id: 'chk_el_body', name: '燈具外殼及燈罩完整無破損', category: 'visual', inputType: 'boolean' },
    { id: 'chk_el_charge', name: '電源指示燈及充電狀態正常', category: 'visual', inputType: 'boolean' },
    { id: 'chk_el_test', name: '測試開關／拔除插頭緊急點亮正常', category: 'performance', inputType: 'boolean' },
];

const DEFAULT_EXIT_SIGN_CHECKS: CustomCheckItem[] = [
    { id: 'chk_ex_panel', name: '標示面板清晰無破損或遮蔽', category: 'visual', inputType: 'boolean' },
    { id: 'chk_ex_light', name: '常亮光源及緊急電源切換正常', category: 'performance', inputType: 'boolean' },
    { id: 'chk_ex_mount', name: '燈具固定架穩固無鬆脫', category: 'visual', inputType: 'boolean' },
];

const DEFAULT_ALARM_CHECKS: CustomCheckItem[] = [
    { id: 'chk_al_power', name: '受信總機電源及警戒燈號正常', category: 'visual', inputType: 'boolean' },
    { id: 'chk_al_detector', name: '探測器及手動報警機外觀完整無遮蔽', category: 'visual', inputType: 'boolean' },
    { id: 'chk_al_bell', name: '地區音響及火警警鈴作動正常', category: 'performance', inputType: 'boolean' },
];

function getDemoCheckItemsByName(name: string): CustomCheckItem[] {
    if (name === '室內消防栓') return DEFAULT_HYDRANT_CHECKS;
    if (name === '二氧化碳滅火器') return DEFAULT_CO2_CHECKS;
    if (name === '緊急照明燈') return DEFAULT_EMERGENCY_LIGHT_CHECKS;
    if (name === '出口標示燈') return DEFAULT_EXIT_SIGN_CHECKS;
    if (name === '火警自動警報設備') return DEFAULT_ALARM_CHECKS;
    return DEFAULT_EXTINGUISHER_CHECKS;
}

async function deleteCollectionByOrg(collectionName: string, orgId: string): Promise<void> {
    if (!db || !isDemoSandboxOrg(orgId)) return;
    const snap = await getDocs(query(collection(db, collectionName), where('organizationId', '==', orgId)));
    if (snap.empty) return;

    const allRefsToDelete = snap.docs.map(d => d.ref);

    if (collectionName === 'reports' || collectionName.startsWith('reports_')) {
        const subSnaps = await Promise.all(
            snap.docs.map(rDoc => getDocs(collection(db!, collectionName, rDoc.id, 'items')))
        );
        subSnaps.forEach(itemsSnap => {
            itemsSnap.docs.forEach(d => allRefsToDelete.push(d.ref));
        });
    }

    const commitTasks: Promise<void>[] = [];
    for (let i = 0; i < allRefsToDelete.length; i += 400) {
        const batch = writeBatch(db);
        allRefsToDelete.slice(i, i + 400).forEach(ref => batch.delete(ref));
        commitTasks.push(batch.commit());
    }
    await Promise.all(commitTasks);
}

export interface DemoResetResult {
    orgId: string;
    orgName: string;
    equipmentCount: number;
    abnormalPendingCount: number;
    mapCount: number;
}

/**
 * 一鍵初始化／重置評審專用 Demo 沙盒資料
 * 支援主模板 DEMO_ORG_ID 與每台裝置專屬沙盒 demo-judge-sandbox-*，絕不觸碰任何正式組織資料
 */
export async function resetDemoSandbox(
    currentUser: { uid: string; email: string | null; displayName?: string | null },
    targetOrgId: string = DEMO_ORG_ID
): Promise<DemoResetResult> {
    if (!isDemoSandboxOrg(targetOrgId)) {
        throw new Error('安全攔截：禁止對非 Demo 組織執行重置操作');
    }
    if (!db) {
        throw new Error('Firebase 尚未初始化');
    }

    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;

    // 1. 僅在操作主模板組織 DEMO_ORG_ID 時維護組織與成員清單（各裝置子沙盒不寫入 organizations，避免污染管理員下拉選單）
    if (targetOrgId === DEMO_ORG_ID) {
        try {
            await setDoc(
                doc(db, 'organizations', DEMO_ORG_ID),
                {
                    name: DEMO_ORG_NAME,
                    description: '評審專用獨立測試沙盒（各裝置自動隔離，不影響正式場域）',
                    createdBy: currentUser.uid,
                    createdAt: now,
                    updatedAt: now,
                },
                { merge: true }
            );

            const memberSnap = await getDocs(
                query(
                    collection(db, 'organizationMembers'),
                    where('organizationId', '==', DEMO_ORG_ID),
                    where('userId', '==', currentUser.uid)
                )
            );
            if (memberSnap.empty) {
                await addDoc(collection(db, 'organizationMembers'), {
                    organizationId: DEMO_ORG_ID,
                    userId: currentUser.uid,
                    userEmail: currentUser.email || '',
                    userName: currentUser.displayName || currentUser.email?.split('@')[0] || 'Admin',
                    role: 'admin',
                    joinedAt: now,
                });
            }

            // 清理已不在白名單或重複的 Demo 組織成員紀錄
            const [allDemoMembers, whitelistSnap] = await Promise.all([
                getDocs(query(collection(db, 'organizationMembers'), where('organizationId', '==', DEMO_ORG_ID))),
                getDocs(collection(db, 'whitelist')),
            ]);
            const validEmails = new Set(
                whitelistSnap.docs.map(d => String(d.data().email || d.id).trim().toLowerCase())
            );
            if (currentUser.email) validEmails.add(currentUser.email.trim().toLowerCase());

            const seenEmails = new Set<string>();
            const memberCleanupBatch = writeBatch(db);
            let hasCleanup = false;
            allDemoMembers.docs.forEach((mDoc) => {
                const email = String(mDoc.data().userEmail || '').trim().toLowerCase();
                if (!email || !validEmails.has(email) || seenEmails.has(email)) {
                    memberCleanupBatch.delete(mDoc.ref);
                    hasCleanup = true;
                } else {
                    seenEmails.add(email);
                }
            });
            if (hasCleanup) {
                await memberCleanupBatch.commit();
            }
        } catch (e) {
            console.warn('[DemoSeeder] Skip org/member upsert (likely non-admin judge):', e);
        }
    }

    // 2. 並行清空該沙盒自身舊資料（僅清 targetOrgId，完全不影響其他評審沙盒或正式組織）
    const currentYear = new Date().getFullYear();
    await Promise.all([
        deleteCollectionByOrg('equipments', targetOrgId),
        deleteCollectionByOrg('abnormalRecords', targetOrgId),
        deleteCollectionByOrg('maps', targetOrgId),
        deleteCollectionByOrg('health', targetOrgId),
        deleteCollectionByOrg('healthHistory', targetOrgId),
        deleteCollectionByOrg('notifications', targetOrgId),
        deleteCollectionByOrg(`reports_${currentYear}`, targetOrgId),
        deleteCollectionByOrg(`reports_${currentYear - 1}`, targetOrgId),
        deleteCollectionByOrg('reports', targetOrgId),
        // 同步清除此沙盒自訂過之「設備分類」及 Demo 帳號可能殘留的雲端卡片順序設定
        deleteDoc(doc(db, 'hierarchies', targetOrgId)).catch(() => {}),
        ...(currentUser.email && /^demo\d*@/i.test(currentUser.email)
            ? [deleteDoc(doc(db, 'settings', `cardOrder_${currentUser.uid}`)).catch(() => {})]
            : []),
    ]);

    // 同步將「燈號規則設定」恢復為標準預設值（紅燈 <=2天、黃燈 <=5天、綠燈 >=7天、異常橘色、已完成綠色）
    const defaultLightSettings: LightSettings & { organizationId: string } = {
        abnormal: { color: '#f97316' },
        red: { days: 2, color: '#ef4444' },
        yellow: { days: 5, color: '#facc15' },
        green: { days: 7, color: '#10b981' },
        completed: { color: '#10b981' },
        organizationId: targetOrgId,
    };
    await setDoc(doc(db, 'settings', `lights_${targetOrgId}`), defaultLightSettings);

    // 清除本機針對此沙盒的所有快取（含燈號快取 rq_light_*、申報快取 cached_decl_*、設備與歷史快取），保留沙盒綁定 ID
    try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (!k) continue;
            if (k === DEVICE_SANDBOX_STORAGE_KEY || k.startsWith('lastOrgId_')) continue;
            if (k.includes(targetOrgId)) {
                keysToRemove.push(k);
            }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));

        // 同步清除本機通知快取中屬於此 Demo 沙盒的舊測試通知紀錄
        const localNotifKey = `notifications_${currentUser.uid}`;
        const rawLocalNotifs = localStorage.getItem(localNotifKey);
        if (rawLocalNotifs) {
            const parsed = JSON.parse(rawLocalNotifs);
            if (Array.isArray(parsed)) {
                const kept = parsed.filter((n: any) => n?.organizationId !== targetOrgId);
                localStorage.setItem(localNotifKey, JSON.stringify(kept));
            }
        }
    } catch {
        // ignore
    }
    StorageService.clearCaches();
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('notification-added'));
    }

    // 寫入預設消防申報倒數（動態設為距今 45 天後，讓評審首頁一眼看到完整倒數與示範申報歷程）
    const nowTs = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const defaultNextDeclDate = new Date(nowTs + 45 * DAY_MS).toISOString().slice(0, 10);
    const defaultLastDeclDate = new Date(nowTs - 320 * DAY_MS).toISOString().slice(0, 10);
    await setDoc(doc(db, 'declarations', targetOrgId), {
        nextDate: defaultNextDeclDate,
        cycle: '1_YEAR',
        lastModified: nowTs,
        emailNotificationsEnabled: false,
        emailRecipients: [],
        records: [
            {
                id: 'demo_decl_1',
                periodLabel: `${new Date(nowTs - 320 * DAY_MS).getFullYear()}年度`,
                targetDeadline: defaultLastDeclDate,
                actualDate: defaultLastDeclDate,
                inspectorAgency: '示範消防工程有限公司',
                docNumber: '示範消字第 1150000001 號',
                status: 'COMPLETED',
                notes: '年度消防安全設備檢修申報完成（示範紀錄）',
                createdAt: nowTs - 320 * DAY_MS,
            },
        ],
    });

    // 3. 寫入設備分類結構
    const hierarchy: EquipmentHierarchy = {
        '滅火設備': ['乾粉滅火器', '二氧化碳滅火器', '室內消防栓'],
        '警報與避難': ['火警自動警報設備', '緊急照明燈', '出口標示燈'],
    };
    await setDoc(doc(db, 'hierarchies', targetOrgId), hierarchy);

    // 4. 寫入 24 具示範設備（6 紅燈待檢 + 4 黃燈預警 + 14 綠燈完成）
    const equipSpecs: Array<{
        id: string;
        barcode: string;
        name: string;
        category: string;
        siteName: string;
        buildingName: string;
        daysAgo: number;
        tags?: string[];
    }> = [
        // 6 紅燈待檢查 (>30 天)
        { id: 'demo_dn42', barcode: 'DN42', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 42, tags: ['重點區域'] },
        { id: 'demo_dn43', barcode: 'DN43', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 38 },
        { id: 'demo_dn23', barcode: 'DN23', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '油品倉庫1F', daysAgo: 35, tags: ['高風險'] },
        { id: 'demo_dn10', barcode: 'DN10', name: '室內消防栓', category: '滅火設備', siteName: '示範儲運中心', buildingName: '油品倉庫1F', daysAgo: 33 },
        { id: 'demo_dn51', barcode: 'DN51', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉2F', daysAgo: 36, tags: ['高風險'] },
        { id: 'demo_el02', barcode: 'EL02', name: '緊急照明燈', category: '警報與避難', siteName: '示範儲運中心', buildingName: '主倉2F', daysAgo: 34, tags: ['需架鋁梯'] },

        // 4 黃燈可提前檢 (21~24 天)
        { id: 'demo_dn44', barcode: 'DN44', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 22 },
        { id: 'demo_dn22', barcode: 'DN22', name: '二氧化碳滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 21, tags: ['泡沫原液室'] },
        { id: 'demo_ex01', barcode: 'EX01', name: '出口標示燈', category: '警報與避難', siteName: '示範儲運中心', buildingName: '主倉2F', daysAgo: 23 },
        { id: 'demo_al01', barcode: 'AL01', name: '火警自動警報設備', category: '警報與避難', siteName: '示範儲運中心', buildingName: '油品倉庫1F', daysAgo: 24 },

        // 14 綠燈已完成 (1~4 天前)
        { id: 'demo_dn41', barcode: 'DN41', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 2 },
        { id: 'demo_dn11', barcode: 'DN11', name: '室內消防栓', category: '滅火設備', siteName: '示範儲運中心', buildingName: '油品倉庫1F', daysAgo: 2 },
        { id: 'demo_dn15', barcode: 'DN15', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 2 },
        { id: 'demo_dn16', barcode: 'DN16', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 3 },
        { id: 'demo_cn07', barcode: 'CN07', name: '二氧化碳滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 2 },
        { id: 'demo_cn08', barcode: 'CN08', name: '緊急照明燈', category: '警報與避難', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 3, tags: ['需架鋁梯'] },
        { id: 'demo_dn52', barcode: 'DN52', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉2F', daysAgo: 1 },
        { id: 'demo_dn53', barcode: 'DN53', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉2F', daysAgo: 1 },
        { id: 'demo_dn54', barcode: 'DN54', name: '室內消防栓', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉2F', daysAgo: 2 },
        { id: 'demo_dn55', barcode: 'DN55', name: '二氧化碳滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉2F', daysAgo: 2 },
        { id: 'demo_ex02', barcode: 'EX02', name: '出口標示燈', category: '警報與避難', siteName: '示範儲運中心', buildingName: '主倉2F', daysAgo: 3 },
        { id: 'demo_el01', barcode: 'EL01', name: '緊急照明燈', category: '警報與避難', siteName: '示範儲運中心', buildingName: '油品倉庫1F', daysAgo: 2 },
        { id: 'demo_dn24', barcode: 'DN24', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '油品倉庫1F', daysAgo: 4 },
        { id: 'demo_al02', barcode: 'AL02', name: '火警自動警報設備', category: '警報與避難', siteName: '示範儲運中心', buildingName: '主倉2F', daysAgo: 2 },
    ];

    const equipBatch = writeBatch(db);
    equipSpecs.forEach((spec) => {
        const ref = doc(db, 'equipments', `${targetOrgId}_${spec.id}`);
        const payload: Omit<EquipmentDefinition, 'id'> = {
            userId: currentUser.uid,
            organizationId: targetOrgId,
            siteName: spec.siteName,
            buildingName: spec.buildingName,
            name: spec.name,
            barcode: spec.barcode,
            checkFrequency: 'monthly',
            checkStartDate: now - 90 * DAY,
            lifespan: '3年',
            equipmentCategory: spec.category,
            equipmentType: spec.name,
            lastInspectedDate: now - spec.daysAgo * DAY,
            checkItems: getDemoCheckItemsByName(spec.name),
            photoUrl: getDemoEquipmentPhotoUrl(spec.name),
            tags: spec.tags || [],
            createdAt: now - 60 * DAY,
            updatedAt: now,
        };
        equipBatch.set(ref, payload);
    });
    await equipBatch.commit();

    // 5. 寫入異常複檢紀錄（3 筆待複檢 + 2 筆已修復）
    const abnormalSeeds: Array<Omit<AbnormalRecord, 'id'>> = [
        {
            userId: currentUser.uid,
            organizationId: targetOrgId,
            equipmentId: `${targetOrgId}_demo_dn42`,
            equipmentName: '乾粉滅火器',
            barcode: 'DN42',
            siteName: '示範儲運中心',
            buildingName: '主倉1F',
            inspectionDate: now - 3 * DAY,
            abnormalItems: ['壓力錶指針位於綠色區域', '蓄壓壓力值 (MPa)'],
            abnormalReason: '壓力錶指針偏低，低於正常綠色警戒區間（實測 0.55 MPa）',
            abnormalValue: '0.55 MPa',
            thresholdMode: 'range',
            status: 'pending',
            abnormalPhotoUrl: '/demo-photos/defect_low_pressure.jpg',
            createdAt: now - 3 * DAY,
            updatedAt: now - 3 * DAY,
            tags: ['重點區域'],
        },
        {
            userId: currentUser.uid,
            organizationId: targetOrgId,
            equipmentId: `${targetOrgId}_demo_dn23`,
            equipmentName: '乾粉滅火器',
            barcode: 'DN23',
            siteName: '示範儲運中心',
            buildingName: '油品倉庫1F',
            inspectionDate: now - 2 * DAY,
            abnormalItems: ['噴嘴及皮管無龜裂阻塞'],
            abnormalReason: '噴射軟管接頭處出現老化龜裂，建議立即更換備品',
            abnormalValue: '異常',
            status: 'pending',
            abnormalPhotoUrl: '/demo-photos/defect_cracked_hose.jpg',
            createdAt: now - 2 * DAY,
            updatedAt: now - 2 * DAY,
            tags: ['高風險'],
        },
        {
            userId: currentUser.uid,
            organizationId: targetOrgId,
            equipmentId: `${targetOrgId}_demo_dn51`,
            equipmentName: '乾粉滅火器',
            barcode: 'DN51',
            siteName: '示範儲運中心',
            buildingName: '主倉2F',
            inspectionDate: now - 4 * DAY,
            abnormalItems: ['安全插梢與封條完整'],
            abnormalReason: '安全插梢脫落，現場已先標示待補封條',
            abnormalValue: '異常',
            status: 'pending',
            abnormalPhotoUrl: '/demo-photos/defect_missing_pin.jpg',
            createdAt: now - 4 * DAY,
            updatedAt: now - 4 * DAY,
        },
        {
            userId: currentUser.uid,
            organizationId: targetOrgId,
            equipmentId: `${targetOrgId}_demo_dn15`,
            equipmentName: '乾粉滅火器',
            barcode: 'DN15',
            siteName: '示範儲運中心',
            buildingName: '主倉1F',
            inspectionDate: now - 12 * DAY,
            abnormalItems: ['安全插梢與封條完整'],
            abnormalReason: '原塑膠封條斷裂遺失',
            abnormalValue: '異常',
            status: 'fixed',
            fixedDate: now - 10 * DAY,
            fixedCategory: '更換耗材配件',
            fixedNotes: '已補裝全新安全插梢與鉛封並確認壓力正常',
            abnormalPhotoUrl: '/demo-photos/defect_missing_pin.jpg',
            fixedPhotoUrl: '/demo-photos/dry_powder.jpg',
            createdAt: now - 12 * DAY,
            updatedAt: now - 10 * DAY,
        },
        {
            userId: currentUser.uid,
            organizationId: targetOrgId,
            equipmentId: `${targetOrgId}_demo_dn11`,
            equipmentName: '室內消防栓',
            barcode: 'DN11',
            siteName: '示範儲運中心',
            buildingName: '油品倉庫1F',
            inspectionDate: now - 18 * DAY,
            abnormalItems: ['水帶與瞄子接頭完整'],
            abnormalReason: '水帶接頭墊片老化滲水',
            abnormalValue: '異常',
            status: 'fixed',
            fixedDate: now - 15 * DAY,
            fixedCategory: '現場維修調整',
            fixedNotes: '已更換耐壓橡膠墊片並複測無漏水',
            abnormalPhotoUrl: '/demo-photos/fire_hydrant.jpg',
            fixedPhotoUrl: '/demo-photos/fire_hydrant.jpg',
            createdAt: now - 18 * DAY,
            updatedAt: now - 15 * DAY,
        },
    ];
    const metaBatch = writeBatch(db);
    abnormalSeeds.forEach((rec) => {
        metaBatch.set(doc(collection(db!, 'abnormalRecords')), rec);
    });

    // 6. 寫入 2 張示範平面圖與點位
    const map1: Omit<EquipmentMap, 'id'> = {
        userId: currentUser.uid,
        organizationId: targetOrgId,
        name: '示範主倉 1F & 油品室平面圖',
        imageUrl: buildDemoFloorPlanSvg('主倉 1F 作業區 (示範平面圖)', '油品倉庫區'),
        rotation: 0,
        updatedAt: now,
        markers: [
            { id: 'm_dn23', equipmentId: 'DN23', x: 18, y: 26 },
            { id: 'm_dn10', equipmentId: 'DN10', x: 14, y: 50 },
            { id: 'm_dn11', equipmentId: 'DN11', x: 24, y: 50 },
            { id: 'm_dn42', equipmentId: 'DN42', x: 38, y: 74 },
            { id: 'm_dn43', equipmentId: 'DN43', x: 48, y: 46 },
            { id: 'm_dn44', equipmentId: 'DN44', x: 48, y: 24 },
            { id: 'm_dn41', equipmentId: 'DN41', x: 64, y: 24 },
            { id: 'm_dn22', equipmentId: 'DN22', x: 64, y: 50 },
            { id: 'm_dn15', equipmentId: 'DN15', x: 78, y: 74 },
            { id: 'm_cn07', equipmentId: 'CN07', x: 86, y: 32 },
        ],
    };
    const map2: Omit<EquipmentMap, 'id'> = {
        userId: currentUser.uid,
        organizationId: targetOrgId,
        name: '示範主倉 2F 平面圖',
        imageUrl: buildDemoFloorPlanSvg('主倉 2F 儲區 (示範平面圖)', '電氣機房'),
        rotation: 0,
        updatedAt: now - DAY,
        markers: [
            { id: 'm2_dn51', equipmentId: 'DN51', x: 22, y: 30 },
            { id: 'm2_dn52', equipmentId: 'DN52', x: 42, y: 30 },
            { id: 'm2_dn53', equipmentId: 'DN53', x: 64, y: 30 },
            { id: 'm2_dn54', equipmentId: 'DN54', x: 82, y: 42 },
            { id: 'm2_dn55', equipmentId: 'DN55', x: 35, y: 66 },
            { id: 'm2_el02', equipmentId: 'EL02', x: 56, y: 66 },
            { id: 'm2_ex01', equipmentId: 'EX01', x: 76, y: 70 },
            { id: 'm2_al02', equipmentId: 'AL02', x: 18, y: 72 },
        ],
    };
    metaBatch.set(doc(collection(db, 'maps')), map1);
    metaBatch.set(doc(collection(db, 'maps')), map2);

    // 7. 寫入 4 筆效期追蹤指標
    const healthSeeds: Array<Omit<HealthIndicator, 'id'>> = [
        {
            userId: currentUser.uid,
            organizationId: targetOrgId,
            buildingName: '主倉1F',
            equipmentName: '乾粉滅火器藥劑效期',
            startDate: new Date(now - 340 * DAY).toISOString().slice(0, 10),
            endDate: new Date(now + 25 * DAY).toISOString().slice(0, 10),
            updatedAt: now,
        },
        {
            userId: currentUser.uid,
            organizationId: targetOrgId,
            buildingName: '油品倉庫1F',
            equipmentName: '室內消防栓水帶耐壓測試',
            startDate: new Date(now - 180 * DAY).toISOString().slice(0, 10),
            endDate: new Date(now + 185 * DAY).toISOString().slice(0, 10),
            updatedAt: now,
        },
        {
            userId: currentUser.uid,
            organizationId: targetOrgId,
            buildingName: '主倉2F',
            equipmentName: '緊急照明燈備援電池換新',
            startDate: new Date(now - 90 * DAY).toISOString().slice(0, 10),
            endDate: new Date(now + 275 * DAY).toISOString().slice(0, 10),
            updatedAt: now,
        },
        {
            userId: currentUser.uid,
            organizationId: targetOrgId,
            buildingName: '主倉2F',
            equipmentName: '火警受信總機年度校正',
            startDate: new Date(now - 260 * DAY).toISOString().slice(0, 10),
            endDate: new Date(now + 105 * DAY).toISOString().slice(0, 10),
            updatedAt: now,
        },
    ];
    healthSeeds.forEach((h) => {
        metaBatch.set(doc(collection(db!, 'health')), h);
    });

    // 8. 寫入近 3 個月歷史巡檢報表（同時含「正常」「異常」「已改善」明細，共約 40 筆紀錄）
    const toHistoryItem = (
        spec: typeof equipSpecs[number],
        ts: number,
        idx: number,
        status: InspectionStatus,
        notes: string,
        pressureVal: number,
        abnormalItems?: string[]
    ): InspectionItem => ({
        id: `demo_item_${ts}_${idx}`,
        equipmentId: `${targetOrgId}_${spec.id}`,
        type: spec.name,
        name: spec.name,
        barcode: spec.barcode,
        checkFrequency: '每月',
        location: `${spec.siteName} - ${spec.buildingName}`,
        status,
        checkPoints: {
            chk_gauge: status !== InspectionStatus.Abnormal,
            chk_pin: true,
            chk_hose: status !== InspectionStatus.Abnormal,
            chk_pressure: pressureVal,
        },
        checkResults: [
            { name: '壓力錶指針位於綠色區域', value: status !== InspectionStatus.Abnormal },
            { name: '安全插梢與封條完整', value: true },
            { name: '蓄壓壓力值 (MPa)', value: pressureVal, threshold: '0.7 - 0.98', unit: 'MPa' },
        ],
        notes,
        ...(abnormalItems ? { abnormalItems } : {}),
        ...(status === InspectionStatus.Fixed ? { repairDate: ts + DAY, repairNotes: '已完成更換耗材與複檢確認' } : {}),
        lastUpdated: ts,
        inspectionDate: ts,
    });

    const reportPlans: Array<{
        ts: number;
        buildingName: string;
        inspectorName: string;
        overallStatus: 'Pass' | 'Fail';
        items: InspectionItem[];
    }> = [
        // 本月（含正常 + 2 筆異常）
        {
            ts: now - 2 * DAY,
            buildingName: '示範儲運中心 - 本月定期巡檢',
            inspectorName: '示範檢查員 A',
            overallStatus: 'Fail',
            items: [
                ...equipSpecs.slice(10, 18).map((s, i) => toHistoryItem(s, now - 2 * DAY, i, InspectionStatus.Normal, '外觀與壓力正常', 0.86)),
                toHistoryItem(equipSpecs[0], now - 3 * DAY, 90, InspectionStatus.Abnormal, '壓力錶指針偏低 (0.55 MPa)', 0.55, ['壓力錶指針位於綠色區域', '蓄壓壓力值 (MPa)']),
                toHistoryItem(equipSpecs[2], now - 2 * DAY, 91, InspectionStatus.Abnormal, '噴射軟管接頭老化龜裂', 0.84, ['噴嘴及皮管無龜裂阻塞']),
            ],
        },
        // 本月（主倉2F 已修復＋正常）
        {
            ts: now - 10 * DAY,
            buildingName: '主倉2F - 月初複檢存檔',
            inspectorName: '示範檢查員 B',
            overallStatus: 'Pass',
            items: [
                ...equipSpecs.slice(16, 23).map((s, i) => toHistoryItem(s, now - 10 * DAY, i, InspectionStatus.Normal, '設備功能正常', 0.88)),
                toHistoryItem(equipSpecs[12], now - 12 * DAY, 92, InspectionStatus.Fixed, '[異常複檢 - 已修復] 已補裝全新安全插梢與鉛封', 0.87, ['安全插梢與封條完整']),
            ],
        },
        // 上個月（含已修復異常 + 正常）
        {
            ts: now - 32 * DAY,
            buildingName: '示範儲運中心 - 上月全區巡檢',
            inspectorName: '示範檢查員 A',
            overallStatus: 'Pass',
            items: [
                ...equipSpecs.slice(0, 10).map((s, i) => toHistoryItem(s, now - 32 * DAY, i, InspectionStatus.Normal, '例行巡檢合格', 0.85)),
                toHistoryItem(equipSpecs[11], now - 32 * DAY, 93, InspectionStatus.Fixed, '[異常複檢 - 已修復] 水帶接頭墊片更換完成', 0.9, ['水帶與瞄子接頭完整']),
            ],
        },
        // 前兩個月（全數正常存檔）
        {
            ts: now - 62 * DAY,
            buildingName: '示範儲運中心 - 前兩月存檔',
            inspectorName: '示範檢查員 B',
            overallStatus: 'Pass',
            items: equipSpecs.slice(0, 12).map((s, i) => toHistoryItem(s, now - 62 * DAY, i, InspectionStatus.Normal, '月度巡檢正常', 0.89)),
        },
    ];

    const reportBatchCommits: Promise<void>[] = [metaBatch.commit()];

    for (const plan of reportPlans) {
        const passed = plan.items.filter(i => i.status === InspectionStatus.Normal).length;
        const failed = plan.items.filter(i => i.status === InspectionStatus.Abnormal).length;
        const fixed = plan.items.filter(i => i.status === InspectionStatus.Fixed).length;
        const reportYear = new Date(plan.ts).getFullYear();
        const reportCollectionName = `reports_${reportYear}`;
        const reportRef = doc(collection(db, reportCollectionName));
        const reportBatch = writeBatch(db);
        reportBatch.set(reportRef, {
            userId: currentUser.uid,
            organizationId: targetOrgId,
            buildingName: plan.buildingName,
            inspectorName: plan.inspectorName,
            date: plan.ts,
            overallStatus: plan.overallStatus,
            archived: true,
            stats: { total: plan.items.length, passed, failed, fixed, others: 0 },
        });
        plan.items.forEach((it) => {
            reportBatch.set(doc(db!, reportCollectionName, reportRef.id, 'items', it.id), it);
        });
        reportBatchCommits.push(reportBatch.commit());
    }

    await Promise.all(reportBatchCommits);

    try {
        localStorage.setItem(`fsippro_demo_real_photos_v306_${targetOrgId}`, '1');
    } catch {
        // ignore storage restrictions
    }

    return {
        orgId: targetOrgId,
        orgName: DEMO_ORG_NAME,
        equipmentCount: equipSpecs.length,
        abnormalPendingCount: 3,
        mapCount: 2,
    };
}

/**
 * 管理員專用：一鍵清理所有評審裝置產生的暫存子沙盒資料（demo-judge-sandbox-*）
 * 絕對不會觸碰任何正式組織資料，且保留基礎 DEMO_ORG_ID 組織結構
 */
export async function cleanupAllDeviceDemoSandboxes(): Promise<{ deletedDocs: number }> {
    if (!db) throw new Error('Firebase 尚未初始化');

    const currentYear = new Date().getFullYear();
    const orgScopedCollections = [
        'equipments',
        'abnormalRecords',
        'maps',
        'health',
        'healthHistory',
        'notifications',
        `reports_${currentYear}`,
        `reports_${currentYear - 1}`,
        'reports',
    ];

    let totalDeleted = 0;

    for (const colName of orgScopedCollections) {
        const snap = await getDocs(
            query(
                collection(db, colName),
                where('organizationId', '>=', DEMO_SANDBOX_PREFIX),
                where('organizationId', '<=', `${DEMO_SANDBOX_PREFIX}\uf8ff`)
            )
        );
        if (snap.empty) continue;

        const refs = snap.docs.map((d) => d.ref);
        if (colName === 'reports' || colName.startsWith('reports_')) {
            const subSnaps = await Promise.all(
                snap.docs.map((rDoc) => getDocs(collection(db!, colName, rDoc.id, 'items')))
            );
            subSnaps.forEach((s) => s.docs.forEach((d) => refs.push(d.ref)));
        }

        for (let i = 0; i < refs.length; i += 400) {
            const batch = writeBatch(db);
            refs.slice(i, i + 400).forEach((r) => batch.delete(r));
            await batch.commit();
        }
        totalDeleted += refs.length;
    }

    // 清理 declarations、hierarchies 與 settings(lights_*) 中屬於子沙盒的設定文件
    for (const metaCol of ['declarations', 'hierarchies', 'settings']) {
        const snap = await getDocs(collection(db, metaCol));
        const matching = snap.docs.filter((d) =>
            metaCol === 'settings'
                ? d.id.startsWith(`lights_${DEMO_SANDBOX_PREFIX}`)
                : d.id.startsWith(DEMO_SANDBOX_PREFIX)
        );
        if (matching.length > 0) {
            for (let i = 0; i < matching.length; i += 400) {
                const batch = writeBatch(db);
                matching.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
                await batch.commit();
            }
            totalDeleted += matching.length;
        }
    }

    try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i);
            if (k && k.startsWith('fsippro_demo_real_photos_v306_')) {
                localStorage.removeItem(k);
            }
        }
    } catch {
        // ignore
    }

    StorageService.clearCaches();
    return { deletedDocs: totalDeleted };
}

/**
 * 若既有 Demo 沙盒仍留有舊版 SVG 示意圖框，自動無痛升級為對應類別之真實設備與缺失照片（不清除評審既有測試紀錄）
 * 升級確認過一次即寫入本機旗標，避免每次開首頁重複掃描兩個 Firestore 集合
 */
export async function upgradeLegacyDemoPhotosIfNeeded(targetOrgId: string): Promise<boolean> {
    if (!db || !isDemoSandboxOrg(targetOrgId)) return false;
    const upgradeFlagKey = `fsippro_demo_real_photos_v306_${targetOrgId}`;
    try {
        if (typeof window !== 'undefined' && localStorage.getItem(upgradeFlagKey) === '1') {
            return false;
        }
    } catch {
        // ignore
    }
    try {
        const [eqSnap, abSnap] = await Promise.all([
            getDocs(query(collection(db, 'equipments'), where('organizationId', '==', targetOrgId))),
            getDocs(query(collection(db, 'abnormalRecords'), where('organizationId', '==', targetOrgId))),
        ]);

        const batch = writeBatch(db);
        let updatedCount = 0;

        eqSnap.docs.forEach((d) => {
            const data = d.data();
            const url = String(data.photoUrl || '');
            if (url.startsWith('data:image/svg+xml')) {
                batch.update(d.ref, {
                    photoUrl: getDemoEquipmentPhotoUrl(String(data.name || '')),
                });
                updatedCount++;
            }
        });

        abSnap.docs.forEach((d) => {
            const data = d.data();
            const abUrl = String(data.abnormalPhotoUrl || '');
            const fxUrl = String(data.fixedPhotoUrl || '');
            const updates: Record<string, string> = {};
            if (abUrl.startsWith('data:image/svg+xml')) {
                const reason = String(data.abnormalReason || '');
                if (reason.includes('壓力')) updates.abnormalPhotoUrl = '/demo-photos/defect_low_pressure.jpg';
                else if (reason.includes('軟管') || reason.includes('龜裂')) updates.abnormalPhotoUrl = '/demo-photos/defect_cracked_hose.jpg';
                else if (reason.includes('插梢') || reason.includes('封條')) updates.abnormalPhotoUrl = '/demo-photos/defect_missing_pin.jpg';
                else updates.abnormalPhotoUrl = getDemoEquipmentPhotoUrl(String(data.equipmentName || ''));
            }
            if (fxUrl.startsWith('data:image/svg+xml')) {
                updates.fixedPhotoUrl = getDemoEquipmentPhotoUrl(String(data.equipmentName || ''));
            }
            if (Object.keys(updates).length > 0) {
                batch.update(d.ref, updates);
                updatedCount++;
            }
        });

        if (updatedCount > 0) {
            await batch.commit();
            StorageService.clearCaches();
            try {
                localStorage.setItem(upgradeFlagKey, '1');
            } catch {}
            return true;
        }
        if (!eqSnap.empty) {
            try {
                localStorage.setItem(upgradeFlagKey, '1');
            } catch {}
        }
        return false;
    } catch (e) {
        console.warn('[DemoSeeder] Auto-upgrade legacy SVG photos skipped:', e);
        return false;
    }
}

/** 下載測試用設備 QR Code PNG 圖檔（供無鏡頭桌機評審上傳掃碼實測） */
export async function downloadDemoQrCode(barcode: string): Promise<void> {
    const dataUrl = await QRCode.toDataURL(barcode, {
        width: 360,
        margin: 3,
        color: { dark: '#0f172a', light: '#ffffff' },
    });
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `FSIPPRO_Demo_QR_${barcode}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}
