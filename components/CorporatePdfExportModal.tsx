import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  CheckSquare,
  Download,
  FileText,
  Loader2,
  Square,
  X,
} from 'lucide-react';
import { BusRoute, Company, SystemSettings, Trip, User, Vehicle } from '../types';
import {
  CorporateDetailedReportSections,
  exportDetailedCorporateReportPdf,
  resolveCorporateProfile,
} from '../utils/corporatePdfExport';
import { exportDetailedCorporateReportDocx } from '../utils/corporateDocxExport';
import {
  QuickStatusFilter,
  isCompanyActive,
  isRouteActive,
  isTripActiveForStatusFilter,
  isUserActive,
  isVehicleActive,
  matchesQuickStatus,
} from '../utils/statusFilter';
import { QuickStatusFilterBar } from './QuickStatusFilterBar';
import { SearchableSelect } from './SearchableSelect';
import { buildSearchText } from '../utils/search';

interface CorporatePdfExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  trips: Trip[];
  routes: BusRoute[];
  vehicles: Vehicle[];
  users: User[];
  companies: Company[];
  systemSettings?: Partial<SystemSettings> | null;
  currentUser?: User | null;
  initialCompanyId?: string;
  initialStatusFilter?: QuickStatusFilter;
  addToast?: (msg: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

type PeriodPreset = 'today' | '7d' | '30d' | 'all' | 'custom';

export const CorporatePdfExportModal: React.FC<CorporatePdfExportModalProps> = ({
  isOpen,
  onClose,
  trips = [],
  routes = [],
  vehicles = [],
  users = [],
  companies = [],
  systemSettings,
  currentUser,
  initialCompanyId = '',
  initialStatusFilter = 'ALL',
  addToast,
}) => {
  const [companyId, setCompanyId] = useState<string>(initialCompanyId);
  const [statusFilter, setStatusFilter] = useState<QuickStatusFilter>(initialStatusFilter);
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('30d');
  const [customStart, setCustomStart] = useState<string>('');
  const [customEnd, setCustomEnd] = useState<string>('');
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [isExporting, setIsExporting] = useState(false);
  const [exportFormat, setExportFormat] = useState<'pdf' | 'docx' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [sections, setSections] = useState<CorporateDetailedReportSections>({
    executiveSummary: true,
    trips: true,
    routes: true,
    vehicles: true,
    collaborators: true,
    companies: false,
  });

  useEffect(() => {
    if (isOpen) {
      setCompanyId(initialCompanyId);
      setStatusFilter(initialStatusFilter);
      setErrorMsg(null);
    }
  }, [isOpen, initialCompanyId, initialStatusFilter]);

  const resolvedRange = useMemo(() => {
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];

    if (periodPreset === 'today') {
      return { start: todayStr, end: todayStr, label: 'Somente Hoje' };
    }
    if (periodPreset === '7d') {
      const d = new Date(today);
      d.setDate(d.getDate() - 6);
      return { start: d.toISOString().split('T')[0], end: todayStr, label: 'Últimos 7 dias' };
    }
    if (periodPreset === '30d') {
      const d = new Date(today);
      d.setDate(d.getDate() - 29);
      return { start: d.toISOString().split('T')[0], end: todayStr, label: 'Últimos 30 dias' };
    }
    if (periodPreset === 'custom') {
      return {
        start: customStart,
        end: customEnd,
        label:
          customStart && customEnd
            ? `${customStart.split('-').reverse().join('/')} a ${customEnd.split('-').reverse().join('/')}`
            : 'Período Personalizado',
      };
    }
    return { start: '', end: '', label: 'Todo o histórico' };
  }, [periodPreset, customStart, customEnd]);

  const corporatePreview = useMemo(
    () => resolveCorporateProfile(companies, companyId, systemSettings),
    [companies, companyId, systemSettings]
  );

  const counts = useMemo(() => {
    const routeMatchesCompany = (r?: BusRoute | null) =>
      !companyId || r?.company_id === companyId || r?.empresa_autuante_id === companyId;

    const tripsCount = trips.filter(t => {
      const r = routes.find(rt => rt.id === t.route_id);
      if (companyId && !routeMatchesCompany(r)) return false;
      if (!matchesQuickStatus(isTripActiveForStatusFilter(t, routes, companies), statusFilter)) return false;
      if (resolvedRange.start || resolvedRange.end) {
        const dStr = t.trip_date ? t.trip_date.split('T')[0] : '';
        if (!dStr) return false;
        if (resolvedRange.start && dStr < resolvedRange.start) return false;
        if (resolvedRange.end && dStr > resolvedRange.end) return false;
      }
      return true;
    }).length;

    const routesCount = routes.filter(
      r => routeMatchesCompany(r) && matchesQuickStatus(isRouteActive(r), statusFilter)
    ).length;

    const vehiclesCount = vehicles.filter(
      v => (!companyId || v.company_id === companyId) && matchesQuickStatus(isVehicleActive(v), statusFilter)
    ).length;

    const usersCount = users.filter(
      u =>
        u.role !== 'PASSENGER' &&
        (!companyId || u.company_id === companyId) &&
        matchesQuickStatus(isUserActive(u), statusFilter)
    ).length;

    const companiesCount = companies.filter(
      c => (!companyId || c.id === companyId) && matchesQuickStatus(isCompanyActive(c), statusFilter)
    ).length;

    return {
      trips: tripsCount,
      routes: routesCount,
      vehicles: vehiclesCount,
      users: usersCount,
      companies: companiesCount,
    };
  }, [trips, routes, vehicles, users, companies, companyId, statusFilter, resolvedRange]);

  const toggleSection = (key: keyof CorporateDetailedReportSections) => {
    setSections(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const hasAnySection = Object.values(sections).some(Boolean);

  const handleGenerate = async (format: 'pdf' | 'docx' = 'pdf') => {
    if (!hasAnySection) {
      setErrorMsg(`Selecione pelo menos uma seção de dados para incluir no ${format.toUpperCase()}.`);
      return;
    }

    setErrorMsg(null);
    setIsExporting(true);
    setExportFormat(format);
    try {
      const payload = {
        trips,
        routes,
        vehicles,
        users,
        companies,
        systemSettings,
        currentUser,
        companyId,
        statusFilter,
        dateStart: resolvedRange.start,
        dateEnd: resolvedRange.end,
        periodLabel: resolvedRange.label,
        sections,
        orientation,
      };
      const result =
        format === 'docx'
          ? await exportDetailedCorporateReportDocx(payload)
          : await exportDetailedCorporateReportPdf(payload);

      addToast?.(
        `${format === 'docx' ? 'Documento DOCX editável' : 'PDF corporativo'} "${result.fileName}" exportado com sucesso.`,
        'success'
      );
      onClose();
    } catch (err) {
      console.error(`Erro ao gerar ${format.toUpperCase()} corporativo:`, err);
      const message = `Não foi possível gerar o ${format.toUpperCase()} corporativo. Tente novamente.`;
      setErrorMsg(message);
      addToast?.(message, 'error');
    } finally {
      setIsExporting(false);
      setExportFormat(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-slate-900/70 dark:bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-white dark:bg-zinc-950 w-full max-w-4xl rounded-[2.5rem] shadow-2xl border-2 border-yellow-400/80 dark:border-zinc-800 flex flex-col max-h-[92vh] overflow-hidden">
        {/* Header */}
        <div className="p-6 sm:p-8 border-b border-slate-100 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-slate-900 dark:bg-yellow-400 text-yellow-400 dark:text-slate-950 flex items-center justify-center shadow-md shrink-0">
              <FileText size={22} />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white uppercase italic leading-tight truncate">
                Exportar Relatório Corporativo
              </h3>
              <p className="text-[10px] font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mt-0.5">
                Dados detalhados estruturados em PDF ou DOCX editável com cabeçalho oficial
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-xl transition-colors"
            aria-label="Fechar janela de exportação"
          >
            <X size={24} />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 sm:p-8 space-y-6 overflow-y-auto custom-scrollbar flex-1">
          {errorMsg && (
            <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-bold">
              {errorMsg}
            </div>
          )}

          {/* Corporate Header Preview */}
          <div className="rounded-3xl bg-slate-900 text-white p-5 border-b-4 border-yellow-400 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-12 h-12 rounded-xl bg-white p-1.5 flex items-center justify-center shrink-0 overflow-hidden">
                  {corporatePreview.logoUrl ? (
                    <img
                      src={corporatePreview.logoUrl}
                      alt={corporatePreview.tradeName}
                      className="w-full h-full object-contain"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <Building2 size={22} className="text-slate-900" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-[9px] font-black uppercase tracking-widest text-yellow-400">
                    Prévia do Cabeçalho Corporativo
                  </p>
                  <p className="text-sm font-black uppercase truncate">{corporatePreview.tradeName}</p>
                  <p className="text-[10px] text-slate-300 truncate">
                    {[corporatePreview.cnpj ? `CNPJ: ${corporatePreview.cnpj}` : null, corporatePreview.addressLine]
                      .filter(Boolean)
                      .join(' • ') || corporatePreview.displayName}
                  </p>
                </div>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <p className="text-[9px] font-bold text-slate-400 uppercase">Responsável pela Emissão</p>
                <p className="text-xs font-black text-white">
                  {currentUser?.full_name || currentUser?.name || 'Gestor Operacional'}
                </p>
              </div>
            </div>
          </div>

          {/* Escopo: Empresa e Status */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Empresa / Escopo Corporativo
              </label>
              <div className="relative flex items-center">
                <Building2
                  size={16}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-yellow-600 pointer-events-none z-10"
                />
                <div className="w-full">
                  <SearchableSelect
                    value={companyId}
                    onChange={setCompanyId}
                    emptyOptionLabel={`Todo o Grupo (${companies.length} empresas)`}
                    placeholder={`Todo o Grupo (${companies.length} empresas)`}
                    searchPlaceholder="Pesquisar empresa por nome, razão social ou CNPJ..."
                    buttonClassName="w-full pl-10 pr-4 py-3 rounded-2xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-xs font-black uppercase text-slate-900 dark:text-zinc-100 outline-none focus:border-yellow-400"
                    options={companies.map(c => ({
                      value: c.id,
                      label: c.nome_fantasia || c.name,
                      sublabel: [c.razao_social, c.cnpj].filter(Boolean).join(' • ') || undefined,
                      searchText: buildSearchText(c.name, c.nome_fantasia, c.razao_social, c.cnpj),
                    }))}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Filtro de Status dos Registros
              </label>
              <QuickStatusFilterBar
                value={statusFilter}
                onChange={setStatusFilter}
                className="w-full justify-between"
              />
            </div>
          </div>

          {/* Período e Orientação */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-end">
            <div className="lg:col-span-2 space-y-1.5">
              <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Período das Viagens e Receitas
              </label>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'today', label: 'Hoje' },
                  { id: '7d', label: '7 Dias' },
                  { id: '30d', label: '30 Dias' },
                  { id: 'all', label: 'Todo Período' },
                  { id: 'custom', label: 'Personalizado' },
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPeriodPreset(opt.id as PeriodPreset)}
                    className={`px-3.5 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                      periodPreset === opt.id
                        ? 'bg-yellow-400 text-slate-950 shadow-sm'
                        : 'bg-slate-100 dark:bg-zinc-900 text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-zinc-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Orientação da Página
              </label>
              <div className="flex bg-slate-100 dark:bg-zinc-900 p-1 rounded-2xl border border-slate-200 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setOrientation('landscape')}
                  className={`flex-1 py-2 rounded-xl text-[10px] font-black uppercase transition-all cursor-pointer ${
                    orientation === 'landscape'
                      ? 'bg-slate-900 dark:bg-zinc-800 text-white shadow-sm'
                      : 'text-slate-500 dark:text-zinc-400'
                  }`}
                >
                  Paisagem
                </button>
                <button
                  type="button"
                  onClick={() => setOrientation('portrait')}
                  className={`flex-1 py-2 rounded-xl text-[10px] font-black uppercase transition-all cursor-pointer ${
                    orientation === 'portrait'
                      ? 'bg-slate-900 dark:bg-zinc-800 text-white shadow-sm'
                      : 'text-slate-500 dark:text-zinc-400'
                  }`}
                >
                  Retrato
                </button>
              </div>
            </div>
          </div>

          {periodPreset === 'custom' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 dark:bg-zinc-900 p-4 rounded-2xl border border-slate-200 dark:border-zinc-800">
              <div>
                <label className="block text-[9px] font-black uppercase text-slate-500 dark:text-zinc-400 mb-1">
                  Data Inicial
                </label>
                <div className="relative">
                  <Calendar size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="date"
                    value={customStart}
                    onChange={e => setCustomStart(e.target.value)}
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs font-bold text-slate-900 dark:text-zinc-100"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[9px] font-black uppercase text-slate-500 dark:text-zinc-400 mb-1">
                  Data Final
                </label>
                <div className="relative">
                  <Calendar size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="date"
                    value={customEnd}
                    onChange={e => setCustomEnd(e.target.value)}
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs font-bold text-slate-900 dark:text-zinc-100"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Sections Selection */}
          <div className="space-y-2.5">
            <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Seções Detalhadas Incluídas no Documento
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                {
                  key: 'executiveSummary' as const,
                  title: 'Resumo Executivo (KPIs)',
                  countLabel: 'Indicadores gerais',
                },
                {
                  key: 'trips' as const,
                  title: 'Viagens e Faturamento',
                  countLabel: `${counts.trips} viagem(ns)`,
                },
                {
                  key: 'routes' as const,
                  title: 'Itinerários e Tarifas',
                  countLabel: `${counts.routes} rota(s)`,
                },
                {
                  key: 'vehicles' as const,
                  title: 'Frota de Ônibus',
                  countLabel: `${counts.vehicles} veículo(s)`,
                },
                {
                  key: 'collaborators' as const,
                  title: 'Quadro de Colaboradores',
                  countLabel: `${counts.users} colaborador(es)`,
                },
                {
                  key: 'companies' as const,
                  title: 'Empresas Cadastradas',
                  countLabel: `${counts.companies} empresa(s)`,
                },
              ].map(item => {
                const checked = sections[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => toggleSection(item.key)}
                    className={`p-4 rounded-2xl border-2 text-left transition-all flex items-start gap-3 cursor-pointer ${
                      checked
                        ? 'bg-yellow-50/70 dark:bg-yellow-950/20 border-yellow-400 text-slate-900 dark:text-white shadow-sm'
                        : 'bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400 hover:border-slate-300'
                    }`}
                  >
                    <span className={`mt-0.5 shrink-0 ${checked ? 'text-yellow-600 dark:text-yellow-400' : 'text-slate-400'}`}>
                      {checked ? <CheckSquare size={18} /> : <Square size={18} />}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-black uppercase leading-tight">{item.title}</p>
                      <p className="text-[10px] font-bold text-slate-500 dark:text-zinc-400 mt-1 tabular-nums">
                        {item.countLabel}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-6 sm:p-8 border-t border-slate-100 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 flex flex-col sm:flex-row items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            className="w-full sm:w-auto px-6 py-3.5 rounded-2xl font-black uppercase text-[10px] tracking-widest text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-white transition-colors"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => handleGenerate('docx')}
            disabled={isExporting || !hasAnySection}
            className="w-full sm:w-auto px-6 py-3.5 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-black uppercase text-[10px] tracking-widest flex items-center justify-center gap-2 shadow-xl transition-all disabled:opacity-50 cursor-pointer"
          >
            {isExporting && exportFormat === 'docx' ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>Gerando DOCX...</span>
              </>
            ) : (
              <>
                <FileText size={16} />
                <span>Exportar DOCX (Editável)</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleGenerate('pdf')}
            disabled={isExporting || !hasAnySection}
            className="w-full sm:w-auto px-8 py-3.5 bg-slate-900 dark:bg-yellow-400 hover:bg-black dark:hover:bg-yellow-500 text-yellow-400 dark:text-slate-950 rounded-2xl font-black uppercase text-[10px] tracking-widest flex items-center justify-center gap-2 shadow-xl transition-all disabled:opacity-50 cursor-pointer"
          >
            {isExporting && exportFormat === 'pdf' ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>Gerando PDF...</span>
              </>
            ) : (
              <>
                <Download size={16} />
                <span>Gerar PDF Corporativo</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default CorporatePdfExportModal;
