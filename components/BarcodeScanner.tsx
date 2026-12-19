import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { X, Camera, Zap, ZapOff, ImagePlus, Eye } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

interface BarcodeScannerProps {
    onScanSuccess: (decodedText: string) => void;
    onClose: () => void;
    onManualInput?: () => void;
    expectedBarcode?: string;
    equipmentPhotoUrl?: string;
    equipmentName?: string;
    equipmentLocation?: string;
}

const BarcodeScanner: React.FC<BarcodeScannerProps> = ({
    onScanSuccess,
    onClose,
    onManualInput,
    expectedBarcode,
    equipmentPhotoUrl,
    equipmentName,
    equipmentLocation,
}) => {
    const { t } = useLanguage();
    const scannerRef = useRef<Html5Qrcode | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const [error, setError] = useState<string>('');
    const [fileError, setFileError] = useState<string>('');
    const [isDecodingFile, setIsDecodingFile] = useState(false);
    const [isScanning, setIsScanning] = useState(false);
    const [hasTorch, setHasTorch] = useState(false);
    const [isTorchOn, setIsTorchOn] = useState(false);
    const [zoomRange, setZoomRange] = useState<{ min: number; max: number } | null>(null);
    const [zoomLevel, setZoomLevel] = useState<number>(1);
    const [isPhotoPreviewOpen, setIsPhotoPreviewOpen] = useState(false);
    const isPhotoPreviewOpenRef = useRef(false);
    isPhotoPreviewOpenRef.current = isPhotoPreviewOpen;
    const hasBottomPhoto = Boolean(expectedBarcode && equipmentPhotoUrl);

    useEffect(() => {
        let isMounted = true;

        const startScanner = async () => {
            try {
                // Ensure DOM is ready
                await new Promise(resolve => setTimeout(resolve, 180));
                if (!isMounted) return;

                const scanner = new Html5Qrcode('qr-reader');
                scannerRef.current = scanner;

                // 不設定 qrbox 裁切，讓引擎 100% 全畫面解碼（貼近掃描壓到框線邊緣也能秒讀，不因裁掉白邊而失效）
                const config = {
                    fps: 24,
                    aspectRatio: hasBottomPhoto ? 1.333334 : 1.0,
                    formatsToSupport: [
                        Html5QrcodeSupportedFormats.QR_CODE,
                        Html5QrcodeSupportedFormats.CODE_128,
                        Html5QrcodeSupportedFormats.CODE_39,
                        Html5QrcodeSupportedFormats.EAN_13,
                        Html5QrcodeSupportedFormats.EAN_8
                    ],
                    experimentalFeatures: {
                        useBarCodeDetectorIfSupported: true // 啟用硬體加速 BarcodeDetector
                    }
                };

                const onDecoded = (decodedText: string) => {
                    // 當使用者正點開「實景照片」全螢幕檢閱時，自動暫停觸發掃碼跳頁
                    if (isPhotoPreviewOpenRef.current) return;
                    if (isMounted) {
                        onScanSuccess(decodedText);
                        stopScanner();
                    }
                };

                // 優先使用瀏覽器原生 { facingMode: 'environment' }，確保繁體中文手機選中「主後置廣角／自動微距鏡頭」，
                // 避免舊邏輯因中文名稱不含 'back' 而誤選最後一顆望遠鏡頭（導致近距離無法對焦模糊）
                try {
                    await scanner.start({ facingMode: 'environment' }, config, onDecoded, () => { });
                } catch {
                    const devices = await Html5Qrcode.getCameras();
                    if (!devices || devices.length === 0) {
                        throw new Error('No camera found');
                    }
                    const backDev = devices.find(d =>
                        /back|rear|environment|後|背面/i.test(d.label) &&
                        !/tele|望遠|長焦/i.test(d.label)
                    );
                    const fallbackCamId = backDev ? backDev.id : devices[0].id;
                    await scanner.start(fallbackCamId, config, onDecoded, () => { });
                }

                if (isMounted) {
                    setIsScanning(true);

                    // 啟用連續自動對焦 (continuous autofocus)、手電筒與光學／硬體倍率能力偵測
                    try {
                        const caps: any = scanner.getRunningTrackCapabilities();
                        if (caps) {
                            if ('torch' in caps) setHasTorch(true);
                            if (caps.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > 1.2) {
                                setZoomRange({
                                    min: Math.max(1, caps.zoom.min || 1),
                                    max: Math.min(4, caps.zoom.max),
                                });
                            }
                            if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
                                await scanner.applyVideoConstraints({
                                    advanced: [{ focusMode: 'continuous' } as any],
                                });
                            }
                        }
                    } catch {
                        // 部分瀏覽器不支援進階鏡頭參數時安全略過
                    }
                }
            } catch (err: any) {
                console.error('Scanner error:', err);
                if (err.name === 'NotAllowedError') {
                    setError(t('cameraPermissionRequests'));
                } else if (err.name === 'NotFoundError') {
                    setError(t('cameraNotFound'));
                } else {
                    setError(t('scannerStartFailed') + ': ' + (err.message || 'Unknown error'));
                }
            }
        };

        startScanner();

        return () => {
            isMounted = false;
            stopScanner();
        };
    }, []);

    const stopScanner = () => {
        if (scannerRef.current) {
            try {
                scannerRef.current.stop().then(() => {
                    scannerRef.current?.clear();
                    setIsScanning(false);
                }).catch((err) => {
                    console.error('Failed to stop scanner:', err);
                    setIsScanning(false);
                });
            } catch (err) {
                console.error('Error stopping scanner:', err);
                setIsScanning(false);
            }
        }
    };

    const handleClose = () => {
        stopScanner();
        onClose();
    };

    const handleManualInput = () => {
        stopScanner();
        if (onManualInput) {
            onManualInput();
        } else {
            onClose();
        }
    };

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;

        setIsDecodingFile(true);
        setFileError('');
        try {
            const fileScanner = new Html5Qrcode('qr-file-reader');
            const decodedText = await fileScanner.scanFile(file, false);
            try {
                fileScanner.clear();
            } catch {
                // ignore cleanup error
            }
            stopScanner();
            onScanSuccess(decodedText);
        } catch (err) {
            console.error('File QR scan failed:', err);
            setFileError('無法辨識圖片中的 QR Code 或條碼，請確認圖片清晰度');
        } finally {
            setIsDecodingFile(false);
        }
    };

    return (
        <div
            className="fixed inset-0 bg-slate-900/90 z-[110] flex items-center justify-center p-2.5 sm:p-4 backdrop-blur-sm"
            onClick={handleClose}
        >
            <div
                className="bg-white w-full max-w-md max-h-[94dvh] rounded-2xl shadow-2xl overflow-hidden flex flex-col"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="px-4 py-3.5 bg-gradient-to-r from-blue-600 to-indigo-600 flex justify-between items-center shrink-0">
                    <div className="flex items-center gap-2 text-white">
                        <Camera className="w-5 h-5 shrink-0" />
                        <h3 className="font-bold text-base sm:text-lg">
                            {expectedBarcode ? t('deviceVerification') : t('scanBarcode')}
                        </h3>
                    </div>
                    <button
                        onClick={handleClose}
                        className="text-white/80 hover:text-white transition-colors p-1 -mr-1 cursor-pointer"
                    >
                        <X className="w-6 h-6" />
                    </button>
                </div>

                {/* 可上下滑動主內容區（支援小螢幕完整顯示按鈕，下滑亦可見設備現場參考照） */}
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar">
                    {/* 醒目置中大字目標編號驗證區 */}
                    {expectedBarcode && (
                        <div className="px-4 py-2.5 bg-blue-50/60 border-b border-blue-100 flex flex-col items-center text-center gap-1">
                            <span className="text-xs sm:text-sm font-extrabold text-slate-800 tracking-wide">
                                🎯 請核對現場設備條碼（須與下方編號一致）
                            </span>
                            {(equipmentName || equipmentLocation) && (
                                <span className="text-xs font-bold text-blue-800/90">
                                    {[equipmentName, equipmentLocation].filter(Boolean).join(' · ')}
                                </span>
                            )}
                            <div className="font-mono font-black text-2xl sm:text-3xl tracking-wider text-white bg-blue-600 px-6 py-1.5 sm:py-2 rounded-2xl shadow-md select-all my-0.5">
                                {expectedBarcode}
                            </div>
                            <span className="text-[11px] font-bold text-slate-500">
                                編號不符時系統將自動攔截，防止誤檢錯支設備
                            </span>
                        </div>
                    )}

                    {/* Scanner Area（精簡高度橫向取景窗：不影響鏡頭原始解析度與辨識速度，且同畫面可直接看到下方設備參考照） */}
                    <div className="px-3 pt-2.5 pb-1 sm:px-4 sm:pt-3">
                        <div id="qr-file-reader" className="hidden" />
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            onChange={handleFileUpload}
                            className="hidden"
                        />
                        {error ? (
                            <div className="my-1 bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-center space-y-1">
                                <p className="text-sm font-bold text-slate-700">📷 未啟用或未偵測到攝影機</p>
                                <p className="text-xs text-slate-500">
                                    若使用無鏡頭桌機，請直接點選下方「上傳 QR / 條碼圖片」或「改用手動輸入」驗證。
                                </p>
                            </div>
                        ) : (
                            <>
                                <div
                                    className={`relative w-full overflow-hidden bg-slate-950 rounded-xl ${
                                        hasBottomPhoto ? 'min-h-[230px]' : 'min-h-[290px]'
                                    }`}
                                >
                                    {/* 不強制改變 video 高度與 object-cover，確保解碼畫布與畫面比例 1:1 零變形 */}
                                    <div id="qr-reader" className="w-full" />

                                    {!isScanning && (
                                        <div className="absolute inset-0 flex items-center justify-center text-xs font-bold text-slate-400 pointer-events-none">
                                            正在啟動鏡頭...
                                        </div>
                                    )}

                                    {/* 寬幅大尺寸對準外框（僅作視覺引導，實際全畫面 100% 皆可感應解碼） */}
                                    <div className="absolute inset-3.5 sm:inset-4 pointer-events-none z-10">
                                        <span className="absolute top-0 left-0 w-7 h-7 border-t-[3px] border-l-[3px] border-white rounded-tl-md shadow-sm" />
                                        <span className="absolute top-0 right-0 w-7 h-7 border-t-[3px] border-r-[3px] border-white rounded-tr-md shadow-sm" />
                                        <span className="absolute bottom-0 left-0 w-7 h-7 border-b-[3px] border-l-[3px] border-white rounded-bl-md shadow-sm" />
                                        <span className="absolute bottom-0 right-0 w-7 h-7 border-b-[3px] border-r-[3px] border-white rounded-br-md shadow-sm" />
                                        <div className="absolute inset-x-1 top-1/2 h-0.5 bg-red-500/80 animate-pulse" />
                                    </div>

                                    {/* 近拍放大倍率切換（支援硬體變焦之手機可一鍵拉近，在最佳對焦距離 10~15cm 下輕鬆拍清小條碼） */}
                                    {zoomRange && isScanning && (
                                        <div className="absolute bottom-2.5 left-2.5 z-20 flex items-center gap-1 bg-black/55 backdrop-blur-md p-1 rounded-full border border-white/20">
                                            {[1, 1.5, 2]
                                                .filter((z) => z >= zoomRange.min && z <= zoomRange.max)
                                                .map((z) => (
                                                    <button
                                                        key={z}
                                                        type="button"
                                                        onClick={async (e) => {
                                                            e.stopPropagation();
                                                            try {
                                                                await scannerRef.current?.applyVideoConstraints({
                                                                    advanced: [{ zoom: z } as any],
                                                                });
                                                                setZoomLevel(z);
                                                            } catch (err) {
                                                                console.error('Zoom change failed:', err);
                                                            }
                                                        }}
                                                        className={`px-2 py-0.5 rounded-full text-[11px] font-black transition-all cursor-pointer ${
                                                            zoomLevel === z
                                                                ? 'bg-yellow-400 text-slate-950 shadow'
                                                                : 'text-white/90 hover:bg-white/15'
                                                        }`}
                                                    >
                                                        {z}x
                                                    </button>
                                                ))}
                                        </div>
                                    )}

                                    {/* Torch Button Overlay */}
                                    {hasTorch && isScanning && (
                                        <button
                                            onClick={async (e) => {
                                                e.stopPropagation();
                                                try {
                                                    const newTorchState = !isTorchOn;
                                                    await scannerRef.current?.applyVideoConstraints({
                                                        advanced: [{ torch: newTorchState } as any]
                                                    });
                                                    setIsTorchOn(newTorchState);
                                                } catch (err) {
                                                    console.error('Failed to toggle torch:', err);
                                                }
                                            }}
                                            className={`absolute bottom-2.5 right-2.5 p-2.5 rounded-full shadow-2xl z-20 transition-all active:scale-90 ${isTorchOn ? 'bg-yellow-400 text-slate-900 scale-110' : 'bg-white/20 text-white backdrop-blur-md border border-white/30'
                                                }`}
                                        >
                                            {isTorchOn ? <Zap className="w-4 h-4" /> : <ZapOff className="w-4 h-4" />}
                                        </button>
                                    )}
                                </div>
                                <p className="text-xs text-slate-500 text-center py-1.5 px-2 font-medium">
                                    建議距離 <strong className="text-slate-700">10 ~ 15 公分</strong> 對準條碼（小條碼可點左下 <strong className="text-slate-700">1.5x / 2x</strong> 拉近更清晰）
                                </p>
                            </>
                        )}
                        {fileError && (
                            <p className="mb-1.5 text-xs text-red-600 font-semibold text-center bg-red-50 border border-red-200 rounded-lg py-1.5 px-3">
                                {fileError}
                            </p>
                        )}
                    </div>

                    {/* Action Buttons */}
                    <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 space-y-2">
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={isDecodingFile}
                            className="w-full py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-bold rounded-lg transition-colors flex items-center justify-center gap-2 text-xs sm:text-sm disabled:opacity-50 cursor-pointer"
                        >
                            <ImagePlus className="w-4 h-4 shrink-0" />
                            <span>{isDecodingFile ? '辨識圖片中...' : '上傳 QR / 條碼圖片掃描（無鏡頭桌機適用）'}</span>
                        </button>
                        <button
                            onClick={handleManualInput}
                            className="w-full py-2.5 bg-slate-600 text-white font-bold rounded-lg hover:bg-slate-700 transition-colors text-sm cursor-pointer"
                        >
                            {t('cancelOrManual')}
                        </button>
                    </div>

                    {/* 同畫面即可直接檢視之設備現場實景參考照卡片 */}
                    {expectedBarcode && equipmentPhotoUrl && (
                        <div className="p-3 bg-white border-t border-slate-200">
                            <div className="flex items-center justify-between mb-1.5">
                                <span className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                                    <Eye className="w-3.5 h-3.5 text-blue-600" />
                                    現場設備實景參考照（{expectedBarcode}）
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setIsPhotoPreviewOpen(true)}
                                    className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                                >
                                    全螢幕放大
                                </button>
                            </div>
                            <img
                                src={equipmentPhotoUrl}
                                alt={equipmentName || expectedBarcode}
                                loading="lazy"
                                decoding="async"
                                onClick={() => setIsPhotoPreviewOpen(true)}
                                className="w-full max-h-44 sm:max-h-48 object-contain rounded-xl border border-slate-200 bg-slate-50 cursor-pointer"
                            />
                        </div>
                    )}
                </div>
            </div>

            {/* 點擊小縮圖開啟之全螢幕設備照片檢閱視窗（不中斷背景相機） */}
            {isPhotoPreviewOpen && equipmentPhotoUrl && (
                <div
                    className="fixed inset-0 z-[130] bg-black/90 backdrop-blur-sm flex flex-col items-center justify-center p-4 animate-in fade-in duration-150"
                    onClick={(e) => {
                        e.stopPropagation();
                        setIsPhotoPreviewOpen(false);
                    }}
                >
                    <div
                        className="w-full max-w-lg bg-slate-900 rounded-2xl overflow-hidden shadow-2xl border border-white/15"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="px-4 py-3 bg-slate-950 text-white flex items-center justify-between gap-2">
                            <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                    <span className="px-2 py-0.5 rounded bg-blue-600 text-white font-mono text-xs font-black">
                                        {expectedBarcode}
                                    </span>
                                    <span className="font-bold text-sm truncate">
                                        {equipmentName || '設備現場照片'}
                                    </span>
                                </div>
                                {equipmentLocation && (
                                    <p className="text-[11px] text-slate-400 truncate mt-0.5">{equipmentLocation}</p>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsPhotoPreviewOpen(false)}
                                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer shrink-0"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>
                        <div className="p-3 bg-black flex items-center justify-center max-h-[72dvh]">
                            <img
                                src={equipmentPhotoUrl}
                                alt={equipmentName || expectedBarcode}
                                className="max-w-full max-h-[68dvh] object-contain rounded-lg"
                            />
                        </div>
                        <div className="p-3 bg-slate-950 border-t border-white/10">
                            <button
                                type="button"
                                onClick={() => setIsPhotoPreviewOpen(false)}
                                className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-sm transition-colors cursor-pointer"
                            >
                                返回繼續掃描
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default BarcodeScanner;
