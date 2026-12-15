import { useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { StorageService } from '../services/storageService';
import { UserProfile, EquipmentDefinition, LightSettings, SystemSettings } from '../types';

// Query Keys
export const EQUIPMENT_KEYS = {
    all: (userId: string, orgId?: string | null) => ['equipment', userId, orgId || 'PERSONAL'] as const,
    item: (id: string, userId: string, orgId?: string | null) => ['equipment', id, userId, orgId || 'PERSONAL'] as const,
};

export const SETTINGS_KEYS = {
    system: ['settings', 'system'] as const,
    light: (userId: string, orgId?: string | null) => ['settings', 'light', userId, orgId || 'PERSONAL'] as const,
};

// LocalStorage cache helpers for instant 0ms UI hydration on refresh
function readCache<T>(key: string): T | undefined {
    try {
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as T) : undefined;
    } catch {
        return undefined;
    }
}

const _pendingCacheWrites = new Map<string, unknown>();
let _cacheWriteScheduled = false;

function flushCacheWrites() {
    _cacheWriteScheduled = false;
    _pendingCacheWrites.forEach((data, key) => {
        try {
            localStorage.setItem(key, JSON.stringify(data));
        } catch {
            // Ignore quota exceeded
        }
    });
    _pendingCacheWrites.clear();
}

function writeCache(key: string, data: unknown) {
    _pendingCacheWrites.set(key, data);
    if (_cacheWriteScheduled || typeof window === 'undefined') return;
    _cacheWriteScheduled = true;
    const ric = (window as any).requestIdleCallback;
    if (typeof ric === 'function') {
        ric(flushCacheWrites, { timeout: 1500 });
    } else {
        window.setTimeout(flushCacheWrites, 180);
    }
}

// 1. Equipment Hook
export function useEquipment(user: UserProfile, orgIdOverride?: string | null, options?: { enabled?: boolean }) {
    const orgId = orgIdOverride !== undefined ? orgIdOverride : user.currentOrganizationId;
    const cacheKey = `rq_eq_${user.uid}_${orgId || 'PERSONAL'}`;
    return useQuery({
        queryKey: EQUIPMENT_KEYS.all(user.uid, orgId),
        queryFn: async () => {
            const data = await StorageService.getEquipmentDefinitions(user.uid, orgId);
            writeCache(cacheKey, data);
            return data;
        },
        initialData: () => (user.uid ? readCache<EquipmentDefinition[]>(cacheKey) : undefined),
        initialDataUpdatedAt: 0,
        staleTime: 1000 * 60 * 5, // 5 minutes fresh
        enabled: options?.enabled !== false && !!user.uid, // Only fetch if user ID exists
        refetchInterval: user.isGuest ? 10000 : false, // Poll every 10s for guests
    });
}

export const ABNORMAL_KEYS = {
    all: (userId: string, orgId?: string | null) => ['abnormal_records', userId, orgId || 'PERSONAL'] as const,
};

// 追蹤首次即時訂閱 (onSnapshot) 的單次 Promise，避免 useQuery 掛載時與 onSnapshot 同時重複打兩次 Firestore
const _initialSubPromises = new Map<string, { promise: Promise<any>; resolve: (val: any) => void }>();
const _subDeliveredOnce = new Set<string>();

function getOrCreateInitialSub<T>(key: string): { promise: Promise<T>; resolve: (val: T) => void } {
    let entry = _initialSubPromises.get(key);
    if (!entry) {
        let resolveFn!: (val: T) => void;
        const promise = new Promise<T>((res) => {
            resolveFn = res;
        });
        entry = { promise, resolve: resolveFn };
        _initialSubPromises.set(key, entry);
    }
    return entry as { promise: Promise<T>; resolve: (val: T) => void };
}

export function useAbnormalRecords(user: UserProfile) {
    const queryClient = useQueryClient();
    const queryKey = ABNORMAL_KEYS.all(user.uid, user.currentOrganizationId);
    const cacheKey = `rq_ab_${user.uid}_${user.currentOrganizationId || 'PERSONAL'}`;

    // Initial cache hydration + manual refetch support (initial cloud load comes from onSnapshot below without double-fetch)
    const queryResult = useQuery({
        queryKey: queryKey,
        queryFn: async () => {
            if (!_subDeliveredOnce.has(cacheKey)) {
                const sub = getOrCreateInitialSub<any[]>(cacheKey);
                let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
                const data = await Promise.race([
                    sub.promise,
                    new Promise<any[]>((resolve) => {
                        fallbackTimer = setTimeout(async () => {
                            const fetched = await StorageService.getAbnormalRecords(user.uid, user.currentOrganizationId);
                            resolve(fetched);
                        }, 4500);
                    }),
                ]);
                if (fallbackTimer) clearTimeout(fallbackTimer);
                return data;
            }
            const data = await StorageService.getAbnormalRecords(user.uid, user.currentOrganizationId);
            writeCache(cacheKey, data);
            return data;
        },
        initialData: () => (user.uid ? readCache<any[]>(cacheKey) : undefined),
        staleTime: Infinity, // Rely on subscription for live updates
        enabled: !!user.uid,
        refetchOnWindowFocus: false,
    });

    // Real-time subscription (single source of truth for cloud & guest updates)
    useEffect(() => {
        if (!user.uid) return;

        const unsubscribe = StorageService.subscribeToAbnormalRecords(
            user.uid,
            user.currentOrganizationId,
            (records) => {
                _subDeliveredOnce.add(cacheKey);
                const pending = _initialSubPromises.get(cacheKey);
                if (pending) {
                    pending.resolve(records);
                    _initialSubPromises.delete(cacheKey);
                }
                writeCache(cacheKey, records);
                queryClient.setQueryData(queryKey, records);
            }
        );

        return () => {
            _subDeliveredOnce.delete(cacheKey);
            _initialSubPromises.delete(cacheKey);
            unsubscribe();
        };
    }, [user.uid, user.currentOrganizationId, cacheKey, queryClient]);

    return queryResult;
}

