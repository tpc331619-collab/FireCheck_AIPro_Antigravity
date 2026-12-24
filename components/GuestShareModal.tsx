import React, { useEffect, useState, useRef, useCallback } from 'react';
import QRCode from 'qrcode';
import { QrCode, Copy, Check, Download, Share2, ShieldCheck, Clock, Building2, X, RefreshCw } from 'lucide-react';
import { SystemSettings } from '../types';
import { StorageService, GuestPassRecord } from '../services/storageService';

interface GuestShareModalProps {
    isOpen: boolean;
    onClose: () => void;
    organizationId?: string | null;
    organizationName?: string;
    systemSettings?: SystemSettings;
    isAdmin?: boolean;
    onEnableGuestForCurrentOrg?: () => Promise<void>;
}

const GuestShareModal: React.FC<GuestShareModalProps> = ({
    isOpen,
    onClose,
    organizationId,
    organizationName,
    systemSettings,
    isAdmin,
    onEnableGuestForCurrentOrg
}) => {
    const [activePass, setActivePass] = useState<GuestPassRecord | null>(null);
    const [isIssuing, setIsIssuing] = useState(false);
    const [rotatedNotice, setRotatedNotice] = useState<string>('');
    const [remainingSec, setRemainingSec] = useState<number>(1800);
    const [qrDataUrl, setQrDataUrl] = useState<string>('');
    const [copied, setCopied] = useState(false);
    const [syncingOrg, setSyncingOrg] = useState(false);
    const autoRotatingRef = useRef(false);

    // Resolve target org ID & name: prefer current org, fallback to systemSettings.guestOrganizationId
    const targetOrgId = organizationId || systemSettings?.guestOrganizationId || '';
    const targetOrgName = organizationName || systemSettings?.guestOrganizationName || '預設公開廠區';

    const loadOrRotatePass = useCallback(
        async (forceRotate: boolean, noticeText?: string) => {
            setIsIssuing(true);
            try {
                const pass = await StorageService.getOrIssueGuestPass(targetOrgId, targetOrgName, {
                    forceRotate,
                    ttlMs: 30 * 60 * 1000,
                });
                setActivePass(pass);
                setRemainingSec(Math.max(0, Math.ceil((pass.expiresAt - Date.now()) / 1000)));
                if (noticeText) {
                    setRotatedNotice(noticeText);
                    window.setTimeout(() => setRotatedNotice(''), 3000);
                }
            } catch (err) {
                console.error('Failed to issue dynamic guest pass:', err);
            } finally {
                setIsIssuing(false);
                autoRotatingRef.current = false;
            }
        },
        [targetOrgId, targetOrgName]
    );

    // 開啟視窗時自動讀取現行有效條碼；若已超過 30 分鐘，後端自動作廢舊碼並簽發全新條碼
    useEffect(() => {
        if (!isOpen) return;
        setRotatedNotice('');
        loadOrRotatePass(false);
    }, [isOpen, loadOrRotatePass]);

    // 每秒倒數；一旦滿 30 分鐘到期（00:00），無須人工點擊，自動作廢舊碼並換發全新 QR Code
    useEffect(() => {
        if (!isOpen || !activePass) return;
        const tick = () => {
            const left = Math.max(0, Math.ceil((activePass.expiresAt - Date.now()) / 1000));
            setRemainingSec(left);
            if (left <= 0 && !autoRotatingRef.current) {
                autoRotatingRef.current = true;
                loadOrRotatePass(true, '已滿 30 分鐘，舊碼已自動作廢並換發新碼');
            }
        };
        tick();
        const timer = window.setInterval(tick, 1000);
        return () => window.clearInterval(timer);
    }, [isOpen, activePass, loadOrRotatePass]);

    // 動態通行網址：僅帶隨機簽發之 pass token，絕不暴露明文 orgId
    const shareUrl = React.useMemo(() => {
        const baseUrl = `${window.location.origin}${window.location.pathname}`;
        if (!activePass?.token) return baseUrl;
        const params = new URLSearchParams();
        params.set('pass', activePass.token);
        return `${baseUrl}?${params.toString()}`;
    }, [activePass?.token]);

    useEffect(() => {
        if (!isOpen || !activePass?.token) {
            setQrDataUrl('');
            return;
        }
        let active = true;
        QRCode.toDataURL(shareUrl, {
            width: 520,
            margin: 2,
            color: {
                dark: '#0f172a',
                light: '#ffffff'
            },
            errorCorrectionLevel: 'H'
        })
            .then(url => {
                if (active) setQrDataUrl(url);
            })
            .catch(err => console.error('Failed to generate Guest QR Code:', err));

        return () => {
            active = false;
        };
    }, [isOpen, shareUrl, activePass?.token]);

    if (!isOpen) return null;

    const formatCountdown = (sec: number) => {
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    };

    const formatExpiryClock = (ts?: number) => {
        if (!ts) return '--:--';
        const d = new Date(ts);
        return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    };

    const handleCopyLink = async () => {
        if (!activePass?.token) return;
        try {
            await navigator.clipboard.writeText(shareUrl);
            setCopied(true);
            setTimeout(() => setCopied(false), 2500);
        } catch {
            const input = document.createElement('input');
            input.value = shareUrl;
            document.body.appendChild(input);
            input.select();
            document.execCommand('copy');
            document.body.removeChild(input);
            setCopied(true);
            setTimeout(() => setCopied(false), 2500);
        }
    };

    const handleNativeShare = async () => {
        if (!activePass?.token) return;
        if (navigator.share) {
            try {
                await navigator.share({
                    title: `FSIPPRO 消防安全檢查系統 — 限時訪客通行碼 (${targetOrgName})`,
                    text: `請於 ${formatExpiryClock(activePass.expiresAt)} 前點擊連結或掃描 QR Code 進入「${targetOrgName}」（30 分鐘動態通行碼，逾時自動作廢）：`,
                    url: shareUrl
                });
            } catch (err) {
                console.log('Share cancelled or failed', err);
            }
        } else {
            handleCopyLink();
        }
    };

    const handleDownloadPassCard = () => {
        if (!qrDataUrl || !activePass) return;
        const canvas = document.createElement('canvas');
        canvas.width = 800;
        canvas.height = 1040;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // 1. Background gradient
        const bgGrad = ctx.createLinearGradient(0, 0, 800, 1040);
        bgGrad.addColorStop(0, '#0f172a');
        bgGrad.addColorStop(1, '#1e293b');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, 800, 1040);

        // Top accent bar
        const topGrad = ctx.createLinearGradient(0, 0, 800, 0);
        topGrad.addColorStop(0, '#ef4444');
        topGrad.addColorStop(0.5, '#f59e0b');
        topGrad.addColorStop(1, '#10b981');
        ctx.fillStyle = topGrad;
        ctx.fillRect(0, 0, 800, 14);

        // 2. White main card
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.roundRect(60, 70, 680, 900, 32);
        ctx.fill();

        // 3. Header texts
        ctx.fillStyle = '#dc2626';
        ctx.font = 'bold 22px "Microsoft JhengHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('FSIPPRO 消防安全檢查系統', 400, 135);

        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 38px "Microsoft JhengHei", sans-serif';
        ctx.fillText('消防稽查／限時訪客通行碼', 400, 190);

        // Organization pill
        ctx.fillStyle = '#eff6ff';
        ctx.beginPath();
        ctx.roundRect(180, 218, 440, 50, 25);
        ctx.fill();
        ctx.strokeStyle = '#bfdbfe';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = '#1d4ed8';
        ctx.font = 'bold 23px "Microsoft JhengHei", sans-serif';
        ctx.fillText(`🏢 場域：${targetOrgName}`, 400, 252);

        // 4. Draw QR Image
        const img = new Image();
        img.onload = () => {
            ctx.strokeStyle = '#e2e8f0';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.roundRect(170, 295, 460, 460, 24);
            ctx.stroke();

            ctx.drawImage(img, 190, 315, 420, 420);

            // 5. Footer instructions
            ctx.fillStyle = '#0f172a';
            ctx.font = 'bold 24px "Microsoft JhengHei", sans-serif';
            ctx.fillText('📱 請於有效時限內掃描上方動態 QR Code', 400, 812);

            ctx.fillStyle = '#dc2626';
            ctx.font = 'bold 20px "Microsoft JhengHei", sans-serif';
            ctx.fillText(`⏱️ 本碼有效期限至：${formatExpiryClock(activePass.expiresAt)}（逾時自動作廢）`, 400, 852);

            // Security badges at bottom
            ctx.fillStyle = '#f8fafc';
            ctx.beginPath();
            ctx.roundRect(110, 885, 580, 54, 14);
            ctx.fill();

            ctx.fillStyle = '#475569';
            ctx.font = 'bold 18px "Microsoft JhengHei", sans-serif';
            ctx.fillText('🛡️ 唯讀安全沙盒保護   ｜   🔄 每 30 分鐘自動換發新碼', 400, 919);

            const link = document.createElement('a');
            link.download = `FSIPPRO_限時訪客通行碼_${targetOrgName}.png`;
            link.href = canvas.toDataURL('image/png');
            link.click();
        };
        img.src = qrDataUrl;
    };

    const isOrgSyncedAsPublic =
        systemSettings?.allowGuestView &&
        (!targetOrgId || systemSettings?.guestOrganizationId === targetOrgId);

    return (
        <div
            className="fixed inset-0 z-[70] bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
            onClick={onClose}
        >
            <div
                className="bg-white text-slate-900 rounded-3xl w-full max-w-md shadow-2xl border border-slate-200/80 overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Top Tricolor Accent Bar */}
                <div className="h-1.5 w-full bg-gradient-to-r from-red-500 via-amber-400 to-emerald-500 shrink-0" />

                {/* Modal Header */}
                <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70 shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-sm shadow-blue-200">
                            <QrCode className="w-5 h-5" />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h3 className="text-base font-extrabold text-slate-800 tracking-tight">消防稽查／訪客通行碼</h3>
                                <span className="px-2 py-0.5 text-[10px] font-extrabold rounded-md bg-emerald-50 text-emerald-600 border border-emerald-200/80 whitespace-nowrap">
                                    動態防翻拍
                                </span>
                            </div>
                            <p className="text-[11px] font-semibold text-slate-400 tracking-wider uppercase mt-0.5">
                                AUTO-ROTATING GUEST PASS
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {/* Body */}
                <div className="p-5 sm:p-6 overflow-y-auto custom-scrollbar space-y-3.5">
                    {/* Current Organization & Auto-Rotation Countdown Badges */}
                    <div className="flex flex-wrap items-center justify-center gap-2">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200/80">
                            <Building2 className="w-3.5 h-3.5 text-blue-600" />
                            公開檢視場域：{targetOrgName}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-amber-50 text-amber-800 border border-amber-300/80 tabular-nums">
                            <Clock className="w-3 h-3 text-amber-600" />
                            自動換碼 {formatCountdown(remainingSec)}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                            <ShieldCheck className="w-3 h-3 text-emerald-600" />
                            唯讀保護
                        </span>
                    </div>

                    {/* Quick Sync Warning if current Org is not yet set as Guest Public Org */}
                    {isAdmin && !isOrgSyncedAsPublic && onEnableGuestForCurrentOrg && (
                        <div className="bg-amber-50/90 border border-amber-200 rounded-2xl p-3 flex items-center justify-between gap-3">
                            <div className="text-xs text-amber-800 leading-relaxed">
                                <span className="font-bold block">尚未將「{targetOrgName}」設為預設公開場域</span>
                                <span className="text-[11px] text-amber-700">建議點擊右側按鈕同步開啟，確保跨裝置訪客可讀取雲端資料。</span>
                            </div>
                            <button
                                onClick={async () => {
                                    setSyncingOrg(true);
                                    try {
                                        await onEnableGuestForCurrentOrg();
                                    } finally {
                                        setSyncingOrg(false);
                                    }
                                }}
                                disabled={syncingOrg}
                                className="px-3 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl whitespace-nowrap shadow-xs transition-all active:scale-95 shrink-0 cursor-pointer"
                            >
                                {syncingOrg ? '同步中...' : '一鍵同步開啟'}
                            </button>
                        </div>
                    )}

                    {/* QR Code Display Card */}
                    <div className="bg-gradient-to-b from-slate-50 to-white rounded-2xl p-4 border border-slate-200/90 shadow-inner flex flex-col items-center">
                        <div className="bg-white p-3 rounded-2xl shadow-md border border-slate-100 relative">
                            {qrDataUrl && !isIssuing ? (
                                <img
                                    src={qrDataUrl}
                                    alt="Guest Mode QR Code"
                                    className="w-52 h-52 sm:w-56 sm:h-56 object-contain select-none"
                                />
                            ) : (
                                <div className="w-52 h-52 sm:w-56 sm:h-56 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs font-bold">
                                    <RefreshCw className="w-5 h-5 animate-spin text-blue-600" />
                                    <span>簽發動態通行碼中...</span>
                                </div>
                            )}
                        </div>

                        <p className="text-xs font-semibold text-slate-600 mt-2.5 text-center">
                            每 <strong className="text-red-600">30 分鐘自動換發新條碼</strong>，舊碼即刻作廢（翻拍無效）
                        </p>

                        {rotatedNotice && (
                            <div className="mt-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-extrabold text-emerald-700 flex items-center gap-1 animate-in fade-in duration-150">
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                <span>{rotatedNotice}</span>
                            </div>
                        )}

                        <button
                            type="button"
                            disabled={isIssuing}
                            onClick={() => loadOrRotatePass(true, '舊條碼已立即作廢，並換發全新通行碼')}
                            className="mt-2.5 px-3.5 py-1.5 rounded-xl bg-white hover:bg-red-50 active:scale-95 border border-slate-300 hover:border-red-300 text-slate-700 hover:text-red-600 text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all disabled:opacity-50 cursor-pointer"
                            title="不等 30 分鐘到期，立即作廢目前條碼並產生新碼"
                        >
                            <RefreshCw className={`w-3.5 h-3.5 ${isIssuing ? 'animate-spin' : ''}`} />
                            <span>立即作廢舊碼並換發</span>
                        </button>
                    </div>

                    {/* Direct Link Box */}
                    <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200/80 flex items-center justify-between gap-2">
                        <div className="truncate text-[11px] font-mono text-slate-500 pl-1.5 select-all">
                            {shareUrl}
                        </div>
                        <button
                            onClick={handleCopyLink}
                            disabled={!activePass?.token}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 shrink-0 transition-all cursor-pointer ${
                                copied
                                    ? 'bg-emerald-600 text-white shadow-xs'
                                    : 'bg-white text-slate-700 border border-slate-200 hover:border-blue-300 hover:text-blue-600'
                            }`}
                        >
                            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            {copied ? '已複製' : '複製連結'}
                        </button>
                    </div>

                    {/* Action Buttons Grid */}
                    <div className="grid grid-cols-2 gap-2.5 pt-0.5">
                        <button
                            onClick={handleDownloadPassCard}
                            disabled={!qrDataUrl || isIssuing}
                            className="flex items-center justify-center gap-2 py-2.5 px-4 bg-slate-100 hover:bg-slate-200/80 text-slate-700 font-bold text-xs rounded-xl transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
                        >
                            <Download className="w-4 h-4 text-slate-600" />
                            下載通行證立牌
                        </button>
                        <button
                            onClick={handleNativeShare}
                            disabled={!activePass?.token || isIssuing}
                            className="flex items-center justify-center gap-2 py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-sm shadow-blue-200 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
                        >
                            <Share2 className="w-4 h-4" />
                            分享給稽查員
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default GuestShareModal;
