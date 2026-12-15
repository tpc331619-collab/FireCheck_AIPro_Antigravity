import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { X, Camera, Zap, ZapOff, ImagePlus, Eye, Image as ImageIcon } from 'lucide-react';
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
    const [isPhotoPreviewOpen, setIsPhotoPreviewOpen] = useState(false);

    useEffect(() => {
        let isMounted = true;

        const startScanner = async () => {
            try {
                // Ensure DOM is ready
                await new Promise(resolve => setTimeout(resolve, 300));
                if (!isMounted) return;

                const scanner = new Html5Qrcode('qr-reader');
                scannerRef.current = scanner;

                // TRY to find back camera explicitly
                const devices = await Html5Qrcode.getCameras();
                let backCameraId = null;

                if (devices && devices.length > 0) {
                    // Look for back camera in label
                    const backDev = devices.find(d =>
                        d.label.toLowerCase().includes('back') ||
                        d.label.toLowerCase().includes('rear') ||
                        d.label.toLowerCase().includes('environment')
                    );
                    backCameraId = backDev ? backDev.id : devices[devices.length - 1].id;
                }

                const config = {
                    fps: 20, // 提升掃描頻率,更靈敏
                    qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
                        // 響應式掃描框,約 95% 大小
                        const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
                        const size = Math.floor(minEdge * 0.95);
                        return { width: size, height: size };
                    },
                    formatsToSupport: [
                        Html5QrcodeSupportedFormats.QR_CODE,
                        Html5QrcodeSupportedFormats.CODE_128,
                        Html5QrcodeSupportedFormats.CODE_39,
                        Html5QrcodeSupportedFormats.EAN_13,
                        Html5QrcodeSupportedFormats.EAN_8
                    ],
                    experimentalFeatures: {
                        useBarCodeDetectorIfSupported: true // 啟用硬體加速
                    }
                };

                // 簡單選擇後置鏡頭
                const cameraSelector = backCameraId || { facingMode: 'environment' };

                await scanner.start(
                    cameraSelector,
                    config,
                    (decodedText) => {
                        if (isMounted) {
                            onScanSuccess(decodedText);
                            stopScanner();
                        }
                    },
                    () => { }
                );

                if (isMounted) {
                    setIsScanning(true);

                    // Torch check
                    try {
                        const track = scanner.getRunningTrackCapabilities();
                        if (track && 'torch' in track) setHasTorch(true);
                    } catch (e) { }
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
                    {/* 醒目置中大字目標編號驗證區 ＋ 右側設備實景縮圖按鈕 */}
                    {expectedBarcode && (
                        <div className="px-4 py-3.5 bg-blue-50/60 border-b border-blue-100 flex flex-col items-center text-center gap-1.5">
                            <span className="text-xs sm:text-sm font-extrabold text-slate-800 tracking-wide">
                                🎯 請核對現場設備條碼（須與下方編號一致）
                            </span>
                            {(equipmentName || equipmentLocation) && (
                                <span className="text-xs font-bold text-blue-800/90">
                                    {[equipmentName, equipmentLocation].filter(Boolean).join(' · ')}
                                </span>
                            )}
                            <div className="flex items-center justify-center gap-2.5 my-0.5">
                                <div className="font-mono font-black text-2xl sm:text-4xl tracking-wider text-white bg-blue-600 px-6 sm:px-7 py-2 sm:py-2.5 rounded-2xl shadow-md select-all">
                                    {expectedBarcode}
                                </div>
                                {equipmentPhotoUrl ? (
                                    <button
                                        type="button"
                                        onClick={() => setIsPhotoPreviewOpen(true)}
                                        title="點擊檢閱設備現場照片"
                                        className="relative w-12 h-12 sm:w-14 sm:h-14 rounded-xl overflow-hidden border-2 border-blue-400 shadow-md shrink-0 group cursor-pointer active:scale-95 transition-transform bg-white"
                                    >
                                        <img
                                            src={equipmentPhotoUrl}
                                            alt={equipmentName || expectedBarcode}
                                            className="w-full h-full object-cover"
                                        />
                                        <span className="absolute inset-x-0 bottom-0 bg-slate-900/75 text-white text-[9px] font-extrabold py-0.5 flex items-center justify-center gap-0.5 leading-none">
                                            <Eye className="w-2.5 h-2.5" />
                                            實景
                                        </span>
                                    </button>
                                ) : (
                                    <div
                                        title="此設備尚未上傳照片"
                                        className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl border border-dashed border-slate-300 bg-white/80 flex flex-col items-center justify-center text-slate-400 shrink-0"
                                    >
                                        <ImageIcon className="w-4 h-4" />
                                        <span className="text-[9px] font-bold mt-0.5 leading-none">無照片</span>
                                    </div>
                                )}
                            </div>
                            <span className="text-[11px] sm:text-xs font-bold text-slate-500">
                                編號不符時系統將自動攔截，防止誤檢錯支設備
                            </span>
                        </div>
                    )}

                    {/* Scanner Area */}
                    <div className="p-0 sm:p-4 sm:pb-2">
                        <div id="qr-file-reader" className="hidden" />
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            onChange={handleFileUpload}
                            className="hidden"
                        />
                        {error ? (
                            <div className="m-4 bg-slate-50 border border-slate-200 rounded-xl p-4 text-center space-y-1">
                                <p className="text-sm font-bold text-slate-700">📷 未啟用或未偵測到攝影機</p>
                                <p className="text-xs text-slate-500">
                                    若使用無鏡頭桌機，請直接點選下方「上傳 QR / 條碼圖片」或「改用手動輸入」驗證。
                                </p>
                            </div>
                        ) : (
                            <>
                                <div className="relative w-full overflow-hidden bg-black sm:rounded-xl aspect-[4/3] sm:aspect-square">
                                    <div id="qr-reader" className="w-full h-full"></div>

                                    {/* Visual Scanning Guide / Red Line */}
                                    <div className="absolute inset-x-0 top-1/2 h-0.5 bg-red-500 z-10 animate-pulse pointer-events-none opacity-60"></div>

                                    {/* Overlay Corners */}
                                    <div className="absolute inset-0 border-[28px] sm:border-[40px] border-black/30 pointer-events-none z-10"></div>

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
                                            className={`absolute bottom-4 right-4 p-3.5 rounded-full shadow-2xl z-20 transition-all active:scale-90 ${isTorchOn ? 'bg-yellow-400 text-slate-900 scale-110' : 'bg-white/20 text-white backdrop-blur-md border border-white/30'
                                                }`}
                                        >
                                            {isTorchOn ? <Zap className="w-5 h-5" /> : <ZapOff className="w-5 h-5" />}
                                        </button>
                                    )}
                                </div>
                                <p className="text-xs sm:text-sm text-slate-500 text-center py-2.5 px-4 font-medium">
                                    {t('alignBarcode')}
                                    {equipmentPhotoUrl ? '（可點上方縮圖或下滑查看設備照片）' : ''}
                                </p>
                            </>
                        )}
                        {fileError && (
                            <p className="mx-4 mb-2 text-xs text-red-600 font-semibold text-center bg-red-50 border border-red-200 rounded-lg py-1.5 px-3">
                                {fileError}
                            </p>
                        )}
                    </div>

                    {/* Action Buttons */}
                    <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 space-y-2">
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={isDecodingFile}
                            className="w-full py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-bold rounded-lg transition-colors flex items-center justify-center gap-2 text-xs sm:text-sm disabled:opacity-50 cursor-pointer"
                        >
                            <ImagePlus className="w-4 h-4 shrink-0" />
                            <span>{isDecodingFile ? '辨識圖片中...' : '上傳 QR / 條碼圖片掃描（無鏡頭桌機適用）'}</span>
                        </button>
                        <button
                            onClick={handleManualInput}
                            className="w-full py-2.5 sm:py-3 bg-slate-600 text-white font-bold rounded-lg hover:bg-slate-700 transition-colors text-sm cursor-pointer"
                        >
                            {t('cancelOrManual')}
                        </button>
                    </div>

                    {/* 下滑即可檢視之設備現場實景參考照卡片 */}
                    {expectedBarcode && equipmentPhotoUrl && (
                        <div className="p-4 bg-white border-t border-slate-200">
                            <div className="flex items-center justify-between mb-2">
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
                                onClick={() => setIsPhotoPreviewOpen(true)}
                                className="w-full max-h-56 object-contain rounded-xl border border-slate-200 bg-slate-50 cursor-pointer"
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
