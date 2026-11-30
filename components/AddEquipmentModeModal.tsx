import React from 'react';
import { X, Database, ListPlus, ArrowRight } from 'lucide-react';

interface AddEquipmentModeModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSelectMode: (mode: 'ADD_NAME' | 'ADD_INSTANCE') => void;
    t: (key: string) => string;
}

const AddEquipmentModeModal: React.FC<AddEquipmentModeModalProps> = ({ isOpen, onClose, onSelectMode, t }) => {
    if (!isOpen) return null;

    const modes = [
        {
            id: 'ADD_INSTANCE',
            title: t('addInstance'),
            description: t('addInstanceDesc'),
            icon: <Database className="w-6 h-6" />,
            color: 'bg-white hover:bg-slate-50/70 border-slate-300/90 border-l-[6px] border-l-orange-500 hover:border-orange-400',
            bgIcon: 'bg-orange-50 border border-orange-200/80 text-orange-600 group-hover:bg-orange-500 group-hover:text-white group-hover:border-orange-500'
        }
    ] as const;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm transition-opacity" onClick={onClose} />

            <div className="bg-slate-50 border border-slate-300 rounded-xl w-full max-w-lg shadow-2xl relative z-10 overflow-hidden animate-in zoom-in duration-200">
                <div className="p-5 sm:p-6 border-b border-slate-200 flex justify-between items-center bg-white">
                    <div>
                        <h3 className="text-lg font-extrabold text-slate-900 tracking-tight">{t('addEquipmentOperation')}</h3>
                        <p className="text-xs sm:text-sm text-slate-600 font-medium">{t('selectAddType')}</p>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-slate-100 rounded-lg transition-colors">
                        <X className="w-5 h-5 text-slate-500" />
                    </button>
                </div>

                <div className="p-5 sm:p-6 space-y-3">
                    {modes.map((mode) => (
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
                            <div className="p-2 bg-slate-100 text-slate-500 group-hover:bg-orange-50 group-hover:text-orange-600 rounded-md group-hover:translate-x-0.5 transition-all shrink-0">
                                <ArrowRight className="w-4 h-4" />
                            </div>
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
};

export default AddEquipmentModeModal;
