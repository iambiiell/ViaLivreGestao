
import React, { useMemo, useState, useEffect, useRef } from 'react';
import { Trip, BusRoute, Company, User, PassengerDetails, TicketSale, IssueReport, DriverLog, Vehicle, SystemSettings } from '../types';
import { FileText, Search, Building2, UserCircle, Download, Printer, TrendingUp, DollarSign, X, Clock, MapPin, Bus, ShieldAlert, CheckCircle2, AlertTriangle, ArrowRight, Wallet, History, Users, Loader2, Calendar, ClipboardList, Wrench, BarChart as BarChartIcon, LayoutGrid, PieChart as PieChartIcon, BarChart3, Layers, Award, Route as RouteIcon, Briefcase } from 'lucide-react';
import { db } from '../services/database';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, PieChart, Pie, Cell } from 'recharts';
import SchedulePoster from './SchedulePoster';
import { formatDate, formatDateTime } from '../utils/dateFormatter';
import { toNum, formatFixed } from '../utils/number';
import { exportElementWithCorporateHeaderToPDF } from '../utils/corporatePdfExport';
import { CorporatePdfExportModal } from './CorporatePdfExportModal';
import TimetableExportModal from './TimetableExportModal';
import { QuickStatusFilterBar } from './QuickStatusFilterBar';
import { QuickStatusFilter, getQuickStatusLabel, isTripActiveForStatusFilter, matchesQuickStatus } from '../utils/statusFilter';
import { SearchableSelect } from './SearchableSelect';
import { buildSearchText, matchesNormalizedSearch } from '../utils/search';
import { ReportPerformancePanel } from './ReportPerformancePanel';
import { Activity } from 'lucide-react';

