
import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { Routes, Route, Navigate, useNavigate, useParams, useLocation, useSearchParams } from 'react-router-dom';
import Auth from './components/Auth';
// Lazy load Dashboard & non-critical components
const Dashboard = lazy(() => import('./components/Dashboard'));
const EquipmentManager = lazy(() => import('./components/EquipmentManager'));
const MyEquipment = lazy(() => import('./components/MyEquipment'));
const ChecklistInspection = lazy(() => import('./components/ChecklistInspection'));
const HierarchyManager = lazy(() => import('./components/HierarchyManager'));
const EquipmentMapEditor = lazy(() => import('./components/EquipmentMapEditor'));
import { UserProfile, InspectionReport, EquipmentDefinition, EquipmentHierarchy, DeclarationSettings, EquipmentMap, AbnormalRecord, InspectionStatus, HealthIndicator, HealthHistoryRecord, SystemSettings } from './types';

import { StorageService } from './services/storageService';
import { auth } from './services/firebase';
import { onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { isSameLogicalOrg, mapOrgIdForDevice } from './utils/demoSeeder';

const GUEST_SESSION_DURATION = 30 * 60 * 1000; // 30 minutes

// --- Route Wrappers ---

const EquipmentManagerRoute = ({ user, isAdmin, systemSettings }: { user: UserProfile, isAdmin: boolean, systemSettings?: SystemSettings }) => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<EquipmentDefinition | null | undefined>(undefined);

  useEffect(() => {
    if (id && id !== 'new' && user.uid) {
      StorageService.getEquipmentById(id, user.uid, user.currentOrganizationId)
        .then(setData)
        .catch((err) => {
          console.error(err);
          setData(null);
        });
    } else {
      setData(null); // New mode
    }
  }, [id, user.uid, user.currentOrganizationId]);

  if (id && id !== 'new' && data === undefined) {
    return <div className="h-full flex items-center justify-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-red-600"></div></div>;
  }

  return (
    <EquipmentManager
      key={id || 'new'}
      user={user}
      isAdmin={isAdmin}
      initialData={data}
      onBack={() => navigate(-1)}
      onSaved={() => navigate('/equipment')}
      systemSettings={systemSettings}
    />
  );
};

const MyEquipmentRoute = ({ user, systemSettings }: { user: UserProfile, systemSettings?: SystemSettings }) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const query = searchParams.get('q') || '';

  // Internal state for filter since URL approach is not fully ready yet
  const [selectedSite, setSelectedSite] = useState<string | null>(null);
  const [selectedBuilding, setSelectedBuilding] = useState<string | null>(null);

  return (
    <MyEquipment
      user={user}
      selectedSite={selectedSite}
      selectedBuilding={selectedBuilding}
      onFilterChange={(site, bld) => {
        setSelectedSite(site);
        setSelectedBuilding(bld);
      }}
      onBack={() => navigate('/')}
      onEdit={(item) => navigate(`/equipment/edit/${item.id}`)}
      initialQuery={query}
      systemSettings={systemSettings}
    />
  );
}

// --- Main App Component ---

