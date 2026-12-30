import React from 'react';
import { Clock, CheckCircle2 } from 'lucide-react';

export type ApprovalSubTab = 'pending' | 'decisions';

interface ApprovalSubTabsProps {
  activeSubTab: ApprovalSubTab;
  onChange: (tab: ApprovalSubTab) => void;
  pendingCount?: number;
}

export const ApprovalSubTabs: React.FC<ApprovalSubTabsProps> = ({
  activeSubTab,
  onChange,
  pendingCount = 0,
}) => {
  return (
    <div className="w-full sm:w-auto min-w-[280px] min-h-[44px] bg-white dark:bg-slate-900 border border-[#111111] dark:border-slate-700 rounded-[18px] p-[4px] box-border flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => onChange('pending')}
        className={`flex-1 sm:flex-initial px-4 h-[36px] flex items-center justify-center gap-2 rounded-[14px] font-semibold text-[13px] md:text-[14px] transition-all duration-200 cursor-pointer select-none border box-border ${
          activeSubTab === 'pending'
            ? 'bg-[#4545E9] text-white border-[#3154D8] font-bold shadow-none'
            : 'bg-white dark:bg-slate-900 text-gray-800 dark:text-gray-200 border-[#D1D5DB] dark:border-slate-700 hover:bg-[#EEF2FF] dark:hover:bg-slate-800 hover:border-[#4545E9] hover:text-[#4545E9]'
        }`}
      >
        <Clock className={`w-3.5 h-3.5 stroke-[2] ${activeSubTab === 'pending' ? 'text-white' : ''}`} />
        <span>Pending Requests</span>
        {pendingCount > 0 && (
          <span
            className={`px-2 py-0.5 text-[11px] font-extrabold rounded-full ${
              activeSubTab === 'pending'
                ? 'bg-amber-400 text-black'
                : 'bg-slate-100 dark:bg-slate-800 text-black dark:text-white'
            }`}
          >
            {pendingCount}
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={() => onChange('decisions')}
        className={`flex-1 sm:flex-initial px-4 h-[36px] flex items-center justify-center gap-2 rounded-[14px] font-semibold text-[13px] md:text-[14px] transition-all duration-200 cursor-pointer select-none border box-border ${
          activeSubTab === 'decisions'
            ? 'bg-[#4545E9] text-white border-[#3154D8] font-bold shadow-none'
            : 'bg-white dark:bg-slate-900 text-gray-800 dark:text-gray-200 border-[#D1D5DB] dark:border-slate-700 hover:bg-[#EEF2FF] dark:hover:bg-slate-800 hover:border-[#4545E9] hover:text-[#4545E9]'
        }`}
      >
        <CheckCircle2 className={`w-3.5 h-3.5 stroke-[2] ${activeSubTab === 'decisions' ? 'text-white' : ''}`} />
        <span>Recent Decisions</span>
      </button>
    </div>
  );
};
