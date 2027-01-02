import { InspectionReport, InspectionItem, EquipmentDefinition, EquipmentHierarchy, DeclarationSettings, EquipmentMap, AbnormalRecord, InspectionStatus, HealthIndicator, HealthHistoryRecord, SystemSettings, Organization, OrganizationMember, OrganizationRole, DashboardCardId } from '../types';
import { db, auth, storage } from './firebase';
import { collection, addDoc, getDocs, query, where, doc, updateDoc, deleteDoc, setDoc, getDoc, writeBatch, onSnapshot } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL, deleteObject, listAll, getMetadata } from 'firebase/storage';

const LOCAL_STORAGE_KEY = 'firecheck_reports';
const EQUIP_STORAGE_KEY = 'firecheck_equipments';

// 預設集合名稱
const DB_COLLECTION = 'equipments';

// 記憶體快取：避免整年度數百張報表每次重複查詢 items 子集合 (N+1 問題)
const _reportItemsCache = new Map<string, { fingerprint: string; items: InspectionItem[] }>();
const _inFlightReportItems = new Map<string, Promise<InspectionItem[]>>();
const _mapsCache = new Map<string, { ts: number; data: EquipmentMap[] }>();
const MAPS_CACHE_TTL_MS = 2 * 60 * 1000; // 2 分鐘
const _todayReportsCache = new Map<string, { ts: number; data: InspectionReport[] }>();
const TODAY_REPORTS_CACHE_TTL_MS = 45 * 1000; // 45 秒短期快取（儲存/更新/刪除報表時立即自動清除）

function getReportFingerprint(r: any): string {
  const s = r.stats || {};
  return `${r.date || 0}_${r.overallStatus || ''}_${s.total ?? ''}_${s.passed ?? ''}_${s.failed ?? ''}_${s.fixed ?? ''}_${s.others ?? ''}`;
}

// 同一張報表內依 equipmentId（後備 barcode / id）去重，保留最新 lastUpdated 的紀錄
function dedupeInspectionItems(rawItems: InspectionItem[]): InspectionItem[] {
  if (!Array.isArray(rawItems) || rawItems.length <= 1) return rawItems || [];
  const byKey = new Map<string, InspectionItem>();
  for (const item of rawItems) {
    if (!item) continue;
    const key = String(item.equipmentId || item.barcode || item.id || '').trim();
    if (!key) continue;
    const existing = byKey.get(key);
    if (!existing || (item.lastUpdated || 0) >= (existing.lastUpdated || 0)) {
      byKey.set(key, item);
    }
  }
  return Array.from(byKey.values());
}

async function hydrateReportsItemsCached(
  collectionName: string,
  reports: InspectionReport[],
  forceRefreshIds?: Set<string>
): Promise<void> {
  if (!db || reports.length === 0) return;
  await Promise.all(
    reports.map(async (report) => {
      const cacheKey = `${collectionName}/${report.id}`;
      const fp = getReportFingerprint(report);
      const isForced = !!forceRefreshIds?.has(report.id);
      const cached = _reportItemsCache.get(cacheKey);
      if (cached && !isForced && cached.fingerprint === fp) {
        report.items = cached.items;
        return;
      }

      let inFlight = !isForced ? _inFlightReportItems.get(cacheKey) : undefined;
      if (!inFlight) {
        inFlight = getDocs(collection(db!, collectionName, report.id, 'items'))
          .then(async (itemsSnap) => {
            // 偵測舊版 saveReport (隨機 docId) 與 updateReport (equipmentId docId) 造成的同報表重複文件
            const docsByKey = new Map<string, { docId: string; ref: any; data: InspectionItem }[]>();
            itemsSnap.docs.forEach((d) => {
              const data = d.data() as InspectionItem;
              const key = String(data.equipmentId || data.barcode || data.id || d.id).trim();
              const arr = docsByKey.get(key) || [];
              arr.push({ docId: d.id, ref: d.ref, data });
              docsByKey.set(key, arr);
            });

            const dedupedItems: InspectionItem[] = [];
            const redundantRefs: any[] = [];

            docsByKey.forEach((entries, key) => {
              if (entries.length === 1) {
                dedupedItems.push(entries[0].data);
                return;
              }
              // 優先保留最後更新時間最新者；時間相同時優先保留 docId === equipmentId 的標準文件
              entries.sort((a, b) => {
                const dt = (b.data.lastUpdated || 0) - (a.data.lastUpdated || 0);
                if (dt !== 0) return dt;
                const aCanonical = a.docId === key ? 1 : 0;
                const bCanonical = b.docId === key ? 1 : 0;
                return bCanonical - aCanonical;
              });
              const winner = entries[0];
              dedupedItems.push(winner.data);

              // 若勝出者本身是舊隨機 docId，後續清理時會一併正規化寫回 key
              for (let i = 1; i < entries.length; i++) {
                redundantRefs.push(entries[i].ref);
              }
            });

            // 若目前為正式登入帳號（非訪客唯讀）且發現重複子集合文件，背景自動清理並修正 stats
            if (redundantRefs.length > 0 && auth?.currentUser && !StorageService.isGuest) {
              try {
                const cleanupBatch = writeBatch(db!);
                redundantRefs.forEach((r) => cleanupBatch.delete(r));
                dedupedItems.forEach((item) => {
                  const canonicalId = String(item.equipmentId || item.id || '').trim();
                  if (canonicalId) {
                    const canonicalRef = doc(collection(db!, collectionName, report.id, 'items'), canonicalId);
                    cleanupBatch.set(canonicalRef, item, { merge: true });
                  }
                });
                const cleanStats = {
                  total: dedupedItems.length,
                  passed: dedupedItems.filter((i) => i.status === InspectionStatus.Normal).length,
                  failed: dedupedItems.filter((i) => i.status === InspectionStatus.Abnormal).length,
                  fixed: dedupedItems.filter((i) => i.status === InspectionStatus.Fixed).length,
                  others: dedupedItems.filter(
                    (i) =>
                      i.status !== InspectionStatus.Normal &&
                      i.status !== InspectionStatus.Abnormal &&
                      i.status !== InspectionStatus.Fixed
                  ).length,
                };
                cleanupBatch.update(doc(db!, collectionName, report.id), { stats: cleanStats });
                report.stats = cleanStats;
                cleanupBatch.commit().catch((err) => console.warn('[StorageService] Auto-dedupe cleanup skipped:', err));
              } catch (err) {
                console.warn('[StorageService] Auto-dedupe batch failed:', err);
              }
            }

            _reportItemsCache.set(cacheKey, { fingerprint: getReportFingerprint(report), items: dedupedItems });
            return dedupedItems;
          })
          .finally(() => {
            _inFlightReportItems.delete(cacheKey);
          });
        _inFlightReportItems.set(cacheKey, inFlight);
      }

      report.items = await inFlight;
    })
  );
}

// 將舊版 Demo SVG 示意圖網址在讀取端即時映射為真實消防設備與缺失照片（訪客模式、快取與離線皆 0ms 生效）
function resolveDemoEquipmentPhotoByName(name?: string): string {
  const clean = (name || '').trim();
  if (clean.includes('二氧化碳')) return '/demo-photos/co2_extinguisher.jpg';
  if (clean.includes('消防栓')) return '/demo-photos/fire_hydrant.jpg';
  if (clean.includes('緊急照明') || clean.includes('照明燈')) return '/demo-photos/emergency_light.jpg';
  if (clean.includes('出口') || clean.includes('標示燈')) return '/demo-photos/exit_sign.jpg';
  if (clean.includes('火警') || clean.includes('警報')) return '/demo-photos/fire_alarm.jpg';
  return '/demo-photos/dry_powder.jpg';
}

function normalizeDemoEquipmentPhoto(eq: EquipmentDefinition): EquipmentDefinition {
  if (eq?.photoUrl && eq.photoUrl.startsWith('data:image/svg+xml')) {
    return { ...eq, photoUrl: resolveDemoEquipmentPhotoByName(eq.name) };
  }
  return eq;
}

function normalizeDemoAbnormalPhoto(rec: AbnormalRecord): AbnormalRecord {
  const abUrl = rec?.abnormalPhotoUrl || '';
  const fxUrl = rec?.fixedPhotoUrl || '';
  if (!abUrl.startsWith('data:image/svg+xml') && !fxUrl.startsWith('data:image/svg+xml')) {
    return rec;
  }
  const next = { ...rec };
  if (abUrl.startsWith('data:image/svg+xml')) {
    const reason = String(rec.abnormalReason || '');
    if (reason.includes('壓力')) next.abnormalPhotoUrl = '/demo-photos/defect_low_pressure.jpg';
    else if (reason.includes('軟管') || reason.includes('龜裂')) next.abnormalPhotoUrl = '/demo-photos/defect_cracked_hose.jpg';
    else if (reason.includes('插梢') || reason.includes('封條')) next.abnormalPhotoUrl = '/demo-photos/defect_missing_pin.jpg';
    else next.abnormalPhotoUrl = resolveDemoEquipmentPhotoByName(rec.equipmentName);
  }
  if (fxUrl.startsWith('data:image/svg+xml')) {
    next.fixedPhotoUrl = resolveDemoEquipmentPhotoByName(rec.equipmentName);
  }
  return next;
}

