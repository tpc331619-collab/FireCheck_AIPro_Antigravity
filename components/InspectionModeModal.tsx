import React from 'react';
import { X, ClipboardList, Map, AlertTriangle, ArrowRight } from 'lucide-react';

interface InspectionModeModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSelectMode: (mode: 'CHECKLIST' | 'MAP_VIEW' | 'RECHECK') => void;
    t: (key: string) => string;
    systemSettings?: any;
    isAdmin?: boolean;
}

const InspectionModeModal: React.FC<InspectionModeModalProps> = ({ isOpen, onClose, onSelectMode, t, systemSettings, isAdmin }) => {
    if (!isOpen) return null;

    const modes = [
        {
            id: 'CHECKLIST',
            title: t('checklistInspection'),
            description: t('checklistInspectionDesc'),
            icon: <ClipboardList className="w-6 h-6" />,
            color: 'bg-white hover:bg-slate-50/70 border-slate-300/90 border-l-[6px] border-l-blue-600 hover:border-blue-500',
            bgIcon: 'bg-blue-50 border border-blue-200/80 text-blue-600 group-hover:bg-blue-600 group-hover:text-white group-hover:border-blue-600',
            arrowBg: 'bg-slate-100 text-slate-600 group-hover:bg-blue-50 group-hover:text-blue-600',
            visible: true // Base visibility, will be filtered below
        },
        {
            id: 'MAP_VIEW',
            title: t('mapViewTitle'),
            description: t('mapViewDesc'),
            icon: <Map className="w-6 h-6" />,
            color: 'bg-white hover:bg-slate-50/70 border-slate-300/90 border-l-[6px] border-l-purple-600 hover:border-purple-500',
            bgIcon: 'bg-purple-50 border border-purple-200/80 text-purple-600 group-hover:bg-purple-600 group-hover:text-white group-hover:border-purple-600',
            arrowBg: 'bg-slate-100 text-slate-600 group-hover:bg-purple-50 group-hover:text-purple-600',
            visible: true
        }
    ] as const;

    // Filter modes based on permissions if systemSettings are provided
    // Note: To avoid breaking current props, we'll assume they might be passed or we fetch them elsewhere.
    // However, the cleanest way is to pass them. Since I'm editing the component, I'll update the interface too.

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm transition-opacity" onClick={onClose} />

            <div className="bg-slate-50 border border-slate-300 rounded-xl w-full max-w-lg shadow-2xl relative z-10 overflow-hidden animate-in zoom-in duration-200">
                <div className="p-5 sm:p-6 border-b border-slate-200 flex justify-between items-center bg-white">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-blue-50 border border-blue-200/80 text-blue-600 flex items-center justify-center shrink-0">
                            <ClipboardList className="w-5 h-5" />
                        </div>
                        <div>
                            <h3 className="text-lg font-extrabold text-slate-900 tracking-tight">{t('selectInspectionMode')}</h3>
                            <p className="text-xs sm:text-sm text-slate-600 font-medium">{t('selectInspectionModeDesc')}</p>
                        </div>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-slate-100 rounded-lg transition-colors">
                        <X className="w-5 h-5 text-slate-500" />
                    </button>
                </div>

                <div className="p-5 sm:p-6 space-y-3">
                    {modes
                        .filter(m => {
                            if (isAdmin) return true;
                            if (m.id === 'CHECKLIST' && systemSettings?.allowInspectorListInspection === false) return false;
                            if (m.id === 'MAP_VIEW' && systemSettings?.allowInspectorMapInspection === false) return false;
                            return true;
                        })
                        .map((mode) => (
                            <button
                                key={mode.id}
                                onClick={() => onSelectMode(mode.id)}
                                className={`w-full p-4 rounded-lg border shadow-sm transition-all flex items-center gap-4 text-left group ${mode.color} hover:shadow-md active:scale-[0.99]`}
                            >
                                <div className={`w-12 h-12 rounded-lg flex items-center justify-center shrink-0 transition-colors ${mode.bgIcon}`}>
                                    {mode.icon}
                                </div>
                                <div className="flex-1 min-w-0">
                                    <h4 className="font-extrabold text-slate-900 text-base tracking-tight">{mode.title}</h4>
                                    <p className="text-xs sm:text-sm text-slate-600 font-medium">{mode.description}</p>
                                </div>
                                <div className={`p-2 rounded-md ${mode.arrowBg} group-hover:translate-x-0.5 transition-all shrink-0`}>
                                    <ArrowRight className="w-4 h-4" />
                                </div>
                            </button>
                        ))}
                </div>
            </div>
        </div>
    );
};

export default InspectionModeModal;
