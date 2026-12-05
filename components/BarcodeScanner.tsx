import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { X, Camera, AlertCircle, Zap, ZapOff, ImagePlus } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

interface BarcodeScannerProps {
    onScanSuccess: (decodedText: string) => void;
    onClose: () => void;
    onManualInput?: () => void;
}

const BarcodeScanner: React.FC<BarcodeScannerProps> = ({ onScanSuccess, onClose, onManualInput }) => {
    const { t } = useLanguage();
    const scannerRef = useRef<Html5Qrcode | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const [error, setError] = useState<string>('');
    const [fileError, setFileError] = useState<string>('');
    const [isDecodingFile, setIsDecodingFile] = useState(false);
    const [isScanning, setIsScanning] = useState(false);
    const [hasTorch, setHasTorch] = useState(false);
    const [isTorchOn, setIsTorchOn] = useState(false);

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
            className="fixed inset-0 bg-slate-900/90 z-[110] flex items-center justify-center p-4 backdrop-blur-sm"
            onClick={handleClose}
        >
            <div
                className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="p-4 bg-gradient-to-r from-blue-600 to-indigo-600 flex justify-between items-center">
                    <div className="flex items-center gap-2 text-white">
                        <Camera className="w-5 h-5" />
                        <h3 className="font-bold text-lg">{t('scanBarcode')}</h3>
                    </div>
                    <button
                        onClick={handleClose}
                        className="text-white/80 hover:text-white transition-colors"
                    >
                        <X className="w-6 h-6" />
                    </button>
                </div>

                {/* Scanner Area */}
                <div className="p-0 sm:p-4">
                    <div id="qr-file-reader" className="hidden" />
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleFileUpload}
                        className="hidden"
                    />
                    {error ? (
                        <div className="m-4 bg-red-50 border border-red-200 rounded-xl p-6 text-center">
                            <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-3" />
                            <p className="text-red-700 font-medium">{error}</p>
                            <div className="mt-4 flex flex-col sm:flex-row items-center justify-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => fileInputRef.current?.click()}
                                    disabled={isDecodingFile}
                                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 bg-blue-600 text-white font-bold rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                                >
                                    <ImagePlus className="w-4 h-4" />
                                    {isDecodingFile ? '辨識中...' : '上傳 QR / 條碼圖片掃描'}
                                </button>
                                <button
                                    onClick={handleClose}
                                    className="w-full sm:w-auto px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors"
                                >
                                    {t('close')}
                                </button>
                            </div>
                        </div>
                    ) : (
                        <>
                            <div className="relative w-full overflow-hidden bg-black sm:rounded-xl aspect-square">
                                <div id="qr-reader" className="w-full h-full"></div>

                                {/* Visual Scanning Guide / Red Line */}
                                <div className="absolute inset-x-0 top-1/2 h-0.5 bg-red-500 z-10 animate-pulse pointer-events-none opacity-60"></div>

                                {/* Overlay Corners */}
                                <div className="absolute inset-0 border-[40px] border-black/30 pointer-events-none z-10"></div>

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
                                        className={`absolute bottom-6 right-6 p-4 rounded-full shadow-2xl z-20 transition-all active:scale-90 ${isTorchOn ? 'bg-yellow-400 text-slate-900 scale-110' : 'bg-white/20 text-white backdrop-blur-md border border-white/30'
                                            }`}
                                    >
                                        {isTorchOn ? <Zap className="w-6 h-6" /> : <ZapOff className="w-6 h-6" />}
                                    </button>
                                )}
                            </div>
                            <p className="text-sm text-slate-500 text-center py-4 px-6 font-medium">
                                {t('alignBarcode')}
                            </p>
                        </>
                    )}
                    {fileError && (
                        <p className="mx-4 mb-2 text-xs text-red-600 font-semibold text-center bg-red-50 border border-red-200 rounded-lg py-1.5 px-3">
                            {fileError}
                        </p>
                    )}
                </div>

                {/* Footer */}
                <div className="p-4 bg-slate-50 border-t border-slate-200 space-y-2">
                    <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isDecodingFile}
                        className="w-full py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-bold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                        <ImagePlus className="w-4 h-4" />
                        <span>{isDecodingFile ? '辨識圖片中...' : '上傳 QR / 條碼圖片掃描（無鏡頭桌機適用）'}</span>
                    </button>
                    <button
                        onClick={handleManualInput}
                        className="w-full py-3 bg-slate-600 text-white font-bold rounded-lg hover:bg-slate-700 transition-colors"
                    >
                        {t('cancelOrManual')}
                    </button>
                    <p className="text-xs text-slate-400 text-center">
                        {t('returnToManual')}
                    </p>
                </div>
            </div>
        </div>
    );
};

export default BarcodeScanner;