export const StorageService = {
  isGuest: false,
  _pendingCount: 0,
  _listeners: [] as ((count: number) => void)[],

  clearCaches() {
    _reportItemsCache.clear();
    _mapsCache.clear();
    _todayReportsCache.clear();
  },

  setGuestMode(enabled: boolean) {
    if (this.isGuest !== enabled) {
      _mapsCache.clear();
    }
    this.isGuest = enabled;
  },

  // --- Sync Status Tracking ---
  subscribeToSyncStatus(callback: (count: number) => void): () => void {
    this._listeners.push(callback);
    callback(this._pendingCount);
    return () => {
      this._listeners = this._listeners.filter(l => l !== callback);
    };
  },

  _notifyListeners() {
    this._listeners.forEach(cb => cb(this._pendingCount));
  },

  async _trackOperation<T>(promise: Promise<T>): Promise<T> {
    this._pendingCount++;
    this._notifyListeners();

    // 離線時 Firestore 寫入會先落地 IndexedDB，但 Promise 要等連線後才 resolve。
    // 不等待 → UI 立即完成；背景持續追蹤待同步筆數，恢復連線後自動補傳。
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      promise
        .catch((e) => console.error('[StorageService] Offline queued write failed:', e))
        .finally(() => {
          this._pendingCount = Math.max(0, this._pendingCount - 1);
          this._notifyListeners();
        });
      return undefined as T;
    }

    try {
      const result = await promise;
      return result;
    } finally {
      this._pendingCount = Math.max(0, this._pendingCount - 1);
      this._notifyListeners();
    }
  },

  async getReports(userId: string, year?: number, withItems: boolean = false, organizationId?: string | null): Promise<InspectionReport[]> {
    if (this.isGuest) {
      // First check if Guest View / QuickSearch / History is allowed globally or shared via QR orgId
      if (db) {
        try {
          const settings = await this.getSystemSettings();
          const targetGuestOrgId = organizationId || localStorage.getItem('guest_shared_orgId') || settings?.guestOrganizationId;
          if ((settings?.allowGuestView !== false || settings?.allowGuestHistory !== false || settings?.allowGuestQuickSearch !== false) && targetGuestOrgId) {
            console.log("[StorageService] Guest Mode: Fetching public data for Organization", targetGuestOrgId);
            return this._fetchFirestoreReports('', year, withItems, targetGuestOrgId);
          } else {
            console.log("[StorageService] Guest Mode: Guest View NOT allowed or Organization ID missing", settings);
          }
        } catch (e) {
          console.warn("[StorageService] Failed to check guest settings", e);
        }
      }

      // Default Guest behavior (Local Storage)
      const data = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!data) return [];
      const reports: InspectionReport[] = JSON.parse(data);
      const targetYear = year || new Date().getFullYear();
      return reports.filter(r => new Date(r.date).getFullYear() === targetYear)
        .sort((a, b) => b.date - a.date);

    } else {
      return this._fetchFirestoreReports(userId, year, withItems, organizationId);
    }
  },

  /**
   * 僅取得「今日 (00:00 起)」的報表與細項：
   * 先以單次查詢拉回當年度報表標頭，過濾出今日報表後，僅針對今日那 1~2 張報表載入 items 子集合，
   * 避免清單檢查 / 地圖檢視每次載入或送出時觸發整年度數百次子集合查詢。
   */
  async getTodayReports(userId: string, organizationId?: string | null): Promise<InspectionReport[]> {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const currentYear = now.getFullYear();
    const scopeKey = `${userId}_${organizationId || 'PERSONAL'}_${startOfDay}`;

    const cached = _todayReportsCache.get(scopeKey);
    if (cached && Date.now() - cached.ts < TODAY_REPORTS_CACHE_TTL_MS) {
      return cached.data.map((r) => ({
        ...r,
        items: Array.isArray(r.items) ? [...r.items] : r.items,
      }));
    }

    const headers = await this.getReports(userId, currentYear, false, organizationId);
    const todayReports = headers.filter((r) => {
      const ts = typeof r.date === 'number' ? r.date : new Date(r.date).getTime();
      return ts >= startOfDay;
    });

    if (db && todayReports.length > 0) {
      const needHydrate = todayReports.filter((r) => !Array.isArray(r.items));
      if (needHydrate.length > 0) {
        await hydrateReportsItemsCached(`reports_${currentYear}`, needHydrate);
      }
    }
    _todayReportsCache.set(scopeKey, { ts: Date.now(), data: todayReports });
    return todayReports;
  },

  // Private helper for Firestore fetching
  async _fetchFirestoreReports(userId: string, year?: number, withItems: boolean = false, organizationId?: string | null): Promise<InspectionReport[]> {
    if (!db) return [];
    try {
      const targetYear = year || new Date().getFullYear();
      const collectionName = `reports_${targetYear}`;

      let q;
      // Prefer organization query if orgId is provided
      if (organizationId && organizationId !== '') {
        q = query(collection(db, collectionName), where('organizationId', '==', organizationId));
      } else {
        q = query(collection(db, collectionName), where('userId', '==', userId));
      }

      const snapshot = await getDocs(q);
      let reports = snapshot.docs.map(d => ({ ...(d.data() as any), id: d.id } as InspectionReport));

      // Client-side filtering
      // Same logic as Abnormal Records: If Guest is viewing Public Data, show everything regardless of Org ID
      // We detect this by checking if userId (param) is different from current auth user, implying we are fetching someone else's data
      const currentAuthId = auth?.currentUser?.uid;
      const isGuestPublicAccess = !organizationId && userId !== currentAuthId;

      if (!isGuestPublicAccess) {
        if (!organizationId || organizationId === '') {
          reports = reports.filter(r => !r.organizationId);
        } else {
          reports = reports.filter(r => r.organizationId === organizationId);
        }
      }

      if (withItems) {
        await hydrateReportsItemsCached(collectionName, reports);
      }

      return reports.sort((a, b) => b.date - a.date);
    } catch (e) {
      console.error("Firebase fetch error", e);
      return [];
    }
  },

  /**
   * 按需補齊尚未載入 items 子集合的報表清單（並自動套用同報表 equipmentId 去重）
   */
  async ensureReportsHydrated(year: number | undefined, reports: InspectionReport[]): Promise<InspectionReport[]> {
    if (!Array.isArray(reports) || reports.length === 0) return [];
    const fallbackYear = year || new Date().getFullYear();
    const cloned = reports.map((r) => ({ ...r }));
    const missing = cloned.filter((r) => !Array.isArray(r.items));
    if (db && missing.length > 0) {
      const byYear = new Map<number, InspectionReport[]>();
      missing.forEach((r) => {
        const parsedYr = r.date ? new Date(r.date).getFullYear() : NaN;
        const yr = !isNaN(parsedYr) && parsedYr > 2000 ? parsedYr : fallbackYear;
        if (!byYear.has(yr)) byYear.set(yr, []);
        byYear.get(yr)!.push(r);
      });
      await Promise.all(
        Array.from(byYear.entries()).map(([yr, list]) =>
          hydrateReportsItemsCached(`reports_${yr}`, list)
        )
      );
    }
    return cloned.map((r) =>
      Array.isArray(r.items) ? { ...r, items: dedupeInspectionItems(r.items) } : r
    );
  },

  // Real-time subscription for Reports
  subscribeToReports(
    userId: string,
    year: number | undefined,
    callback: (reports: InspectionReport[]) => void,
    organizationId?: string | null,
    withItems: boolean = true
  ): () => void {
    if (!db) return () => { };

    let unsubscribe: () => void = () => { };
    let isCancelled = false;

    const setupSubscription = async () => {
      try {
        let resolvedOrgId = organizationId || (this.isGuest ? localStorage.getItem('guest_shared_orgId') : null);
        if (!resolvedOrgId && this.isGuest && db) {
          const settings = await this.getSystemSettings();
          if ((settings?.allowGuestView !== false || settings?.allowGuestHistory !== false || settings?.allowGuestQuickSearch !== false) && settings?.guestOrganizationId) {
            resolvedOrgId = settings.guestOrganizationId;
          } else {
            return;
          }
        }
        if (isCancelled) return;

        const targetYear = year || new Date().getFullYear();
        const collectionName = `reports_${targetYear}`;
        let q;

        if (resolvedOrgId && resolvedOrgId !== '') {
          q = query(collection(db!, collectionName), where('organizationId', '==', resolvedOrgId));
        } else {
          q = query(collection(db!, collectionName), where('userId', '==', userId));
        }

        let isFirstSnapshot = true;
        unsubscribe = onSnapshot(q, async (snapshot) => {
          const forceIds = new Set<string>();
          if (!isFirstSnapshot) {
            snapshot.docChanges().forEach((change) => {
              if (change.type === 'added' || change.type === 'modified') {
                forceIds.add(change.doc.id);
              } else if (change.type === 'removed') {
                _reportItemsCache.delete(`${collectionName}/${change.doc.id}`);
              }
            });
          }
          isFirstSnapshot = false;

          let reports = snapshot.docs.map(d => ({ ...(d.data() as any), id: d.id } as InspectionReport));

          // Client-side filtering
          const currentAuthId = auth?.currentUser?.uid;
          const isGuestPublicAccess = !resolvedOrgId && userId !== currentAuthId;

          if (!isGuestPublicAccess) {
            if (!resolvedOrgId || resolvedOrgId === '') {
              reports = reports.filter(r => !r.organizationId);
            } else {
              reports = reports.filter(r => r.organizationId === resolvedOrgId);
            }
          }

          // 首頁僅需標頭與 stats 時可略過整年度子集合讀取；需要細項時增量快取載入 items
          if (withItems) {
            await hydrateReportsItemsCached(collectionName, reports, forceIds);
          }

          if (!isCancelled) {
            callback(reports.sort((a, b) => b.date - a.date));
          }
        }, (error) => {
          console.error("Reports subscription error", error);
        });
      } catch (err) {
        console.error("Error setting up reports subscription", err);
      }
    };

    setupSubscription();

    return () => {
      isCancelled = true;
      unsubscribe();
    };
  },

  async saveReport(report: Omit<InspectionReport, 'id'>, userId: string, organizationId?: string | null): Promise<string> {
    _todayReportsCache.clear();
    // Separate items from report data & deduplicate by equipmentId
    const { items: rawItems, ...reportData } = report;
    const items = dedupeInspectionItems(rawItems || []);

    // Calculate stats
    const stats = {
      total: items?.length || 0,
      passed: items?.filter(i => i.status === InspectionStatus.Normal).length || 0,
      failed: items?.filter(i => i.status === InspectionStatus.Abnormal).length || 0,
      fixed: items?.filter(i => i.status === InspectionStatus.Fixed).length || 0,
      others: items?.filter(i => i.status !== InspectionStatus.Normal && i.status !== InspectionStatus.Abnormal && i.status !== InspectionStatus.Fixed).length || 0
    };

    // Prepare new report object (without items for Firestore main doc)
    const firestoreReport: any = { ...reportData, userId, stats };
    if (organizationId) {
      firestoreReport.organizationId = organizationId;
    }

    if (this.isGuest || !db) {
      const data = localStorage.getItem(LOCAL_STORAGE_KEY);
      const reports: InspectionReport[] = data ? JSON.parse(data) : [];
      const id = 'local_' + Date.now().toString();
      // For LocalStorage, we keep items embedded as there are no subcollections
      const reportWithId = { ...reportData, userId, stats, items, id, organizationId: organizationId || undefined };
      reports.unshift(reportWithId);
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(reports));
      return id;
    } else {
      try {
        const year = new Date(reportData.date).getFullYear();
        const collectionName = `reports_${year}`;

        // 1. Create Main Report Doc
        const reportRef = doc(collection(db, collectionName));

        console.log('[StorageService] Saving report to:', collectionName, 'with', items?.length || 0, 'items');

        // Save main report document
        await this._trackOperation(setDoc(reportRef, firestoreReport));
        console.log('[StorageService] Report document saved:', reportRef.id);

        // 2. Add Items to Subcollection (Batch Write)
        if (items && items.length > 0) {
          const BATCH_SIZE = 450; // Firestore limit is 500, keep safety margin
          const chunks = [];
          for (let i = 0; i < items.length; i += BATCH_SIZE) {
            chunks.push(items.slice(i, i + BATCH_SIZE));
          }

          for (const chunk of chunks) {
            const batch = writeBatch(db);
            chunk.forEach(item => {
              // 必須與 updateReport 一致使用 equipmentId 作為子集合文件 ID，避免後續第二筆點檢 updateReport 時重複產生第一筆紀錄
              const itemDocId = String(item.equipmentId || item.id || '').trim();
              const itemRef = itemDocId
                ? doc(collection(db, collectionName, reportRef.id, 'items'), itemDocId)
                : doc(collection(db, collectionName, reportRef.id, 'items'));
              batch.set(itemRef, item, { merge: true });
            });
            await this._trackOperation(batch.commit());
          }
          console.log('[StorageService] Report items saved:', items.length, 'items');
        }

        console.log('[StorageService] Report saved successfully:', reportRef.id);
        _reportItemsCache.set(`${collectionName}/${reportRef.id}`, {
          fingerprint: getReportFingerprint(firestoreReport),
          items: items ? [...items] : []
        });
        return reportRef.id;
      } catch (e) {
        console.error("Firebase save error", e);
        throw e;
      }
    }
  },

  async migrateLegacyReports(userId: string): Promise<string> {
    if (this.isGuest || !db) return "Skipped (Guest Mode)";
    try {
      // Fetch specific user's legacy reports
      const q = query(collection(db, 'reports'), where('userId', '==', userId));
      const snapshot = await getDocs(q);

      if (snapshot.empty) return "No legacy reports found";

      let movedCount = 0;

      for (const reportDoc of snapshot.docs) {
        const reportData = reportDoc.data() as InspectionReport;
        const year = new Date(reportData.date).getFullYear();
        const targetCollection = `reports_${year}`;

        // 1. Fetch Items
        const itemsSnap = await getDocs(collection(db, 'reports', reportDoc.id, 'items'));
        const items = itemsSnap.docs.map(d => d.data());

        // 2. Write to New Collection
        const newReportRef = doc(collection(db, targetCollection), reportDoc.id); // Keep ID
        await setDoc(newReportRef, reportData);

        // Write items
        if (items.length > 0) {
          const batch = writeBatch(db);
          items.forEach(item => {
            // Re-generate ID? Or use same? Items usually don't have IDs in data, just doc IDs.
            // We can just add them.
            const newItemRef = doc(collection(db, targetCollection, reportDoc.id, 'items'));
            batch.set(newItemRef, item);
          });
          await batch.commit();
        }

        // 3. Delete Old (Optional: can comment out for safety first)
        // Ideally we delete AFTER confirming write.
        await deleteDoc(reportDoc.ref); // This deletes the document. Subcollections?
        // Firestore does not auto-delete subcollections. We must delete them manually.
        const deleteBatch = writeBatch(db);
        itemsSnap.docs.forEach(d => deleteBatch.delete(d.ref));
        await deleteBatch.commit();

        movedCount++;
      }

      return `Migrated ${movedCount} reports.`;
    } catch (e) {
      console.error("Migration failed", e);
      throw e;
    }
  },

  async getReportItems(reportId: string, userId: string): Promise<InspectionItem[]> {
    if (this.isGuest || !db) {
      const reports = await this.getReports(userId);
      const report = reports.find(r => r.id === reportId);
      return report?.items || [];
    } else {
      try {
        // 1. Try to fetch from subcollection
        const q = collection(db, 'reports', reportId, 'items');
        const snapshot = await getDocs(q);

        if (!snapshot.empty) {
          return snapshot.docs.map(d => d.data() as InspectionItem);
        }

        // 2. Fallback: Check if main doc has items (Legacy Data)
        const reportRef = doc(db, 'reports', reportId);
        const reportSnap = await getDoc(reportRef);
        if (reportSnap.exists()) {
          const data = reportSnap.data() as InspectionReport;
          return data.items || [];
        }

        return [];
      } catch (e) {
        console.error("Fetch report items error", e);
        return [];
      }
    }
  },

  async deleteReport(reportId: string, date: number | string, userId: string, organizationId?: string | null): Promise<void> {
    _todayReportsCache.clear();
    if (this.isGuest || !db) {
      const dataStr = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!dataStr) return;
      let reports: InspectionReport[] = JSON.parse(dataStr);
      reports = reports.filter(r => r.id !== reportId);
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(reports));
    } else {
      try {
        const year = new Date(date).getFullYear();
        const collectionName = `reports_${year}`;
        const reportRef = doc(db!, collectionName, reportId);

        // 1. Delete items subcollection manually
        const itemsSnap = await getDocs(collection(db!, collectionName, reportId, 'items'));
        if (!itemsSnap.empty) {
          const batch = writeBatch(db!);
          itemsSnap.docs.forEach(d => batch.delete(d.ref));
          await this._trackOperation(batch.commit());
        }

        // 2. Delete main document
        _reportItemsCache.delete(`${collectionName}/${reportId}`);
        await this._trackOperation(deleteDoc(reportRef));
      } catch (e) {
        console.error("Firebase delete report error", e);
        throw e;
      }
    }
  },

  async deleteInspectionItem(reportId: string, date: number | string, userId: string, equipmentId: string): Promise<void> {
    _todayReportsCache.clear();
    const cleanId = reportId.trim();
    if (!cleanId) throw new Error("Report ID is required");

    if (this.isGuest || !db) {
      // Local Storage Logic
      const dataStr = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!dataStr) return;
      let reports: InspectionReport[] = JSON.parse(dataStr);

      const reportIndex = reports.findIndex(r => r.id === cleanId);
      if (reportIndex === -1) return;

      const report = reports[reportIndex];
      if (!report.items) return;

      // Filter out the item
      report.items = report.items.filter(i => (i.equipmentId !== equipmentId && i.id !== equipmentId));

      // If no items left, delete the entire report
      if (report.items.length === 0) {
        reports = reports.filter(r => r.id !== cleanId);
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(reports));
        return;
      }

      // Recalculate stats
      const stats = {
        total: report.items.length,
        passed: report.items.filter(i => i.status === InspectionStatus.Normal).length,
        failed: report.items.filter(i => i.status === InspectionStatus.Abnormal).length,
        fixed: report.items.filter(i => i.status === InspectionStatus.Fixed).length,
        others: report.items.filter(i => i.status !== InspectionStatus.Normal && i.status !== InspectionStatus.Abnormal && i.status !== InspectionStatus.Fixed).length
      };
      report.stats = stats;

      reports[reportIndex] = report;
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(reports));
      return;
    } else {
      try {
        const year = new Date(date).getFullYear();
        const collectionName = `reports_${year}`;

        // 1. Find the item(s) in subcollection
        // Since saveReport uses auto-generated IDs, we must query by contents
        const itemsRef = collection(db, collectionName, cleanId, 'items');
        // Try querying by equipmentId or id
        // We grab all and filter because typical report items count is small (<500) and it's safer/easier than composite indexes
        const itemsSnap = await getDocs(itemsRef);

        const batch = writeBatch(db);
        let deletedCount = 0;

        itemsSnap.docs.forEach(doc => {
          const data = doc.data() as any;
          if (data.equipmentId === equipmentId || data.id === equipmentId) {
            batch.delete(doc.ref);
            deletedCount++;
          }
        });

        if (deletedCount > 0) {
          await batch.commit();
        }

        // 2. Check remaining items
        const remainingSnap = await getDocs(itemsRef);
        const items = remainingSnap.docs.map(d => d.data() as InspectionItem);

        // If no items left, delete the entire report
        if (items.length === 0) {
          _reportItemsCache.delete(`${collectionName}/${cleanId}`);
          const reportRef = doc(db, collectionName, cleanId);
          await deleteDoc(reportRef);
          console.log(`[StorageService] Deleted empty report ${cleanId}`);
          return;
        }

        // 3. Update Stats if items remain
        const stats = {
          total: items.length,
          passed: items.filter(i => i.status === InspectionStatus.Normal).length,
          failed: items.filter(i => i.status === InspectionStatus.Abnormal).length,
          fixed: items.filter(i => i.status === InspectionStatus.Fixed).length,
          others: items.filter(i => i.status !== InspectionStatus.Normal && i.status !== InspectionStatus.Abnormal && i.status !== InspectionStatus.Fixed).length
        };

        // Update parent
        _reportItemsCache.delete(`${collectionName}/${cleanId}`);
        const reportRef = doc(db, collectionName, cleanId);
        await updateDoc(reportRef, { stats });

        console.log(`[StorageService] Deleted item ${equipmentId} from report ${cleanId}`);
      } catch (e) {
        console.error("deleteInspectionItem error", e);
        throw e;
      }
    }
  },

  async updateReport(report: InspectionReport): Promise<void> {
    _todayReportsCache.clear();
    const { id, items: rawItems, ...reportData } = report;
    const items = dedupeInspectionItems(rawItems || []);

    // Calculate stats
    const stats = {
      total: items?.length || 0,
      passed: items?.filter(i => i.status === InspectionStatus.Normal).length || 0,
      failed: items?.filter(i => i.status === InspectionStatus.Abnormal).length || 0,
      fixed: items?.filter(i => i.status === InspectionStatus.Fixed).length || 0,
      others: items?.filter(i => i.status !== InspectionStatus.Normal && i.status !== InspectionStatus.Abnormal && i.status !== InspectionStatus.Fixed).length || 0
    };

    if (this.isGuest || !db) {
      const dataStr = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!dataStr) return;
      let reports: InspectionReport[] = JSON.parse(dataStr);
      // For LocalStorage, keep items embedded
      const updatedReport = { ...reportData, id, items, stats };
      reports = reports.map(r => r.id === id ? updatedReport : r);
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(reports));
    } else {
      try {
        // Determine the correct collection based on report date
        const year = new Date(report.date).getFullYear();
        const collectionName = `reports_${year}`;

        const reportRef = doc(db!, collectionName, id);

        // Check if document exists first
        const docSnap = await getDoc(reportRef);
        if (!docSnap.exists()) {
          console.error(`[updateReport] Document ${id} not found in ${collectionName}, attempting to create it`);
          // If document doesn't exist, create it instead of updating
          await this._trackOperation(setDoc(reportRef, { ...reportData, stats }));
        } else {
          // Do NOT store items in the main doc, only stats
          await this._trackOperation(updateDoc(reportRef, { ...reportData, stats }));
        }

        // Update items in subcollection
        if (items && items.length > 0) {
          const batch = writeBatch(db!);
          items.forEach(item => {
            // Use equipmentId as secondary ID or just let Firebase generate IDs
            // If we use equipmentId as ID, we only get one entry per equipment per report, which is correct.
            const itemRef = doc(collection(db!, collectionName, id, 'items'), item.equipmentId);
            batch.set(itemRef, item, { merge: true });
          });
          await this._trackOperation(batch.commit());
        }
        _reportItemsCache.delete(`${collectionName}/${id}`);
      } catch (e) {
        console.error("Firebase update error", e);
        throw e;
      }
    }
  },

  // --- Equipment Definition Methods ---

  async saveEquipmentDefinition(def: EquipmentDefinition, userId: string, organizationId?: string | null): Promise<string> {
    const { id, ...dataToSave } = def;
    const newDef: any = { ...dataToSave, userId };
    if (organizationId) {
      newDef.organizationId = organizationId;
    }

    if (this.isGuest || !db) {
      const data = localStorage.getItem(EQUIP_STORAGE_KEY);
      const defs: EquipmentDefinition[] = data ? JSON.parse(data) : [];
      const localId = 'local_' + Date.now().toString();
      const defWithId = { ...newDef, id: localId, organizationId: organizationId || undefined } as EquipmentDefinition;
      defs.push(defWithId);
      localStorage.setItem(EQUIP_STORAGE_KEY, JSON.stringify(defs));
      return localId;
    } else {
      try {
        // 先在本地產生 ID，離線時也能立即取得
        const docRef = doc(collection(db!, DB_COLLECTION));
        await this._trackOperation(setDoc(docRef, newDef));
        return docRef.id;
      } catch (e) {
        console.error("Equipment save error", e);
        throw e;
      }
    }
  },

  async updateEquipmentDefinition(def: Partial<EquipmentDefinition> & { id: string }): Promise<void> {
    const { id, ...dataToUpdate } = def;
    console.log('[StorageService] updateEquipmentDefinition called:', id, dataToUpdate);

    if (this.isGuest || !db) {
      const dataStr = localStorage.getItem(EQUIP_STORAGE_KEY);
      if (!dataStr) return;
      let defs: EquipmentDefinition[] = JSON.parse(dataStr);
      defs = defs.map(d => d.id === id ? { ...d, ...def } : d);
      localStorage.setItem(EQUIP_STORAGE_KEY, JSON.stringify(defs));
    } else {
      try {
        if (!db) throw new Error("Database not connected");
        const equipRef = doc(db!, DB_COLLECTION, id);
        console.log('[StorageService] Updating document:', DB_COLLECTION, id);
        await this._trackOperation(setDoc(equipRef, dataToUpdate, { merge: true }));
        console.log('[StorageService] Update completed successfully');
      } catch (e) {
        console.error("Equipment update error", e);
        throw e;
      }
    }
  },

  async deleteEquipmentDefinition(id: string): Promise<void> {
    const cleanId = id.trim();
    if (!cleanId) throw new Error("ID is required");
    console.log('[StorageService] deleteEquipmentDefinition called:', cleanId);

    if (this.isGuest || !db) {
      // Local Storage Logic
      const data = localStorage.getItem(EQUIP_STORAGE_KEY);
      if (!data) return;
      const defs: EquipmentDefinition[] = JSON.parse(data);
      const newDefs = defs.filter(d => d.id !== cleanId);
      localStorage.setItem(EQUIP_STORAGE_KEY, JSON.stringify(newDefs));
      return;
    }

    // Firestore Logic:
    try {
      console.log(`[StorageService] Delete operation for ${cleanId} from ${DB_COLLECTION}...`);

      if (!db) throw new Error("Firestore not initialized");

      const docRef = doc(db!, DB_COLLECTION, cleanId);

      // 1. Get the definition first to check for photoUrl
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        console.log('[StorageService] Document found, deleting...');
        const data = snap.data() as EquipmentDefinition;
        if (data.photoUrl) {
          try {
            // Photo delete takes time but might not block critical UI? 
            // Let's include it in tracking.
            await this.deleteEquipmentPhoto(data.photoUrl);
          } catch (err) {
            console.warn("[StorageService] Failed to cleanup photo during delete:", err);
          }
        }
      } else {
        console.warn('[StorageService] Document not found:', cleanId);
      }

      // 2. Delete the document
      await this._trackOperation(deleteDoc(docRef));
      console.log('[StorageService] Delete completed successfully');

      console.log(`[StorageService] Successfully deleted ${cleanId}.`);
    } catch (e) {
      console.error("Equipment delete error (Firebase)", e);
      throw e;
    }
  },

  async batchUpdateEquipment(updates: { id: string, data: Partial<EquipmentDefinition> }[]): Promise<void> {
    if (this.isGuest || !db) {
      const dataStr = localStorage.getItem(EQUIP_STORAGE_KEY);
      if (!dataStr) return;
      let defs: EquipmentDefinition[] = JSON.parse(dataStr);
      updates.forEach(update => {
        defs = defs.map(d => d.id === update.id ? { ...d, ...update.data } : d);
      });
      localStorage.setItem(EQUIP_STORAGE_KEY, JSON.stringify(defs));
      return;
    }

    try {
      const batch = writeBatch(db);
      updates.forEach(update => {
        const equipRef = doc(db!, DB_COLLECTION, update.id);
        batch.update(equipRef, { ...update.data, updatedAt: Date.now() });
      });
      await this._trackOperation(batch.commit());
    } catch (e) {
      console.error("Batch update error", e);
      throw e;
    }
  },

  async batchDeleteEquipment(ids: string[]): Promise<void> {
    if (this.isGuest || !db) {
      const dataStr = localStorage.getItem(EQUIP_STORAGE_KEY);
      if (!dataStr) return;
      let defs: EquipmentDefinition[] = JSON.parse(dataStr);
      const idSet = new Set(ids);
      defs = defs.filter(d => !idSet.has(d.id));
      localStorage.setItem(EQUIP_STORAGE_KEY, JSON.stringify(defs));
      return;
    }

    try {
      const batch = writeBatch(db!);
      for (const id of ids) {
        const equipRef = doc(db!, DB_COLLECTION, id);

        // Cleanup photo if exists
        const snap = await getDoc(equipRef);
        if (snap.exists()) {
          const data = snap.data() as EquipmentDefinition;
          if (data.photoUrl) {
            try {
              await this.deleteEquipmentPhoto(data.photoUrl);
            } catch (err) {
              console.warn("[StorageService] Failed to cleanup photo during batch delete:", err);
            }
          }
        }

        batch.delete(equipRef);
      }
      await this._trackOperation(batch.commit());
    } catch (e) {
      console.error("Batch delete error", e);
      throw e;
    }
  },

  async getEquipmentDefinitions(userId: string, organizationId?: string | null): Promise<EquipmentDefinition[]> {
    let targetUserId = userId;
    let useCloud = !this.isGuest && !!db;
    let fetchedPublicData = false;

    // Check for Public Guest Access
    // If organizationId is present, we skip this guest check logic as we want explicitly org data
    console.log(`[StorageService] getEquipmentDefinitions: orgId=${organizationId}, isGuest=${this.isGuest}`);

    if (this.isGuest && db) {
      const settings = await this.getSystemSettings();
      const targetGuestOrgId = organizationId || localStorage.getItem('guest_shared_orgId') || settings?.guestOrganizationId;
      if ((settings?.allowGuestView !== false || settings?.allowGuestRecheck || settings?.allowGuestQuickSearch !== false) && targetGuestOrgId) {
        console.log("[StorageService] Guest Access (EquipDefs): Switching to Public Organization ID", targetGuestOrgId);
        // Force organization query
        organizationId = targetGuestOrgId;
        useCloud = true;
        fetchedPublicData = true;
      } else {
        console.log("[StorageService] Guest Access (EquipDefs): Conditions NOT met.");
      }
    }

    // If organizationId is provided, we force cloud usage (or specific handling)
    if (organizationId && db) {
      useCloud = true;
    }

    if (!useCloud) {
      const dataStr = localStorage.getItem(EQUIP_STORAGE_KEY);
      if (!dataStr) return [];
      const defs: EquipmentDefinition[] = JSON.parse(dataStr);
      return defs.map(normalizeDemoEquipmentPhoto).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    } else {
      try {
        let q;
        if (organizationId && organizationId !== '') {
          q = query(collection(db, DB_COLLECTION), where('organizationId', '==', organizationId));
        } else {
          q = query(collection(db, DB_COLLECTION), where('userId', '==', targetUserId));
        }

        const snapshot = await getDocs(q);

        let results = snapshot.docs.map(snapshotDoc => {
          const data = snapshotDoc.data();
          // 剔除資料內部的 id，強制使用 document key
          const { id: _, ...cleanData } = data as any;
          return normalizeDemoEquipmentPhoto({
            ...cleanData,
            id: snapshotDoc.id
          } as EquipmentDefinition);
        });

        // Client-side filtering
        // Allow Guest Public Access
        const currentAuthId = auth?.currentUser?.uid;
        // Check if we are viewing data that is NOT our own (either via passed userId or switched targetUserId)
        const isGuestPublicAccess = !organizationId && this.isGuest && (targetUserId !== currentAuthId || userId !== currentAuthId);

        // Final robustness check: If we explicitly fetched public data, trust it.
        const shouldBypassFilter = isGuestPublicAccess || fetchedPublicData;

        console.log(`[StorageService] Filtering Check: bypass=${shouldBypassFilter} (public=${fetchedPublicData}, guestPublic=${isGuestPublicAccess})`);

        if (results.some(r => r.id === 'dWWNBUBNm1YW0pgxkX8E')) {
          console.log("[StorageService] FOUND target dWWNBUBNm1YW0pgxkX8E. Photo:", results.find(r => r.id === 'dWWNBUBNm1YW0pgxkX8E')?.photoUrl);
          console.log("[StorageService] Target item data:", results.find(r => r.id === 'dWWNBUBNm1YW0pgxkX8E'));
        } else {
          console.log("[StorageService] Target dWWNBUBNm1YW0pgxkX8E NOT FOUND in result set of size", results.length);
        }

        if (!shouldBypassFilter) {
          if (!organizationId || organizationId === '') {
            results = results.filter(e => !e.organizationId);
          } else {
            results = results.filter(e => e.organizationId === organizationId);
          }
        }
        const sortedResults = results.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

        // Sync to local storage for Guest Access (if viewing as Admin AND NOT in organization mode)
        if (!this.isGuest && !organizationId) {
          localStorage.setItem(EQUIP_STORAGE_KEY, JSON.stringify(sortedResults));
        }

        return sortedResults;
      } catch (e) {
        console.error("Firebase fetch equipment error", e);
        // Fallback to local only if NOT searching for specific organization (because local doesn't have org data usually)
        if (!organizationId) {
          const dataStr = localStorage.getItem(EQUIP_STORAGE_KEY);
          return dataStr ? JSON.parse(dataStr) : [];
        }
        return [];
      }
    }
  },

  async getEquipmentById(equipmentId: string, userId: string, organizationId?: string | null): Promise<EquipmentDefinition | null> {
    if (this.isGuest || !db) {
      const dataStr = localStorage.getItem(EQUIP_STORAGE_KEY);
      if (!dataStr) return null;
      const defs: EquipmentDefinition[] = JSON.parse(dataStr);
      const found = defs.find(d => d.id === equipmentId) || null;
      return found ? normalizeDemoEquipmentPhoto(found) : null;
    } else {
      try {
        const docRef = doc(db, DB_COLLECTION, equipmentId);
        const snapshot = await getDoc(docRef);
        if (snapshot.exists()) {
          const data = snapshot.data();
          const { id: _, ...cleanData } = data as any;
          return normalizeDemoEquipmentPhoto({
            ...cleanData,
            id: snapshot.id
          } as EquipmentDefinition);
        }
        return null;
      } catch (e) {
        console.error("Firebase fetch equipment by ID error", e);
        return null;
      }
    }
  },

  // Alias for updateEquipmentDefinition
  async updateEquipment(def: Partial<EquipmentDefinition> & { id: string }): Promise<void> {
    return this.updateEquipmentDefinition(def);
  },

  // --- Hierarchy Methods ---

  async getEquipmentHierarchy(userId: string, organizationId?: string | null): Promise<EquipmentHierarchy | null> {
    const HIERARCHY_KEY = `hierarchy_${userId}`;
    let resolvedOrgId = organizationId || (this.isGuest ? localStorage.getItem('guest_shared_orgId') : null);
    if (this.isGuest && !resolvedOrgId && db) {
      try {
        const settings = await this.getSystemSettings();
        if (settings?.guestOrganizationId) {
          resolvedOrgId = settings.guestOrganizationId;
        }
      } catch { }
    }
    if ((this.isGuest && !resolvedOrgId) || !db) {
      const data = localStorage.getItem(HIERARCHY_KEY);
      return data ? JSON.parse(data) : null;
    } else {
      try {
        const isPersonal = !resolvedOrgId || resolvedOrgId === '';
        const targetId = isPersonal ? userId : resolvedOrgId;
        const docRef = doc(db, 'hierarchies', targetId);
        const snapshot = await getDoc(docRef);
        if (snapshot.exists()) {
          return snapshot.data() as EquipmentHierarchy;
        }
        return null;
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          console.warn("Firestore permission denied, falling back to local storage");
          if (!resolvedOrgId) {
            const data = localStorage.getItem(HIERARCHY_KEY);
            return data ? JSON.parse(data) : null;
          }
        }
        console.error("Fetch hierarchy error", e);
        return null;
      }
    }
  },

  onHierarchyChange(userId: string, organizationId: string | null | undefined, callback: (hierarchy: EquipmentHierarchy | null) => void): () => void {
    if (!db) return () => { };
    const isPersonal = !organizationId || organizationId === '';
    const targetId = isPersonal ? userId : organizationId!;
    const docRef = doc(db, 'hierarchies', targetId);

    return onSnapshot(docRef, (snapshot) => {
      if (snapshot.exists()) {
        callback(snapshot.data() as EquipmentHierarchy);
      } else {
        callback(null);
      }
    }, (error) => {
      console.error("Hierarchy listener error", error);
      // Optional: fallback to local query if needed, but for real-time usually we just log
    });
  },

  async saveEquipmentHierarchy(hierarchy: EquipmentHierarchy, userId: string, organizationId?: string | null): Promise<void> {
    const HIERARCHY_KEY = `hierarchy_${userId}`;
    if (this.isGuest || !db) {
      localStorage.setItem(HIERARCHY_KEY, JSON.stringify(hierarchy));
    } else {
      try {
        const isPersonal = !organizationId || organizationId === '';
        const targetId = isPersonal ? userId : organizationId;
        const docRef = doc(db, 'hierarchies', targetId);
        await setDoc(docRef, hierarchy);
      } catch (e: any) {
        console.error("Save hierarchy error", e);

        if (e.code === 'permission-denied') {
          console.warn("Firestore permission denied, falling back to local storage");
          // If trying to save org data and denied, we can't really fallback to local storage safely
          // but for user data we can.
          if (!organizationId) {
            localStorage.setItem(HIERARCHY_KEY, JSON.stringify(hierarchy));
          } else {
            throw e; // Org save failed
          }
          return;
        }

        if (e instanceof Error) {
          console.error("Error details:", e.message);
        }
        throw e;
      }
    }
  },

  async getDeclarationSettings(userId: string, organizationId?: string | null): Promise<DeclarationSettings | null> {
    const SETTINGS_KEY = `declaration_${userId}`;
    let resolvedOrgId = organizationId || (this.isGuest ? localStorage.getItem('guest_shared_orgId') : null);
    if (this.isGuest && !resolvedOrgId && db) {
      try {
        const settings = await this.getSystemSettings();
        if (settings?.guestOrganizationId) {
          resolvedOrgId = settings.guestOrganizationId;
        }
      } catch { }
    }
    if ((this.isGuest && !resolvedOrgId) || !db) {
      const data = localStorage.getItem(SETTINGS_KEY);
      return data ? JSON.parse(data) : null;
    } else {
      try {
        const isPersonal = !resolvedOrgId || resolvedOrgId === '';
        const targetId = isPersonal ? userId : resolvedOrgId;

        // 1. Read from dedicated root collection 'declarations'
        const newDocRef = doc(db, 'declarations', targetId);
        const newSnapshot = await getDoc(newDocRef);
        if (newSnapshot.exists()) {
          return newSnapshot.data() as DeclarationSettings;
        }

        // 2. Fallback to old 'settings' collection for backward compatibility & auto-migration
        const legacyDocId = isPersonal ? `declaration_${userId}` : `declaration_${resolvedOrgId}`;
        const legacyDocRef = doc(db, 'settings', legacyDocId);
        const legacySnapshot = await getDoc(legacyDocRef);
        if (legacySnapshot.exists()) {
          const data = legacySnapshot.data() as DeclarationSettings;
          if (!this.isGuest) {
            await setDoc(newDocRef, data);
            try {
              await deleteDoc(legacyDocRef);
            } catch { }
          }
          return data;
        }

        return null;
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          console.warn("Firestore permission denied, falling back to local storage");
          if (!resolvedOrgId) {
            const data = localStorage.getItem(SETTINGS_KEY);
            return data ? JSON.parse(data) : null;
          }
        }
        console.error("Fetch declaration settings error", e);
        return null;
      }
    }
  },

  async saveDeclarationSettings(settings: DeclarationSettings, userId: string, organizationId?: string | null): Promise<void> {
    const SETTINGS_KEY = `declaration_${userId}`;
    if (this.isGuest || !db) {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } else {
      try {
        const isPersonal = !organizationId || organizationId === '';
        const targetId = isPersonal ? userId : organizationId;

        // Save directly to dedicated root collection 'declarations'
        const docRef = doc(db, 'declarations', targetId);
        await setDoc(docRef, settings);

        // Also clean up legacy document from 'settings' collection if present
        const legacyDocId = isPersonal ? `declaration_${userId}` : `declaration_${organizationId}`;
        const legacyDocRef = doc(db, 'settings', legacyDocId);
        try {
          await deleteDoc(legacyDocRef);
        } catch {
          // Ignore if legacy delete fails
        }
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          console.warn("Firestore permission denied on declarations, falling back to settings collection");
          try {
            const isPersonal = !organizationId || organizationId === '';
            const legacyDocId = isPersonal ? `declaration_${userId}` : `declaration_${organizationId}`;
            const legacyDocRef = doc(db, 'settings', legacyDocId);
            await setDoc(legacyDocRef, settings);
            console.log("Successfully saved to settings fallback");
            return;
          } catch (fallbackErr) {
            console.error("Fallback to settings also failed, writing to localStorage", fallbackErr);
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
            return;
          }
        }
        console.error("Save declaration settings error", e);
        throw e;
      }
    }
  },

  async getNotificationSettings(userId: string): Promise<string[] | null> {
    const KEY = `notifications_${userId}`;
    if (this.isGuest || !db) {
      const data = localStorage.getItem(KEY);
      return data ? JSON.parse(data) : [];
    } else {
      try {
        const docRef = doc(db, 'settings', `notifications_${userId}`);
        const snapshot = await getDoc(docRef);
        if (snapshot.exists()) {
          return snapshot.data().emails as string[];
        }
        return [];
      } catch (e: any) {
        console.error("Fetch notification settings error", e);
        const data = localStorage.getItem(KEY);
        return data ? JSON.parse(data) : [];
      }
    }
  },

  async saveNotificationSettings(emails: string[], userId: string): Promise<void> {
    const KEY = `notifications_${userId}`;
    if (this.isGuest || !db) {
      localStorage.setItem(KEY, JSON.stringify(emails));
    } else {
      try {
        const docRef = doc(db, 'settings', `notifications_${userId}`);
        await setDoc(docRef, { emails });
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          localStorage.setItem(KEY, JSON.stringify(emails));
          return;
        }
        console.error("Save notification settings error", e);
        throw e;
      }
    }
  },

  // --- Equipment Map Methods ---

  async getEquipmentMaps(userId: string, organizationId?: string | null): Promise<EquipmentMap[]> {
    const mapCacheKey = `${this.isGuest ? 'G' : 'U'}_${userId}_${organizationId || 'PERSONAL'}`;
    const cachedMaps = _mapsCache.get(mapCacheKey);
    if (cachedMaps && Date.now() - cachedMaps.ts < MAPS_CACHE_TTL_MS) {
      return cachedMaps.data;
    }

    // Check for Public Guest Access
    let useCloud = !this.isGuest && !!db;

    if (this.isGuest && db) {
      const settings = await this.getSystemSettings();
      const targetGuestOrgId = organizationId || localStorage.getItem('guest_shared_orgId') || settings?.guestOrganizationId;
      if ((settings?.allowGuestView !== false || settings?.allowGuestRecheck) && targetGuestOrgId) {
        console.log("[StorageService] Guest Access (Map): Switching to Public Organization ID", targetGuestOrgId);
        organizationId = targetGuestOrgId;
        useCloud = true;
      }
    }

    if (organizationId && db) {
      useCloud = true;
    }

    const KEY = `maps_${userId}`;
    if (!useCloud) {
      const data = localStorage.getItem(KEY);
      return data ? JSON.parse(data) : [];
    } else {
      try {
        let q;
        if (organizationId && organizationId !== '') {
          q = query(collection(db, 'maps'), where('organizationId', '==', organizationId));
        } else {
          q = query(collection(db, 'maps'), where('userId', '==', userId));
        }

        const snapshot = await getDocs(q);
        let results = snapshot.docs.map(d => ({ ...(d.data() as any), id: d.id } as EquipmentMap));

        // Client-side filtering to ensure strict separation
        if (!organizationId || organizationId === '') {
          results = results.filter(r => !r.organizationId);
        } else {
          results = results.filter(r => r.organizationId === organizationId);
        }
        _mapsCache.set(mapCacheKey, { ts: Date.now(), data: results });
        return results;
      } catch (e) {
        console.error("Fetch maps error", e);
        // Fallback to local only if NOT searching for specific organization
        if (!organizationId) {
          const data = localStorage.getItem(KEY);
          return data ? JSON.parse(data) : [];
        }
        return [];
      }
    }
  },

  // Aliases for Map Sync Logic
  async getMaps(userId: string, organizationId?: string | null): Promise<EquipmentMap[]> {
    return this.getEquipmentMaps(userId, organizationId);
  },

  async saveMap(mapData: EquipmentMap | Omit<EquipmentMap, 'id'>, userId: string, organizationId?: string | null): Promise<string> {
    if ('id' in mapData) {
      await this.updateEquipmentMap(mapData);
      return mapData.id;
    }
    return this.saveEquipmentMap(mapData, userId, organizationId);
  },

  async saveEquipmentMap(mapData: Omit<EquipmentMap, 'id'>, userId: string, organizationId?: string | null): Promise<string> {
    _mapsCache.clear();
    const KEY = `maps_${userId}`;
    const newMap = { ...mapData, userId, organizationId: organizationId || null, updatedAt: Date.now() };

    if (this.isGuest || !db) {
      const data = localStorage.getItem(KEY);
      const maps: EquipmentMap[] = data ? JSON.parse(data) : [];
      const id = 'local_map_' + Date.now();
      maps.push({ ...newMap, id } as EquipmentMap);
      localStorage.setItem(KEY, JSON.stringify(maps));
      return id;
    } else {
      try {
        const cleanNewMap = JSON.parse(JSON.stringify(newMap));
        const docRef = await addDoc(collection(db, 'maps'), cleanNewMap);
        return docRef.id;
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          const data = localStorage.getItem(KEY);
          const maps: EquipmentMap[] = data ? JSON.parse(data) : [];
          const id = 'local_map_' + Date.now();
          maps.push({ ...newMap, id });
          localStorage.setItem(KEY, JSON.stringify(maps));
          return id;
        }
        console.error("Save map error", e);
        throw e;
      }
    }
  },

  async updateEquipmentMap(map: EquipmentMap): Promise<void> {
    _mapsCache.clear();
    const KEY = `maps_${map.userId}`;
    if (this.isGuest || !db) {
      const data = localStorage.getItem(KEY);
      if (!data) return;
      const maps: EquipmentMap[] = JSON.parse(data);
      const updatedMaps = maps.map(m => m.id === map.id ? map : m);
      localStorage.setItem(KEY, JSON.stringify(updatedMaps));
    } else {
      try {
        if (map.id.startsWith('local_')) {
          const data = localStorage.getItem(KEY);
          if (data) {
            const maps: EquipmentMap[] = JSON.parse(data);
            const updatedMaps = maps.map(m => m.id === map.id ? map : m);
            localStorage.setItem(KEY, JSON.stringify(updatedMaps));
          }
          return;
        }

        const docRef = doc(db, 'maps', map.id);
        // 遞迴清除所有 undefined 欄位（如 Demo 圖資或新標記缺少 size 時），避免 Firestore setDoc 報錯
        const cleanMap = JSON.parse(JSON.stringify(map));
        await setDoc(docRef, cleanMap, { merge: true });
      } catch (e: any) {
        console.error("Update map error", e);
        throw e;
      }
    }
  },

  async deleteEquipmentMap(mapId: string, userId: string): Promise<void> {
    _mapsCache.clear();
    const KEY = `maps_${userId}`;
    const data = localStorage.getItem(KEY);
    if (data) {
      const maps: EquipmentMap[] = JSON.parse(data);
      const newMaps = maps.filter(m => m.id !== mapId);
      localStorage.setItem(KEY, JSON.stringify(newMaps));
    }

    if (!this.isGuest && db && !mapId.startsWith('local_')) {
      try {
        const mapRef = doc(db, 'maps', mapId);

        // Only delete the Firestore document (marker data)
        // Keep the original image in Storage so user can re-select and re-annotate
        await deleteDoc(mapRef);
        console.log(`[Firestore] Deleted map document ${mapId}, image preserved in Storage`);
      } catch (e) {
        console.error("Delete map error", e);
        throw e;
      }
    }
  },

  async uploadMapImage(file: File, userId: string, organizationId?: string | null): Promise<string> {
    if (this.isGuest || !storage) {
      throw new Error("Guest mode cannot upload to Firebase Storage");
    }

    try {
      if (file.size > 1024 * 1024) {
        throw new Error("File size exceeds 1MB limit");
      }
      const timestamp = Date.now();
      const path = organizationId ? `maps/${organizationId}/${timestamp}_${file.name}` : `maps/${userId}/${timestamp}_${file.name}`;
      const storageRef = ref(storage, path);

      const snapshot = await uploadBytes(storageRef, file);
      const downloadURL = await getDownloadURL(snapshot.ref);
      return downloadURL;
    } catch (e) {
      console.error("Upload map image error", e);
      throw e;
    }
  },

  async uploadBlob(blob: Blob, filename: string, userId: string, organizationId?: string | null): Promise<string> {
    if (this.isGuest || !storage) throw new Error("Guest mode");
    try {
      if (blob.size > 1024 * 1024) {
        throw new Error("File size exceeds 1MB limit");
      }
      const timestamp = Date.now();
      const path = organizationId ? `maps/${organizationId}/${timestamp}_${filename}` : `maps/${userId}/${timestamp}_${filename}`;
      const storageRef = ref(storage, path);
      const snapshot = await uploadBytes(storageRef, blob);
      return await getDownloadURL(snapshot.ref);
    } catch (e) {
      console.error("Upload blob error", e);
      throw e;
    }
  },

  async uploadEquipmentPhoto(file: File, userId: string, organizationId?: string | null): Promise<string> {
    if (this.isGuest || !storage) {
      throw new Error("Guest mode cannot upload to Firebase Storage");
    }

    try {
      if (file.size > 1024 * 1024) {
        throw new Error("File size exceeds 1MB limit");
      }
      const timestamp = Date.now();
      // Generate unique name to avoid collisions
      const cleanFileName = file.name.replace(/[^a-zA-Z0-9.]/g, '_');
      const path = organizationId ? `equipments/${organizationId}/${timestamp}_${cleanFileName}` : `equipments/${userId}/${timestamp}_${cleanFileName}`;
      const storageRef = ref(storage, path);

      const snapshot = await uploadBytes(storageRef, file);
      const downloadURL = await getDownloadURL(snapshot.ref);
      return downloadURL;
    } catch (e) {
      console.error("Upload equipment photo error", e);
      throw e;
    }
  },

  async uploadInspectionPhoto(file: File, userId: string, organizationId?: string | null, prefix: string = 'inspect', barcode?: string): Promise<string> {
    // Auto-compress image via Canvas so mobile camera photos (5-10MB) shrink to ~120KB
    const compressImageToBlob = (inputFile: File): Promise<{ blob: Blob; dataUrl: string }> => {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (event) => {
          const img = new window.Image();
          img.onload = () => {
            const maxDim = 1200;
            let width = img.width;
            let height = img.height;
            if (width > maxDim || height > maxDim) {
              if (width > height) {
                height = Math.round((height * maxDim) / width);
                width = maxDim;
              } else {
                width = Math.round((width * maxDim) / height);
                height = maxDim;
              }
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('Canvas context unavailable'));
              return;
            }
            ctx.drawImage(img, 0, 0, width, height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
            canvas.toBlob(
              (blob) => {
                if (blob) resolve({ blob, dataUrl });
                else reject(new Error('Canvas compression failed'));
              },
              'image/jpeg',
              0.8
            );
          };
          img.onerror = () => reject(new Error('Image load failed'));
          img.src = event.target?.result as string;
        };
        reader.onerror = () => reject(new Error('File read failed'));
        reader.readAsDataURL(inputFile);
      });
    };

    const { blob, dataUrl } = await compressImageToBlob(file);

    if (!storage) {
      return dataUrl;
    }

    try {
      const timestamp = Date.now();
      const cleanBarcode = barcode ? barcode.trim().replace(/[^a-zA-Z0-9_-]/g, '') : '';
      const fileName = cleanBarcode ? `${prefix}_${cleanBarcode}_${timestamp}.jpg` : `${prefix}_${timestamp}.jpg`;
      const targetOrgId = organizationId || (this.isGuest ? localStorage.getItem('guest_shared_orgId') : null);
      const path = targetOrgId
        ? `abnormals/${targetOrgId}/${fileName}`
        : `abnormals/${userId}/${fileName}`;
      const storageRef = ref(storage, path);
      const snapshot = await uploadBytes(storageRef, blob);
      return await getDownloadURL(snapshot.ref);
    } catch (e) {
      console.error("Upload inspection photo error, falling back to dataUrl", e);
      return dataUrl;
    }
  },

  async deleteEquipmentPhoto(url: string): Promise<void> {
    if (this.isGuest || !storage || !url || !url.includes('firebasestorage')) return;
    try {
      const photoRef = ref(storage, url);
      await deleteObject(photoRef);
      console.log("[StorageService] Deleted storage object:", url);
    } catch (e) {
      console.error("[StorageService] Error deleting photo:", e);
      // Don't throw if file already gone
    }
  },

  async syncMapsFromStorage(userId: string, organizationId?: string | null): Promise<number> {
    if (this.isGuest || !storage || !db) return 0;

    try {
      // 1. Get all existing maps to avoid duplicates
      const existingMaps = await this.getEquipmentMaps(userId, organizationId);
      const existingUrls = new Set(existingMaps.map(m => m.imageUrl));

      // 2. List all files in storage
      const path = organizationId ? `maps/${organizationId}` : `maps/${userId}`;
      const listRef = ref(storage, path);
      const res = await listAll(listRef);

      let addedCount = 0;

      // 3. Check each file
      for (const itemRef of res.items) {
        const downloadURL = await getDownloadURL(itemRef);

        // Simple check: if URL already known, skip
        if (existingUrls.has(downloadURL)) continue;

        // 4. Create missing map
        const fullName = itemRef.name;
        const nameMatch = fullName.match(/^\d+_(.+)$/);
        const displayName = nameMatch ? nameMatch[1].split('.')[0] : fullName.split('.')[0];

        // Fetch metadata for size
        let fileSize = 0;
        try {
          const metadata = await getMetadata(itemRef);
          fileSize = metadata.size;
        } catch (err) {
          console.warn("Failed to get metadata for", fullName);
        }

        const newMap: Omit<EquipmentMap, 'id'> = {
          userId,
          name: displayName,
          imageUrl: downloadURL,
          markers: [],
          updatedAt: Date.now(),
          markerSize: 'medium',
          markerColor: 'red',
          size: fileSize
        };

        await addDoc(collection(db, 'maps'), newMap);
        addedCount++;
      }

      return addedCount;
    } catch (e) {
      console.error("Sync maps error", e);
      throw e;
    }
  },

  async getStorageFiles(userId: string, organizationId?: string | null) {
    if (this.isGuest || !storage) return [];
    try {
      const path = organizationId ? `maps/${organizationId}` : `maps/${userId}`;
      const listRef = ref(storage, path);
      const res = await listAll(listRef);

      const filesPromise = res.items.map(async (itemRef) => {
        const metadata = await getMetadata(itemRef);
        const url = await getDownloadURL(itemRef);
        return {
          name: itemRef.name,
          fullPath: itemRef.fullPath,
          size: metadata.size,
          timeCreated: metadata.timeCreated,
          url: url
        };
      });

      return Promise.all(filesPromise);
    } catch (e) {
      console.error("Get storage files error", e);
      return [];
    }
  },

  async deleteStorageFile(fullPath: string) {
    if (this.isGuest || !storage) return;
    try {
      const fileRef = ref(storage, fullPath);
      await deleteObject(fileRef);
    } catch (e) {
      console.error("Delete storage file error", e);
      throw e;
    }
  },

  // --- Abnormal Record Methods ---

  async saveAbnormalRecord(record: Omit<AbnormalRecord, 'id'>, userId: string, organizationId?: string | null): Promise<string> {
    console.log('[StorageService] saveAbnormalRecord called', { userId, organizationId, equipmentId: record.equipmentId });
    const newRecord = { ...record, userId, organizationId: organizationId || null };
    const ABNORMAL_STORAGE_KEY = 'firecheck_abnormal_records';

    if (this.isGuest || !db) {
      const data = localStorage.getItem(ABNORMAL_STORAGE_KEY);
      const records: AbnormalRecord[] = data ? JSON.parse(data) : [];

      // Check for existing pending record
      const existingIndex = records.findIndex(r => {
        const sameEquipment = r.equipmentId === record.equipmentId && r.status === 'pending';
        if (organizationId) {
          return sameEquipment && r.organizationId === organizationId;
        } else {
          return sameEquipment && r.userId === userId;
        }
      });

      if (existingIndex >= 0) {
        // Update existing
        const existingId = records[existingIndex].id;
        const updatedRecord = { ...newRecord, id: existingId, updatedAt: Date.now() };
        records[existingIndex] = updatedRecord;
        localStorage.setItem(ABNORMAL_STORAGE_KEY, JSON.stringify(records));
        return existingId;
      } else {
        // Create new
        const id = 'local_abnormal_' + Date.now().toString();
        const recordWithId = { ...newRecord, id };
        records.unshift(recordWithId as AbnormalRecord);
        localStorage.setItem(ABNORMAL_STORAGE_KEY, JSON.stringify(records));
        return id;
      }
    } else {
      try {
        // Check for existing pending record in Firestore
        let q;
        if (organizationId) {
          q = query(
            collection(db, 'abnormalRecords'),
            where('organizationId', '==', organizationId),
            where('equipmentId', '==', record.equipmentId),
            where('status', '==', 'pending')
          );
        } else {
          q = query(
            collection(db, 'abnormalRecords'),
            where('userId', '==', userId),
            where('equipmentId', '==', record.equipmentId),
            where('status', '==', 'pending')
          );
        }

        const snapshot = await getDocs(q);

        if (!snapshot.empty) {
          // Update existing
          const docId = snapshot.docs[0].id;
          const docRef = doc(db, 'abnormalRecords', docId);
          await this._trackOperation(updateDoc(docRef, { ...newRecord, updatedAt: Date.now() }));
          return docId;
        } else {
          // Create new（本地先產生 ID，離線可立即返回）
          const docRef = doc(collection(db, 'abnormalRecords'));
          await this._trackOperation(setDoc(docRef, {
            ...newRecord,
            status: 'pending',
            createdAt: Date.now(),
            updatedAt: Date.now()
          }));
          return docRef.id;
        }
      } catch (e) {
        console.error("Save abnormal record error", e);
        throw e;
      }
    }
  },



  async addHealthIndicator(indicator: Omit<HealthIndicator, 'id' | 'updatedAt'>, userId: string, organizationId?: string | null): Promise<string> {
    const KEY = `health_${userId}`;
    if (this.isGuest || !db) {
      const data = localStorage.getItem(KEY);
      const indicators: HealthIndicator[] = data ? JSON.parse(data) : [];
      const newId = Date.now().toString();
      indicators.push({ ...indicator, id: newId, userId, updatedAt: Date.now() });
      localStorage.setItem(KEY, JSON.stringify(indicators));
      return newId;
    } else {
      try {
        const docRef = await addDoc(collection(db, 'health'), {
          ...indicator,
          userId,
          organizationId: organizationId || null,
          updatedAt: Date.now()
        });
        return docRef.id;
      } catch (e: any) {
        console.error("Add health indicator error", e);
        if (e.code === 'permission-denied') {
          // Fallback to local storage logic if needed, or throw
          const data = localStorage.getItem(KEY);
          const indicators: HealthIndicator[] = data ? JSON.parse(data) : [];
          const newId = Date.now().toString();
          indicators.push({ ...indicator, id: newId, userId, updatedAt: Date.now() });
          localStorage.setItem(KEY, JSON.stringify(indicators));
          return newId;
        }
        throw e;
      }
    }
  },

  async updateHealthIndicator(id: string, updates: Partial<HealthIndicator>, userId: string, organizationId?: string | null): Promise<void> {
    const KEY = `health_${userId}`;
    if (this.isGuest || !db) {
      const data = localStorage.getItem(KEY);
      let indicators: HealthIndicator[] = data ? JSON.parse(data) : [];
      const index = indicators.findIndex(i => i.id === id);
      if (index !== -1) {
        indicators[index] = { ...indicators[index], ...updates, updatedAt: Date.now() };
        localStorage.setItem(KEY, JSON.stringify(indicators));
      }
    } else {
      try {
        const docRef = doc(db, 'health', id);
        await updateDoc(docRef, { ...updates, updatedAt: Date.now(), organizationId: organizationId || null });
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          // Fallback local
          const data = localStorage.getItem(KEY);
          let indicators: HealthIndicator[] = data ? JSON.parse(data) : [];
          const index = indicators.findIndex(i => i.id === id);
          if (index !== -1) {
            indicators[index] = { ...indicators[index], ...updates, updatedAt: Date.now() };
            localStorage.setItem(KEY, JSON.stringify(indicators));
          }
          return;
        }
        console.error("Update health indicator error", e);
        throw e;
      }
    }
  },

  async deleteHealthIndicator(id: string, userId: string, organizationId?: string | null): Promise<void> {
    const KEY = `health_${userId}`;
    if (this.isGuest || !db) {
      const data = localStorage.getItem(KEY);
      let indicators: HealthIndicator[] = data ? JSON.parse(data) : [];
      indicators = indicators.filter(i => i.id !== id);
      localStorage.setItem(KEY, JSON.stringify(indicators));
    } else {
      try {
        await deleteDoc(doc(db, 'health', id));
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          // Fallback local
          const data = localStorage.getItem(KEY);
          let indicators: HealthIndicator[] = data ? JSON.parse(data) : [];
          indicators = indicators.filter(i => i.id !== id);
          localStorage.setItem(KEY, JSON.stringify(indicators));
          return;
        }
        console.error("Delete health indicator error", e);
        throw e;
      }
    }
  },



  async getHealthIndicators(userId: string, organizationId?: string | null): Promise<HealthIndicator[]> {
    const KEY = `health_${userId}`;
    let resolvedOrgId = organizationId || (this.isGuest ? localStorage.getItem('guest_shared_orgId') : null);
    if (this.isGuest && !resolvedOrgId && db) {
      try {
        const settings = await this.getSystemSettings();
        if (settings?.guestOrganizationId) {
          resolvedOrgId = settings.guestOrganizationId;
        }
      } catch { }
    }
    if ((this.isGuest && !resolvedOrgId) || !db) {
      const data = localStorage.getItem(KEY);
      return data ? JSON.parse(data) : [];
    } else {
      try {
        let q;
        if (resolvedOrgId) {
          q = query(collection(db, 'health'), where('organizationId', '==', resolvedOrgId));
        } else {
          q = query(collection(db, 'health'), where('userId', '==', userId));
        }

        const snapshot = await getDocs(q);

        if (!snapshot.empty) {
          return snapshot.docs.map(doc => ({ id: doc.id, ...(doc.data() as any) } as HealthIndicator));
        }

        // --- MIGRATION CHECK (Only for User view) ---
        // If 'health' collection is empty, check old 'settings' document
        const settingsDocRef = doc(db, 'settings', `health_${userId}`);
        const settingsSnapshot = await getDoc(settingsDocRef);
        if (settingsSnapshot.exists()) {
          const data = settingsSnapshot.data() as { indicators?: HealthIndicator[] };
          const legacyData = data.indicators;
          if (legacyData && legacyData.length > 0) {
            return legacyData;
          }
        }

        return [];
      } catch (e: any) {
        console.error("Fetch health indicators error", e);
        if (!organizationId) {
          const data = localStorage.getItem(KEY);
          return data ? JSON.parse(data) : [];
        }
        return [];
      }
    }
  },

  // Deprecated: Use add/update/delete methods instead
  // Updated to support organizationId (saves to 'health' collection if orgId present)
  async saveHealthIndicators(indicators: HealthIndicator[], userId: string, organizationId?: string | null): Promise<void> {
    const KEY = `health_${userId}`;
    if (this.isGuest || !db) {
      localStorage.setItem(KEY, JSON.stringify(indicators));
    } else {
      try {
        if (organizationId) {
          // For Organization: WE MUST USE 'health' COLLECTION
          // Strategy: Delete all existing org indicators and re-create (Save All)

          // 1. Get existing
          const q = query(collection(db, 'health'), where('organizationId', '==', organizationId));
          const snapshot = await getDocs(q);

          const batch = writeBatch(db);

          const existingIds = new Set(snapshot.docs.map(d => d.id));
          const newIds = new Set();

          indicators.forEach(ind => {
            // Use composite ID to ensure stability and uniqueness
            const docId = ind.id.includes(organizationId) ? ind.id : `${organizationId}_${ind.id}`;
            newIds.add(docId);
            const docRef = doc(db, 'health', docId);
            const data = { ...ind, organizationId, userId }; // Add userId too for reference
            batch.set(docRef, data);
          });

          // Delete ones that are no longer present
          existingIds.forEach(oldId => {
            if (!newIds.has(oldId)) {
              batch.delete(doc(db, 'health', oldId));
            }
          });

          await batch.commit();
          return;
        }

        // Default User Logic (Legacy Settings Doc)
        const docRef = doc(db, 'settings', `health_${userId}`);
        await setDoc(docRef, { indicators });
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          localStorage.setItem(KEY, JSON.stringify(indicators));
          return;
        }
        console.error("Save health indicators error", e);
        throw e;
      }
    }
  },



  // Add subscription method for real-time updates
  subscribeToAbnormalRecords(userId: string, organizationId: string | null | undefined, callback: (records: AbnormalRecord[]) => void): () => void {
    if (!db) return () => { };

    let targetUserId = userId;
    let useCloud = !this.isGuest && !!db;
    let fetchedPublicData = false;

    // Check for Public Guest Access (async needed? getSystemSettings is likely async but we are in sync method)
    // Subscription setup usually needs to be sync or handle async init.
    // For simplicity, we can assume system settings are loaded or fetch them inside.
    // But onSnapshot is immediate. Let's do a quick async check wrapper or just assume standard flow.
    // Actually, getSystemSettings is async. We might need to handle this.
    // However, for now, let's implement the standard flow and basic guest check.
    // If complex guest logic is needed, we might need a different approach or just polling for guest.
    // The user request implies they want real-time.
    // Let's try to support the guest logic if possible.

    // Using an async IIFE to handle the setup if needed, but returning a cleanup function is tricky.
    // Instead, let's just implement the core logic.
    // If it's guest mode, we might need to rely on the caller to provide the correct targetUserId/OrgId
    // OR we can fetch settings.

    // Let's implement a robust version that handles the async settings check if needed.
    // BUT, `useSystemData` calls this. `useSystemData` should probably resolve the ID first?
    // `useAbnormalRecords` just passes `user.uid`.
    // Let's look at `getAbnormalRecords` again. It fetches settings internally.

    // To support async settings fetch in a sync subscription return, we can use a placeholder cleanup
    // that gets replaced.
    let unsubscribe: () => void = () => { };

    const setupSubscription = async () => {
      try {
        // Guest Logic matching getAbnormalRecords
        if (this.isGuest && db) {
          const settings = await this.getSystemSettings();
          const targetGuestOrgId = organizationId || localStorage.getItem('guest_shared_orgId') || settings?.guestOrganizationId;
          if ((settings?.allowGuestView !== false || settings?.allowGuestRecheck || settings?.allowGuestQuickSearch !== false) && targetGuestOrgId) {
            console.log('[StorageService] Guest Access (Subscribe Abnormal): Using Public Org ID:', targetGuestOrgId);
            organizationId = targetGuestOrgId;
            fetchedPublicData = true;
          } else {
            return;
          }
        }

        let q;
        if (organizationId && organizationId !== '') {
          q = query(collection(db, 'abnormalRecords'), where('organizationId', '==', organizationId));
        } else {
          q = query(collection(db, 'abnormalRecords'), where('userId', '==', targetUserId));
        }

        unsubscribe = onSnapshot(q, (snapshot) => {
          let records = snapshot.docs.map(d => normalizeDemoAbnormalPhoto({ ...(d.data() as any), id: d.id } as AbnormalRecord));

          const isGuestPublicAccess = !organizationId && this.isGuest && targetUserId !== userId;
          const shouldBypassFilter = isGuestPublicAccess || fetchedPublicData;

          if (!shouldBypassFilter) {
            if (!organizationId || organizationId === '') {
              records = records.filter(r => !r.organizationId);
            } else {
              records = records.filter(r => r.organizationId === organizationId);
            }
          }

          const sorted = records.sort((a, b) => b.createdAt - a.createdAt);
          callback(sorted);
        }, (error) => {
          console.error("Abnormal records subscription error", error);
        });

      } catch (err) {
        console.error("Error setting up abnormal records subscription", err);
      }
    };

    setupSubscription();

    // Return a cleanup function that calls the actual unsubscribe
    return () => {
      unsubscribe();
    };
  },

  async getAbnormalRecords(userId: string, organizationId?: string | null): Promise<AbnormalRecord[]> {
    console.log('[StorageService] getAbnormalRecords called', { userId, organizationId });
    let targetUserId = userId;
    let useCloud = !this.isGuest && !!db;

    // Check for Public Guest Access
    if (this.isGuest && db) {
      const settings = await this.getSystemSettings();
      const targetGuestOrgId = organizationId || localStorage.getItem('guest_shared_orgId') || settings?.guestOrganizationId;
      if ((settings?.allowGuestView !== false || settings?.allowGuestRecheck || settings?.allowGuestQuickSearch !== false) && targetGuestOrgId) {
        console.log('[StorageService] Guest Access (AbnormalRecords): Using Public Org ID:', targetGuestOrgId);
        organizationId = targetGuestOrgId;
        useCloud = true;
      }
    }

    // Force cloud if orgId provided
    if (organizationId && db) {
      useCloud = true;
    }

    if (!useCloud) {
      const dataStr = localStorage.getItem('firecheck_abnormal_records');
      if (!dataStr) return [];
      const records: AbnormalRecord[] = JSON.parse(dataStr);
      return records.sort((a, b) => b.createdAt - a.createdAt);
    } else {
      try {
        let q;
        if (organizationId && organizationId !== '') {
          q = query(collection(db, 'abnormalRecords'), where('organizationId', '==', organizationId));
        } else {
          q = query(collection(db, 'abnormalRecords'), where('userId', '==', targetUserId));
        }

        const snapshot = await getDocs(q);
        let records = snapshot.docs.map(d => normalizeDemoAbnormalPhoto({ ...(d.data() as any), id: d.id } as AbnormalRecord));

        const isGuestPublicAccess = !organizationId && this.isGuest && targetUserId !== userId;

        if (!Boolean(isGuestPublicAccess)) {
          if (!organizationId || organizationId === '') {
            records = records.filter(r => !r.organizationId);
          } else {
            records = records.filter(r => r.organizationId === organizationId);
          }
        }

        const sorted = records.sort((a, b) => b.createdAt - a.createdAt);

        // Sync to local storage for Guest Access (if Admin AND not Org view)
        if (!this.isGuest && !organizationId) {
          localStorage.setItem('firecheck_abnormal_records', JSON.stringify(sorted));
        }

        return sorted;
      } catch (e) {
        console.error("Abnormal records fetch error", e);
        // Fallback
        if (!organizationId) {
          const dataStr = localStorage.getItem('firecheck_abnormal_records');
          return dataStr ? JSON.parse(dataStr) : [];
        }
        return [];
      }
    }
  },

  async updateAbnormalRecord(record: AbnormalRecord): Promise<void> {
    const { id, ...data } = record;
    const ABNORMAL_STORAGE_KEY = 'firecheck_abnormal_records';

    if (this.isGuest || !db) {
      const dataStr = localStorage.getItem(ABNORMAL_STORAGE_KEY);
      if (!dataStr) return;
      let records: AbnormalRecord[] = JSON.parse(dataStr);
      records = records.map(r => r.id === id ? record : r);
      localStorage.setItem(ABNORMAL_STORAGE_KEY, JSON.stringify(records));
    } else {
      try {
        const recordRef = doc(db, 'abnormalRecords', id);
        await this._trackOperation(updateDoc(recordRef, data));
      } catch (e) {
        console.error("Abnormal record update error", e);
        throw e;
      }
    }
  },

  async deleteAbnormalRecord(id: string): Promise<void> {
    const ABNORMAL_STORAGE_KEY = 'firecheck_abnormal_records';

    if (this.isGuest || !db) {
      const data = localStorage.getItem(ABNORMAL_STORAGE_KEY);
      if (!data) return;
      const records: AbnormalRecord[] = JSON.parse(data);
      const newRecords = records.filter(r => r.id !== id);
      localStorage.setItem(ABNORMAL_STORAGE_KEY, JSON.stringify(newRecords));
    } else {
      try {
        const recordRef = doc(db, 'abnormalRecords', id);
        const snap = await getDoc(recordRef);
        if (snap.exists()) {
          const data = snap.data() as AbnormalRecord;
          if (data.abnormalPhotoUrl) await this.deleteEquipmentPhoto(data.abnormalPhotoUrl);
          else if (data.photoUrl) await this.deleteEquipmentPhoto(data.photoUrl);
          if (data.fixedPhotoUrl) await this.deleteEquipmentPhoto(data.fixedPhotoUrl);
        }
        await deleteDoc(recordRef);
      } catch (e) {
        console.error("Abnormal record delete error", e);
        throw e;
      }
    }
  },

  // --- Light Settings Methods ---

  async getLightSettings(userId: string, organizationId?: string | null): Promise<any> {
    let resolvedOrgId = organizationId;
    if (!resolvedOrgId && this.isGuest && db) {
      const settings = await this.getSystemSettings();
      if (settings?.guestOrganizationId) {
        resolvedOrgId = settings.guestOrganizationId;
      }
    }
    const isPersonal = !resolvedOrgId || resolvedOrgId === '';
    const KEY = isPersonal ? `lights_${userId}` : `lights_${resolvedOrgId}`;
    const defaults = {
      red: { days: 2, color: '#ef4444' },
      yellow: { days: 5, color: '#facc15' },
      green: { days: 7, color: '#10b981' }
    };

    if ((this.isGuest && !resolvedOrgId) || !db) {
      const data = localStorage.getItem(KEY);
      return data ? JSON.parse(data) : defaults;
    } else {
      try {
        const docRef = doc(db, 'settings', KEY);
        const snapshot = await getDoc(docRef);
        if (snapshot.exists()) {
          return { ...defaults, ...snapshot.data() };
        }
        return defaults;
      } catch (e) {
        console.error("Fetch light settings error", e);
        const data = localStorage.getItem(KEY);
        return data ? JSON.parse(data) : defaults;
      }
    }
  },

  async saveLightSettings(settings: any, userId: string, organizationId?: string | null): Promise<void> {
    const isPersonal = !organizationId || organizationId === '';
    const KEY = isPersonal ? `lights_${userId}` : `lights_${organizationId}`;
    if (this.isGuest || !db) {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } else {
      try {
        const docRef = doc(db, 'settings', KEY);
        await setDoc(docRef, { ...settings, organizationId: organizationId || null });
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          localStorage.setItem(KEY, JSON.stringify(settings));
          return;
        }
        console.error("Save light settings error", e);
        throw e;
      }
    }
  },

  // Notification methods
  async getNotifications(userId: string, organizationId?: string | null): Promise<any[]> {
    const KEY = `notifications_${userId}`;
    if (this.isGuest || !db) {
      const data = localStorage.getItem(KEY);
      const notifications = data ? JSON.parse(data) : [];
      if (organizationId !== undefined) {
        return notifications.filter((n: any) => n.organizationId === organizationId);
      }
      return notifications;
    } else {
      try {
        let q;
        if (organizationId !== undefined) {
          q = query(
            collection(db, 'notifications'),
            where('userId', '==', userId),
            where('organizationId', '==', organizationId)
          );
        } else {
          q = query(collection(db, 'notifications'), where('userId', '==', userId));
        }

        const snapshot = await getDocs(q);
        return snapshot.docs
          .map(d => ({ ...(d.data() as any), id: d.id }))
          .sort((a: any, b: any) => b.timestamp - a.timestamp);
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          const data = localStorage.getItem(KEY);
          const notifications = data ? JSON.parse(data) : [];
          if (organizationId !== undefined) {
            return notifications.filter((n: any) => n.organizationId === organizationId);
          }
          return notifications;
        }
        console.error("Get notifications error", e);
        return [];
      }
    }
  },

  async addNotification(notification: any, userId: string, organizationId?: string | null): Promise<string> {
    const KEY = `notifications_${userId}`;
    const newNotification = {
      ...(notification as any),
      userId,
      organizationId: organizationId || null,
      id: notification.id || `NOTIF_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      timestamp: notification.timestamp || Date.now(),
      read: notification.read || false
    };

    if (this.isGuest || !db) {
      const data = localStorage.getItem(KEY);
      const notifications = data ? JSON.parse(data) : [];
      const existing = notifications.find(
        (n: any) => !n.read && n.type === newNotification.type && n.title === newNotification.title && n.message === newNotification.message
      );
      if (existing) return existing.id;
      notifications.unshift(newNotification);
      localStorage.setItem(KEY, JSON.stringify(notifications));
      return newNotification.id;
    } else {
      try {
        const existingList = await this.getNotifications(userId, organizationId);
        const existing = existingList.find(
          (n: any) => !n.read && n.type === newNotification.type && n.title === newNotification.title && n.message === newNotification.message
        );
        if (existing) return existing.id;
        const docRef = await addDoc(collection(db, 'notifications'), newNotification);
        return docRef.id;
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          const data = localStorage.getItem(KEY);
          const notifications = data ? JSON.parse(data) : [];
          notifications.unshift(newNotification);
          localStorage.setItem(KEY, JSON.stringify(notifications));
          return newNotification.id;
        }
        console.error("Add notification error", e);
        throw e;
      }
    }
  },

  async markAsRead(notificationId: string, userId: string): Promise<void> {
    const KEY = `notifications_${userId}`;
    if (this.isGuest || !db) {
      const data = localStorage.getItem(KEY);
      if (data) {
        const notifications = JSON.parse(data);
        const index = notifications.findIndex((n: any) => n.id === notificationId);
        if (index !== -1) {
          notifications[index].read = true;
          localStorage.setItem(KEY, JSON.stringify(notifications));
        }
      }
    } else {
      try {
        const docRef = doc(db, 'notifications', notificationId);
        await updateDoc(docRef, { read: true });
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          const data = localStorage.getItem(KEY);
          if (data) {
            const notifications = JSON.parse(data);
            const index = notifications.findIndex((n: any) => n.id === notificationId);
            if (index !== -1) {
              notifications[index].read = true;
              localStorage.setItem(KEY, JSON.stringify(notifications));
            }
          }
          return;
        }
        console.error("Mark as read error", e);
        throw e;
      }
    }
  },

  async clearReadNotifications(userId: string): Promise<void> {
    const KEY = `notifications_${userId}`;
    if (this.isGuest || !db) {
      const data = localStorage.getItem(KEY);
      const notifications = data ? JSON.parse(data) : [];
      const unreadOnly = notifications.filter((n: any) => !n.read);
      localStorage.setItem(KEY, JSON.stringify(unreadOnly));
    } else {
      try {
        const q = query(collection(db, 'notifications'), where('userId', '==', userId));
        const snapshot = await getDocs(q);
        const batch = writeBatch(db);
        let deletedCount = 0;
        snapshot.docs.forEach(d => {
          if (d.data()?.read === true) {
            batch.delete(d.ref);
            deletedCount++;
          }
        });
        if (deletedCount > 0) {
          await batch.commit();
        }
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          const data = localStorage.getItem(KEY);
          const notifications = data ? JSON.parse(data) : [];
          localStorage.setItem(KEY, JSON.stringify(notifications.filter((n: any) => !n.read)));
          return;
        }
        console.error("Clear read notifications error", e);
        throw e;
      }
    }
  },

  async clearAllNotifications(userId: string): Promise<void> {
    const KEY = `notifications_${userId}`;
    if (this.isGuest || !db) {
      localStorage.removeItem(KEY);
    } else {
      try {
        const q = query(collection(db, 'notifications'), where('userId', '==', userId));
        const snapshot = await getDocs(q);
        const batch = writeBatch(db);
        snapshot.docs.forEach(d => batch.delete(d.ref));
        await batch.commit();
      } catch (e: any) {
        if (e.code === 'permission-denied') {
          localStorage.removeItem(KEY);
          return;
        }
        console.error("Clear notifications error", e);
        throw e;
      }
    }
  },

  onNotificationsChange(userId: string, callback: (notifications: any[]) => void, organizationId?: string | null): () => void {
    if (!db) return () => { };
    let q;
    if (organizationId !== undefined) {
      q = query(
        collection(db, 'notifications'),
        where('userId', '==', userId),
        where('organizationId', '==', organizationId)
      );
    } else {
      q = query(collection(db, 'notifications'), where('userId', '==', userId));
    }

    return onSnapshot(q, (snapshot) => {
      const notifications = snapshot.docs
        .map(d => ({ ...(d.data() as any), id: d.id }))
        .sort((a: any, b: any) => b.timestamp - a.timestamp);
      callback(notifications);
    });
  },

  async getSystemSettings(): Promise<SystemSettings | null> {
    const CACHE_KEY = 'system_settings_cache';
    // Try Cloud fetch even for guests (Anonymous Auth allows it if rules permit)
    if (db) {
      try {
        const docRef = doc(db, 'settings', 'global_config');
        const snapshot = await getDoc(docRef);
        if (snapshot.exists()) {
          const data = snapshot.data() as SystemSettings;
          localStorage.setItem(CACHE_KEY, JSON.stringify(data)); // Cache it
          return data;
        }
      } catch (e) {
        // Fallback to cache on error
      }
    }

    // Fallback to LocalStorage
    const cached = localStorage.getItem(CACHE_KEY);
    return cached ? JSON.parse(cached) : { allowGuestView: false };
  },

  async saveSystemSettings(settings: SystemSettings): Promise<void> {
    const enriched = settings.allowGuestView === false
      ? { ...settings, guestDisabledAt: Date.now() }
      : settings;
    const cleanSettings = JSON.parse(JSON.stringify(enriched)) as SystemSettings;
    const CACHE_KEY = 'system_settings_cache';
    localStorage.setItem(CACHE_KEY, JSON.stringify(cleanSettings)); // Always save to cache

    if (this.isGuest || !db) return;
    try {
      const docRef = doc(db, 'settings', 'global_config');
      await setDoc(docRef, cleanSettings, { merge: true });
    } catch (e) {
      console.error("Save system settings error", e);
      throw e;
    }
  },

  onSystemSettingsChange(callback: (settings: SystemSettings | null) => void): () => void {
    if (!db) return () => { };

    const docRef = doc(db, 'settings', 'global_config');
    return onSnapshot(docRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.data() as SystemSettings;
        const CACHE_KEY = 'system_settings_cache';
        localStorage.setItem(CACHE_KEY, JSON.stringify(data)); // Update cache
        callback(data);
      } else {
        callback(null);
      }
    }, (error) => {
      console.error("System settings listener error", error);
      // Fallback to cache on error
      const CACHE_KEY = 'system_settings_cache';
      const cached = localStorage.getItem(CACHE_KEY);
      callback(cached ? JSON.parse(cached) : { allowGuestView: false });
    });
  },
  // ==================== 組織管理 ====================

  async createOrganization(org: Omit<Organization, 'id'>): Promise<string> {
    if (!db) throw new Error('Database not initialized');
    try {
      const docRef = await addDoc(collection(db, 'organizations'), org);
      console.log('[StorageService] Created organization:', docRef.id);
      return docRef.id;
    } catch (e) {
      console.error('Create organization error', e);
      throw e;
    }
  },

  async getOrganization(orgId: string): Promise<Organization | null> {
    if (!db) return null;
    try {
      const docRef = doc(db, 'organizations', orgId);
      const snapshot = await getDoc(docRef);
      if (snapshot.exists()) {
        return { ...snapshot.data(), id: snapshot.id } as Organization;
      }
      return null;
    } catch (e) {
      console.error('Get organization error', e);
      return null;
    }
  },

  async updateOrganization(orgId: string, updates: Partial<Organization>): Promise<void> {
    if (!db) throw new Error('Database not initialized');
    try {
      const docRef = doc(db, 'organizations', orgId);
      await updateDoc(docRef, {
        ...updates, updatedAt: Date.now()
      });
      console.log('[StorageService] Updated organization:', orgId);
    } catch (e) {
      console.error('Update organization error', e);
      throw e;
    }
  },

  async deleteOrganization(orgId: string): Promise<void> {
    if (!db) throw new Error('Database not initialized');
    try {
      // 1. Delete all members
      const membersQuery = query(collection(db, 'organizationMembers'), where('organizationId', '==', orgId));
      const membersSnapshot = await getDocs(membersQuery);
      const batch = writeBatch(db);
      membersSnapshot.docs.forEach(doc => batch.delete(doc.ref));
      await batch.commit();

      // 2. Delete organization
      const docRef = doc(db, 'organizations', orgId);
      await deleteDoc(docRef);
      console.log('[StorageService] Deleted organization:', orgId);
    } catch (e) {
      console.error('Delete organization error', e);
      throw e;
    }
  },

  async addOrganizationMember(member: Omit<OrganizationMember, 'id'>, skipSync = false): Promise<string> {
    if (!db) throw new Error('Database not initialized');
    try {
      // Use composite ID for easier querying: userId_organizationId
      const memberId = `${member.userId}_${member.organizationId}`;
      const docRef = doc(db, 'organizationMembers', memberId);
      await setDoc(docRef, { ...member, id: memberId });
      console.log('[StorageService] Added organization member:', memberId);

      // --- NEW SYNC LOGIC ---
      // Update whitelist as well to keep them in sync
      if (!skipSync && member.userEmail) {
        try {
          // Only update if current whitelist orgId is empty
          const currentWhitelist = await this.checkWhitelist(member.userEmail);
          if (currentWhitelist && !currentWhitelist.orgId) {
            await this.updateWhitelistEntry(member.userEmail, { orgId: member.organizationId }, true);
          }
        } catch (e) {
          console.warn('[StorageService] Failed to sync update whitelist during member add', e);
        }
      }

      return memberId;
    } catch (e) {
      console.error('Add organization member error', e);
      throw e;
    }
  },

  async updateOrganizationMemberUID(docId: string, newUserId: string): Promise<void> {
    if (!db) return;
    try {
      const docRef = doc(db, 'organizationMembers', docId);
      await updateDoc(docRef, { userId: newUserId });
    } catch (e) {
      console.error('Update member UID error', e);
    }
  },

  async getOrganizationMembers(orgId: string): Promise<OrganizationMember[]> {
    if (!db) return [];
    try {
      const q = query(collection(db, 'organizationMembers'), where('organizationId', '==', orgId));
      const snapshot = await getDocs(q);
      return snapshot.docs.map(doc => doc.data() as OrganizationMember);
    } catch (e) {
      console.error('Get organization members error', e);
      return [];
    }
  },

  async getAllOrganizations(): Promise<Organization[]> {
    if (!db) return [];
    try {
      const snap = await getDocs(collection(db, 'organizations'));
      return snap.docs.map(d => ({ ...(d.data() as any), id: d.id } as Organization));
    } catch (e) {
      console.warn('[StorageService] getAllOrganizations failed:', e);
      return [];
    }
  },

  async getUserOrganizations(userId: string, email?: string | null): Promise<Organization[]> {
    if (!db) return [];
    try {
      // 1. Get all memberships for this user
      const qUID = query(collection(db, 'organizationMembers'), where('userId', '==', userId));
      const snapUID = await getDocs(qUID);
      let orgIds = snapUID.docs.map(doc => doc.data().organizationId);

      // 2. Also check by email to "claim" pending invitations
      if (email) {
        const qEmail = query(collection(db, 'organizationMembers'), where('userEmail', '==', email));
        const snapEmail = await getDocs(qEmail);

        for (const d of snapEmail.docs) {
          const data = d.data();
          if (!orgIds.includes(data.organizationId)) {
            orgIds.push(data.organizationId);
          }

          // If this was a placeholder membership (userId was the email), update it to the real UID
          if (data.userId === email || data.userId !== userId) {
            console.log(`[StorageService] Claiming invitation for ${email} -> ${userId}`);
            await this.updateOrganizationMemberUID(d.id, userId);
          }
        }
      }

      if (orgIds.length === 0) return [];

      // 2. Fetch all organizations (Firestore doesn't support 'in' with more than 10 items, but usually users won't have that many orgs)
      const orgs: Organization[] = [];
      for (const orgId of orgIds) {
        const org = await this.getOrganization(orgId);
        if (org) orgs.push(org);
      }

      return orgs.sort((a, b) => b.createdAt - a.createdAt);
    } catch (e) {
      console.error('Get user organizations error', e);
      return [];
    }
  },

  async removeOrganizationMember(memberId: string, skipSync = false): Promise<void> {
    if (!db) throw new Error('Database not initialized');
    try {
      const docRef = doc(db, 'organizationMembers', memberId);

      // --- NEW SYNC LOGIC ---
      // Get member info before deletion to sync whitelist
      const memberSnap = await getDoc(docRef);
      if (!skipSync && memberSnap.exists()) {
        const memberData = memberSnap.data() as OrganizationMember;
        if (memberData.userEmail) {
          try {
            const whitelist = await this.checkWhitelist(memberData.userEmail);
            if (whitelist && whitelist.orgId === memberData.organizationId) {
              // Only remove if it's the currently assigned org
              await this.updateWhitelistEntry(memberData.userEmail, { orgId: null }, true);
            }
          } catch (e) {
            console.warn('[StorageService] Failed to sync whitelist during member removal', e);
          }
        }
      }

      await deleteDoc(docRef);
      console.log('[StorageService] Removed organization member:', memberId);
    } catch (e) {
      console.error('Remove organization member error', e);
      throw e;
    }
  },

  async updateMemberRole(memberId: string, role: OrganizationRole): Promise<void> {
    if (!db) throw new Error('Database not initialized');
    try {
      const docRef = doc(db, 'organizationMembers', memberId);
      await updateDoc(docRef, { role });
      console.log('[StorageService] Updated member role:', memberId, role);
    } catch (e) {
      console.error('Update member role error', e);
      throw e;
    }
  },

  async getMemberRole(userId: string, orgId: string): Promise<OrganizationRole | null> {
    if (!db) return null;
    try {
      const memberId = `${userId}_${orgId}`;
      const docRef = doc(db, 'organizationMembers', memberId);
      const snapshot = await getDoc(docRef);
      if (snapshot.exists()) {
        return snapshot.data().role as OrganizationRole;
      }
      return null;
    } catch (e) {
      console.error('Get member role error', e);
      return null;
    }
  },

  async migrateUserDataToOrganization(userId: string, orgId: string): Promise<void> {
    if (!db) throw new Error('Database not initialized');

    try {
      console.log(`[StorageService] Migrating user ${userId} data to organization ${orgId}`);

      const batch = writeBatch(db);
      let updateCount = 0;

      // 1. Migrate Equipment Definitions
      const equipQuery = query(collection(db, 'equipments'), where('userId', '==', userId));
      const equipSnapshot = await getDocs(equipQuery);
      equipSnapshot.docs.forEach(doc => {
        if (!doc.data().organizationId) {
          batch.update(doc.ref, { organizationId: orgId });
          updateCount++;
        }
      });

      // 2. Migrate Reports (current year and legacy)
      const currentYear = new Date().getFullYear();
      const reportCollections = ['reports', `reports_${currentYear}`];

      for (const collName of reportCollections) {
        try {
          const reportsQuery = query(collection(db, collName), where('userId', '==', userId));
          const reportsSnapshot = await getDocs(reportsQuery);
          reportsSnapshot.docs.forEach(doc => {
            if (!doc.data().organizationId) {
              batch.update(doc.ref, { organizationId: orgId });
              updateCount++;
            }
          });
        } catch (e) {
          // Collection might not exist, skip
        }
      }

      // 3. Migrate Abnormal Records
      const abnormalQuery = query(collection(db, 'abnormalRecords'), where('userId', '==', userId));
      const abnormalSnapshot = await getDocs(abnormalQuery);
      abnormalSnapshot.docs.forEach(doc => {
        if (!doc.data().organizationId) {
          batch.update(doc.ref, { organizationId: orgId });
          updateCount++;
        }
      });

      // 4. Migrate Health Indicators
      const healthQuery = query(collection(db, 'health'), where('userId', '==', userId));
      const healthSnapshot = await getDocs(healthQuery);
      healthSnapshot.docs.forEach(doc => {
        if (!doc.data().organizationId) {
          batch.update(doc.ref, { organizationId: orgId });
          updateCount++;
        }
      });

      // Commit all updates
      if (updateCount > 0) {
        await batch.commit();
        console.log(`[StorageService] Migrated ${updateCount} documents to organization ${orgId}`);
      } else {
        console.log(`[StorageService] No documents to migrate (already migrated or no data)`);
      }
    } catch (e) {
      console.error('Migration error', e);
      throw e;
    }
  },

  // --- Whitelist & User Management ---
  async checkWhitelist(email: string): Promise<WhitelistEntry | null> {
    if (!db || !email) return null;
    try {
      const docRef = doc(db, 'whitelist', email.toLowerCase());
      const snapshot = await getDoc(docRef);
      if (snapshot.exists()) {
        return snapshot.data() as WhitelistEntry;
      }
      return null;
    } catch (e) {
      console.error('Check whitelist error', e);
      return null;
    }
  },

  async requestAccess(user: { email: string; displayName: string; photoURL?: string }): Promise<void> {
    console.log('[StorageService] Requesting access for:', user.email);
    if (!db) {
      console.error('[StorageService] DB not initialized during requestAccess');
      return;
    }
    if (!user.email) {
      console.error('[StorageService] Email is missing during requestAccess');
      return;
    }

    try {
      const email = user.email.toLowerCase();
      const docRef = doc(db, 'whitelist', email);
      const snapshot = await getDoc(docRef);

      if (!snapshot.exists()) {
        const entry: WhitelistEntry = {
          email: email,
          status: 'pending',
          orgId: null,
          role: 'user',
          name: user.displayName,
          ...(user.photoURL ? { photoURL: user.photoURL } : {}),
          requestedAt: Date.now(),
          updatedAt: Date.now()
        };
        await setDoc(docRef, entry);
        console.log('[StorageService] Access request document created for', email);

        // Notify all admins
        try {
          const whitelist = await this.getWhitelist();
          const admins = whitelist.filter(u => u.role === 'admin');
          console.log(`[StorageService] Notifying ${admins.length} admins about access request`);

          for (const admin of admins) {
            // Notifications are associated with UID
            const adminId = admin.uid || admin.email; // Fallback to email if UID not set (though unlikely for active admins)
            await this.addNotification({
              type: 'profile',
              title: '存取權限申請',
              message: `${user.displayName} (${user.email}) 正在申請系統存取權限。`,
              timestamp: Date.now(),
              read: false
            }, adminId);
          }
        } catch (notifyError) {
          console.warn('[StorageService] Failed to notify admins about access request:', notifyError);
        }
      } else {
        console.log('[StorageService] Access request already exists for', email, snapshot.data());
      }
    } catch (e) {
      console.error('[StorageService] Request access error', e);
      throw e;
    }
  },

  async getWhitelist(): Promise<WhitelistEntry[]> {
    if (!db) {
      console.warn('[StorageService] getWhitelist called but DB not initialized');
      return [];
    }
    try {
      console.log('[StorageService] Fetching full whitelist...');
      const q = query(collection(db, 'whitelist'));
      const snapshot = await getDocs(q);
      const results = snapshot.docs.map(doc => doc.data() as WhitelistEntry);
      console.log(`[StorageService] Fetched ${results.length} whitelist entries`);

      return results.sort((a, b) => (b.requestedAt || 0) - (a.requestedAt || 0));
    } catch (e) {
      console.error('[StorageService] Get whitelist error', e);
      return [];
    }
  },

  onWhitelistChange(callback: (entries: WhitelistEntry[]) => void): () => void {
    if (!db) return () => { };
    console.log('[StorageService] Subscribing to whitelist changes');
    const q = query(collection(db, 'whitelist'));
    return onSnapshot(q, (snapshot: any) => {
      const entries = snapshot.docs.map((d: any) => d.data() as WhitelistEntry);
      console.log(`[StorageService] Whitelist updated real-time: ${entries.length} entries`);
      callback(entries.sort((a, b) => (b.requestedAt || 0) - (a.requestedAt || 0)));
    }, (error: any) => {
      console.error('[StorageService] Whitelist subscription error:', error);
    });
  },

  async addApprovedWhitelistEntry(
    email: string,
    name?: string,
    role: 'admin' | 'user' = 'user',
    orgId: string | null = null,
    uid?: string,
    initialPassword?: string
  ): Promise<void> {
    if (!db) return;
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) throw new Error('請輸入有效的 Email');

    const now = Date.now();
    const docRef = doc(db, 'whitelist', normalizedEmail);
    const displayName = (name && name.trim()) || normalizedEmail.split('@')[0];

    const entry: WhitelistEntry = {
      email: normalizedEmail,
      ...(uid ? { uid } : {}),
      ...(initialPassword ? { initialPassword } : {}),
      status: 'approved',
      orgId: orgId || null,
      role,
      name: displayName,
      requestedAt: now,
      updatedAt: now,
    };
    await setDoc(docRef, entry, { merge: true });

    if (orgId) {
      try {
        await this.addOrganizationMember(
          {
            organizationId: orgId,
            userId: uid || normalizedEmail,
            userEmail: normalizedEmail,
            userName: displayName,
            role: role === 'admin' ? 'admin' : 'member',
            joinedAt: now,
          },
          true
        );
      } catch (e) {
        console.warn('[StorageService] Auto-add member failed during manual whitelist add', e);
      }
    }
  },

  async updateWhitelistEntry(email: string, updates: Partial<WhitelistEntry>, skipSync = false): Promise<void> {
    if (!db) return;
    try {
      const normalizedEmail = email.toLowerCase();
      const docRef = doc(db, 'whitelist', normalizedEmail);

      // --- NEW SYNC LOGIC ---
      // If orgId is changed, sync to organizationMembers
      if (!skipSync && updates.hasOwnProperty('orgId')) {
        const currentSnap = await getDoc(docRef);
        if (currentSnap.exists()) {
          const currentData = currentSnap.data() as WhitelistEntry;
          const oldOrgId = currentData.orgId;
          const newOrgId = updates.orgId;

          // If assigned to a new organization
          if (newOrgId && newOrgId !== oldOrgId) {
            try {
              // Add to member list automatically
              await this.addOrganizationMember({
                organizationId: newOrgId,
                userId: currentData.uid || normalizedEmail, // Use UID if available, fallback to email
                userEmail: normalizedEmail,
                userName: currentData.name || normalizedEmail,
                role: 'member',
                joinedAt: Date.now()
              }, true); // Important: skipSync to avoid loop
            } catch (e) {
              console.warn('[StorageService] Auto-add member failed during sync', e);
            }
          }
          // If unassigned (orgId set to null)
          else if (newOrgId === null && oldOrgId) {
            try {
              const memberId = `${currentData.uid || normalizedEmail}_${oldOrgId}`;
              // Simply call internal removal logic or delete directly avoid loop
              await this.removeOrganizationMember(memberId, true);
            } catch (e) {
              console.warn('[StorageService] Auto-remove member failed during sync', e);
            }
          }
        }
      }

      await updateDoc(docRef, {
        ...updates, updatedAt: Date.now()
      });
      console.log('[StorageService] Updated whitelist entry for', email);
    } catch (e) {
      console.error('Update whitelist error', e);
      throw e;
    }
  },

  async deleteWhitelistEntry(email: string): Promise<void> {
    if (!db) return;
    try {
      const normalizedEmail = email.trim().toLowerCase();
      // Robust delete: Query by email field to find the correct document(s)
      const q = query(collection(db, 'whitelist'), where('email', '==', normalizedEmail));
      const snapshot = await getDocs(q);

      if (!snapshot.empty) {
        // Delete all matching documents (usually just one)
        const deletePromises = snapshot.docs.map(doc => deleteDoc(doc.ref));
        await Promise.all(deletePromises);
        console.log('[StorageService] Deleted whitelist entry for', normalizedEmail);
      } else {
        // Fallback: Try deleting by ID if no field match (though unlikely if data is consistent)
        const docRef = doc(db, 'whitelist', normalizedEmail);
        await deleteDoc(docRef);
        console.log('[StorageService] Attempted ID-based delete for', normalizedEmail);
      }

      // 同步清理該帳號在 organizationMembers 的殘留成員紀錄
      try {
        const memberSnap = await getDocs(
          query(collection(db, 'organizationMembers'), where('userEmail', '==', normalizedEmail))
        );
        if (!memberSnap.empty) {
          await Promise.all(memberSnap.docs.map(d => deleteDoc(d.ref)));
        }
      } catch (memberErr) {
        console.warn('[StorageService] Failed to cleanup organizationMembers on whitelist delete:', memberErr);
      }
    } catch (e) {
      console.error('Delete whitelist error', e);
      throw e;
    }
  },

  // 卡片順序管理
  async getUserCardOrder(userId: string): Promise<DashboardCardId[] | null> {
    if (!db) return null;
    try {
      const docRef = doc(db, 'settings', `cardOrder_${userId}`);
      const snapshot = await getDoc(docRef);
      if (snapshot.exists()) {
        return snapshot.data().order as DashboardCardId[];
      }
      return null;
    } catch (e) {
      console.error("Get user card order error", e);
      return null;
    }
  },

  async saveUserCardOrder(userId: string, order: DashboardCardId[]): Promise<void> {
    if (!db) return;
    try {
      const docRef = doc(db, 'settings', `cardOrder_${userId}`);
      await setDoc(docRef, {
        order, updatedAt: Date.now()
      });
    } catch (e) {
      console.error("Save user card order error", e);
      throw e;
    }
  }
  ,

  // Health History
  async getHealthHistory(indicatorId: string, userId?: string, orgId?: string): Promise<HealthHistoryRecord[]> {
    if (this.isGuest || !db) {
      if (!userId) return [];
      const data = localStorage.getItem(`health_history_${userId}`);
      if (!data) return [];
      const history: HealthHistoryRecord[] = JSON.parse(data);
      return history.filter(h => h.indicatorId === indicatorId).sort((a, b) => b.updatedAt - a.updatedAt);
    }
    try {
      const q = query(
        collection(db, 'healthHistory'),
        where('indicatorId', '==', indicatorId)
      );
      const snapshot = await getDocs(q);
      return snapshot.docs
        .map(d => ({ ...(d.data() as any), id: d.id }))
        .sort((a: any, b: any) => b.updatedAt - a.updatedAt);
    } catch (e) {
      console.error('[StorageService] Get health history error', e);
      return [];
    }
  },

  async getAllHealthHistory(userId: string, orgId?: string): Promise<HealthHistoryRecord[]> {
    if (this.isGuest || !db) {
      const data = localStorage.getItem(`health_history_${userId}`);
      return data ? JSON.parse(data) : [];
    }
    try {
      let q;
      if (orgId) {
        q = query(collection(db, 'healthHistory'), where('organizationId', '==', orgId));
      } else {
        q = query(collection(db, 'healthHistory'), where('userId', '==', userId));
      }
      const snapshot = await getDocs(q);
      return snapshot.docs.map(d => ({ ...(d.data() as any), id: d.id } as HealthHistoryRecord));
    } catch (e) {
      console.error("[StorageService] Fetch all health history error", e);
      return [];
    }
  },

  async addHealthHistory(record: Omit<HealthHistoryRecord, 'id' | 'updatedAt'>, userId?: string, orgId?: string): Promise<string> {
    if (this.isGuest || !db) {
      if (!userId) throw new Error('User ID required for local storage');
      const KEY = `health_history_${userId}`;
      const data = localStorage.getItem(KEY);
      const history: HealthHistoryRecord[] = data ? JSON.parse(data) : [];
      const newId = Date.now().toString();
      history.push({ ...record, id: newId, updatedAt: Date.now() } as any);
      localStorage.setItem(KEY, JSON.stringify(history));
      return newId;
    }
    try {
      const docRef = await addDoc(collection(db, 'healthHistory'), {
        ...record,
        userId: userId || null,
        organizationId: orgId || null,
        updatedAt: Date.now()
      });
      return docRef.id;
    } catch (e) {
      console.error('[StorageService] Add health history error', e);
      throw e;
    }
  },

  async deleteHealthHistory(historyId: string, userId?: string, orgId?: string): Promise<void> {
    if (this.isGuest || !db) {
      if (!userId) return;
      const KEY = `health_history_${userId}`;
      const data = localStorage.getItem(KEY);
      if (!data) return;
      let history: HealthHistoryRecord[] = JSON.parse(data);
      history = history.filter(h => h.id !== historyId);
      localStorage.setItem(KEY, JSON.stringify(history));
      return;
    }
    try {
      await deleteDoc(doc(db, 'healthHistory', historyId));
    } catch (e) {
      console.error('[StorageService] Delete health history error', e);
      throw e;
    }
  },

  // --- 30 分鐘自動輪換＋可一鍵作廢之動態訪客通行碼 (存於 settings/ 集合，相容現有 Firestore Rules) ---
  async getOrIssueGuestPass(
    organizationId: string,
    organizationName: string,
    options?: { forceRotate?: boolean; ttlMs?: number }
  ): Promise<GuestPassRecord> {
    const ttlMs = options?.ttlMs ?? 30 * 60 * 1000;
    const safeOrgKey = (organizationId || 'PUBLIC_DEFAULT').replace(/[^a-zA-Z0-9_-]/g, '_');
    const currentDocId = `guest_pass_current_${safeOrgKey}`;

    const generateToken = (): string => {
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
      const bytes = new Uint8Array(24);
      if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
        window.crypto.getRandomValues(bytes);
      } else {
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
      }
      let out = 'gp_';
      for (let i = 0; i < bytes.length; i++) {
        out += alphabet[bytes[i] % alphabet.length];
      }
      return out;
    };

    if (!db) {
      const now = Date.now();
      return {
        token: generateToken(),
        orgId: organizationId,
        orgName: organizationName,
        issuedAt: now,
        expiresAt: now + ttlMs,
        revoked: false,
      };
    }

    const currentRef = doc(db, 'settings', currentDocId);
    let oldTokenToRevoke: string | null = null;

    try {
      const currentSnap = await getDoc(currentRef);
      if (currentSnap.exists()) {
        const existing = currentSnap.data() as GuestPassRecord;
        const stillValid =
          !options?.forceRotate &&
          !existing.revoked &&
          existing.token &&
          existing.orgId === organizationId &&
          existing.expiresAt - Date.now() > 10_000;

        if (stillValid) {
          return existing;
        }
        if (existing.token) {
          oldTokenToRevoke = existing.token;
        }
      }
    } catch (e) {
      console.warn('[StorageService] Read current guest pass error:', e);
    }

    const now = Date.now();
    const newPass: GuestPassRecord = {
      token: generateToken(),
      orgId: organizationId,
      orgName: organizationName,
      issuedAt: now,
      expiresAt: now + ttlMs,
      revoked: false,
    };

    const writes: Promise<any>[] = [
      setDoc(doc(db, 'settings', `guest_pass_token_${newPass.token}`), newPass),
      setDoc(currentRef, newPass),
    ];
    if (oldTokenToRevoke) {
      writes.push(
        setDoc(
          doc(db, 'settings', `guest_pass_token_${oldTokenToRevoke}`),
          { revoked: true, revokedAt: now },
          { merge: true }
        ).catch(() => {})
      );
    }

    await Promise.all(writes);
    return newPass;
  },

  async verifyGuestPassToken(
    rawToken: string
  ): Promise<
    | { valid: true; orgId: string; orgName: string; expiresAt: number }
    | { valid: false; reason: string }
  > {
    const token = (rawToken || '').trim();
    if (!/^gp_[A-Za-z0-9]{16,40}$/.test(token)) {
      return { valid: false, reason: '無效的訪客通行碼格式，請向管理員重新掃描最新條碼。' };
    }
    if (!db) {
      return { valid: false, reason: '系統資料庫尚未連線，無法驗證訪客通行碼。' };
    }

    try {
      const [passSnap, sysSettings] = await Promise.all([
        getDoc(doc(db, 'settings', `guest_pass_token_${token}`)),
        this.getSystemSettings().catch(() => null),
      ]);

      if (!passSnap.exists()) {
        return { valid: false, reason: '查無此訪客通行碼，請確認條碼是否為本系統簽發之最新通行碼。' };
      }

      const pass = passSnap.data() as GuestPassRecord;
      if (pass.revoked) {
        return {
          valid: false,
          reason: '此訪客通行碼已被作廢（系統已換發新碼），舊照片或舊連結無法再進入。',
        };
      }
      if (!pass.expiresAt || Date.now() > pass.expiresAt) {
        return {
          valid: false,
          reason: '此訪客通行碼已超過 30 分鐘有效時限並自動作廢，請掃描最新通行碼。',
        };
      }

      const isDemoOrg = String(pass.orgId || '').startsWith('demo-judge-sandbox');
      const guestDisabledAt = Number((sysSettings as any)?.guestDisabledAt || 0);
      if (
        sysSettings &&
        sysSettings.allowGuestView === false &&
        !isDemoOrg &&
        guestDisabledAt >= (pass.issuedAt || 0)
      ) {
        return {
          valid: false,
          reason: '管理員目前已關閉外部訪客檢視權限，此通行碼已停止放行。',
        };
      }

      return {
        valid: true,
        orgId: pass.orgId || '',
        orgName: pass.orgName || '公開檢視場域',
        expiresAt: pass.expiresAt,
      };
    } catch (e) {
      console.error('[StorageService] Verify guest pass token failed:', e);
      return { valid: false, reason: '驗證訪客通行碼時發生錯誤，請稍後再試。' };
    }
  }
};

export interface GuestPassRecord {
  token: string;
  orgId: string;
  orgName: string;
  issuedAt: number;
  expiresAt: number;
  revoked?: boolean;
  revokedAt?: number;
}

// Start of local interface definition (Fallback if types.ts update failed)
export interface WhitelistEntry {
  email: string;
  uid?: string;
  status: 'approved' | 'pending' | 'blocked';
  orgId?: string | null;
  role: 'admin' | 'user';
  name?: string;
  photoURL?: string;
  requestedAt: number;
  updatedAt: number;
  allowCreateOrg?: boolean;
  allowPersonalWorkspace?: boolean;
  initialPassword?: string;
}