export const HISTORY_KEYS = {
    all: (userId: string, orgId?: string | null, year?: number) => ['history', userId, orgId || 'PERSONAL', year] as const,
};

export function useHistoryReports(user: UserProfile, year: number, options?: { enabled?: boolean; withItems?: boolean }) {
    const queryClient = useQueryClient();
    const queryKey = HISTORY_KEYS.all(user.uid, user.currentOrganizationId, year);
    // v2 cache key 自動淘汰舊版含重複子集合項目的 localStorage 快取，觸發雲端重新載入與自動去重清理
    const cacheKey = `rq_hist_v2_${user.uid}_${user.currentOrganizationId || 'PERSONAL'}_${year}`;
    const withItems = options?.withItems !== false;
    const withItemsRef = useRef(withItems);
    withItemsRef.current = withItems;

    const sanitizeReportItems = (list: any[]): any[] => {
        if (!Array.isArray(list)) return list;
        return list.map((r) => {
            if (!r || !Array.isArray(r.items) || r.items.length <= 1) return r;
            const byEq = new Map<string, any>();
            for (const item of r.items) {
                if (!item) continue;
                const k = String(item.equipmentId || item.barcode || item.id || '').trim();
                if (!k) continue;
                const prev = byEq.get(k);
                if (!prev || (item.lastUpdated || 0) >= (prev.lastUpdated || 0)) {
                    byEq.set(k, item);
                }
            }
            return byEq.size === r.items.length ? r : { ...r, items: Array.from(byEq.values()) };
        });
    };

    const mergePreservingCachedItems = (incoming: any[]): any[] => {
        const cleanIncoming = sanitizeReportItems(incoming);
        if (withItemsRef.current) return cleanIncoming;
        const prev = queryClient.getQueryData<any[]>(queryKey);
        if (!Array.isArray(prev) || prev.length === 0) return cleanIncoming;
        const prevById = new Map<string, any>();
        sanitizeReportItems(prev).forEach((p) => {
            if (p?.id && Array.isArray(p.items)) prevById.set(p.id, p);
        });
        if (prevById.size === 0) return cleanIncoming;
        return cleanIncoming.map((r) => {
            if (Array.isArray(r.items)) return r;
            const old = prevById.get(r.id);
            if (
                old &&
                old.date === r.date &&
                old.overallStatus === r.overallStatus &&
                (old.stats?.total ?? -1) === (r.stats?.total ?? -2) &&
                (old.stats?.passed ?? -1) === (r.stats?.passed ?? -2) &&
                (old.stats?.failed ?? -1) === (r.stats?.failed ?? -2)
            ) {
                return { ...r, items: old.items };
            }
            return r;
        });
    };

    const queryResult = useQuery({
        queryKey: queryKey,
        queryFn: async () => {
            if (!_subDeliveredOnce.has(cacheKey)) {
                const sub = getOrCreateInitialSub<any[]>(cacheKey);
                let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
                const data = await Promise.race([
                    sub.promise,
                    new Promise<any[]>((resolve) => {
                        fallbackTimer = setTimeout(async () => {
                            const fetched = await StorageService.getReports(user.uid, year, withItemsRef.current, user.currentOrganizationId);
                            resolve(fetched);
                        }, 4500);
                    }),
                ]);
                if (fallbackTimer) clearTimeout(fallbackTimer);
                return data;
            }
            const data = await StorageService.getReports(user.uid, year, withItemsRef.current, user.currentOrganizationId);
            const merged = mergePreservingCachedItems(data);
            writeCache(cacheKey, merged);
            return merged;
        },
        initialData: () => (user.uid ? readCache<any[]>(cacheKey) : undefined),
        staleTime: Infinity, // Rely on subscription for live updates
        enabled: options?.enabled !== false && !!user.uid,
        refetchOnWindowFocus: false,
    });

    useEffect(() => {
        if (options?.enabled === false || !user.uid) return;

        const unsubscribe = StorageService.subscribeToReports(
            user.uid,
            year,
            async (reports) => {
                let nextReports = mergePreservingCachedItems(reports);
                if (withItemsRef.current && nextReports.some((r) => !Array.isArray(r.items))) {
                    nextReports = await StorageService.ensureReportsHydrated(year, nextReports);
                }
                _subDeliveredOnce.add(cacheKey);
                const pending = _initialSubPromises.get(cacheKey);
                if (pending) {
                    pending.resolve(nextReports);
                    _initialSubPromises.delete(cacheKey);
                }
                writeCache(cacheKey, nextReports);
                queryClient.setQueryData(queryKey, nextReports);
            },
            user.currentOrganizationId,
            withItemsRef.current
        );

        return () => {
            _subDeliveredOnce.delete(cacheKey);
            _initialSubPromises.delete(cacheKey);
            unsubscribe();
        };
    }, [user.uid, user.currentOrganizationId, year, options?.enabled, cacheKey, queryClient]);

    // 當使用者點開「歷史資料」或「設備電子履歷快查卡」(withItems 為 true) 時，按需補齊未載入的 items 子集合
    useEffect(() => {
        if (!withItems || options?.enabled === false || !user.uid) return;
        const current = queryClient.getQueryData<any[]>(queryKey);
        if (!Array.isArray(current) || current.length === 0) return;
        if (!current.some((r) => !Array.isArray(r.items))) return;

        let cancelled = false;
        StorageService.ensureReportsHydrated(year, current).then((hydrated) => {
            if (cancelled) return;
            const cleanHydrated = sanitizeReportItems(hydrated);
            writeCache(cacheKey, cleanHydrated);
            queryClient.setQueryData(queryKey, cleanHydrated);
        });
        return () => {
            cancelled = true;
        };
    }, [withItems, queryResult.data, user.uid, user.currentOrganizationId, year, options?.enabled, cacheKey, queryClient]);

    return queryResult;
}

