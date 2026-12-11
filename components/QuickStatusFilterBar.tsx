import React from 'react';
import { CheckCircle2, Layers, XCircle } from 'lucide-react';
import { QuickStatusFilter } from '../utils/statusFilter';

interface QuickStatusFilterBarProps {
  value: QuickStatusFilter;
  onChange: (next: QuickStatusFilter) => void;
  counts?: {
    all: number;
    active: number;
    inactive: number;
  };
  labels?: {
    all?: string;
    active?: string;
    inactive?: string;
  };
  compact?: boolean;
  className?: string;
}

export const QuickStatusFilterBar: React.FC<QuickStatusFilterBarProps> = ({
  value,
  onChange,
  counts,
  labels,
  compact = false,
  className = '',
}) => {
  const allLabel = labels?.all || 'Todos';
  const activeLabel = labels?.active || 'Ativos';
  const inactiveLabel = labels?.inactive || 'Inativos';

  const padClass = compact ? 'px-3 py-1.5 text-[9px]' : 'px-3.5 py-2 text-[10px]';

  return (
    <div
      role="group"
      aria-label="Filtro rápido de status"
      className={`inline-flex items-center bg-slate-100 dark:bg-zinc-800/90 p-1 rounded-2xl border border-slate-200 dark:border-zinc-700/80 gap-1 shrink-0 ${className}`}
    >
      <button
        type="button"
        onClick={() => onChange('ALL')}
        className={`${padClass} rounded-xl font-black uppercase tracking-wider transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
          value === 'ALL'
            ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm border border-slate-200/80 dark:border-zinc-700'
            : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
        }`}
      >
        <Layers size={compact ? 11 : 12} className="shrink-0" />
        <span>{allLabel}</span>
        {counts !== undefined && (
          <span className="tabular-nums opacity-75">({counts.all})</span>
        )}
      </button>

      <button
        type="button"
        onClick={() => onChange('ACTIVE')}
        className={`${padClass} rounded-xl font-black uppercase tracking-wider transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
          value === 'ACTIVE'
            ? 'bg-emerald-600 text-white shadow-sm'
            : 'text-slate-600 dark:text-zinc-400 hover:text-emerald-700 dark:hover:text-emerald-400'
        }`}
      >
        <CheckCircle2 size={compact ? 11 : 12} className="shrink-0" />
        <span>{activeLabel}</span>
        {counts !== undefined && (
          <span className="tabular-nums opacity-85">({counts.active})</span>
        )}
      </button>

      <button
        type="button"
        onClick={() => onChange('INACTIVE')}
        className={`${padClass} rounded-xl font-black uppercase tracking-wider transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
          value === 'INACTIVE'
            ? 'bg-rose-600 text-white shadow-sm'
            : 'text-slate-600 dark:text-zinc-400 hover:text-rose-700 dark:hover:text-rose-400'
        }`}
      >
        <XCircle size={compact ? 11 : 12} className="shrink-0" />
        <span>{inactiveLabel}</span>
        {counts !== undefined && (
          <span className="tabular-nums opacity-85">({counts.inactive})</span>
        )}
      </button>
    </div>
  );
};

export default QuickStatusFilterBar;
