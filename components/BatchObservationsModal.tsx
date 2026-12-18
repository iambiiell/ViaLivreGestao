import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckSquare,
  FileText,
  Layers,
  Loader2,
  Search,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { BusRoute, Company } from '../types';
import { compareRoutesLikeMainScreen } from '../utils/routeSort';
import { QuickStatusFilter, isRouteActive, matchesQuickStatus } from '../utils/statusFilter';
import { QuickStatusFilterBar } from './QuickStatusFilterBar';
import { SearchableSelect } from './SearchableSelect';
import { buildSearchText, matchesNormalizedSearch } from '../utils/search';

interface BatchObservationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  routes: BusRoute[];
  companies: Company[];
  initialObservation?: string;
  initialSelectedRouteIds?: string[];
  initialAutuanteFilter?: string;
  onApplyObservations: (
    routeIds: string[],
    observationText: string,
    mode: 'replace' | 'append'
  ) => Promise<void> | void;
  addToast?: (msg: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

export const BatchObservationsModal: React.FC<BatchObservationsModalProps> = ({
  isOpen,
  onClose,
  routes = [],
  companies = [],
  initialObservation = '',
  initialSelectedRouteIds = [],
  initialAutuanteFilter = '',
  onApplyObservations,
  addToast,
}) => {
  const [observationText, setObservationText] = useState(initialObservation);
  const [applyMode, setApplyMode] = useState<'replace' | 'append'>('replace');
  const [searchTerm, setSearchTerm] = useState('');
  const [companyFilter, setCompanyFilter] = useState(initialAutuanteFilter);
  const [statusFilter, setStatusFilter] = useState<QuickStatusFilter>('ALL');
  const [selectedRouteIds, setSelectedRouteIds] = useState<Set<string>>(new Set(initialSelectedRouteIds));
  const [isSaving, setIsSaving] = useState(false);

  const getResolvedObservation = (route: BusRoute): string => {
    const fromRoute = typeof route.schedule_observations === 'string' ? route.schedule_observations.trim() : '';
    if (fromRoute) return fromRoute;
    try {
      const saved = localStorage.getItem(`consimp_route_observations_${route.id}`);
      if (saved && saved.trim()) return saved.trim();
    } catch {}
    return '';
  };

  useEffect(() => {
    if (isOpen) {
      setObservationText(initialObservation || '');
      setSelectedRouteIds(new Set(initialSelectedRouteIds));
      setCompanyFilter(initialAutuanteFilter || '');
      setSearchTerm('');
      setStatusFilter('ALL');
      setApplyMode('replace');
    }
  }, [isOpen, initialObservation, initialSelectedRouteIds, initialAutuanteFilter]);

  const resolveAutuanteLabel = (route: BusRoute): string => {
    const linked =
      (route.empresa_autuante_id && companies.find(c => c.id === route.empresa_autuante_id)) ||
      (!route.empresa_autuante_id && route.company_id && companies.find(c => c.id === route.company_id)) ||
      null;
    return (
      linked?.nome_fantasia ||
      linked?.name ||
      linked?.razao_social ||
      route.empresa_autuante ||
      ''
    ).trim();
  };

  // Distinct existing observations so user can click to reuse an observation shared by other routes
  const existingDistinctObservations = useMemo(() => {
    const obsMap = new Map<string, number>();
    routes.forEach(r => {
      const txt = getResolvedObservation(r);
      if (txt) {
        obsMap.set(txt, (obsMap.get(txt) || 0) + 1);
      }
    });
    return Array.from(obsMap.entries())
      .map(([text, count]) => ({ text, count }))
      .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, 'pt-BR'));
  }, [routes]);

  const companyFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    companies.forEach(c => {
      const label = (c.nome_fantasia || c.name || c.razao_social || '').trim();
      if (c.id && label) map.set(c.id, label);
    });
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }, [companies]);

  const filteredRoutes = useMemo(() => {
    return routes
      .filter(r => {
        if (!matchesQuickStatus(isRouteActive(r), statusFilter)) return false;

        const autuanteName = resolveAutuanteLabel(r);
        if (companyFilter) {
          const matchesId =
            r.empresa_autuante_id === companyFilter ||
            r.company_id === companyFilter;
          const targetComp = companies.find(c => c.id === companyFilter);
          const compLabel = (
            targetComp?.nome_fantasia ||
            targetComp?.name ||
            targetComp?.razao_social ||
            ''
          ).toLowerCase();
          const matchesName =
            autuanteName.toLowerCase() === companyFilter.toLowerCase() ||
            (compLabel && autuanteName.toLowerCase() === compLabel);
          if (!matchesId && !matchesName) return false;
        }

        if (searchTerm.trim()) {
          const linkedComp = companies.find(c => c.id === r.empresa_autuante_id || c.id === r.company_id);
          if (
            !matchesNormalizedSearch(
              searchTerm,
              r.prefixo_linha,
              r.code,
              r.name,
              r.origin,
              r.destination,
              r.via1,
              r.via2,
              r.via3,
              ...(r.stops || []),
              autuanteName,
              linkedComp?.cnpj,
              linkedComp?.razao_social,
              getResolvedObservation(r)
            )
          ) {
            return false;
          }
        }

        return true;
      })
      .sort(compareRoutesLikeMainScreen);
  }, [routes, companies, searchTerm, companyFilter, statusFilter]);

  const statusCounts = useMemo(() => {
    const active = routes.filter(isRouteActive).length;
    return {
      all: routes.length,
      active,
      inactive: routes.length - active,
    };
  }, [routes]);

  const toggleRoute = (id: string) => {
    setSelectedRouteIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedRouteIds(prev => {
      const next = new Set(prev);
      filteredRoutes.forEach(r => next.add(r.id));
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedRouteIds(new Set());
  };

  const selectRoutesWithSameObservation = (obsText: string) => {
    const normalizedTarget = obsText.trim();
    if (!normalizedTarget) return;
    const matchedIds = routes
      .filter(r => getResolvedObservation(r) === normalizedTarget)
      .map(r => r.id);
    setObservationText(normalizedTarget);
    if (matchedIds.length > 0) {
      setSelectedRouteIds(new Set(matchedIds));
    }
  };

  const handleApply = async () => {
    const trimmed = observationText.trim();
    if (selectedRouteIds.size === 0) {
      addToast?.('Selecione pelo menos uma rota para aplicar a observação.', 'warning');
      return;
    }
    if (!trimmed && applyMode === 'append') {
      addToast?.('Digite uma observação para acrescentar às rotas selecionadas.', 'warning');
      return;
    }

    setIsSaving(true);
    try {
      await onApplyObservations(Array.from(selectedRouteIds), trimmed, applyMode);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[140] flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-slate-900/70 dark:bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-white dark:bg-zinc-950 w-full max-w-5xl rounded-[2.5rem] shadow-2xl border-2 border-amber-400 dark:border-zinc-800 flex flex-col max-h-[92vh] overflow-hidden">
        {/* Header */}
        <div className="p-5 sm:p-7 border-b border-slate-100 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center font-black shadow-sm shrink-0">
              <FileText size={20} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-xl font-black uppercase italic text-slate-900 dark:text-white leading-tight truncate">
                Observações Compartilhadas entre Rotas
              </h3>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mt-0.5">
                Aplique a mesma observação de grade horária para múltiplas rotas de uma só vez
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-xl transition-colors"
            aria-label="Fechar janela de observações em lote"
          >
            <X size={24} />
          </button>
        </div>

        {/* Observation Editor + Quick Reuse */}
        <div className="p-5 sm:p-6 border-b border-slate-100 dark:border-zinc-800 space-y-4 bg-white dark:bg-zinc-950 shrink-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label className="text-[10px] font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200">
              Texto da Observação Compartilhada
            </label>
            <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-zinc-900 p-1 rounded-xl border border-slate-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setApplyMode('replace')}
                className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase transition-all cursor-pointer ${
                  applyMode === 'replace'
                    ? 'bg-slate-900 dark:bg-amber-400 text-white dark:text-slate-950 shadow-sm'
                    : 'text-slate-500 dark:text-zinc-400'
                }`}
              >
                Definir / Substituir
              </button>
              <button
                type="button"
                onClick={() => setApplyMode('append')}
                className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase transition-all cursor-pointer ${
                  applyMode === 'append'
                    ? 'bg-slate-900 dark:bg-amber-400 text-white dark:text-slate-950 shadow-sm'
                    : 'text-slate-500 dark:text-zinc-400'
                }`}
              >
                Acrescentar às Existentes
              </button>
            </div>
          </div>

          <textarea
            rows={3}
            value={observationText}
            onChange={e => setObservationText(e.target.value)}
            placeholder="Digite a observação comum às rotas selecionadas (ex: Embarque na Plataforma 02 aos domingos e feriados • Chegar 15 min antes)."
            className="w-full px-4 py-3 bg-slate-50 dark:bg-zinc-900 border-2 border-slate-200 dark:border-zinc-800 focus:border-amber-400 rounded-2xl font-bold text-xs text-slate-900 dark:text-zinc-100 placeholder-slate-400 outline-none transition-colors resize-y min-h-[76px]"
          />

          {existingDistinctObservations.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[9px] font-black uppercase tracking-wider text-slate-400 dark:text-zinc-500 flex items-center gap-1.5">
                <Sparkles size={11} className="text-amber-500" /> Observações já cadastradas (clique para carregar e selecionar rotas):
              </p>
              <div className="flex flex-wrap gap-2 max-h-24 overflow-y-auto custom-scrollbar">
                {existingDistinctObservations.map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => selectRoutesWithSameObservation(item.text)}
                    className="text-left px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-900/40 border border-amber-200 dark:border-amber-800/60 text-[10px] font-bold text-slate-700 dark:text-amber-200 transition-colors max-w-xs truncate cursor-pointer"
                    title={`${item.text} (${item.count} rota(s))`}
                  >
                    <span className="font-black text-amber-700 dark:text-amber-400 mr-1.5 tabular-nums">
                      ({item.count})
                    </span>
                    {item.text}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Route Filters Toolbar */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-zinc-900/60 border-b border-slate-200 dark:border-zinc-800 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 shrink-0">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-0">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                placeholder="Buscar rota, linha ou observação..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-900 dark:text-zinc-100 outline-none focus:border-amber-400"
              />
            </div>

            <div className="relative min-w-[220px] flex items-center">
              <Building2 size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-amber-500 pointer-events-none z-10" />
              <div className="w-full">
                <SearchableSelect
                  value={companyFilter}
                  onChange={setCompanyFilter}
                  emptyOptionLabel="Todas as Empresas"
                  placeholder="Todas as Empresas"
                  searchPlaceholder="Pesquisar empresa ou CNPJ..."
                  buttonClassName="w-full pl-8 pr-4 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-800 dark:text-zinc-100 outline-none focus:border-amber-400 cursor-pointer"
                  options={companyFilterOptions.map(opt => {
                    const comp = companies.find(c => c.id === opt.value);
                    return {
                      value: opt.value,
                      label: opt.label,
                      sublabel: [comp?.razao_social, comp?.cnpj].filter(Boolean).join(' • ') || undefined,
                      searchText: buildSearchText(opt.label, comp?.name, comp?.nome_fantasia, comp?.razao_social, comp?.cnpj),
                    };
                  })}
                />
              </div>
            </div>

            <QuickStatusFilterBar
              value={statusFilter}
              onChange={setStatusFilter}
              counts={statusCounts}
              compact
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={selectAllFiltered}
              className="px-3 py-2 rounded-xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-[10px] font-black uppercase text-slate-700 dark:text-zinc-200 hover:border-amber-400 transition-colors cursor-pointer"
            >
              Selecionar Filtradas ({filteredRoutes.length})
            </button>
            <button
              type="button"
              onClick={clearSelection}
              className="px-3 py-2 rounded-xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-[10px] font-black uppercase text-slate-500 dark:text-zinc-400 hover:text-red-500 transition-colors cursor-pointer"
            >
              Limpar ({selectedRouteIds.size})
            </button>
          </div>
        </div>

        {/* Routes List */}
        <div className="flex-1 overflow-y-auto p-5 bg-slate-100/60 dark:bg-zinc-950/40 custom-scrollbar">
          {filteredRoutes.length === 0 ? (
            <div className="py-12 text-center">
              <Layers size={36} className="mx-auto text-slate-300 dark:text-zinc-700 mb-2" />
              <p className="text-xs font-black uppercase text-slate-400">Nenhuma rota encontrada com os filtros atuais</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredRoutes.map(route => {
                const isSelected = selectedRouteIds.has(route.id);
                const autuante = resolveAutuanteLabel(route);
                const currentObs = getResolvedObservation(route);

                return (
                  <button
                    key={route.id}
                    type="button"
                    onClick={() => toggleRoute(route.id)}
                    className={`p-4 rounded-2xl border-2 text-left transition-all flex flex-col justify-between cursor-pointer ${
                      isSelected
                        ? 'bg-amber-50/90 dark:bg-amber-950/30 border-amber-400 shadow-sm'
                        : 'bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-black text-xs px-2 py-0.5 rounded-lg bg-slate-900 text-yellow-400">
                            {route.prefixo_linha || 'S/P'}
                          </span>
                          {!isRouteActive(route) && (
                            <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">
                              Inativa
                            </span>
                          )}
                        </div>
                        <span className="shrink-0">
                          {isSelected ? (
                            <CheckSquare size={18} className="text-amber-500" />
                          ) : (
                            <Square size={18} className="text-slate-300 dark:text-zinc-600" />
                          )}
                        </span>
                      </div>

                      <p className="font-black text-xs uppercase italic text-slate-800 dark:text-zinc-100 leading-snug">
                        {route.origin} <span className="text-amber-500 not-italic font-sans">x</span> {route.destination}
                      </p>

                      {autuante && (
                        <p className="text-[10px] font-bold text-slate-500 dark:text-zinc-400 uppercase truncate mt-1">
                          {autuante}
                        </p>
                      )}
                    </div>

                    <div className="mt-3 pt-2 border-t border-slate-100 dark:border-zinc-800">
                      {currentObs ? (
                        <p className="text-[10px] font-medium text-blue-700 dark:text-blue-300 line-clamp-2" title={currentObs}>
                          Obs. atual: {currentObs}
                        </p>
                      ) : (
                        <p className="text-[10px] italic text-slate-400">Sem observação cadastrada</p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-5 sm:p-6 border-t border-slate-100 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <p className="text-xs font-bold text-slate-600 dark:text-zinc-400 tabular-nums">
            <span className="font-black text-slate-900 dark:text-white">{selectedRouteIds.size}</span> rota(s) selecionada(s)
          </p>
          <div className="flex items-center gap-3 w-full sm:w-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="flex-1 sm:flex-none px-6 py-3 rounded-2xl font-black uppercase text-[10px] tracking-widest text-slate-500 hover:text-slate-800 dark:hover:text-white transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={isSaving || selectedRouteIds.size === 0}
              className="flex-1 sm:flex-none px-7 py-3 bg-slate-900 dark:bg-amber-400 hover:bg-black dark:hover:bg-amber-500 text-amber-400 dark:text-slate-950 rounded-2xl font-black uppercase text-[10px] tracking-widest flex items-center justify-center gap-2 shadow-lg transition-all disabled:opacity-50 cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  <span>Aplicando...</span>
                </>
              ) : (
                <>
                  <FileText size={15} />
                  <span>
                    {observationText.trim()
                      ? `Aplicar em ${selectedRouteIds.size} Rota(s)`
                      : `Limpar em ${selectedRouteIds.size} Rota(s)`}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default BatchObservationsModal;