// 2. System Settings Hook
export function useSystemSettings() {
    return useQuery({
        queryKey: SETTINGS_KEYS.system,
        queryFn: () => StorageService.getSystemSettings(),
        staleTime: 1000 * 60 * 60, // 1 hour (rarely changes)
    });
}

// 3. Light Settings Hook
export function useLightSettings(user: UserProfile) {
    const cacheKey = `rq_light_${user.uid}_${user.currentOrganizationId || 'PERSONAL'}`;
    return useQuery({
        queryKey: SETTINGS_KEYS.light(user.uid, user.currentOrganizationId),
        queryFn: async () => {
            const data = await StorageService.getLightSettings(user.uid, user.currentOrganizationId);
            writeCache(cacheKey, data);
            return data;
        },
        initialData: () => (user.uid ? readCache<LightSettings>(cacheKey) : undefined),
        initialDataUpdatedAt: 0,
        staleTime: 1000 * 60 * 10, // 10 mins
        enabled: !!user.uid,
    });
}

// Mutations (Optional but good for immediate integration)
export function useDeleteEquipment(user: UserProfile) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: string) => StorageService.deleteEquipmentDefinition(id),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: EQUIPMENT_KEYS.all(user.uid, user.currentOrganizationId) });
        },
    });
}

export function useBatchUpdateEquipment(user: UserProfile) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (updates: { id: string, data: Partial<EquipmentDefinition> }[]) => StorageService.batchUpdateEquipment(updates),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: EQUIPMENT_KEYS.all(user.uid, user.currentOrganizationId) });
        }
    })
}

export function useBatchDeleteEquipment(user: UserProfile) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (ids: string[]) => StorageService.batchDeleteEquipment(ids),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: EQUIPMENT_KEYS.all(user.uid, user.currentOrganizationId) });
        }
    })
}

export function useSaveEquipment(user: UserProfile) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (data: EquipmentDefinition) => {
            // If data has an ID that doesn't start with 'local_', it might be an update.
            // However, StorageService.saveEquipmentDefinition uses addDoc (creates new).
            // We need to check if we should call updateEquipmentDefinition or saveEquipmentDefinition.
            // For simplicity and to match EquipmentManager logic, we use a helper approach.
            if (data.id && !data.id.startsWith('local_') && !data.id.includes('COPY')) {
                return StorageService.updateEquipmentDefinition(data as any).then(() => data.id);
            }
            return StorageService.saveEquipmentDefinition(data, user.uid, user.currentOrganizationId);
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: EQUIPMENT_KEYS.all(user.uid, user.currentOrganizationId) });
        }
    });
}

export function useUpdateLightSettings(user: UserProfile) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (settings: LightSettings) => StorageService.saveLightSettings(settings, user.uid, user.currentOrganizationId),
        onMutate: async (newSettings) => {
            const key = SETTINGS_KEYS.light(user.uid, user.currentOrganizationId);
            await queryClient.cancelQueries({ queryKey: key });
            const previous = queryClient.getQueryData<LightSettings>(key);
            queryClient.setQueryData(key, newSettings);
            return { previous, key };
        },
        onError: (_err, _newSettings, context) => {
            if (context?.previous) {
                queryClient.setQueryData(context.key, context.previous);
            }
        },
        onSettled: (_data, _err, _vars, context) => {
            if (context?.key) {
                queryClient.invalidateQueries({ queryKey: context.key });
            }
        },
    });
}
