import React, { useState, useEffect } from 'react';
import { X, Camera, Keyboard, AlertTriangle, CheckCircle, Eye, Image as ImageIcon } from 'lucide-react';
import BarcodeScanner from './BarcodeScanner';
import { useLanguage } from '../contexts/LanguageContext';

interface BarcodeInputModalProps {
    isOpen: boolean;
    expectedBarcode?: string;
    equipmentPhotoUrl?: string;
    equipmentName?: string;
    equipmentLocation?: string;
    onScan: (barcode: string) => void;
    onCancel: () => void;
}

const BarcodeInputModal: React.FC<BarcodeInputModalProps> = ({
    isOpen,
    expectedBarcode,
    equipmentPhotoUrl,
    equipmentName,
    equipmentLocation,
    onScan,
    onCancel
}) => {
    const { t } = useLanguage();
    const [inputMode, setInputMode] = useState<'SCAN' | 'MANUAL'>('SCAN');
    const [manualInput, setManualInput] = useState('');
    const [validationError, setValidationError] = useState<{ title: string; detail?: string } | null>(null);
    const [isValidating, setIsValidating] = useState(false);
    const [isPhotoPreviewOpen, setIsPhotoPreviewOpen] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setManualInput('');
            setValidationError(null);
            setIsValidating(false);
            setIsPhotoPreviewOpen(false);
            setInputMode('SCAN');
        }
    }, [isOpen, expectedBarcode]);

    if (!isOpen) return null;

    const handleScanSuccess = (barcode: string) => {
        validateAndSubmit(barcode);
    };

    const handleManualSubmit = () => {
        if (!manualInput.trim()) {
            setValidationError({ title: '請輸入設備編號' });
            return;
        }
        validateAndSubmit(manualInput.trim());
    };

    const validateAndSubmit = (barcode: string) => {
        // Prevent multiple submissions
        if (isValidating) return;

        setIsValidating(true);
        setValidationError(null);

        // 如果沒有預期編號，直接通過 (用於搜尋模式)
        if (!expectedBarcode) {
            setIsValidating(false);
            setManualInput('');
            onScan(barcode);
            return;
        }

        // 驗證邏輯：標註點編號 === 掃描/輸入的編號
        const actualClean = barcode.trim().toUpperCase();
        const expectedClean = expectedBarcode.trim().toUpperCase();
        if (actualClean !== expectedClean) {
            try {
                navigator.vibrate?.([80, 40, 80]);
            } catch {
                // ignore
            }
            setValidationError({
                title: '編號不相符！',
                detail: `掃到 ${actualClean}（應為 ${expectedClean}）`,
            });
            setInputMode('MANUAL');
            setIsValidating(false);
            return;
        }

        // 驗證成功
        setIsValidating(false);
        setManualInput('');
        onScan(barcode);
    };

    const handleClose = () => {
        setManualInput('');
        setValidationError(null);
        setInputMode('SCAN'); // Reset to default SCAN
        setIsValidating(false);
        onCancel();
    };

    return (
        <div
            className="fixed inset-0 bg-slate-900/90 z-[100] flex items-center justify-center p-4 backdrop-blur-sm"
            onClick={handleClose}
        >
            <div
                className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="p-4 bg-gradient-to-r from-purple-600 to-indigo-600 flex justify-between items-center">
                    <div className="text-white">
                        <h3 className="font-bold text-lg">{expectedBarcode ? t('deviceVerification') : t('quickSearch')}</h3>
                        {!expectedBarcode && <p className="text-sm text-purple-100">{t('scanOrInput')}</p>}
                    </div>
                    <button
                        onClick={handleClose}
                        className="text-white/80 hover:text-white transition-colors"
                    >
                        <X className="w-6 h-6" />
                    </button>
                </div>

                {/* 醒目置中大字目標編號驗證區 ＋ 右側設備實景縮圖按鈕 */}
                {expectedBarcode && (
                    <div className="px-5 py-4 bg-blue-50/60 border-b border-blue-100 flex flex-col items-center text-center gap-1.5">
                        <span className="text-xs sm:text-sm font-extrabold text-slate-800 tracking-wide">
                            🎯 請核對現場設備條碼（須與下方編號一致）
                        </span>
                        {(equipmentName || equipmentLocation) && (
                            <span className="text-xs font-bold text-blue-800/90">
                                {[equipmentName, equipmentLocation].filter(Boolean).join(' · ')}
                            </span>
                        )}
                        <div className="flex items-center justify-center gap-2.5 my-0.5">
                            <div className="font-mono font-black text-3xl sm:text-4xl tracking-wider text-white bg-blue-600 px-7 py-2.5 rounded-2xl shadow-md select-all">
                                {expectedBarcode}
                            </div>
                            {equipmentPhotoUrl ? (
                                <button
                                    type="button"
                                    onClick={() => setIsPhotoPreviewOpen(true)}
                                    title="點擊檢閱設備現場照片"
                                    className="relative w-13 h-13 sm:w-14 sm:h-14 rounded-xl overflow-hidden border-2 border-blue-400 shadow-md shrink-0 cursor-pointer active:scale-95 transition-transform bg-white"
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

                {/* Mode Selector */}
                <div className="p-4 bg-slate-50 border-b border-slate-200">
                    <div className="flex gap-2">
                        <button
                            onClick={() => setInputMode('SCAN')}
                            className={`flex-1 py-2.5 px-4 rounded-lg font-medium transition-all flex items-center justify-center gap-2 ${inputMode === 'SCAN'
                                ? 'bg-slate-700 text-white shadow-md'
                                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                                }`}
                        >
                            <Camera className="w-4 h-4" />
                            {t('scanBarcode')}
                        </button>
                        <button
                            onClick={() => setInputMode('MANUAL')}
                            className={`flex-1 py-2.5 px-4 rounded-lg font-medium transition-all flex items-center justify-center gap-2 ${inputMode === 'MANUAL'
                                ? 'bg-slate-700 text-white shadow-md'
                                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                                }`}
                        >
                            <Keyboard className="w-4 h-4" />
                            {t('manualInput')}
                        </button>
                    </div>
                </div>

                {/* Content */}
                <div className="p-4 min-h-[200px] space-y-4">
                    {/* 高對比黃底黑字警示牌（置於輸入框上方，手機鍵盤彈出也不會遮擋，一眼秒懂不相符） */}
                    {validationError && (
                        <div
                            role="alert"
                            className="p-3.5 bg-yellow-400 text-black border-2 border-black rounded-xl shadow-md flex items-center gap-3 animate-in zoom-in-95 duration-150"
                        >
                            <div className="w-9 h-9 rounded-lg bg-black text-yellow-400 flex items-center justify-center shrink-0">
                                <AlertTriangle className="w-5 h-5 stroke-[2.5px]" />
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="text-lg font-black leading-tight tracking-wide text-black">
                                    {validationError.title}
                                </p>
                                {validationError.detail && (
                                    <p className="text-sm font-extrabold font-mono text-black mt-0.5 break-all">
                                        {validationError.detail}
                                    </p>
                                )}
                            </div>
                        </div>
                    )}

                    {inputMode === 'MANUAL' && (
                        <div className="space-y-4">
                            <div>
                                <label className="block text-sm font-bold text-slate-700 mb-2">
                                    {expectedBarcode ? t('equipmentId') : t('keywordOrBarcode')}
                                </label>
                                <input
                                    type="text"
                                    value={manualInput}
                                    onChange={(e) => {
                                        const val = e.target.value.toUpperCase();
                                        setManualInput(val);
                                        setValidationError(null);

                                        // Auto-submit if strictly matches expected barcode
                                        if (val.trim() === expectedBarcode) {
                                            validateAndSubmit(val.trim());
                                        }
                                    }}
                                    onKeyPress={(e) => {
                                        if (e.key === 'Enter') {
                                            handleManualSubmit();
                                        }
                                    }}
                                    placeholder=""
                                    className="w-full px-4 py-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent text-lg font-mono text-slate-900 uppercase"
                                    style={{ fontSize: '16px', textTransform: 'uppercase' }}
                                    autoFocus
                                />
                            </div>

                            <button
                                onClick={handleManualSubmit}
                                disabled={isValidating}
                                className="w-full py-3 bg-slate-700 text-white font-bold rounded-xl hover:bg-slate-800 active:scale-[0.98] transition-all shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                            >
                                {isValidating ? (
                                    <>
                                        <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                        {t('verifying')}
                                    </>
                                ) : (
                                    <>
                                        <CheckCircle className="w-5 h-5" />
                                        {t('confirm')}
                                    </>
                                )}
                            </button>
                        </div>
                    )}
                </div>

                {/* Footer */}
                {inputMode === 'MANUAL' && (
                    <div className="p-4 bg-slate-50 border-t border-slate-200">
                        <button
                            onClick={handleClose}
                            className="w-full py-2.5 text-slate-600 font-medium hover:bg-slate-200 rounded-lg transition-colors"
                        >
                            {t('close')}
                        </button>
                    </div>
                )}
            </div>

            {inputMode === 'SCAN' && (
                <div className="fixed inset-0 z-[110]">
                    <BarcodeScanner
                        expectedBarcode={expectedBarcode}
                        equipmentPhotoUrl={equipmentPhotoUrl}
                        equipmentName={equipmentName}
                        equipmentLocation={equipmentLocation}
                        onScanSuccess={handleScanSuccess}
                        onClose={handleClose}
                        onManualInput={() => setInputMode('MANUAL')}
                    />
                </div>
            )}

            {isPhotoPreviewOpen && equipmentPhotoUrl && (
                <div
                    className="fixed inset-0 z-[130] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4"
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
                            <div className="flex items-center gap-2 min-w-0">
                                {expectedBarcode && (
                                    <span className="px-2 py-0.5 rounded bg-blue-600 text-white font-mono text-xs font-black shrink-0">
                                        {expectedBarcode}
                                    </span>
                                )}
                                <span className="font-bold text-sm truncate">{equipmentName || '設備現場照片'}</span>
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
                    </div>
                </div>
            )}
        </div>
    );
};

export default BarcodeInputModal;
