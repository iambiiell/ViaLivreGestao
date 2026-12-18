import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { matchesNormalizedSearch } from '../utils/search';

export interface SearchableSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  searchText?: string;
  disabled?: boolean;
}

export interface SearchableSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyOptionLabel?: string;
  emptyMessage?: string;
  className?: string;
  buttonClassName?: string;
  disabled?: boolean;
  allowClear?: boolean;
  ariaLabel?: string;
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Selecione...',
  searchPlaceholder = 'Pesquisar por nome, código, documento...',
  emptyOptionLabel,
  emptyMessage = 'Nenhum cadastro encontrado para esta pesquisa.',
  className = '',
  buttonClassName = '',
  disabled = false,
  allowClear = false,
  ariaLabel
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number; openUp: boolean } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim();
    if (!q) return options;
    return options.filter((opt) =>
      matchesNormalizedSearch(q, opt.label, opt.sublabel, opt.searchText, opt.value)
    );
  }, [options, query]);

  const computeCoords = () => {
    const el = triggerRef.current;
    if (!el || typeof window === 'undefined') return null;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const panelMaxH = 320;
    const openUp = spaceBelow < Math.min(240, panelMaxH) && spaceAbove > spaceBelow;
    const minW = Math.max(rect.width, 280);
    const maxAllowedLeft = Math.max(8, window.innerWidth - minW - 8);
    const left = Math.min(Math.max(8, rect.left), maxAllowedLeft);

    return {
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left,
      width: Math.min(minW, window.innerWidth - 16),
      openUp
    };
  };

  const updatePosition = () => {
    const next = computeCoords();
    if (next) setCoords(next);
  };

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setHighlightedIndex(0);
    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
    }, 10);

    const handleScrollOrResize = () => updatePosition();
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        panelRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };

    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    document.addEventListener('mousedown', handleMouseDown);

    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
    }
  }, [isOpen]);

  const handleSelect = (val: string) => {
    onChange(val);
    setIsOpen(false);
  };

  const displayLabel = selectedOption
    ? selectedOption.label
    : emptyOptionLabel && !value
      ? emptyOptionLabel
      : placeholder;

  const isPlaceholderShown = !selectedOption && !(emptyOptionLabel && !value);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        filteredOptions.length === 0 ? 0 : Math.min(prev + 1, filteredOptions.length - 1)
      );
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.max(prev - 1, 0));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const targetOpt = filteredOptions[highlightedIndex];
      if (targetOpt && !targetOpt.disabled) {
        handleSelect(targetOpt.value);
      }
    }
  };

  useEffect(() => {
    if (!isOpen || !panelRef.current) return;
    const active = panelRef.current.querySelector(`[data-option-idx="${highlightedIndex}"]`) as HTMLElement | null;
    active?.scrollIntoView({ block: 'nearest' });
  }, [highlightedIndex, isOpen]);

  const dropdownPanel =
    isOpen && coords && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={panelRef}
            onKeyDown={handleKeyDown}
            style={{
              position: 'fixed',
              top: coords.openUp ? undefined : coords.top,
              bottom: coords.openUp ? window.innerHeight - coords.top : undefined,
              left: coords.left,
              width: coords.width,
              zIndex: 99999
            }}
            className="no-glass rounded-2xl border-2 border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-2xl overflow-hidden flex flex-col max-h-80"
          >
            <div className="p-2.5 border-b border-slate-100 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 flex items-center gap-2">
              <Search size={15} className="text-amber-500 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setHighlightedIndex(0);
                }}
                placeholder={searchPlaceholder}
                className="w-full bg-transparent text-xs font-bold text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                  title="Limpar pesquisa"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="overflow-y-auto p-1.5 space-y-0.5 flex-1">
              {emptyOptionLabel && !query.trim() && (
                <button
                  type="button"
                  onClick={() => handleSelect('')}
                  className={`w-full text-left px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2 transition-colors ${
                    value === ''
                      ? 'bg-amber-400/20 text-amber-800 dark:text-amber-300'
                      : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  <span className="truncate">{emptyOptionLabel}</span>
                  {value === '' && <Check size={14} className="shrink-0 text-amber-500" />}
                </button>
              )}

              {filteredOptions.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs font-semibold text-slate-400 dark:text-zinc-500">
                  {emptyMessage}
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === highlightedIndex;
                  return (
                    <button
                      key={`${opt.value}-${idx}`}
                      data-option-idx={idx}
                      type="button"
                      disabled={opt.disabled}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onClick={() => !opt.disabled && handleSelect(opt.value)}
                      className={`w-full text-left px-3 py-2 rounded-xl transition-colors flex items-center justify-between gap-2 ${
                        opt.disabled
                          ? 'opacity-45 cursor-not-allowed text-slate-400'
                          : isSelected
                            ? 'bg-amber-400/20 text-amber-900 dark:text-amber-200'
                            : isHighlighted
                              ? 'bg-slate-100 dark:bg-zinc-800 text-slate-900 dark:text-white'
                              : 'text-slate-800 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold truncate">{opt.label}</div>
                        {opt.sublabel && (
                          <div className="text-[10px] font-medium text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                            {opt.sublabel}
                          </div>
                        )}
                      </div>
                      {isSelected && <Check size={14} className="shrink-0 text-amber-500" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        onClick={() => {
          if (disabled) return;
          if (!isOpen) {
            setCoords(computeCoords());
            setIsOpen(true);
          } else {
            setIsOpen(false);
          }
        }}
        className={
          buttonClassName
            ? `${buttonClassName} flex items-center justify-between gap-2 text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed`
            : 'w-full px-5 py-4 rounded-2xl border-2 border-yellow-400 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-left font-bold text-sm flex items-center justify-between gap-2 outline-none focus:border-amber-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-slate-900 dark:text-zinc-100 cursor-pointer'
        }
      >
        <span className={`truncate flex-1 ${isPlaceholderShown ? 'text-slate-400 dark:text-zinc-500 font-semibold' : ''}`}>
          {displayLabel}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {allowClear && value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
              title="Limpar seleção"
            >
              <X size={13} />
            </span>
          )}
          <ChevronDown
            size={15}
            className={`text-slate-400 transition-transform ${isOpen ? 'rotate-180 text-amber-500' : ''}`}
          />
        </span>
      </button>
      {dropdownPanel}
    </div>
  );
};
