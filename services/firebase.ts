
import { initializeApp, getApps } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, createUserWithEmailAndPassword } from 'firebase/auth';
import type { Auth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager
} from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import type { FirebaseStorage } from 'firebase/storage';

// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyCx72JRN_8oSMH9ZuYC0Nmgt-Ur7ef_UZs",
  authDomain: "firecheck-ai-pro.firebaseapp.com",
  projectId: "firecheck-ai-pro",
  storageBucket: "firecheck-ai-pro.firebasestorage.app",
  messagingSenderId: "800038267754",
  appId: "1:800038267754:web:1ccbce1c73b59bfd771313",
  measurementId: "G-LP4YXQGNR7"
};

let app: FirebaseApp | undefined;
let auth: Auth | undefined;
let db: Firestore | undefined;
let storage: FirebaseStorage | undefined;
let googleProvider: GoogleAuthProvider | undefined;

try {
  // Initialize modular Firebase App
  if (getApps().length === 0) {
    app = initializeApp(firebaseConfig);
  } else {
    app = getApps()[0];
  }

  // Initialize services using modular functions to avoid "no exported member" errors
  if (app) {
    auth = getAuth(app);
    // 離線持久化：斷網寫入存入 IndexedDB，重開 App 仍保留，恢復連線自動補傳
    try {
      db = initializeFirestore(app, {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
      });
    } catch (err) {
      // HMR 重複初始化或瀏覽器不支援 IndexedDB（如部分無痕模式）時退回記憶體快取
      console.warn('[Firebase] Persistent cache unavailable, fallback to memory cache:', err);
      db = getFirestore(app);
    }
    storage = getStorage(app);
    googleProvider = new GoogleAuthProvider();
    // Force account selection on every login
    googleProvider.setCustomParameters({
      prompt: 'select_account'
    });

    // Enable persistence for faster subsequent loads
    if (auth && typeof window !== 'undefined') {
      import('firebase/auth').then(({ setPersistence, browserLocalPersistence }) => {
        setPersistence(auth!, browserLocalPersistence).catch((error) => {
          console.warn('Failed to set auth persistence:', error);
        });
      });
    }
  }
} catch (error) {
  console.warn("Firebase initialization failed. App will fallback to Guest/LocalStorage mode.", error);
}

/**
 * 使用獨立的次要 Firebase App 建立新帳號，避免覆蓋或登出目前管理員的登入狀態
 */
export async function createAuthUserWithoutSignOut(email: string, password: string): Promise<string> {
  const existing = getApps().find((a) => a.name === 'admin-user-creator');
  const secondaryApp = existing || initializeApp(firebaseConfig, 'admin-user-creator');
  const secondaryAuth = getAuth(secondaryApp);
  const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
  const uid = cred.user.uid;
  try {
    await secondaryAuth.signOut();
  } catch {
    // ignore secondary signOut error
  }
  return uid;
}

export { auth, db, storage, googleProvider };
