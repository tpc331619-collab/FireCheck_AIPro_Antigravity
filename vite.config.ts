import path from 'path';
import { execSync } from 'child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function getGitUpdateTime(): string {
  const formatTW = (date: Date) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Taipei',
      year: '2-digit',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const get = (type: string) => parts.find(p => p.type === type)?.value || '';
    return `${get('year')}/${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
  };
  try {
    const dirty = execSync('git status --porcelain', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (dirty) return formatTW(new Date());
    const iso = execSync('git log -1 --format=%cI', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (iso) return formatTW(new Date(iso));
  } catch {
    // Fallback to current build timestamp if git is unavailable
  }
  return formatTW(new Date());
}

export default defineConfig(({ command }) => ({
  define: {
    __APP_UPDATE_TIME__: JSON.stringify(getGitUpdateTime()),
  },
  server: {
    port: 3000,
    host: '0.0.0.0',
    headers: {
      // 允許 Google 登入彈窗與主頁互通，減少 Firebase Auth 的 COOP window.closed 警告
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    },
  },
  plugins: [react()],
  // 正式版移除除錯訊息（保留 console.error / console.warn 供排錯）；開發模式不影響
  esbuild: command === 'build'
    ? { pure: ['console.log', 'console.info', 'console.debug'], drop: ['debugger'] }
    : undefined,
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    }
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore', 'firebase/storage'],
          ui: ['lucide-react', '@tanstack/react-query'],
          excel: ['xlsx'],
          scanner: ['html5-qrcode'],
          qrcode: ['qrcode']
        }
      }
    }
  }
}));