const App: React.FC = () => {
  const navigate = useNavigate();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [guestExpiry, setGuestExpiry] = useState<number | null>(null);
  const [systemSettings, setSystemSettings] = useState<SystemSettings | undefined>(() => {
    try {
      const cached = localStorage.getItem('cached_system_settings');
      return cached ? JSON.parse(cached) : undefined;
    } catch {
      return undefined;
    }
  });

  // 保持篩選狀態的變數 (Moved to MyEquipment internal state or URL params ideally, keeping here locally if needed to pass down, but URL is better.
  // For now, we will NOT pass these to MyEquipment via props if we want full Router capability,
  // BUT Dashboard calls onMyEquipment(filter). We should handle that.)
  // We can pass initialQuery via URL search params?
  const [searchParams] = useSearchParams(); // To listen to changes if needed, but MyEquipmentRoute handles it.

  const [accessStatus, setAccessStatus] = useState<'approved' | 'pending' | 'blocked' | 'checking' | 'idle' | 'unregistered'>('idle');
  const [guestPassError, setGuestPassError] = useState<string>('');
  const verifyingPassRef = useRef<boolean>(false);

  useEffect(() => {
    const initialParams = new URLSearchParams(window.location.search);
    const passToken = (initialParams.get('pass') || '').trim();
    const isLegacyStaticGuestLink =
      !passToken &&
      (initialParams.get('guest') === '1' ||
        initialParams.get('guest') === 'true' ||
        initialParams.get('mode') === 'guest');

    // Clean pass / legacy guest params from URL immediately so orgId cannot be tampered via URL
    if (passToken || isLegacyStaticGuestLink || initialParams.has('orgId')) {
      initialParams.delete('pass');
      initialParams.delete('guest');
      initialParams.delete('orgId');
      if (initialParams.get('mode') === 'guest') initialParams.delete('mode');
      const cleanSearch = initialParams.toString();
      const cleanUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);
    }

    if (auth) {
      if (passToken || isLegacyStaticGuestLink) {
        verifyingPassRef.current = true;
      }

      const verifyIncomingPass = async () => {
        if (isLegacyStaticGuestLink) {
          localStorage.removeItem('guest_shared_orgId');
          localStorage.removeItem('guest_expiry');
          if (auth.currentUser) {
            if (auth.currentUser.isAnonymous) {
              await auth.currentUser.delete().catch(() => auth.signOut());
            } else {
              await auth.signOut();
            }
          }
          verifyingPassRef.current = false;
          setUser(null);
          setAccessStatus('idle');
          setGuestPassError('舊版固定式訪客條碼已停用並作廢，請向管理員掃描最新 30 分鐘動態通行碼。');
          setInitializing(false);
          return;
        }

        if (!passToken) return;

        try {
          // 掃描訪客通行碼一律以匿名唯讀身分進行雲端憑證時效查驗
          if (auth.currentUser && !auth.currentUser.isAnonymous) {
            await auth.signOut();
          }
          if (!auth.currentUser) {
            await signInAnonymously(auth);
          }

          const check = await StorageService.verifyGuestPassToken(passToken);
          if (check.valid === false) {
            const failReason = 'reason' in check ? check.reason : '此訪客通行碼已失效，請索取最新通行碼。';
            localStorage.removeItem('guest_shared_orgId');
            localStorage.removeItem('guest_expiry');
            if (auth.currentUser) {
              if (auth.currentUser.isAnonymous) {
                await auth.currentUser.delete().catch(() => auth.signOut());
              } else {
                await auth.signOut();
              }
            }
            verifyingPassRef.current = false;
            setUser(null);
            setAccessStatus('idle');
            setGuestPassError(failReason);
            setInitializing(false);
            return;
          }

          // 驗證通過：寫入授權場域與 30 分鐘唯讀連線期限
          if (check.orgId) {
            localStorage.setItem('guest_shared_orgId', check.orgId);
          } else {
            localStorage.removeItem('guest_shared_orgId');
          }
          const freshExpiry = Date.now() + GUEST_SESSION_DURATION;
          localStorage.setItem('guest_expiry', freshExpiry.toString());

          const anonUser = auth.currentUser!;
          verifyingPassRef.current = false;
          setGuestPassError('');
          setGuestExpiry(freshExpiry);
          setAccessStatus('approved');
          StorageService.setGuestMode(true);
          setUser({
            uid: anonUser.uid,
            email: null,
            displayName: '訪客',
            photoURL: null,
            isGuest: true,
            role: 'user',
            currentOrganizationId: check.orgId || undefined,
          });
          setInitializing(false);
        } catch (err: any) {
          console.error('[App] Guest pass verification error:', err);
          verifyingPassRef.current = false;
          setUser(null);
          setAccessStatus('idle');
          setGuestPassError('訪客通行碼驗證失敗，請確認網路連線或重新掃描最新條碼。');
          setInitializing(false);
        }
      };

      if (passToken || isLegacyStaticGuestLink) {
        verifyIncomingPass();
      }

      const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
        if (verifyingPassRef.current) return;
        if (firebaseUser) {
          const isGuest = firebaseUser.isAnonymous;
          const isSuperAdmin = firebaseUser.email?.toLowerCase() === 'b28803078@gmail.com';
          const localAvatar = localStorage.getItem(`avatar_${firebaseUser.uid}`);
          const rawLastOrgId = localStorage.getItem(`lastOrgId_${firebaseUser.uid}`);
          const lastOrgId = !isGuest && rawLastOrgId ? (mapOrgIdForDevice(rawLastOrgId) || rawLastOrgId) : rawLastOrgId;
          const sharedGuestOrgId = localStorage.getItem('guest_shared_orgId');
          let cachedSysOrgId: string | undefined;
          try {
            const rawSys = localStorage.getItem('cached_system_settings');
            if (rawSys) cachedSysOrgId = JSON.parse(rawSys)?.guestOrganizationId;
          } catch {}
          const cachedRole = localStorage.getItem(`cached_role_${firebaseUser.uid}`) as 'admin' | 'user' | null;
          const cachedAccess = localStorage.getItem(`cached_access_${firebaseUser.uid}`);

          // Optimistic instant boot if user was already approved previously
          if (isGuest || isSuperAdmin || cachedAccess === 'approved') {
            if (isGuest) {
              const storedExpiry = localStorage.getItem('guest_expiry');
              const now = Date.now();
              let expiry = storedExpiry ? parseInt(storedExpiry, 10) : 0;
              if (!expiry || expiry <= now) {
                expiry = now + GUEST_SESSION_DURATION;
                localStorage.setItem('guest_expiry', expiry.toString());
              }
              setGuestExpiry(expiry);
            }
            setAccessStatus('approved');
            setUser({
              uid: firebaseUser.uid,
              email: firebaseUser.email,
              displayName: firebaseUser.displayName || (isGuest ? '訪客' : (firebaseUser.email?.split('@')[0] || 'User')),
              photoURL: localAvatar || firebaseUser.photoURL,
              isGuest,
              role: isSuperAdmin ? 'admin' : (cachedRole || 'user'),
              currentOrganizationId: isGuest ? (sharedGuestOrgId || cachedSysOrgId || lastOrgId || undefined) : (lastOrgId || undefined)
            });
            StorageService.setGuestMode(isGuest);
            setInitializing(false);
          }

          let userRole: 'admin' | 'user' = isSuperAdmin ? 'admin' : (cachedRole || 'user');
          let resolvedOrgId: string | undefined = isGuest ? (sharedGuestOrgId || lastOrgId || undefined) : (lastOrgId || undefined);

          if (!isGuest) {
            const whitelistTask = isSuperAdmin
              ? Promise.resolve({ status: 'approved' as const, role: 'admin' as const })
              : Promise.race([
                  StorageService.checkWhitelist(firebaseUser.email || ''),
                  new Promise<null>((_, reject) =>
                    setTimeout(() => reject(new Error('Network timeout checking whitelist')), 8000)
                  )
                ]);

            const orgsTask = StorageService.getUserOrganizations(firebaseUser.uid, firebaseUser.email).catch(e => {
              console.error('[App] Organization init failed', e);
              return [];
            });

            try {
              const [whitelistEntry, orgs] = await Promise.all([whitelistTask, orgsTask]);

              if (!whitelistEntry) {
                localStorage.removeItem(`cached_access_${firebaseUser.uid}`);
                setAccessStatus('unregistered');
              } else if (whitelistEntry.status !== 'approved') {
                localStorage.removeItem(`cached_access_${firebaseUser.uid}`);
                setAccessStatus(whitelistEntry.status);
              } else {
                setAccessStatus('approved');
                userRole = whitelistEntry.role === 'admin' ? 'admin' : 'user';
                localStorage.setItem(`cached_access_${firebaseUser.uid}`, 'approved');
                localStorage.setItem(`cached_role_${firebaseUser.uid}`, userRole);
              }

              if (orgs.length > 0) {
                if (lastOrgId && orgs.some(o => isSameLogicalOrg(o.id, lastOrgId))) {
                  resolvedOrgId = mapOrgIdForDevice(lastOrgId) || lastOrgId;
                } else {
                  resolvedOrgId = mapOrgIdForDevice(orgs[0].id) || orgs[0].id;
                }
                if (resolvedOrgId) {
                  localStorage.setItem(`lastOrgId_${firebaseUser.uid}`, resolvedOrgId);
                }
              }
            } catch (error: any) {
              console.error(`[App] Whitelist check FAILED for ${firebaseUser.email}:`, error);
              if (cachedAccess !== 'approved') {
                setAccessStatus('blocked');
                if (error.code === 'permission-denied') {
                  alert('權限不足：請確認 Firestore Rules 是否已部署。');
                }
              }
            }
          } else {
            setAccessStatus('approved');
            if (!resolvedOrgId) {
              try {
                const sysSettings = await StorageService.getSystemSettings();
                if (sysSettings?.guestOrganizationId) {
                  resolvedOrgId = sysSettings.guestOrganizationId;
                }
              } catch (e) {
                console.warn('[App] Could not fetch guest org id:', e);
              }
            }
          }

          const userProfile: UserProfile = {
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            displayName: firebaseUser.displayName || (isGuest ? '訪客' : (firebaseUser.email?.split('@')[0] || 'User')),
            photoURL: localAvatar || firebaseUser.photoURL,
            isGuest: isGuest,
            role: userRole,
            currentOrganizationId: resolvedOrgId
          };

          setUser(userProfile);
          StorageService.setGuestMode(isGuest);

          if (isGuest) {
            const storedExpiry = localStorage.getItem('guest_expiry');
            const now = Date.now();
            let expiry = storedExpiry ? parseInt(storedExpiry, 10) : 0;
            if (!expiry || expiry <= now) {
              expiry = now + GUEST_SESSION_DURATION;
              localStorage.setItem('guest_expiry', expiry.toString());
            }
            setGuestExpiry(expiry);
          } else {
            localStorage.removeItem('guest_expiry');
            setGuestExpiry(null);
          }

        } else {
          setUser(null);
          setAccessStatus('idle');
          StorageService.setGuestMode(false);
          setGuestExpiry(null);
        }
        setInitializing(false);
      });

      // Listen to system settings changes in real-time
      const unsubscribeSettings = StorageService.onSystemSettingsChange((settings) => {
        setSystemSettings(settings || undefined);
        if (settings) {
          try {
            localStorage.setItem('cached_system_settings', JSON.stringify(settings));
          } catch {}
        }
      });

      return () => {
        unsubscribe();
        unsubscribeSettings();
      };
    } else {
      setInitializing(false);
    }
  }, []);

  // Keep Guest's currentOrganizationId synced with shared org or systemSettings.guestOrganizationId
  useEffect(() => {
    if (user?.isGuest) {
      const targetGuestOrg = localStorage.getItem('guest_shared_orgId') || systemSettings?.guestOrganizationId;
      if (targetGuestOrg && user.currentOrganizationId !== targetGuestOrg) {
        setUser(prev => prev ? { ...prev, currentOrganizationId: targetGuestOrg } : null);
      }
    }
  }, [user?.isGuest, user?.currentOrganizationId, systemSettings?.guestOrganizationId]);

  const handleLogin = (userData: any, isGuest: boolean) => {
    const sharedGuestOrgId = localStorage.getItem('guest_shared_orgId') || systemSettings?.guestOrganizationId;
    const profile: UserProfile = {
      uid: userData.uid,
      email: userData.email,
      displayName: userData.displayName || '訪客',
      photoURL: userData.photoURL || null,
      isGuest: isGuest,
      currentOrganizationId: isGuest ? (sharedGuestOrgId || undefined) : undefined
    };
    if (isGuest) setAccessStatus('approved');
    setUser(profile);
    StorageService.setGuestMode(isGuest);
  };

  const handleLogout = async () => {
    if (auth?.currentUser) {
      if (auth.currentUser.isAnonymous) {
        try {
          await auth.currentUser.delete();
        } catch (error) {
          console.error('Error deleting anonymous account:', error);
          await auth.signOut();
        }
      } else {
        await auth.signOut();
      }
    }
    localStorage.removeItem('guest_expiry');
    localStorage.removeItem('guest_shared_orgId');
    setGuestExpiry(null);
    setUser(null);
    setAccessStatus('idle');
    navigate('/'); // Route back to home (which will show Auth)
  };

  const handleUserUpdate = () => {
    if (auth?.currentUser) {
      const localAvatar = localStorage.getItem(`avatar_${auth.currentUser.uid}`);
      const rawLastOrgId = localStorage.getItem(`lastOrgId_${auth.currentUser.uid}`);
      const lastOrgId = rawLastOrgId ? (mapOrgIdForDevice(rawLastOrgId) || rawLastOrgId) : rawLastOrgId;

      setUser(prev => ({
        uid: auth.currentUser!.uid,
        email: auth.currentUser!.email,
        displayName: auth.currentUser!.displayName || auth.currentUser!.email?.split('@')[0] || 'User',
        photoURL: localAvatar || auth.currentUser!.photoURL,
        isGuest: false,
        currentOrganizationId: lastOrgId !== null ? lastOrgId : (prev?.currentOrganizationId || '')
      }));
    }
  };

  const handleOrgSwitch = (orgId: string) => {
    if (!user) return;
    const effectiveOrgId = orgId ? (mapOrgIdForDevice(orgId) || orgId) : '';
    localStorage.setItem(`lastOrgId_${user.uid}`, effectiveOrgId);
    setUser(prev => prev ? { ...prev, currentOrganizationId: effectiveOrgId } : null);
  };

  // Standalone Check
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('mode') === 'standalone') {
    const initialMapId = urlParams.get('mapId') || undefined;
    return (
      <div className="h-screen w-full bg-slate-50">
        <Suspense fallback={<div className="h-screen flex items-center justify-center bg-slate-50"><div className="animate-spin rounded-full h-12 w-12 border-b-2 border-red-600"></div></div>}>
          <EquipmentMapEditor
            user={user}
            isOpen={true}
            onClose={() => window.close()}
            initialMapId={initialMapId}
          />
        </Suspense>
      </div>
    );
  }

  if (initializing) return <div className="h-screen flex items-center justify-center bg-slate-50"><div className="animate-spin rounded-full h-12 w-12 border-b-2 border-red-600"></div></div>;

  if (!user) {
    return <Auth onLogin={handleLogin} isChecking={accessStatus === 'checking'} initialError={guestPassError} />;
  }

  if (accessStatus === 'pending') {
    return <Auth onLogin={handleLogin} showPendingMessage={true} />;
  }

  if (accessStatus === 'unregistered') {
    const handleRequestAccess = () => {
      if (auth?.currentUser) {
        setAccessStatus('pending');
        StorageService.requestAccess({
          email: auth.currentUser.email || '',
          displayName: auth.currentUser.displayName || 'User',
          photoURL: auth.currentUser.photoURL || undefined
        }).catch(e => console.error(e));
      }
    };
    return <Auth onLogin={handleLogin} showUnregisteredMessage={true} onRequestAccess={handleRequestAccess} currentUser={auth?.currentUser} />;
  }

  if (accessStatus === 'blocked') {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="bg-white p-8 rounded-3xl shadow-xl max-w-md w-full text-center space-y-6">
          <div className="w-20 h-20 mx-auto rounded-full flex items-center justify-center bg-red-100 text-red-600">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-800 mb-2">存取被拒絕</h1>
            <p className="text-slate-500 text-sm leading-relaxed">
              您的帳號已被停用或拒絕存取。如有疑問，請聯繫系統管理員。
            </p>
          </div>
          <button
            onClick={handleLogout}
            className="w-full py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-colors"
          >
            登出
          </button>
        </div>
      </div>
    );
  }

  const LoadingFallback = () => (
    <div className="h-screen flex flex-col items-center justify-center bg-slate-50">
      <div className="animate-spin rounded-full h-16 w-16 border-b-4 border-red-600 mb-4"></div>
      <p className="text-slate-600 font-medium">載入中...</p>
    </div>
  );

  const isAdmin = user.role === 'admin' || user.email?.toLowerCase() === 'b28803078@gmail.com';

  return (
    <div className="h-screen h-[100dvh] w-full bg-slate-50 relative overflow-hidden flex flex-col font-sans">
      <Suspense fallback={<LoadingFallback />}>
        <Routes>
          <Route path="/" element={
            <Dashboard
              user={user}
              isAdmin={isAdmin}
              guestExpiry={guestExpiry}
              onCreateNew={(initialBarcode?: string, autoOpenScanner?: boolean) => {
                if (initialBarcode) {
                  navigate(`/inspection/check?inspect=${encodeURIComponent(initialBarcode)}`);
                } else if (autoOpenScanner) {
                  navigate('/inspection/check?autoScan=1');
                } else {
                  navigate('/inspection/check');
                }
              }}
              onAddEquipment={() => navigate('/equipment/new')}
              onMyEquipment={(filter) => {
                if (filter) {
                  navigate(`/equipment?q=${encodeURIComponent(filter)}`)
                } else {
                  navigate('/equipment')
                }
              }}
              onLogout={handleLogout}
              onUserUpdate={handleUserUpdate}
              onManageHierarchy={() => navigate('/hierarchy')}
              onOpenMapEditor={() => navigate('/map-editor')}
              onOrgSwitch={handleOrgSwitch}
              systemSettings={systemSettings}
              onSystemSettingsUpdate={setSystemSettings}
            />
          } />

          <Route path="/dashboard" element={<Navigate to="/" replace />} />

          <Route path="/equipment" element={<MyEquipmentRoute user={user} systemSettings={systemSettings} />} />

          <Route path="/equipment/new" element={!user.isGuest ? <EquipmentManagerRoute user={user} isAdmin={isAdmin} systemSettings={systemSettings} /> : <Navigate to="/" replace />} />
          <Route path="/equipment/edit/:id" element={!user.isGuest ? <EquipmentManagerRoute user={user} isAdmin={isAdmin} systemSettings={systemSettings} /> : <Navigate to="/" replace />} />

          <Route path="/inspection/check" element={
            <ChecklistInspection
              user={user}
              onBack={() => navigate('/')}
            />
          } />

          <Route path="/hierarchy" element={
            !user.isGuest ? (
              <HierarchyManager
                user={user}
                onBack={() => navigate('/')}
                systemSettings={systemSettings}
              />
            ) : <Navigate to="/" replace />
          } />

          <Route path="/map-editor" element={
            !user.isGuest ? (
              <EquipmentMapEditor
                user={user}
                isAdmin={isAdmin}
                isOpen={true} // Map Editor works better as "open" when routed to
                onClose={() => navigate('/')}
              />
            ) : <Navigate to="/" replace />
          } />

          {/* Catch all fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </div>
  );
};

export default App;