interface ReportManagerProps {
  trips: Trip[];
  routes: BusRoute[];
  companies: Company[];
  users: User[];
  vehicles?: Vehicle[];
  systemSettings?: Partial<SystemSettings> | null;
  currentUser: User | null;
  onDeleteTrip: (id: string) => void;
  addToast?: (msg: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

const COLORS = ['#FACC15', '#10B981', '#3B82F6', '#8B5CF6', '#EC4899', '#F43F5E', '#14B8A6'];
const CHART_PALETTE = ['#EAB308', '#10B981', '#3B82F6', '#8B5CF6', '#EC4899', '#06B6D4', '#F97316', '#14B8A6', '#6366F1', '#84CC16'];

const formatDateBr = (dateStr: string) => formatDate(dateStr);
const formatDateTimeBr = (dateStr: string) => formatDateTime(dateStr);

const ReportManager: React.FC<ReportManagerProps> = ({
  trips = [],
  routes = [],
  companies = [],
  users = [],
  vehicles = [],
  systemSettings,
  currentUser,
  onDeleteTrip,
  addToast,
}) => {
  const [activeTab, setActiveTab] = useState<'revenue' | 'performance' | 'daily-logs' | 'maintenance' | 'schedules'>('revenue');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterDate, setFilterDate] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<QuickStatusFilter>('ALL');
  const [isCorporatePdfModalOpen, setIsCorporatePdfModalOpen] = useState(false);
  const [isTimetableExportOpen, setIsTimetableExportOpen] = useState(false);
  const [selectedTrip, setSelectedTrip] = useState<Trip | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string>('');
  const [tripSales, setTripSales] = useState<TicketSale[]>([]);
  const [tripIssues, setTripIssues] = useState<IssueReport[]>([]);
  const [dailyLogs, setDailyLogs] = useState<DriverLog[]>([]);
  const [maintenanceIssues, setMaintenanceIssues] = useState<IssueReport[]>([]);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  
  // New State for Detailed Download
  const [isDownloadModalOpen, setIsDownloadModalOpen] = useState(false);
  const [downloadPeriod, setDownloadPeriod] = useState({ start: '', end: '' });
  const [allTicketSales, setAllTicketSales] = useState<TicketSale[]>([]);

  // States for Interactive Recharts Revenue Analytics
  const [revenueDimension, setRevenueDimension] = useState<'line' | 'category' | 'driver' | 'daily'>('line');
  const [revenueChartType, setRevenueChartType] = useState<'bar' | 'pie'>('bar');
  const detailedReportRef = useRef<HTMLDivElement>(null);
  const dossierRef = useRef<HTMLDivElement>(null);

  // States and Refs for Current Active Tab Export to PDF
  const [isExportingPDF, setIsExportingPDF] = useState(false);
  const tabRevenueRef = useRef<HTMLDivElement>(null);
  const tabPerformanceRef = useRef<HTMLDivElement>(null);
  const tabDailyLogsRef = useRef<HTMLDivElement>(null);
  const tabMaintenanceRef = useRef<HTMLDivElement>(null);
  const tabSchedulesRef = useRef<HTMLDivElement>(null);

  const getActiveRef = () => {
    switch (activeTab) {
      case 'revenue': return tabRevenueRef;
      case 'performance': return tabPerformanceRef;
      case 'daily-logs': return tabDailyLogsRef;
      case 'maintenance': return tabMaintenanceRef;
      case 'schedules': return tabSchedulesRef;
      default: return null;
    }
  };

  const handleExportTabToPDF = async () => {
    const activeRef = getActiveRef();
    if (!activeRef || !activeRef.current) {
      addToast?.('Nenhum conteúdo para exportar nessa aba.', 'warning');
      return;
    }

    setIsExportingPDF(true);
    try {
      const tabTitles: Record<string, string> = {
        revenue: 'Relatório de Receita e Faturamento',
        performance: 'Indicadores de Pontualidade e Quilometragem',
        'daily-logs': 'Diário de Bordo Operacional',
        maintenance: 'Ocorrências e Manutenção',
        schedules: 'Quadro Oficial de Horários',
      };
      const tabLabels: Record<string, string> = {
        revenue: 'Receita_e_Faturamento',
        performance: 'Pontualidade_e_KM',
        'daily-logs': 'Diario_de_Bordo',
        maintenance: 'Ocorrencias_e_Manutencao',
        schedules: 'Quadro_de_Horarios',
      };
      const activeLabel = tabLabels[activeTab] || activeTab;
      const filterParts = [
        `Status: ${getQuickStatusLabel(statusFilter)}`,
        filterDate ? `Data: ${formatDateBr(filterDate)}` : null,
        searchTerm.trim() ? `Busca: "${searchTerm.trim()}"` : null,
      ].filter(Boolean);

      await exportElementWithCorporateHeaderToPDF(activeRef.current, {
        fileName: `relatorio_${activeLabel}_${new Date().toISOString().split('T')[0]}.pdf`,
        title: tabTitles[activeTab] || 'Relatório Operacional',
        filterSummary: filterParts.join(' • '),
        companies,
        systemSettings,
        currentUser,
      });
      addToast?.('Relatório PDF com cabeçalho corporativo exportado!', 'success');
    } catch (e) {
      console.error('Erro ao exportar PDF:', e);
      addToast?.('Houve um erro técnico ao gerar o arquivo PDF.', 'error');
    } finally {
      setIsExportingPDF(false);
    }
  };

  useEffect(() => {
    const handleCloseAll = () => {
      setSelectedTrip(null);
      setIsDownloadModalOpen(false);
    };
    window.addEventListener('close-all-modals', handleCloseAll);
    return () => window.removeEventListener('close-all-modals', handleCloseAll);
  }, []);

  const isFiscal = currentUser?.role === 'FISCAL';

  useEffect(() => {
    if (activeTab === 'daily-logs' || activeTab === 'performance') {
        loadDailyLogs();
    } else if (activeTab === 'maintenance') {
        loadMaintenanceIssues();
    } else if (activeTab === 'revenue') {
        loadAllSales();
    }
  }, [activeTab]);

  const loadAllSales = async () => {
      try {
          const sales = await db.getSales();
          setAllTicketSales(sales);
      } catch (e) {
          console.error(e);
      }
  };

  useEffect(() => {
    if (selectedTrip) {
      loadTripDetails(selectedTrip.id);
    } else {
      setTripSales([]);
      setTripIssues([]);
    }
  }, [selectedTrip]);

  const loadDailyLogs = async () => {
      setIsLoadingDetails(true);
      try {
          const logs = await db.fetchAll<DriverLog>('driver_logs');
          setDailyLogs(logs);
      } catch (e) {
          console.error(e);
      } finally {
          setIsLoadingDetails(false);
      }
  };

  const loadMaintenanceIssues = async () => {
      setIsLoadingDetails(true);
      try {
          const issues = await db.fetchAll<IssueReport>('occurrences');
          setMaintenanceIssues(issues);
      } catch (e) {
          console.error(e);
      } finally {
          setIsLoadingDetails(false);
      }
  };

  const loadTripDetails = async (tripId: string) => {
    setIsLoadingDetails(true);
    try {
      const [sales, issues] = await Promise.all([
        db.getSales(),
        db.getReports()
      ]);
      setTripSales(sales.filter(s => s.trip_id === tripId));
      setTripIssues(issues.filter(i => i.trip_id === tripId));
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoadingDetails(false);
    }
  };

  const calculateRevenue = (trip: Trip) => {
    const route = routes.find(r => r.id === trip.route_id);
    if (!route) return { total: 0 };
    let total = 0;
    Object.entries(trip.passengers || {}).forEach(([sec, p]) => {
        const pd = p as PassengerDetails;
        const rawFare = sec === 'default' ? route.price : (route.sections?.find(s => s.name === sec)?.price ?? route.price);
        const fare = toNum(rawFare);
        total += (toNum(pd.pagantes) + toNum(pd.vale_transporte)) * fare + (toNum(pd.imp_card) * fare * 0.7);
    });
    return { total };
  };

  const tripStatusCounts = useMemo(() => {
    const active = trips.filter(t => (!isFiscal || t.fiscal_id === currentUser?.id) && isTripActiveForStatusFilter(t)).length;
    const total = trips.filter(t => !isFiscal || t.fiscal_id === currentUser?.id).length;
    return {
      all: total,
      active,
      inactive: total - active,
    };
  }, [trips, isFiscal, currentUser]);

  const filteredData = useMemo(() => {
      return trips.filter(t => {
          if (isFiscal && t.fiscal_id !== currentUser?.id) return false;
          if (!matchesQuickStatus(isTripActiveForStatusFilter(t), statusFilter)) return false;
          const route = routes.find(r => r.id === t.route_id);
          const comp = companies.find(c => c.id === route?.company_id);
          const veh = vehicles.find(v => v.prefix === t.bus_number);
          const matchesDate = !filterDate || t.trip_date === filterDate;
          const matchesSearch = !searchTerm.trim() ||
            matchesNormalizedSearch(
              searchTerm,
              t.driver_name,
              t.conductor_name,
              t.bus_number,
              veh?.plate,
              veh?.model,
              route?.prefixo_linha,
              route?.code,
              route?.name,
              route?.origin,
              route?.destination,
              comp?.nome_fantasia,
              comp?.name,
              comp?.razao_social,
              comp?.cnpj,
              t.status
            );
          
          return matchesDate && matchesSearch;
      }).sort((a,b) => a.trip_date.localeCompare(b.trip_date)); 
  }, [trips, routes, companies, vehicles, isFiscal, currentUser, searchTerm, filterDate, statusFilter]);

  const filteredLogs = useMemo(() => {
      return dailyLogs.filter(log => {
          const matchesDate = !filterDate || log.created_at.startsWith(filterDate);
          return matchesDate;
      }).sort((a,b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }, [dailyLogs, filterDate]);

  const filteredMaintenance = useMemo(() => {
      return maintenanceIssues.filter(issue => {
          const matchesDate = !filterDate || issue.timestamp.startsWith(filterDate);
          const matchesSearch = !searchTerm.trim() || matchesNormalizedSearch(
            searchTerm,
            issue.description,
            (issue as any).bus_number,
            (issue as any).driver_name,
            (issue as any).category,
            (issue as any).status
          );
          return matchesDate && matchesSearch;
      }).sort((a,b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [maintenanceIssues, filterDate, searchTerm]);

  const stats = useMemo(() => {
      let pax = 0; let rev = 0;
      filteredData.forEach(t => {
          rev += toNum(calculateRevenue(t).total);
          Object.values(t.passengers || {}).forEach(p => {
              const pd = p as PassengerDetails;
              pax += toNum(pd.pagantes) + toNum(pd.vale_transporte) + toNum(pd.imp_card) + toNum(pd.gratuitos);
          });
      });
      return { pax, rev, trips: filteredData.length };
  }, [filteredData, routes]);

  // Comprehensive calculation for recharts daily revenue by line or collaborator category
  const revenueChartData = useMemo(() => {
    let totalRevenue = 0;
    const lineMap: Record<string, { name: string; value: number; count: number; pax: number }> = {};
    const categoryMap: Record<string, { name: string; value: number; count: number; pax: number }> = {
      'Motoristas': { name: 'Motoristas', value: 0, count: 0, pax: 0 },
      'Fiscais de Pátio': { name: 'Fiscais de Pátio', value: 0, count: 0, pax: 0 },
      'Cobradores': { name: 'Cobradores', value: 0, count: 0, pax: 0 },
      'Outros Operacionais': { name: 'Outros Operacionais', value: 0, count: 0, pax: 0 },
    };
    const driverMap: Record<string, { name: string; value: number; count: number; pax: number }> = {};
    const dailyMap: Record<string, { name: string; date: string; value: number; count: number; pax: number }> = {};

    filteredData.forEach(t => {
      const rev = calculateRevenue(t).total;
      totalRevenue += rev;

      let paxCount = 0;
      Object.values(t.passengers || {}).forEach(p => {
        const pd = p as PassengerDetails;
        paxCount += (pd.pagantes || 0) + (pd.vale_transporte || 0) + (pd.imp_card || 0) + (pd.gratuitos || 0);
      });

      // 1. Agrupamento por Linha / Rota
      const route = routes.find(r => r.id === t.route_id);
      const lineKey = route ? (route.prefixo_linha ? `[${route.prefixo_linha}] ${route.destination}` : `${route.origin} ➔ ${route.destination}`) : 'Linha Geral';
      if (!lineMap[lineKey]) {
        lineMap[lineKey] = { name: lineKey, value: 0, count: 0, pax: 0 };
      }
      lineMap[lineKey].value += rev;
      lineMap[lineKey].count += 1;
      lineMap[lineKey].pax += paxCount;

      // 2. Agrupamento por Categoria de Colaborador (Motoristas vs Fiscais vs Cobradores)
      const userMatch = users.find(u => u.name === t.driver_name || u.full_name === t.driver_name || u.id === t.driver_id);
      let cat = 'Motoristas';
      if (t.conductor_name || t.conductor_id) {
        cat = 'Cobradores';
      } else if (t.fiscal_id || t.fiscal_name || userMatch?.role === 'FISCAL') {
        cat = 'Fiscais de Pátio';
      } else if (userMatch?.role === 'DRIVER') {
        cat = 'Motoristas';
      }
      if (!categoryMap[cat]) {
        categoryMap[cat] = { name: cat, value: 0, count: 0, pax: 0 };
      }
      categoryMap[cat].value += rev;
      categoryMap[cat].count += 1;
      categoryMap[cat].pax += paxCount;

      // 3. Agrupamento por Motorista / Colaborador Individual
      const driverKey = t.driver_name || 'Motorista Não Identificado';
      if (!driverMap[driverKey]) {
        driverMap[driverKey] = { name: driverKey, value: 0, count: 0, pax: 0 };
      }
      driverMap[driverKey].value += rev;
      driverMap[driverKey].count += 1;
      driverMap[driverKey].pax += paxCount;

      // 4. Agrupamento Diário Cronológico
      const dayKey = t.trip_date || 'Data';
      if (!dailyMap[dayKey]) {
        dailyMap[dayKey] = { name: formatDateBr(dayKey), date: dayKey, value: 0, count: 0, pax: 0 };
      }
      dailyMap[dayKey].value += rev;
      dailyMap[dayKey].count += 1;
      dailyMap[dayKey].pax += paxCount;
    });

    const linesList = Object.values(lineMap).sort((a, b) => b.value - a.value);
    const categoryList = Object.values(categoryMap).filter(c => c.value > 0).sort((a, b) => b.value - a.value);
    const driversList = Object.values(driverMap).sort((a, b) => b.value - a.value).slice(0, 10);
    const dailyList = Object.values(dailyMap).sort((a, b) => a.date.localeCompare(b.date));

    let currentList: { name: string; value: number; count: number; pax: number }[] = [];
    switch (revenueDimension) {
      case 'line':
        currentList = linesList;
        break;
      case 'category':
        currentList = categoryList.length > 0 ? categoryList : [{ name: 'Motoristas Operacionais', value: totalRevenue, count: filteredData.length, pax: stats.pax }];
        break;
      case 'driver':
        currentList = driversList;
        break;
      case 'daily':
        currentList = dailyList;
        break;
    }

    return {
      totalRevenue,
      currentList,
      linesList,
      categoryList,
      driversList,
      dailyList,
      topItem: currentList[0] || null
    };
  }, [filteredData, routes, users, revenueDimension, stats.pax]);

  const getPunctualityStatus = (trip: Trip) => {
    if (!trip.actual_start_time) return { label: 'Não Iniciada', color: 'text-slate-400' };
    
    const planned = trip.departure_time;
    const actual = trip.actual_start_time;
    
    if (actual < planned) return { label: 'Adiantado', color: 'text-blue-500' };
    if (actual === planned) return { label: 'No Horário', color: 'text-emerald-500' };
    return { label: 'Atrasado', color: 'text-red-500' };
  };

  const handleDownloadDossier = async () => {
    if (!selectedTrip || !dossierRef.current) return;
    setIsDownloading(true);
    try {
      await exportElementWithCorporateHeaderToPDF(dossierRef.current, {
        fileName: `auditoria_viagem_${selectedTrip.id.slice(-6).toUpperCase()}.pdf`,
        title: `Dossiê de Viagem #${selectedTrip.id.slice(-6).toUpperCase()}`,
        filterSummary: `Data: ${formatDateBr(selectedTrip.trip_date)} • VTR #${selectedTrip.bus_number}`,
        orientation: 'portrait',
        companies,
        systemSettings,
        currentUser,
      });
      addToast?.('Dossiê de viagem exportado em PDF!', 'success');
    } catch (e) {
      console.error(e);
      addToast?.('Erro ao gerar o PDF do dossiê.', 'error');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleDetailedDownload = async () => {
    if (!downloadPeriod.start || !downloadPeriod.end || !detailedReportRef.current) return;
    setIsDownloading(true);
    try {
      await exportElementWithCorporateHeaderToPDF(detailedReportRef.current, {
        fileName: `relatorio_consolidado_${downloadPeriod.start}_a_${downloadPeriod.end}.pdf`,
        title: 'Relatório de Desempenho Operacional',
        filterSummary: `Período: ${formatDateBr(downloadPeriod.start)} a ${formatDateBr(downloadPeriod.end)}`,
        orientation: 'landscape',
        companies,
        systemSettings,
        currentUser,
      });
      setIsDownloadModalOpen(false);
      addToast?.('Relatório consolidado exportado em PDF!', 'success');
    } catch (e) {
      console.error(e);
      addToast?.('Erro ao gerar o PDF consolidado.', 'error');
    } finally {
      setIsDownloading(false);
    }
  };

  // Data for Consolidated Report
  const consolidatedData = useMemo(() => {
      if (!downloadPeriod.start || !downloadPeriod.end) return null;
      
      const periodTrips = trips.filter(t => t.trip_date >= downloadPeriod.start && t.trip_date <= downloadPeriod.end);
      let totalRev = 0;
      let totalPax = 0;
      const dailyRevenue: Record<string, number> = {};
      const linePax: Record<string, number> = {};
      const timePax: Record<string, number> = {};
      const payments: Record<string, { total: number; count: number }> = {
          'DINHEIRO': { total: 0, count: 0 },
          'PIX': { total: 0, count: 0 },
          'CREDITO': { total: 0, count: 0 },
          'DEBITO': { total: 0, count: 0 },
          'IMPCARD': { total: 0, count: 0 },
          'VALE_TRANSPORTE': { total: 0, count: 0 },
      };

      periodTrips.forEach(t => {
          const rev = toNum(calculateRevenue(t).total);
          totalRev += rev;
          dailyRevenue[t.trip_date] = toNum(dailyRevenue[t.trip_date]) + rev;

          const route = routes.find(r => r.id === t.route_id);
          const lineName = route ? `${route.prefixo_linha} - ${route.destination}` : 'Desconhecida';
          
          let tripPax = 0;
          Object.values(t.passengers || {}).forEach(p => {
              const pd = p as PassengerDetails;
              const count = toNum(pd.pagantes) + toNum(pd.vale_transporte) + toNum(pd.imp_card) + toNum(pd.gratuitos);
              tripPax += count;
              totalPax += count;
          });

          linePax[lineName] = toNum(linePax[lineName]) + tripPax;
          timePax[t.departure_time] = toNum(timePax[t.departure_time]) + tripPax;

          // Payments from allTicketSales for this trip or fallback to trip totals
          const sales = allTicketSales.filter(s => s.trip_id === t.id);
          if (sales.length > 0) {
            sales.forEach(s => {
                const normM = (s.payment_method || 'DINHEIRO').toUpperCase().replace(/[ ]/g, '_');
                if (!payments[normM]) {
                  payments[normM] = { total: 0, count: 0 };
                }
                payments[normM].total += toNum(s.total_price);
                payments[normM].count += 1;
            });
          } else if (t.payment_breakdown && Object.keys(t.payment_breakdown).length > 0) {
            Object.entries(t.payment_breakdown).forEach(([method, amt]) => {
              const normM = method.toUpperCase().replace(/[ ]/g, '_');
              if (!payments[normM]) {
                payments[normM] = { total: 0, count: 0 };
              }
              const numericAmt = toNum(amt);
              payments[normM].total += numericAmt;
              payments[normM].count += (toNum(t.payment_counts?.[normM]) || (numericAmt > 0 ? 1 : 0));
            });
          } else {
            if (toNum(t.cash_total) > 0) {
              payments['DINHEIRO'].total += toNum(t.cash_total);
              payments['DINHEIRO'].count += 1;
            }
            if (toNum(t.card_pix_total) > 0) {
              if (!payments['DIGITAL_OUTROS']) payments['DIGITAL_OUTROS'] = { total: 0, count: 0 };
              payments['DIGITAL_OUTROS'].total += toNum(t.card_pix_total);
              payments['DIGITAL_OUTROS'].count += 1;
            }
          }
      });

      const today = new Date().toISOString().split('T')[0];
      const dailyRevVal = dailyRevenue[today] || 0;
      
      // Weekly Revenue (last 7 days of period)
      // For simplicity, just sum period as it's user defined
      
      return {
          totalRev,
          dailyRevVal,
          totalPax,
          dailyRevenue: Object.entries(dailyRevenue).map(([date, value]) => ({ date: formatDateBr(date), value })),
          linePax: Object.entries(linePax).map(([name, value]) => ({ name, value })).sort((a,b) => b.value - a.value),
          timePax: Object.entries(timePax).map(([time, value]) => ({ time, value })).sort((a,b) => a.time.localeCompare(b.time)),
          payments: Object.entries(payments).map(([name, data]) => ({ name, value: data.total, count: data.count }))
      };
  }, [trips, routes, allTicketSales, downloadPeriod]);

  return (
    <div className="space-y-6 animate-in fade-in transition-all">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center bg-white dark:bg-zinc-900 p-4 sm:p-8 rounded-2xl sm:rounded-[2.5rem] shadow-sm border border-slate-100 dark:border-zinc-800 transition-colors gap-4 max-w-full">
        <div className="flex-1 w-full min-w-0">
            <div className="flex flex-wrap justify-between items-center w-full gap-3">
                <h2 className="text-2xl sm:text-3xl font-black text-slate-800 dark:text-zinc-100 uppercase italic leading-none">{isFiscal ? 'Meus Resultados' : 'Relatórios e Auditoria'}</h2>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsCorporatePdfModalOpen(true)}
                    className="px-4 sm:px-5 py-3 sm:py-4 bg-slate-900 dark:bg-yellow-400 text-yellow-400 dark:text-slate-950 border-2 border-yellow-400 dark:border-slate-900 rounded-2xl font-black uppercase text-[10px] tracking-widest flex items-center gap-2 shadow-xl hover:opacity-95 active:scale-95 transition-all whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FileText size={16} className="shrink-0" /> PDF Corporativo Detalhado
                  </button>
                  {!isFiscal && (
                      <button 
                          onClick={() => setIsDownloadModalOpen(true)}
                          className="px-4 sm:px-6 py-3 sm:py-4 bg-slate-800 text-white rounded-2xl font-black uppercase text-[10px] tracking-widest flex items-center gap-2 shadow-xl hover:bg-black active:scale-95 transition-all whitespace-nowrap shrink-0"
                      >
                          <Download size={16} className="shrink-0"/> Baixar Relatório Consolidado
                      </button>
                  )}
                </div>
            </div>

            
            <div className="flex flex-wrap items-center justify-between gap-3 mt-4">
              <div className="flex flex-wrap gap-2">
                <button onClick={() => setActiveTab('revenue')} className={`px-4 sm:px-6 py-2.5 sm:py-3 rounded-xl text-[10px] font-black uppercase transition-all flex items-center gap-2 ${activeTab === 'revenue' ? 'bg-yellow-400 text-slate-900 shadow-md' : 'bg-slate-100 dark:bg-zinc-800 text-slate-400'}`}>
                    <DollarSign size={14}/> Receita
                </button>
                <button onClick={() => setActiveTab('performance')} className={`px-4 sm:px-6 py-2.5 sm:py-3 rounded-xl text-[10px] font-black uppercase transition-all flex items-center gap-2 ${activeTab === 'performance' ? 'bg-yellow-400 text-slate-900 shadow-md' : 'bg-slate-100 dark:bg-zinc-800 text-slate-400'}`}>
                    <Activity size={14}/> Pontualidade & KM
                </button>
                <button onClick={() => setActiveTab('daily-logs')} className={`px-4 sm:px-6 py-2.5 sm:py-3 rounded-xl text-[10px] font-black uppercase transition-all flex items-center gap-2 ${activeTab === 'daily-logs' ? 'bg-yellow-400 text-slate-900 shadow-md' : 'bg-slate-100 dark:bg-zinc-800 text-slate-400'}`}>
                    <ClipboardList size={14}/> Diário de Bordo
                </button>
                <button onClick={() => setActiveTab('maintenance')} className={`px-4 sm:px-6 py-2.5 sm:py-3 rounded-xl text-[10px] font-black uppercase transition-all flex items-center gap-2 ${activeTab === 'maintenance' ? 'bg-yellow-400 text-slate-900 shadow-md' : 'bg-slate-100 dark:bg-zinc-800 text-slate-400'}`}>
                    <Wrench size={14}/> Manutenção
                </button>
                <button onClick={() => setActiveTab('schedules')} className={`px-4 sm:px-6 py-2.5 sm:py-3 rounded-xl text-[10px] font-black uppercase transition-all flex items-center gap-2 ${activeTab === 'schedules' ? 'bg-yellow-400 text-slate-900 shadow-md' : 'bg-slate-100 dark:bg-zinc-800 text-slate-400'}`}>
                    <LayoutGrid size={14}/> Quadro de Horários
                </button>
              </div>
              <QuickStatusFilterBar
                value={statusFilter}
                onChange={setStatusFilter}
                counts={tripStatusCounts}
                compact
              />
            </div>

            <div className="mt-6 flex flex-wrap flex-col sm:flex-row gap-3">
                <div className="relative flex-1 min-w-0">
                    <Search className="absolute left-4 top-4 text-slate-400" size={18} />
                    <input 
                        type="text" 
                        placeholder="Filtrar..." 
                        className="w-full pl-12 pr-4 py-4 rounded-2xl bg-slate-50 dark:bg-zinc-800 border-none text-[10px] font-black uppercase outline-none dark:text-zinc-300 shadow-inner"
                        value={searchTerm || ''}
                        onChange={e => setSearchTerm(e.target.value)}
                    />
                </div>
                <div className="relative w-full sm:w-auto">
                    <Calendar className="absolute left-4 top-4 text-slate-400" size={18} />
                    <input 
                        type="date" 
                        className="w-full sm:w-auto pl-12 pr-4 py-4 rounded-2xl bg-slate-50 dark:bg-zinc-800 border-none text-[10px] font-black uppercase outline-none dark:text-zinc-300 shadow-inner"
                        value={filterDate || ''}
                        onChange={e => setFilterDate(e.target.value)}
                    />
                </div>
                <button
                    onClick={handleExportTabToPDF}
                    disabled={isExportingPDF}
                    className="w-full sm:w-auto px-6 py-4 bg-slate-900 dark:bg-yellow-400 hover:bg-slate-800 dark:hover:bg-yellow-500 text-yellow-400 dark:text-slate-950 rounded-2xl font-black uppercase text-[10px] tracking-widest flex items-center justify-center gap-2 shadow-xl hover:scale-[1.01] active:scale-95 transition-all disabled:opacity-55 border-2 border-yellow-400 dark:border-slate-900"
                    title="Gerar PDF do relatório ativo"
                >
                    {isExportingPDF ? (
                        <>
                            <Loader2 size={16} className="animate-spin" />
                            <span>Gerando PDF...</span>
                        </>
                    ) : (
                        <>
                            <Download size={16} />
                            <span>Gerar PDF</span>
                        </>
                    )}
                </button>
            </div>
        </div>
      </div>

      {activeTab === 'revenue' && (
          <div ref={tabRevenueRef} className="space-y-6 animate-in fade-in">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                    <div className="bg-white dark:bg-zinc-900 p-6 rounded-3xl border dark:border-zinc-800 shadow-sm flex items-center justify-between h-full">
                        <div><p className="text-[9px] font-black text-slate-400 uppercase mb-1">Total Viagens</p><h4 className="text-2xl font-black dark:text-white">{stats.trips}</h4></div>
                        <FileText className="text-blue-500 opacity-20" size={32}/>
                    </div>
                </div>
                <div>
                    <div className="bg-white dark:bg-zinc-900 p-6 rounded-3xl border dark:border-zinc-800 shadow-sm flex items-center justify-between h-full">
                        <div><p className="text-[9px] font-black text-slate-400 uppercase mb-1">Pax Transportado</p><h4 className="text-2xl font-black dark:text-white">{stats.pax}</h4></div>
                        <TrendingUp className="text-yellow-500 opacity-20" size={32}/>
                    </div>
                </div>
                <div>
                    <div className="bg-white dark:bg-zinc-900 p-6 rounded-3xl border dark:border-zinc-800 shadow-sm flex items-center justify-between h-full">
                        <div><p className="text-[9px] font-black text-slate-400 uppercase mb-1">Faturamento Líquido</p><h4 className="text-2xl font-black text-emerald-600">R$ {formatFixed(stats.rev)}</h4></div>
                        <DollarSign className="text-emerald-500 opacity-20" size={32}/>
                    </div>
                </div>
            </div>

            {/* Interactive Recharts Analytics: Daily Revenue by Line or Collaborator Category */}
            <div className="bg-white dark:bg-zinc-900 p-6 md:p-8 rounded-[2.5rem] border border-slate-100 dark:border-zinc-800 shadow-sm transition-colors space-y-6">
              {/* Header & Controls */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-zinc-800">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-yellow-400/20 text-yellow-600 dark:text-yellow-400 flex items-center justify-center shrink-0">
                    {revenueChartType === 'bar' ? <BarChart3 size={24} /> : <PieChartIcon size={24} />}
                  </div>
                  <div>
                    <h3 className="text-lg font-black uppercase italic tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
                      <span>Visualização Gráfica de Faturamento</span>
                      <span className="text-[9px] font-black not-italic px-2.5 py-0.5 rounded-full bg-yellow-400 text-slate-950 uppercase">
                        Recharts
                      </span>
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 font-bold">
                      Faturamento diário segmentado por linha ou categoria de colaborador
                    </p>
                  </div>
                </div>

                {/* Dimension & Chart Type Toggles */}
                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Dimension selector */}
                  <div className="flex items-center bg-slate-100 dark:bg-zinc-800 p-1 rounded-2xl border border-slate-200/60 dark:border-zinc-700/60 text-[10px] font-black uppercase">
                    <button
                      type="button"
                      onClick={() => setRevenueDimension('line')}
                      className={`px-3 py-2 rounded-xl transition-all flex items-center gap-1.5 ${
                        revenueDimension === 'line'
                          ? 'bg-yellow-400 text-slate-950 shadow-sm'
                          : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                      title="Faturamento consolidado por linha/itinerário"
                    >
                      <RouteIcon size={13} />
                      <span>Por Linha</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setRevenueDimension('category')}
                      className={`px-3 py-2 rounded-xl transition-all flex items-center gap-1.5 ${
                        revenueDimension === 'category'
                          ? 'bg-yellow-400 text-slate-950 shadow-sm'
                          : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                      title="Faturamento por categoria de colaborador (Motoristas, Fiscais, Cobradores)"
                    >
                      <Briefcase size={13} />
                      <span>Por Categoria</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setRevenueDimension('driver')}
                      className={`px-3 py-2 rounded-xl transition-all flex items-center gap-1.5 ${
                        revenueDimension === 'driver'
                          ? 'bg-yellow-400 text-slate-950 shadow-sm'
                          : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                      title="Faturamento por colaborador individual"
                    >
                      <Users size={13} />
                      <span>Por Colaborador</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setRevenueDimension('daily')}
                      className={`px-3 py-2 rounded-xl transition-all flex items-center gap-1.5 ${
                        revenueDimension === 'daily'
                          ? 'bg-yellow-400 text-slate-950 shadow-sm'
                          : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                      title="Evolução diária cronológica do faturamento"
                    >
                      <Calendar size={13} />
                      <span>Evolução Diária</span>
                    </button>
                  </div>

                  {/* Chart Type Toggle */}
                  <div className="flex items-center bg-slate-100 dark:bg-zinc-800 p-1 rounded-2xl border border-slate-200/60 dark:border-zinc-700/60 text-[10px] font-black uppercase">
                    <button
                      type="button"
                      onClick={() => setRevenueChartType('bar')}
                      className={`px-3 py-2 rounded-xl transition-all flex items-center gap-1.5 ${
                        revenueChartType === 'bar'
                          ? 'bg-yellow-400 text-slate-950 shadow-sm'
                          : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                      title="Gráfico de Barras"
                    >
                      <BarChart3 size={14} />
                      <span>Barras</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setRevenueChartType('pie')}
                      className={`px-3 py-2 rounded-xl transition-all flex items-center gap-1.5 ${
                        revenueChartType === 'pie'
                          ? 'bg-yellow-400 text-slate-950 shadow-sm'
                          : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                      title="Gráfico de Pizza / Donut"
                    >
                      <PieChartIcon size={14} />
                      <span>Pizza</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Metrics Strip */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-800/60 border border-slate-100 dark:border-zinc-800">
                  <span className="text-[9px] font-black uppercase text-slate-400 tracking-wider block">Faturamento Filtrado</span>
                  <span className="text-lg font-black text-emerald-600 dark:text-emerald-400 block mt-0.5">
                    R$ {toNum(revenueChartData.totalRevenue).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-800/60 border border-slate-100 dark:border-zinc-800">
                  <span className="text-[9px] font-black uppercase text-slate-400 tracking-wider block">
                    {revenueDimension === 'line' ? 'Linha Mais Rentável' : revenueDimension === 'category' ? 'Categoria Destaque' : revenueDimension === 'driver' ? 'Top Colaborador' : 'Dia com Maior Faturamento'}
                  </span>
                  <span className="text-xs font-black text-slate-800 dark:text-zinc-100 truncate block mt-1" title={revenueChartData.topItem?.name || '-'}>
                    {revenueChartData.topItem?.name || '-'}
                  </span>
                </div>
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-800/60 border border-slate-100 dark:border-zinc-800">
                  <span className="text-[9px] font-black uppercase text-slate-400 tracking-wider block">Maior Receita no Segmento</span>
                  <span className="text-lg font-black text-yellow-600 dark:text-yellow-400 block mt-0.5">
                    R$ {toNum(revenueChartData.topItem?.value).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-800/60 border border-slate-100 dark:border-zinc-800">
                  <span className="text-[9px] font-black uppercase text-slate-400 tracking-wider block">Total de Segmentos</span>
                  <span className="text-lg font-black text-slate-900 dark:text-white block mt-0.5">
                    {revenueChartData.currentList.length} grupo(s)
                  </span>
                </div>
              </div>

              {/* Chart Canvas & Legend List */}
              {revenueChartData.currentList.length === 0 ? (
                <div className="p-12 text-center rounded-3xl bg-slate-50 dark:bg-zinc-800/40 border-2 border-dashed border-slate-200 dark:border-zinc-800">
                  <BarChart3 className="mx-auto text-slate-300 dark:text-zinc-600 mb-2" size={40} />
                  <p className="text-xs font-black uppercase text-slate-400">Nenhum registro de faturamento para os filtros selecionados.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                  {/* Recharts Canvas */}
                  <div className={`w-full min-w-0 ${revenueChartType === 'pie' ? 'lg:col-span-7 h-[360px]' : 'lg:col-span-8 h-[360px]'}`}>
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                      {revenueChartType === 'bar' ? (
                        <BarChart 
                          data={revenueChartData.currentList}
                          margin={{ top: 20, right: 20, left: 10, bottom: 45 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(156, 163, 175, 0.2)" />
                          <XAxis 
                            dataKey="name" 
                            fontSize={10} 
                            fontWeight="bold"
                            tickLine={false}
                            stroke="#9ca3af"
                            interval={0}
                            angle={-20}
                            textAnchor="end"
                            height={55}
                          />
                          <YAxis 
                            fontSize={10} 
                            fontWeight="bold"
                            tickLine={false}
                            stroke="#9ca3af"
                            tickFormatter={(val) => { const n = toNum(val); return `R$ ${n >= 1000 ? `${formatFixed(n / 1000, 1)}k` : n}`; }}
                          />
                          <Tooltip 
                            formatter={(val: any) => [`R$ ${toNum(val).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 'Faturamento']}
                            labelFormatter={(lbl) => `${lbl}`}
                            contentStyle={{
                              backgroundColor: 'rgba(24, 24, 27, 0.95)',
                              borderColor: '#3f3f46',
                              borderRadius: '1rem',
                              color: '#fff',
                              fontSize: '11px',
                              fontWeight: 'bold',
                              boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.3)'
                            }}
                            itemStyle={{ color: '#FACC15' }}
                          />
                          <Bar 
                            dataKey="value" 
                            radius={[8, 8, 0, 0]}
                          >
                            {revenueChartData.currentList.map((entry, index) => (
                              <Cell key={`bar-${index}`} fill={CHART_PALETTE[index % CHART_PALETTE.length]} />
                            ))}
                          </Bar>
                        </BarChart>
                      ) : (
                        <PieChart>
                          <Pie
                            data={revenueChartData.currentList}
                            cx="50%"
                            cy="50%"
                            innerRadius={65}
                            outerRadius={115}
                            paddingAngle={3}
                            dataKey="value"
                            nameKey="name"
                          >
                            {revenueChartData.currentList.map((entry, index) => (
                              <Cell 
                                key={`pie-${index}`} 
                                fill={CHART_PALETTE[index % CHART_PALETTE.length]} 
                                stroke="rgba(0,0,0,0.15)"
                                strokeWidth={2}
                              />
                            ))}
                          </Pie>
                          <Tooltip 
                            formatter={(val: any) => [`R$ ${toNum(val).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 'Faturamento']}
                            contentStyle={{
                              backgroundColor: 'rgba(24, 24, 27, 0.95)',
                              borderColor: '#3f3f46',
                              borderRadius: '1rem',
                              color: '#fff',
                              fontSize: '11px',
                              fontWeight: 'bold',
                              boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.3)'
                            }}
                            itemStyle={{ color: '#FACC15' }}
                          />
                        </PieChart>
                      )}
                    </ResponsiveContainer>
                  </div>

                  {/* Side Breakdown & Share Legend */}
                  <div className={`w-full min-w-0 ${revenueChartType === 'pie' ? 'lg:col-span-5' : 'lg:col-span-4'}`}>
                    <div className="bg-slate-50 dark:bg-zinc-800/40 p-4 rounded-3xl border border-slate-100 dark:border-zinc-800 space-y-3">
                      <div className="flex items-center justify-between pb-2 border-b border-slate-200/60 dark:border-zinc-700/60">
                        <span className="text-[10px] font-black uppercase text-slate-500 dark:text-zinc-400 tracking-wider">
                          Detalhamento de Participação
                        </span>
                        <span className="text-[10px] font-black uppercase text-yellow-600 dark:text-yellow-400">
                          {revenueDimension === 'line' ? 'Linhas' : revenueDimension === 'category' ? 'Categorias' : revenueDimension === 'driver' ? 'Colaboradores' : 'Datas'}
                        </span>
                      </div>

                      <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1 no-scrollbar">
                        {revenueChartData.currentList.map((item, idx) => {
                          const pct = toNum(revenueChartData.totalRevenue) > 0 
                            ? formatFixed((toNum(item.value) / toNum(revenueChartData.totalRevenue)) * 100, 1)
                            : '0.0';
                          const color = CHART_PALETTE[idx % CHART_PALETTE.length];

                          return (
                            <div 
                              key={idx}
                              className="p-2.5 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-100 dark:border-zinc-800/80 flex items-center justify-between gap-3 shadow-2xs hover:scale-[1.01] transition-transform"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div 
                                  className="w-3 h-3 rounded-full shrink-0 shadow-xs" 
                                  style={{ backgroundColor: color }}
                                />
                                <div className="min-w-0 text-left">
                                  <p className="text-xs font-black uppercase text-slate-900 dark:text-zinc-100 truncate">
                                    {item.name}
                                  </p>
                                  <p className="text-[9px] text-slate-400 dark:text-zinc-500 font-bold">
                                    {item.count} viagem(ns) • {item.pax} pax
                                  </p>
                                </div>
                              </div>

                              <div className="text-right shrink-0">
                                <p className="text-xs font-black text-emerald-600 dark:text-emerald-400">
                                  R$ {toNum(item.value).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </p>
                                <span className="text-[9px] font-black text-slate-500 dark:text-zinc-400 bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded-md">
                                  {pct}%
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-zinc-950 rounded-[2.5rem] shadow-sm border border-slate-100 dark:border-zinc-800 overflow-hidden transition-colors">
                <table className="w-full text-left text-[10px]">
                    <thead className="bg-slate-50 dark:bg-zinc-800 font-black uppercase text-slate-400 dark:text-zinc-500">
                        <tr>
                            <th className="px-6 py-4">Data</th>
                            <th className="px-6 py-4">VTR</th>
                            <th className="px-6 py-4">Linha</th>
                            <th className="px-6 py-4">Motorista</th>
                            <th className="px-6 py-4">Receita</th>
                            <th className="px-6 py-4 text-right">Ação</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50 dark:divide-zinc-800 transition-colors">
                        {filteredData.map(t => {
                            const r = routes.find(ro => ro.id === t.route_id);
                            return (
                                <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-zinc-800/50 transition-colors group">
                                    <td className="px-6 py-4 font-bold dark:text-zinc-300">{formatDateBr(t.trip_date)}</td>
                                    <td className="px-6 py-4 dark:text-zinc-300 font-black">#{t.bus_number}</td>
                                    <td className="px-6 py-4 dark:text-zinc-300 font-bold uppercase">{r?.prefixo_linha} - {r?.destination}</td>
                                    <td className="px-6 py-4 dark:text-zinc-300 font-bold uppercase">{t.driver_name}</td>
                                    <td className="px-6 py-4 text-emerald-600 font-black">R$ {formatFixed(calculateRevenue(t).total)}</td>
                                    <td className="px-6 py-4 text-right">
                                        <button onClick={() => setSelectedTrip(t)} className="px-4 py-2 bg-slate-900 dark:bg-zinc-800 text-white rounded-xl font-black uppercase text-[8px] hover:scale-105 active:scale-95 transition-all">Ver Detalhes</button>
                                    </td>
                                </tr>
                            )
                        })}
                    </tbody>
                </table>
            </div>
          </div>
      )}

      {activeTab === 'performance' && (
          <div ref={tabPerformanceRef}>
            <ReportPerformancePanel
              trips={filteredData}
              routes={routes}
              companies={companies}
              vehicles={vehicles}
              dailyLogs={dailyLogs}
              isLoadingLogs={isLoadingDetails}
            />
          </div>
      )}

      {activeTab === 'daily-logs' && (
          <div ref={tabDailyLogsRef} className="bg-white dark:bg-zinc-950 rounded-[2.5rem] shadow-sm border border-slate-100 dark:border-zinc-800 overflow-hidden transition-colors animate-in fade-in">
              <table className="w-full text-left text-[10px]">
                  <thead className="bg-slate-50 dark:bg-zinc-800 font-black uppercase text-slate-400 dark:text-zinc-500">
                      <tr>
                          <th className="px-6 py-4">Data/Hora</th>
                          <th className="px-6 py-4">Motorista</th>
                          <th className="px-6 py-4">Veículo</th>
                          <th className="px-6 py-4">KM Inicial</th>
                          <th className="px-6 py-4">KM Final</th>
                          <th className="px-6 py-4">Combustível</th>
                          <th className="px-6 py-4">Avarias</th>
                      </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50 dark:divide-zinc-800 transition-colors">
                      {filteredLogs.map(log => {
                          const driver = users.find(u => u.id === log.driver_id)?.name || 'Desconhecido';
                          // Vehicle info might need to be fetched or passed in props if not available in 'routes_logs' directly (it has vehicle_id)
                          // Assuming we can match vehicle_id to vehicles prop if available, but ReportManager doesn't have vehicles prop.
                          // I'll just show ID or if I can pass vehicles prop. ReportManagerProps doesn't have vehicles.
                          // I'll assume vehicle_id is what we have.
                          return (
                              <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-zinc-800/50 transition-colors">
                                  <td className="px-6 py-4 font-bold dark:text-zinc-300">{formatDateTimeBr(log.created_at)}</td>
                                  <td className="px-6 py-4 dark:text-zinc-300 font-bold uppercase">{driver}</td>
                                  <td className="px-6 py-4 dark:text-zinc-300 font-black">VTR-{log.vehicle_id.slice(0,4)}</td>
                                  <td className="px-6 py-4 dark:text-zinc-300">{log.odometer_start}</td>
                                  <td className="px-6 py-4 dark:text-zinc-300">{log.odometer_end || '-'}</td>
                                  <td className="px-6 py-4 dark:text-zinc-300">{log.fuel_level_start}</td>
                                  <td className="px-6 py-4">
                                      {log.damage_details ? (
                                          <span className="text-red-500 font-black flex items-center gap-1"><AlertTriangle size={12}/> SIM</span>
                                      ) : (
                                          <span className="text-emerald-500 font-black flex items-center gap-1"><CheckCircle2 size={12}/> NÃO</span>
                                      )}
                                  </td>
                              </tr>
                          )
                      })}
                      {filteredLogs.length === 0 && (
                          <tr><td colSpan={7} className="px-6 py-8 text-center text-slate-400 font-black uppercase italic">Nenhum registro encontrado</td></tr>
                      )}
                  </tbody>
              </table>
          </div>
      )}

      {activeTab === 'maintenance' && (
          <div ref={tabMaintenanceRef} className="bg-white dark:bg-zinc-950 rounded-[2.5rem] shadow-sm border border-slate-100 dark:border-zinc-800 overflow-hidden transition-colors animate-in fade-in">
              <table className="w-full text-left text-[10px]">
                  <thead className="bg-slate-50 dark:bg-zinc-800 font-black uppercase text-slate-400 dark:text-zinc-500">
                      <tr>
                          <th className="px-6 py-4">Data/Hora</th>
                          <th className="px-6 py-4">Tipo</th>
                          <th className="px-6 py-4">Descrição</th>
                          <th className="px-6 py-4">Severidade</th>
                          <th className="px-6 py-4">Status</th>
                      </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50 dark:divide-zinc-800 transition-colors">
                      {filteredMaintenance.map(issue => (
                          <tr key={issue.id} className="hover:bg-slate-50 dark:hover:bg-zinc-800/50 transition-colors">
                              <td className="px-6 py-4 font-bold dark:text-zinc-300">{formatDateTimeBr(issue.timestamp)}</td>
                              <td className="px-6 py-4 dark:text-zinc-300 font-bold uppercase">{issue.type}</td>
                              <td className="px-6 py-4 dark:text-zinc-300 italic">"{issue.description}"</td>
                              <td className="px-6 py-4">
                                  <span className={`px-2 py-1 rounded-full text-[8px] font-black uppercase ${issue.severity === 'ALTA' ? 'bg-red-100 text-red-600' : issue.severity === 'MEDIA' ? 'bg-yellow-100 text-yellow-600' : 'bg-blue-100 text-blue-600'}`}>{issue.severity}</span>
                              </td>
                              <td className="px-6 py-4">
                                  <span className={`px-2 py-1 rounded-full text-[8px] font-black uppercase ${issue.status === 'Concluído' ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-600'}`}>{issue.status}</span>
                              </td>
                          </tr>
                      ))}
                      {filteredMaintenance.length === 0 && (
                          <tr><td colSpan={5} className="px-6 py-8 text-center text-slate-400 font-black uppercase italic">Nenhuma ocorrência encontrada</td></tr>
                      )}
                  </tbody>
              </table>
          </div>
      )}

      {activeTab === 'schedules' && (
          <div ref={tabSchedulesRef} className="space-y-6 sm:space-y-8 animate-in fade-in max-w-full">
             <div className="bg-white dark:bg-zinc-900 p-4 sm:p-8 rounded-2xl sm:rounded-[2.5rem] border dark:border-zinc-800 shadow-sm transition-colors">
                <label className="block text-[10px] font-black text-slate-400 uppercase mb-3 sm:mb-4 ml-1 sm:ml-2">Selecione o Itinerário para Gerar o Poster</label>
                <div className="w-full max-w-md min-w-0">
                  <SearchableSelect
                    value={selectedRouteId}
                    onChange={setSelectedRouteId}
                    emptyOptionLabel="Selecione uma linha..."
                    placeholder="Selecione uma linha..."
                    searchPlaceholder="Pesquisar linha por prefixo, origem, destino..."
                    buttonClassName="w-full px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-50 dark:bg-zinc-800 border-2 border-yellow-400 rounded-2xl font-black text-xs transition-all dark:text-white"
                    options={routes.map(r => {
                      const comp = companies.find(c => c.id === r.company_id);
                      return {
                        value: r.id,
                        label: `${r.prefixo_linha || r.code || ''} - ${r.origin} / ${r.destination}`.trim(),
                        sublabel: [r.name, comp?.nome_fantasia || comp?.name].filter(Boolean).join(' • ') || undefined,
                        searchText: buildSearchText(r.prefixo_linha, r.code, r.name, r.origin, r.destination, r.via1, r.via2, r.via3, ...(r.stops || []), comp?.nome_fantasia, comp?.name, comp?.cnpj),
                      };
                    })}
                  />
                </div>
             </div>

             {selectedRouteId ? (() => {
               const activeRoute = routes.find(r => r.id === selectedRouteId);
               if (!activeRoute) return null;
               const activeCompany = companies.find(
                 c => c.id === activeRoute.company_id || c.id === activeRoute.empresa_autuante_id
               );
               return (
                 <div className="w-full max-w-full overflow-x-auto">
                   <SchedulePoster
                     route={activeRoute}
                     company={activeCompany}
                     systemSettings={systemSettings}
                     trips={trips.filter(t => t.route_id === selectedRouteId)}
                     onOpenExportModal={() => setIsTimetableExportOpen(true)}
                   />
                 </div>
               );
             })() : (
               <div className="p-10 sm:p-20 text-center bg-slate-50 dark:bg-zinc-900/50 rounded-2xl sm:rounded-[3rem] border-2 border-dashed border-slate-200 dark:border-zinc-800 transition-colors">
                 <LayoutGrid className="mx-auto text-slate-200 dark:text-zinc-800 mb-6" size={80} />
                 <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-relaxed">
                   Selecione uma linha acima para visualizar o quadro de horários<br/>no padrão oficial de terminal rodoviário.
                 </p>
               </div>
             )}
          </div>
      )}

      {selectedTrip && (
        <div className="fixed inset-0 bg-slate-900/80 z-[200] flex items-center justify-center p-4 backdrop-blur-md animate-in fade-in">
          <div className="bg-white dark:bg-zinc-950 w-full max-w-4xl rounded-[3rem] shadow-2xl flex flex-col max-h-[92vh] border-4 border-yellow-400 overflow-hidden relative transition-colors">
            <button onClick={() => setSelectedTrip(null)} className="absolute top-6 right-6 text-slate-400 hover:text-red-500 z-10 transition-colors"><X size={32}/></button>
            
            <div ref={dossierRef} className="flex-1 flex flex-col bg-white overflow-y-auto custom-scrollbar">
                <div className="p-8 border-b dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 transition-colors">
                   <div className="flex items-center gap-4 mb-2">
                      <div className="p-3 bg-yellow-400 rounded-2xl text-slate-900 transition-colors"><Bus size={24}/></div>
                      <div>
                        <h3 className="text-xl font-black text-slate-900 dark:text-white uppercase italic leading-none transition-colors">Dossiê de Viagem</h3>
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mt-1">Viagem ID: {selectedTrip.id.slice(-8).toUpperCase()} • {formatDateBr(selectedTrip.trip_date)}</p>
                      </div>
                   </div>
                </div>

                <div className="p-8 space-y-8 overflow-y-auto custom-scrollbar flex-1 bg-white dark:bg-zinc-950 transition-colors">
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                        <div className="bg-slate-50 dark:bg-zinc-900 p-5 rounded-2xl border dark:border-zinc-800 transition-colors">
                            <p className="text-[8px] font-black text-slate-400 uppercase mb-2">Programado</p>
                            <div className="flex items-center gap-2 text-lg font-black dark:text-white transition-colors"><Clock size={16} className="text-yellow-500"/> {selectedTrip.departure_time}</div>
                        </div>
                        <div className="bg-slate-50 dark:bg-zinc-900 p-5 rounded-2xl border dark:border-zinc-800 transition-colors">
                            <p className="text-[8px] font-black text-slate-400 uppercase mb-2">Início Real</p>
                            <div className="flex items-center gap-2 text-lg font-black dark:text-white transition-colors"><History size={16} className="text-indigo-500"/> {selectedTrip.actual_start_time || '--:--'}</div>
                        </div>
                        <div className="bg-slate-50 dark:bg-zinc-900 p-5 rounded-2xl border dark:border-zinc-800 transition-colors">
                            <p className="text-[8px] font-black text-slate-400 uppercase mb-2">Pontualidade</p>
                            <div className={`flex items-center gap-2 text-sm font-black transition-colors ${getPunctualityStatus(selectedTrip).color}`}>{getPunctualityStatus(selectedTrip).label}</div>
                        </div>
                        <div className="bg-slate-50 dark:bg-zinc-900 p-5 rounded-2xl border dark:border-zinc-800 transition-colors">
                            <p className="text-[8px] font-black text-slate-400 uppercase mb-2">Fim da Rota</p>
                            <div className="flex items-center gap-2 text-lg font-black dark:text-white transition-colors"><CheckCircle2 size={16} className="text-emerald-500"/> {selectedTrip.actual_end_time || 'Em trânsito'}</div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                        <div>
                            <h4 className="text-[10px] font-black text-slate-400 uppercase mb-4 flex items-center gap-2"><Users size={14}/> Passageiros por Seção</h4>
                            <div className="space-y-2">
                                {Object.entries(selectedTrip.passengers || {}).map(([sec, data]) => (
                                    <div key={sec} className="p-4 bg-slate-50 dark:bg-zinc-900 rounded-xl border dark:border-zinc-800 flex justify-between items-center transition-colors">
                                        <span className="text-[10px] font-black uppercase text-slate-500 transition-colors">{sec === 'default' ? 'Trecho Principal' : sec}</span>
                                        <div className="flex gap-3">
                                            <div className="text-center"><p className="text-[8px] text-slate-400 font-bold uppercase">Pagantes</p><p className="text-sm font-black dark:text-white transition-colors">{(data as PassengerDetails).pagantes}</p></div>
                                            <div className="text-center"><p className="text-[8px] text-slate-400 font-bold uppercase">VT</p><p className="text-sm font-black dark:text-white transition-colors">{(data as PassengerDetails).vale_transporte}</p></div>
                                            <div className="text-center"><p className="text-[8px] text-slate-400 font-bold uppercase">Grat.</p><p className="text-sm font-black dark:text-white transition-colors">{(data as PassengerDetails).gratuitos}</p></div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                        <div>
                            <h4 className="text-[10px] font-black text-slate-400 uppercase mb-4 flex items-center gap-2"><Wallet size={14}/> Receita por Meio de Pagamento</h4>
                            <div className="space-y-2">
                                {Array.from(new Set([
                                    'DINHEIRO', 'PIX', 'CREDITO', 'DEBITO', 'IMPCARD', 'VALE_TRANSPORTE',
                                    ...tripSales.map(s => (s.payment_method || '').toUpperCase().replace(/[ ]/g, '_')),
                                    ...Object.keys(selectedTrip.payment_breakdown || {}).map(m => m.toUpperCase().replace(/[ ]/g, '_'))
                                ])).filter(Boolean).map(method => {
                                    const salesForMethod = tripSales.filter(s => (s.payment_method || '').toUpperCase().replace(/[ ]/g, '_') === method);
                                    let total = salesForMethod.reduce((acc, s) => acc + toNum(s.total_price), 0);
                                    let count = salesForMethod.length;

                                    if (count === 0 && selectedTrip.payment_breakdown && selectedTrip.payment_breakdown[method] !== undefined) {
                                        total = toNum(selectedTrip.payment_breakdown[method]);
                                        count = toNum(selectedTrip.payment_counts?.[method]) || (total > 0 ? 1 : 0);
                                    } else if (count === 0 && tripSales.length === 0) {
                                        if (method === 'DINHEIRO' && toNum(selectedTrip.cash_total) > 0) {
                                            total = toNum(selectedTrip.cash_total);
                                            count = 1;
                                        } else if (method === 'PIX' && toNum(selectedTrip.card_pix_total) > 0 && !selectedTrip.payment_breakdown) {
                                            total = toNum(selectedTrip.card_pix_total);
                                            count = 1;
                                        }
                                    }

                                    return (
                                        <div key={method} className="p-4 bg-slate-50 dark:bg-zinc-900 rounded-xl border dark:border-zinc-800 flex justify-between items-center transition-colors">
                                            <span className="text-[10px] font-black uppercase text-slate-500 transition-colors">{method.replace(/_/g, ' ')}</span>
                                            <div className="text-right">
                                                <p className="text-sm font-black text-emerald-600 transition-colors">R$ {formatFixed(total)}</p>
                                                <p className="text-[8px] text-slate-400 font-bold uppercase transition-colors">{count} Bilhetes</p>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>

                    <div className="pt-6 border-t dark:border-zinc-800">
                        <h4 className="text-[10px] font-black text-red-500 uppercase mb-4 flex items-center gap-2"><ShieldAlert size={14}/> Ocorrências Registradas</h4>
                        {isLoadingDetails ? (
                            <div className="flex items-center gap-2 text-[10px] text-slate-400 font-black animate-pulse"><Loader2 size={12} className="animate-spin"/> Cruzando dados...</div>
                        ) : tripIssues.length === 0 ? (
                            <div className="p-6 text-center bg-emerald-50 dark:bg-emerald-900/10 border-2 border-dashed border-emerald-200 dark:border-emerald-900/30 rounded-3xl transition-colors">
                                <p className="text-[10px] font-black text-emerald-600 uppercase tracking-widest flex items-center justify-center gap-2 transition-colors"><CheckCircle2 size={16}/> Operação Segura: Sem intercorrências</p>
                            </div>
                        ) : (
                            <div className="grid gap-3">
                                {tripIssues.map(issue => (
                                    <div key={issue.id} className="p-4 bg-red-50 dark:bg-red-900/10 border border-red-100 dark:border-red-900/30 rounded-2xl flex justify-between items-start transition-colors">
                                        <div>
                                            <div className="flex items-center gap-2 mb-1">
                                                <span className="px-2 py-0.5 bg-red-500 text-white rounded text-[8px] font-black">{(issue as any).category}</span>
                                                <span className="text-[10px] font-black text-slate-700 dark:text-red-200 uppercase transition-colors">{issue.type}</span>
                                            </div>
                                            <p className="text-[11px] font-bold text-slate-600 dark:text-zinc-400 leading-tight italic transition-colors">"{issue.description}"</p>
                                        </div>
                                        <div className="text-right">
                                            <span className={`text-[8px] font-black uppercase px-2 py-1 rounded-full transition-colors ${issue.status === 'Concluído' ? 'bg-emerald-500 text-white' : 'bg-yellow-400 text-slate-900'}`}>{issue.status}</span>
                                            <p className="text-[8px] font-bold text-slate-400 mt-1 uppercase transition-colors">{new Date(issue.timestamp).toLocaleTimeString('pt-BR')}</p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            <div className="p-8 border-t dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 flex justify-between items-center transition-colors">
                <div className="text-left">
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest transition-colors">Receita Total da Viagem</p>
                    <p className="text-3xl font-black text-emerald-600 italic leading-none transition-colors">R$ {formatFixed(calculateRevenue(selectedTrip).total)}</p>
                </div>
                <div className="flex gap-3">
                    <button onClick={async () => { if(confirm('Excluir este relatório permanentemente?')) { await onDeleteTrip(selectedTrip.id); setSelectedTrip(null); } }} className="px-6 py-4 bg-red-500 text-white rounded-2xl font-black uppercase text-[10px] shadow-lg active:scale-95 transition-all">Excluir Registro</button>
                    <button 
                      disabled={isDownloading}
                      onClick={handleDownloadDossier} 
                      className="px-8 py-4 bg-slate-900 text-white rounded-2xl font-black uppercase text-[10px] tracking-widest flex items-center gap-2 shadow-xl hover:bg-black active:scale-95 transition-all transition-colors"
                    >
                        {isDownloading ? <Loader2 className="animate-spin" size={18}/> : <Download size={18}/>}
                        Baixar Auditoria
                    </button>
                </div>
            </div>
          </div>
        </div>
      )}
      {isDownloadModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 dark:bg-black/70 z-[120] flex items-center justify-center p-2 sm:p-4 lg:p-6 backdrop-blur-md">
            <div className="bg-white dark:bg-zinc-950 w-full max-w-2xl rounded-[3rem] shadow-2xl border dark:border-zinc-800 overflow-hidden">
                <div className="p-8 border-b dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 flex justify-between items-center">
                    <h3 className="text-xl font-black text-slate-900 dark:text-zinc-100 uppercase italic">Baixar Relatório</h3>
                    <button onClick={() => setIsDownloadModalOpen(false)} className="text-slate-400 hover:rotate-90 transition-transform"><X size={32}/></button>
                </div>
                <div className="p-8 space-y-6">
                    <div className="grid grid-cols-2 gap-4">
                        <div>
                            <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2">Data Inicial</label>
                            <input 
                                type="date" 
                                className="w-full px-5 py-4 border-2 border-slate-100 dark:border-zinc-800 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100" 
                                value={downloadPeriod.start || ''} 
                                onChange={e => setDownloadPeriod({...downloadPeriod, start: e.target.value})} 
                            />
                        </div>
                        <div>
                            <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2">Data Final</label>
                            <input 
                                type="date" 
                                className="w-full px-5 py-4 border-2 border-slate-100 dark:border-zinc-800 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100" 
                                value={downloadPeriod.end || ''} 
                                onChange={e => setDownloadPeriod({...downloadPeriod, end: e.target.value})} 
                            />
                        </div>
                    </div>

                    <button 
                        onClick={handleDetailedDownload}
                        disabled={!downloadPeriod.start || !downloadPeriod.end || isDownloading}
                        className="w-full py-5 bg-yellow-400 text-slate-900 rounded-2xl font-black uppercase text-xs shadow-xl active:scale-95 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                        {isDownloading ? <Loader2 className="animate-spin"/> : <Download size={20}/>}
                        Gerar e Baixar PDF
                    </button>
                    
                    {/* Hidden Container for PDF Generation */}
                    <div className="hidden">
                        <div ref={detailedReportRef} className="p-10 bg-white text-slate-900 space-y-10" style={{ width: '297mm' }}>
                            <div className="flex justify-between items-start border-b-4 border-slate-900 pb-8">
                                <div>
                                    <h1 className="text-4xl font-black uppercase italic mb-2 tracking-tighter">Relatório de Desempenho Operacional</h1>
                                    <p className="text-sm font-bold text-slate-500 uppercase tracking-[0.2em]">Período: {formatDateBr(downloadPeriod.start)} a {formatDateBr(downloadPeriod.end)}</p>
                                </div>
                                <div className="text-right">
                                    <p className="text-xs font-black uppercase text-slate-400">Emissão</p>
                                    <p className="text-sm font-bold">{new Date().toLocaleString('pt-BR')}</p>
                                </div>
                            </div>

                            {consolidatedData && (
                                <>
                                    <div className="grid grid-cols-4 gap-6">
                                        <div className="p-6 bg-slate-50 rounded-3xl border-2 border-slate-100">
                                            <p className="text-[10px] font-black text-slate-400 uppercase mb-2">Receita Total</p>
                                            <p className="text-3xl font-black text-emerald-600">R$ {formatFixed(consolidatedData.totalRev)}</p>
                                        </div>
                                        <div className="p-6 bg-slate-50 rounded-3xl border-2 border-slate-100">
                                            <p className="text-[10px] font-black text-slate-400 uppercase mb-2">Receita Diária (Média)</p>
                                            <p className="text-3xl font-black text-slate-900">R$ {formatFixed(toNum(consolidatedData.totalRev) / (consolidatedData.dailyRevenue.length || 1))}</p>
                                        </div>
                                        <div className="p-6 bg-slate-50 rounded-3xl border-2 border-slate-100">
                                            <p className="text-[10px] font-black text-slate-400 uppercase mb-2">Pax Transportado</p>
                                            <p className="text-3xl font-black text-slate-900">{consolidatedData.totalPax}</p>
                                        </div>
                                        <div className="p-6 bg-slate-50 rounded-3xl border-2 border-slate-100">
                                            <p className="text-[10px] font-black text-slate-400 uppercase mb-2">Pax Média/Viagem</p>
                                            <p className="text-3xl font-black text-slate-900">{formatFixed(toNum(consolidatedData.totalPax) / (trips.filter(t => t.trip_date >= downloadPeriod.start && t.trip_date <= downloadPeriod.end).length || 1), 1)}</p>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-2 gap-10">
                                        <div className="space-y-4">
                                            <h3 className="text-md font-black uppercase italic border-l-4 border-yellow-400 pl-4">Fluxo de Receita Diário</h3>
                                            <div className="h-[300px] w-full min-w-0 min-h-[300px]">
                                                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                                                    <BarChart data={consolidatedData.dailyRevenue}>
                                                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                                                        <XAxis dataKey="date" fontSize={10} fontStyle="bold" />
                                                        <YAxis fontSize={10} fontStyle="bold" />
                                                        <Tooltip />
                                                        <Bar dataKey="value" fill="#FACC15" radius={[4, 4, 0, 0]} />
                                                    </BarChart>
                                                </ResponsiveContainer>
                                            </div>
                                        </div>
                                        <div className="space-y-4">
                                            <h3 className="text-md font-black uppercase italic border-l-4 border-emerald-400 pl-4">Distribuição de Meios de Pagamento</h3>
                                            <div className="h-[300px] w-full min-w-0 min-h-[300px]">
                                                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                                                    <PieChart>
                                                        <Pie
                                                            data={consolidatedData.payments.filter(p => p.value > 0)}
                                                            cx="50%"
                                                            cy="50%"
                                                            innerRadius={60}
                                                            outerRadius={100}
                                                            paddingAngle={5}
                                                            dataKey="value"
                                                        >
                                                            {consolidatedData.payments.map((entry, index) => (
                                                                <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                                                            ))}
                                                        </Pie>
                                                        <Tooltip formatter={(value: any) => `R$ ${formatFixed(value)}`} />
                                                        <Legend verticalAlign="bottom" height={36}/>
                                                    </PieChart>
                                                </ResponsiveContainer>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="space-y-4">
                                        <h3 className="text-md font-black uppercase italic border-l-4 border-blue-400 pl-4">Demanda por Linha (Itinerário)</h3>
                                        <div className="h-[300px] w-full min-w-0 min-h-[300px]">
                                            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                                                <BarChart layout="vertical" data={consolidatedData.linePax.slice(0, 10)}>
                                                    <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                                                    <XAxis type="number" fontSize={10} />
                                                    <YAxis dataKey="name" type="category" fontSize={8} width={150} />
                                                    <Tooltip />
                                                    <Bar dataKey="value" fill="#3B82F6" radius={[0, 4, 4, 0]} />
                                                </BarChart>
                                            </ResponsiveContainer>
                                        </div>
                                    </div>

                                    <div className="space-y-4">
                                        <h3 className="text-md font-black uppercase italic border-l-4 border-indigo-400 pl-4">Picos de Horário (Total Pax)</h3>
                                        <div className="h-[300px] w-full min-w-0 min-h-[300px]">
                                            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                                                <BarChart data={consolidatedData.timePax}>
                                                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                                                    <XAxis dataKey="time" fontSize={10} />
                                                    <YAxis fontSize={10} />
                                                    <Tooltip />
                                                    <Bar dataKey="value" fill="#8B5CF6" radius={[4, 4, 0, 0]} />
                                                </BarChart>
                                            </ResponsiveContainer>
                                        </div>
                                    </div>

                                    <div className="pt-10 border-t-2 border-slate-100 text-center">
                                        <p className="text-[10px] font-black text-slate-300 uppercase tracking-widest">ViaLivre Gestão • Versão v2.0 • Relatório de Auditoria Consolidada</p>
                                    </div>
                                </>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
      )}

      <CorporatePdfExportModal
        isOpen={isCorporatePdfModalOpen}
        onClose={() => setIsCorporatePdfModalOpen(false)}
        trips={trips}
        routes={routes}
        vehicles={vehicles}
        users={users}
        companies={companies}
        systemSettings={systemSettings}
        currentUser={currentUser}
        initialStatusFilter={statusFilter}
        addToast={addToast}
      />

      {isTimetableExportOpen && (() => {
        const activeRoute = routes.find(r => r.id === selectedRouteId);
        if (!activeRoute) return null;
        const activeCompany = companies.find(
          c => c.id === activeRoute.company_id || c.id === activeRoute.empresa_autuante_id
        );
        return (
          <TimetableExportModal
            isOpen={isTimetableExportOpen}
            onClose={() => setIsTimetableExportOpen(false)}
            route={activeRoute}
            company={activeCompany}
            actingCompanyName={activeCompany?.nome_fantasia || activeCompany?.name}
            systemSettings={systemSettings as SystemSettings | undefined}
            addToast={addToast}
          />
        );
      })()}
    </div>
  );
};

export default ReportManager;
