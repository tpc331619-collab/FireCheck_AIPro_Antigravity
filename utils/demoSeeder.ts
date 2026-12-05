import {
    collection,
    doc,
    getDocs,
    query,
    setDoc,
    where,
    writeBatch,
    addDoc,
} from 'firebase/firestore';
import QRCode from 'qrcode';
import { db } from '../services/firebase';
import {
    AbnormalRecord,
    CustomCheckItem,
    EquipmentDefinition,
    EquipmentHierarchy,
    EquipmentMap,
    HealthIndicator,
    InspectionItem,
    InspectionStatus,
} from '../types';

/** 評審專用獨立沙盒組織 ID（硬性鎖定，絕對不會影響正式組織資料） */
export const DEMO_ORG_ID = 'demo-judge-sandbox';
export const DEMO_ORG_NAME = '評審體驗示範中心 (Demo)';

// 產生乾淨的 SVG 平面圖 Data URI（無外部圖床與 CORS 風險）
const buildDemoFloorPlanSvg = (): string => {
    const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 620" width="1000" height="620">
  <rect width="1000" height="620" fill="#ffffff"/>
  <!-- 外牆框 -->
  <rect x="60" y="50" width="880" height="500" fill="#f8fafc" stroke="#1e293b" stroke-width="6"/>
  <!-- 左側油品倉庫隔間 -->
  <rect x="60" y="50" width="240" height="310" fill="#f1f5f9" stroke="#334155" stroke-width="4"/>
  <text x="180" y="195" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="bold" fill="#475569">油品倉庫區</text>
  <!-- 中央主倉貨架柱位 -->
  <g fill="#cbd5e1" stroke="#64748b" stroke-width="2">
    <rect x="420" y="140" width="20" height="20"/><rect x="580" y="140" width="20" height="20"/><rect x="740" y="140" width="20" height="20"/>
    <rect x="420" y="280" width="20" height="20"/><rect x="580" y="280" width="20" height="20"/><rect x="740" y="280" width="20" height="20"/>
    <rect x="420" y="420" width="20" height="20"/><rect x="580" y="420" width="20" height="20"/><rect x="740" y="420" width="20" height="20"/>
  </g>
  <!-- 下方逃生通道與大門 -->
  <line x1="300" y1="360" x2="940" y2="360" stroke="#94a3b8" stroke-width="2" stroke-dasharray="10 8"/>
  <text x="620" y="240" text-anchor="middle" font-family="sans-serif" font-size="28" font-weight="bold" fill="#94a3b8">主倉 1F 作業區 (示範平面圖)</text>
  <text x="500" y="592" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="bold" fill="#334155">FSIPPRO 評審示範場域平面圖</text>
</svg>`.trim();
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

// 產生乾淨的設備/異常現場示意圖 Data URI
const buildDemoPhotoSvg = (label: string, accent: string): string => {
    const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 320" width="480" height="320">
  <rect width="480" height="320" fill="#0f172a"/>
  <rect x="20" y="20" width="440" height="280" rx="16" fill="#1e293b" stroke="${accent}" stroke-width="4"/>
  <circle cx="240" cy="135" r="46" fill="${accent}" fill-opacity="0.2" stroke="${accent}" stroke-width="3"/>
  <text x="240" y="143" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="bold" fill="#f8fafc">DEMO</text>
  <text x="240" y="220" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="bold" fill="#e2e8f0">${label}</text>
  <text x="240" y="255" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#94a3b8">評審體驗示範存證照片</text>
</svg>`.trim();
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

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

async function deleteCollectionByOrg(collectionName: string, orgId: string): Promise<void> {
    if (!db || orgId !== DEMO_ORG_ID) return;
    const snap = await getDocs(query(collection(db, collectionName), where('organizationId', '==', orgId)));
    if (snap.empty) return;

    // 若是 reports，先刪子集合 items
    if (collectionName === 'reports') {
        for (const rDoc of snap.docs) {
            const itemsSnap = await getDocs(collection(db, 'reports', rDoc.id, 'items'));
            if (!itemsSnap.empty) {
                for (let i = 0; i < itemsSnap.docs.length; i += 400) {
                    const batch = writeBatch(db);
                    itemsSnap.docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
                    await batch.commit();
                }
            }
        }
    }

    for (let i = 0; i < snap.docs.length; i += 400) {
        const batch = writeBatch(db);
        snap.docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
        await batch.commit();
    }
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
 * 僅限 DEMO_ORG_ID，絕不觸碰任何正式組織資料
 */
export async function resetDemoSandbox(
    currentUser: { uid: string; email: string | null; displayName?: string | null },
    targetOrgId: string = DEMO_ORG_ID
): Promise<DemoResetResult> {
    if (targetOrgId !== DEMO_ORG_ID) {
        throw new Error('安全攔截：禁止對非 Demo 組織執行重置操作');
    }
    if (!db) {
        throw new Error('Firebase 尚未初始化');
    }

    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;

    // 1. 建立／更新 Demo 沙盒組織（若為一般評審帳號且組織已存在，略過權限限制）
    try {
        await setDoc(
            doc(db, 'organizations', DEMO_ORG_ID),
            {
                name: DEMO_ORG_NAME,
                description: '評審專用獨立測試沙盒（可隨時一鍵重置，不影響正式場域）',
                createdBy: currentUser.uid,
                createdAt: now,
                updatedAt: now,
            },
            { merge: true }
        );

        // 2. 確保目前操作者已加入 Demo 組織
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
    } catch (e) {
        console.warn('[DemoSeeder] Skip org/member upsert (likely non-admin judge):', e);
    }

    // 3. 清空 Demo 組織舊資料（不動任何其他組織）
    await deleteCollectionByOrg('equipments', DEMO_ORG_ID);
    await deleteCollectionByOrg('abnormalRecords', DEMO_ORG_ID);
    await deleteCollectionByOrg('maps', DEMO_ORG_ID);
    await deleteCollectionByOrg('health', DEMO_ORG_ID);
    await deleteCollectionByOrg('reports', DEMO_ORG_ID);

    // 4. 寫入設備分類結構
    const hierarchy: EquipmentHierarchy = {
        '滅火設備': ['乾粉滅火器', '二氧化碳滅火器', '室內消防栓'],
        '警報與避難': ['緊急照明燈', '出口標示燈'],
    };
    await setDoc(doc(db, 'hierarchies', DEMO_ORG_ID), hierarchy);

    // 5. 寫入 12 具示範設備（4 紅燈待檢 + 2 黃燈預警 + 6 綠燈完成）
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
        // 4 紅燈待檢查 (>30 天)
        { id: 'demo_dn42', barcode: 'DN42', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 42, tags: ['#重點區域'] },
        { id: 'demo_dn43', barcode: 'DN43', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 38 },
        { id: 'demo_dn23', barcode: 'DN23', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '油品倉庫1F', daysAgo: 35, tags: ['#高風險'] },
        { id: 'demo_dn10', barcode: 'DN10', name: '室內消防栓', category: '滅火設備', siteName: '示範儲運中心', buildingName: '油品倉庫1F', daysAgo: 33 },
        // 2 黃燈可提前檢 (22 天)
        { id: 'demo_dn44', barcode: 'DN44', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 22 },
        { id: 'demo_dn22', barcode: 'DN22', name: '二氧化碳滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 21 },
        // 6 綠燈已完成 (2 天前)
        { id: 'demo_dn41', barcode: 'DN41', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 2 },
        { id: 'demo_dn11', barcode: 'DN11', name: '室內消防栓', category: '滅火設備', siteName: '示範儲運中心', buildingName: '油品倉庫1F', daysAgo: 2 },
        { id: 'demo_dn15', barcode: 'DN15', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 2 },
        { id: 'demo_dn16', barcode: 'DN16', name: '乾粉滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 2 },
        { id: 'demo_cn07', barcode: 'CN07', name: '二氧化碳滅火器', category: '滅火設備', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 2 },
        { id: 'demo_cn08', barcode: 'CN08', name: '緊急照明燈', category: '警報與避難', siteName: '示範儲運中心', buildingName: '主倉1F', daysAgo: 2 },
    ];

    const equipBatch = writeBatch(db);
    equipSpecs.forEach((spec) => {
        const ref = doc(db, 'equipments', `${DEMO_ORG_ID}_${spec.id}`);
        const payload: Omit<EquipmentDefinition, 'id'> = {
            userId: currentUser.uid,
            organizationId: DEMO_ORG_ID,
            siteName: spec.siteName,
            buildingName: spec.buildingName,
            name: spec.name,
            barcode: spec.barcode,
            checkFrequency: '每月',
            checkStartDate: now - 90 * DAY,
            lifespan: '3年',
            equipmentCategory: spec.category,
            equipmentType: spec.name,
            lastInspectedDate: now - spec.daysAgo * DAY,
            checkItems: spec.name === '室內消防栓' ? DEFAULT_HYDRANT_CHECKS : DEFAULT_EXTINGUISHER_CHECKS,
            photoUrl: buildDemoPhotoSvg(`${spec.name} (${spec.barcode})`, '#3b82f6'),
            tags: spec.tags || [],
            createdAt: now - 60 * DAY,
            updatedAt: now,
        };
        equipBatch.set(ref, payload);
    });
    await equipBatch.commit();

    // 6. 寫入異常複檢紀錄（2 筆待複檢 + 1 筆已修復）
    const abnormalSeeds: Array<Omit<AbnormalRecord, 'id'>> = [
        {
            userId: currentUser.uid,
            organizationId: DEMO_ORG_ID,
            equipmentId: `${DEMO_ORG_ID}_demo_dn42`,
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
            abnormalPhotoUrl: buildDemoPhotoSvg('DN42 壓力偏低異常現場', '#ef4444'),
            createdAt: now - 3 * DAY,
            updatedAt: now - 3 * DAY,
            tags: ['#重點區域'],
        },
        {
            userId: currentUser.uid,
            organizationId: DEMO_ORG_ID,
            equipmentId: `${DEMO_ORG_ID}_demo_dn23`,
            equipmentName: '乾粉滅火器',
            barcode: 'DN23',
            siteName: '示範儲運中心',
            buildingName: '油品倉庫1F',
            inspectionDate: now - 2 * DAY,
            abnormalItems: ['噴嘴及皮管無龜裂阻塞'],
            abnormalReason: '噴射軟管接頭處出現老化龜裂，建議立即更換備品',
            abnormalValue: '異常',
            status: 'pending',
            abnormalPhotoUrl: buildDemoPhotoSvg('DN23 噴管龜裂現場存證', '#f97316'),
            createdAt: now - 2 * DAY,
            updatedAt: now - 2 * DAY,
            tags: ['#高風險'],
        },
        {
            userId: currentUser.uid,
            organizationId: DEMO_ORG_ID,
            equipmentId: `${DEMO_ORG_ID}_demo_dn15`,
            equipmentName: '乾粉滅火器',
            barcode: 'DN15',
            siteName: '示範儲運中心',
            buildingName: '主倉1F',
            inspectionDate: now - 10 * DAY,
            abnormalItems: ['安全插梢與封條完整'],
            abnormalReason: '原塑膠封條斷裂遺失',
            abnormalValue: '異常',
            status: 'fixed',
            fixedDate: now - 8 * DAY,
            fixedCategory: '更換耗材配件',
            fixedNotes: '已補裝全新安全插梢與鉛封並確認壓力正常',
            abnormalPhotoUrl: buildDemoPhotoSvg('DN15 改善前：封條缺失', '#f97316'),
            fixedPhotoUrl: buildDemoPhotoSvg('DN15 改善後：已換新封條', '#10b981'),
            createdAt: now - 10 * DAY,
            updatedAt: now - 8 * DAY,
        },
    ];
    for (const rec of abnormalSeeds) {
        await addDoc(collection(db, 'abnormalRecords'), rec);
    }

    // 7. 寫入示範平面圖與 10 個標記點位
    const mapPayload: Omit<EquipmentMap, 'id'> = {
        userId: currentUser.uid,
        organizationId: DEMO_ORG_ID,
        name: '示範主倉 1F & 油品室平面圖',
        imageUrl: buildDemoFloorPlanSvg(),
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
    await addDoc(collection(db, 'maps'), mapPayload);

    // 8. 寫入 2 筆效期追蹤指標
    const healthSeeds: Array<Omit<HealthIndicator, 'id'>> = [
        {
            userId: currentUser.uid,
            organizationId: DEMO_ORG_ID,
            buildingName: '主倉1F',
            equipmentName: '乾粉滅火器藥劑效期',
            startDate: new Date(now - 300 * DAY).toISOString().slice(0, 10),
            endDate: new Date(now + 25 * DAY).toISOString().slice(0, 10),
            updatedAt: now,
        },
        {
            userId: currentUser.uid,
            organizationId: DEMO_ORG_ID,
            buildingName: '油品倉庫1F',
            equipmentName: '室內消防栓水帶耐壓測試',
            startDate: new Date(now - 180 * DAY).toISOString().slice(0, 10),
            endDate: new Date(now + 185 * DAY).toISOString().slice(0, 10),
            updatedAt: now,
        },
    ];
    for (const h of healthSeeds) {
        await addDoc(collection(db, 'health'), h);
    }

    // 9. 寫入 2 份歷史巡檢報表（本月 + 上月），讓「歷史資料」與「匯出 Excel 月報」立即可用
    const buildItems = (ts: number): InspectionItem[] =>
        equipSpecs.slice(6).map((spec, idx) => ({
            id: `demo_item_${ts}_${idx}`,
            equipmentId: `${DEMO_ORG_ID}_${spec.id}`,
            type: spec.name,
            name: spec.name,
            barcode: spec.barcode,
            checkFrequency: '每月',
            location: `${spec.siteName} - ${spec.buildingName}`,
            status: InspectionStatus.Normal,
            checkPoints: { chk_gauge: true, chk_pin: true, chk_hose: true, chk_pressure: 0.85 },
            notes: '現場壓力與外觀正常',
            lastUpdated: ts,
            inspectionDate: ts,
        }));

    const thisMonthTs = now - 2 * DAY;
    const lastMonthTs = now - 32 * DAY;

    for (const [ts, label] of [
        [thisMonthTs, '示範主倉 1F (本月巡檢)'],
        [lastMonthTs, '示範主倉 1F (上月存檔)'],
    ] as const) {
        const items = buildItems(ts);
        const reportRef = await addDoc(collection(db, 'reports'), {
            userId: currentUser.uid,
            organizationId: DEMO_ORG_ID,
            buildingName: label,
            inspectorName: currentUser.displayName || '示範檢查員',
            date: ts,
            overallStatus: 'Pass',
            archived: true,
            stats: { total: items.length, passed: items.length, failed: 0, fixed: 0, others: 0 },
        });
        const itemBatch = writeBatch(db);
        items.forEach((it) => {
            itemBatch.set(doc(db!, 'reports', reportRef.id, 'items', it.id), it);
        });
        await itemBatch.commit();
    }

    return {
        orgId: DEMO_ORG_ID,
        orgName: DEMO_ORG_NAME,
        equipmentCount: equipSpecs.length,
        abnormalPendingCount: 2,
        mapCount: 1,
    };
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
