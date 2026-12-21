import React, { useState, useMemo, useRef } from 'react';
import { BusRoute, Company, Trip, SystemSettings } from '../types';
import { 
  X, 
  Download, 
  Search, 
  CheckSquare, 
  Square, 
  Loader2, 
  Calendar, 
  Bus, 
  FolderArchive, 
  CheckCircle2, 
  AlertCircle,
  FileArchive,
  Phone,
  Mail,
  RefreshCw,
  Building2,
  Minimize2,
  Maximize2,
  FileText
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import JSZip from 'jszip';
import { postgresClient } from '../services/database';
import { toNum, formatFixed } from '../utils/number';
import { AutoFitText } from './AutoFitText';
import {
  computePosterTypographyMetrics,
  discoverPassageGroups,
  DiscoveredPassageGroup,
  getValidRouteSections,
  groupScheduleBlocksIntoRows,
  loadRouteLayoutConfig,
  orderScheduleTimesWithSections,
  resolveScheduleDisplayBlocks,
  ResolvedScheduleBlock,
  resolveTimetableColors,
  ScheduleEntryLike,
  sliceDataUrlToA4Pages,
} from '../utils/timetableFit';
import { SearchableSelect } from './SearchableSelect';
import { buildSearchText, matchesNormalizedSearch } from '../utils/search';
import {
  captureElementToPngDataUrl,
  createDocumentTitleProgressTracker,
  runWithBackgroundExportSession,
  triggerSafeFileDownload,
  waitForNodeReadyForCapture,
  waitForRenderSequence,
} from '../utils/backgroundExport';
import {
  getLegendTimesList,
  matchesLegendDirection,
  sortLegendsAlphabetically,
} from '../utils/legendUtils';
import {
  routeMatchesCompanyOrAutuante,
  sortRoutesLikeMainScreen,
} from '../utils/routeSort';

interface BatchTimetableExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  routes: BusRoute[];
  companies: Company[];
  initialSelectedCompanyId?: string;
  initialAutuanteFilter?: string;
  initialSearchTerm?: string;
  systemSettings?: SystemSettings;
  trips?: Trip[];
  onApplyObservationsToRoutes?: (
    routeIds: string[],
    observationText: string,
    mode: 'replace' | 'append'
  ) => Promise<void> | void;
  addToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

interface TimeLegendEntry {
  id: string;
  day: 'weekdays' | 'saturday' | 'sunday';
  direction: 'ida' | 'volta' | 'both';
  time?: string;
  times?: string[];
  symbol: string;
  text: string;
}

interface ParsedRouteSchedule {
  weekdays: { ida: string[]; volta: string[] };
  saturday: { ida: string[]; volta: string[] };
  sunday: { ida: string[]; volta: string[] };
  passageGroups: DiscoveredPassageGroup[];
}

export const BatchTimetableExportModal: React.FC<BatchTimetableExportModalProps> = ({
  isOpen,
  onClose,
  routes = [],
  companies = [],
  initialSelectedCompanyId,
  initialAutuanteFilter,
  initialSearchTerm,
  systemSettings,
  trips = [],
  onApplyObservationsToRoutes,
  addToast
}) => {
  const [searchTerm, setSearchTerm] = useState(() => initialSearchTerm || '');
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(() => initialSelectedCompanyId || 'AUTO');
  const [filterBySelectedCompany, setFilterBySelectedCompany] = useState<boolean>(() => Boolean(initialSelectedCompanyId));
  const [sharedObservationMode, setSharedObservationMode] = useState<'individual' | 'replace' | 'append'>('individual');
  const [sharedObservationText, setSharedObservationText] = useState<string>('');
  const [isSavingSharedObs, setIsSavingSharedObs] = useState<boolean>(false);

  React.useEffect(() => {
    if (isOpen && initialSelectedCompanyId) {
      const exists = companies.some(c => c.id === initialSelectedCompanyId);
      if (exists) {
        setSelectedCompanyId(initialSelectedCompanyId);
      }
    }
  }, [isOpen, initialSelectedCompanyId, companies]);

  const sortedRoutes = useMemo(() => sortRoutesLikeMainScreen(routes), [routes]);

  const [selectedRouteIds, setSelectedRouteIds] = useState<Set<string>>(() => {
    const ordered = sortRoutesLikeMainScreen(routes);
    if (initialSelectedCompanyId) {
      const targetComp = companies.find(c => c.id === initialSelectedCompanyId);
      if (targetComp) {
        return new Set(ordered.filter(r => routeMatchesCompanyOrAutuante(r, targetComp)).map(r => r.id));
      }
    }
    if (initialAutuanteFilter) {
      return new Set(ordered.filter(r => routeMatchesCompanyOrAutuante(r, initialAutuanteFilter)).map(r => r.id));
    }
    return new Set(ordered.map(r => r.id));
  });
  const [simultaneousDepartures, setSimultaneousDepartures] = useState(false);
  const [includeIda, setIncludeIda] = useState(true);
  const [includeVolta, setIncludeVolta] = useState(true);
  
  const todayStr = useMemo(() => {
    return new Date().toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }, []);
  const [effectiveDate, setEffectiveDate] = useState(todayStr);

  const timetableColors = useMemo(
    () => resolveTimetableColors(systemSettings?.timetable_colors),
    [systemSettings?.timetable_colors, isOpen]
  );

  // Progress & cancellation state during batch generation
  const [isExporting, setIsExporting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const cancelRequestedRef = useRef(false);
  const closeAfterCancelRef = useRef(false);
  const [currentProgress, setCurrentProgress] = useState({ current: 0, total: 0, routeName: '', percent: 0 });
  const [completedList, setCompletedList] = useState<{ id: string; name: string; success: boolean; error?: string }[]>([]);

  // Hidden poster ref and state for current rendering route
  const hiddenPosterRef = useRef<HTMLDivElement>(null);
  const renderSeqRef = useRef(0);
  const [renderingRoute, setRenderingRoute] = useState<{
    seq: number;
    route: BusRoute;
    company: Company | null;
    companyName: string;
    contactPhone: string;
    contactEmail: string;
    tariff: string;
    lineCode: string;
    schedule: ParsedRouteSchedule;
    legends: TimeLegendEntry[];
    observations: string;
    isSimultaneous: boolean;
  } | null>(null);

  const activeBatchLegends = useMemo(() => {
    if (!renderingRoute) return [];
    const isRouteSimultaneous = renderingRoute.isSimultaneous;
    const grouped = new Map<string, { id: string; symbol: string; text: string }>();

    renderingRoute.legends.forEach(leg => {
      const dayTimes = renderingRoute.schedule[leg.day];
      if (!dayTimes || !leg.symbol) return;
      const tList = getLegendTimesList(leg);
      const hasMatch = tList.some(time => {
        const inIda = matchesLegendDirection(leg.direction, 'ida', isRouteSimultaneous) && dayTimes.ida?.includes(time);
        const inVolta = matchesLegendDirection(leg.direction, 'volta', isRouteSimultaneous) && dayTimes.volta?.includes(time);
        return inIda || inVolta;
      });
      if (!hasMatch) return;

      const key = leg.symbol.trim().toLowerCase();
      const existing = grouped.get(key);
      if (existing) {
        if (!existing.text && leg.text) existing.text = leg.text;
      } else {
        grouped.set(key, {
          id: leg.id || key,
          symbol: leg.symbol.trim(),
          text: (leg.text || '').trim(),
        });
      }
    });

    return sortLegendsAlphabetically(Array.from(grouped.values()));
  }, [renderingRoute]);

  const batchPosterMetrics = useMemo(() => {
    if (!renderingRoute) return null;
    const legendLengths = activeBatchLegends.map(l => (l.text || '').trim().length);
    const maxLegendTextLen = legendLengths.length > 0 ? Math.max(...legendLengths) : 0;
    const avgLegendTextLen =
      legendLengths.length > 0
        ? legendLengths.reduce((acc, len) => acc + len, 0) / legendLengths.length
        : 0;

    return computePosterTypographyMetrics({
      companyName: renderingRoute.companyName,
      lineCode: renderingRoute.lineCode,
      origin: renderingRoute.route.origin || '',
      destination: renderingRoute.route.destination || '',
      includeIda,
      includeVolta,
      simultaneousDepartures: renderingRoute.isSimultaneous,
      weekdaysIdaCount: renderingRoute.schedule.weekdays.ida.length,
      weekdaysVoltaCount: renderingRoute.schedule.weekdays.volta.length,
      saturdayIdaCount: renderingRoute.schedule.saturday.ida.length,
      saturdayVoltaCount: renderingRoute.schedule.saturday.volta.length,
      sundayIdaCount: renderingRoute.schedule.sunday.ida.length,
      sundayVoltaCount: renderingRoute.schedule.sunday.volta.length,
      legendCount: activeBatchLegends.length,
      maxLegendTextLen,
      avgLegendTextLen,
      observationsText: renderingRoute.observations,
      observationColumns: (() => {
        try {
          const saved = Number(localStorage.getItem(`vialivre_timetable_obs_cols_${renderingRoute.route.id}`));
          return Number.isFinite(saved) && saved >= 0 && saved <= 12 ? Math.round(saved) : 0;
        } catch {
          return 0;
        }
      })(),
      sectionCount: getValidRouteSections(renderingRoute.route.sections).length,
      passageBlockCount: renderingRoute.schedule.passageGroups?.length || 0,
      tariffText: `Tarifa: R$ ${renderingRoute.tariff}`,
      contactPhone: renderingRoute.contactPhone,
      contactEmail: renderingRoute.contactEmail,
      effectiveDate,
    });
  }, [renderingRoute, activeBatchLegends, includeIda, includeVolta, effectiveDate]);

  const resolveRouteCompany = (route: BusRoute): Company | null => {
    const autuanteId = route.empresa_autuante_id ? String(route.empresa_autuante_id).trim() : '';
    const operatorId = route.company_id ? String(route.company_id).trim() : '';
    const rawName = (route.empresa_autuante || '').trim().toLowerCase();

    if (autuanteId) {
      const byAutuanteId = companies.find(c => c.id === autuanteId);
      if (byAutuanteId) return byAutuanteId;
    }
    if (!autuanteId && operatorId) {
      const byOperatorId = companies.find(c => c.id === operatorId);
      if (byOperatorId) return byOperatorId;
    }

    const rawId = (autuanteId || operatorId).toLowerCase();
    return (
      companies.find(
        c =>
          (rawId && c.nome_fantasia && c.nome_fantasia.toLowerCase() === rawId) ||
          (rawId && c.name && c.name.toLowerCase() === rawId) ||
          (rawId && c.razao_social && c.razao_social.toLowerCase() === rawId) ||
          (rawName && c.nome_fantasia && c.nome_fantasia.toLowerCase() === rawName) ||
          (rawName && c.name && c.name.toLowerCase() === rawName) ||
          (rawName && c.razao_social && c.razao_social.toLowerCase() === rawName)
      ) ||
      (operatorId ? companies.find(c => c.id === operatorId) || null : null)
    );
  };

  const selectedActingCompany = useMemo(() => {
    if (selectedCompanyId === 'AUTO') return null;
    return companies.find(c => c.id === selectedCompanyId) || null;
  }, [selectedCompanyId, companies]);

  const matchesActingCompany = (route: BusRoute, company: Company): boolean => {
    return routeMatchesCompanyOrAutuante(route, company);
  };

  const companyScopedRoutes = useMemo(() => {
    if (!filterBySelectedCompany) return sortedRoutes;
    if (selectedActingCompany) {
      return sortedRoutes.filter(r => matchesActingCompany(r, selectedActingCompany));
    }
    if (initialAutuanteFilter) {
      return sortedRoutes.filter(r => routeMatchesCompanyOrAutuante(r, initialAutuanteFilter));
    }
    return sortedRoutes;
  }, [sortedRoutes, filterBySelectedCompany, selectedActingCompany, initialAutuanteFilter]);

  // Filtered routes organized and sorted identically to the main RouteManager screen
  const filteredRoutes = useMemo(() => {
    if (!searchTerm.trim()) return companyScopedRoutes;
    return companyScopedRoutes.filter(r => {
      const comp = companies.find(c => c.id === r.company_id || c.id === r.empresa_autuante_id);
      return matchesNormalizedSearch(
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
        r.route_type,
        r.empresa_autuante,
        comp?.name,
        comp?.nome_fantasia,
        comp?.razao_social,
        comp?.cnpj
      );
    });
  }, [companyScopedRoutes, searchTerm, companies]);

  const handleChangeActingCompany = (newCompanyId: string) => {
    setSelectedCompanyId(newCompanyId);
    if (newCompanyId === 'AUTO') {
      setFilterBySelectedCompany(false);
    } else if (filterBySelectedCompany) {
      const targetComp = companies.find(c => c.id === newCompanyId);
      if (targetComp) {
        setSelectedRouteIds(new Set(sortedRoutes.filter(r => matchesActingCompany(r, targetComp)).map(r => r.id)));
      }
    }
  };

  const handleToggleFilterByCompany = (checked: boolean) => {
    setFilterBySelectedCompany(checked);
    if (checked && selectedActingCompany) {
      setSelectedRouteIds(
        new Set(sortedRoutes.filter(r => matchesActingCompany(r, selectedActingCompany)).map(r => r.id))
      );
    }
  };

  // Handle select / deselect all
  const handleSelectAll = () => {
    setSelectedRouteIds(new Set(filteredRoutes.map(r => r.id)));
  };

  const handleDeselectAll = () => {
    setSelectedRouteIds(new Set());
  };

  const toggleRouteSelection = (id: string) => {
    setSelectedRouteIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Helper to fetch schedule for a single route
  const fetchRouteSchedule = async (route: BusRoute, isSimultaneous = false): Promise<ParsedRouteSchedule> => {
    const weekdaysEntries: ScheduleEntryLike[] = [];
    const saturdayEntries: ScheduleEntryLike[] = [];
    const sundayEntries: ScheduleEntryLike[] = [];

    try {
      const { data, error } = await postgresClient
        .from('timetables')
        .select('*')
        .or(`route_id.eq.${route.id},route_id.eq.${route.prefixo_linha}`);

      if (!error && Array.isArray(data) && data.length > 0) {
        data.forEach((row: any) => {
          const rowSection = typeof row.section_name === 'string' ? row.section_name : undefined;
          if (row.schedule && typeof row.schedule === 'object') {
            const extractItems = (arr: any[], target: ScheduleEntryLike[]) => {
              if (Array.isArray(arr)) {
                arr.forEach((x: any) => {
                  const t = typeof x === 'string' ? x : x?.time;
                  if (!t) return;
                  const dir = typeof x === 'object' && x?.direction ? String(x.direction).toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA' : 'IDA';
                  const sec = typeof x === 'object' && x?.section_name ? String(x.section_name) : rowSection;
                  const entryType = typeof x === 'object' && x?.entry_type ? String(x.entry_type).toUpperCase() : undefined;
                  const passagePt = typeof x === 'object' && x?.passage_point ? String(x.passage_point).toUpperCase() : undefined;
                  const ptName = typeof x === 'object' && x?.point_name ? String(x.point_name) : undefined;
                  target.push({
                    time: String(t).trim(),
                    direction: dir,
                    section_name: sec,
                    ...(entryType === 'PASSAGEM' ? { entry_type: 'PASSAGEM' } : {}),
                    ...(passagePt === 'ORIGIN' || passagePt === 'DESTINATION' ? { passage_point: passagePt } : {}),
                    ...(ptName ? { point_name: ptName } : {}),
                  });
                });
              }
            };
            extractItems(row.schedule.weekdays, weekdaysEntries);
            extractItems(row.schedule.saturday, saturdayEntries);
            extractItems(row.schedule.sunday, sundayEntries);
          }

          const rawDay = (row.day_type || row.day_of_week || row.tipo_dia || row.category || '').toString().toLowerCase();
          const rawTime = row.time || row.departure_time || row.horario;
          const rowDir = (row.direction || row.sentido || '').toString().toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA';

          if (rawTime) {
            const timeStr = String(rawTime).slice(0, 5);
            const entry: ScheduleEntryLike = { time: timeStr, direction: rowDir, section_name: rowSection };
            if (rawDay.includes('week') || rawDay.includes('util') || rawDay.includes('segunda') || rawDay.includes('sexta')) {
              weekdaysEntries.push(entry);
            } else if (rawDay.includes('sat') || rawDay.includes('sab') || rawDay.includes('sábado')) {
              saturdayEntries.push(entry);
            } else if (rawDay.includes('sun') || rawDay.includes('dom') || rawDay.includes('domingo')) {
              sundayEntries.push(entry);
            }
          }
        });
      }
    } catch (err) {
      console.warn("Consulta Supabase timetables (batch):", err);
    }

    const appendFromRouteSchedule = (arr: any[] | undefined, target: ScheduleEntryLike[]) => {
      if (Array.isArray(arr)) {
        arr.forEach((item: any) => {
          const t = typeof item === 'string' ? item : item?.time;
          if (!t) return;
          const dir = typeof item === 'object' && item?.direction ? String(item.direction).toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA' : 'IDA';
          const sec = typeof item === 'object' && item?.section_name ? String(item.section_name) : undefined;
          const entryType = typeof item === 'object' && item?.entry_type ? String(item.entry_type).toUpperCase() : undefined;
          const passagePt = typeof item === 'object' && item?.passage_point ? String(item.passage_point).toUpperCase() : undefined;
          const ptName = typeof item === 'object' && item?.point_name ? String(item.point_name) : undefined;
          target.push({
            time: String(t).trim(),
            direction: dir,
            section_name: sec,
            ...(entryType === 'PASSAGEM' ? { entry_type: 'PASSAGEM' } : {}),
            ...(passagePt === 'ORIGIN' || passagePt === 'DESTINATION' ? { passage_point: passagePt } : {}),
            ...(ptName ? { point_name: ptName } : {}),
          });
        });
      }
    };

    if (weekdaysEntries.length === 0) {
      appendFromRouteSchedule(route.schedule?.weekdays, weekdaysEntries);
    }
    if (saturdayEntries.length === 0) {
      appendFromRouteSchedule(route.schedule?.saturday, saturdayEntries);
    }
    if (sundayEntries.length === 0) {
      appendFromRouteSchedule(route.schedule?.sunday, sundayEntries);
    }

    const routeTrips = trips.filter(t => t.route_id === route.id && t.departure_time);
    const hasAnySchedule = weekdaysEntries.length > 0 || saturdayEntries.length > 0 || sundayEntries.length > 0;

    if (!hasAnySchedule && routeTrips.length > 0) {
      routeTrips.forEach(t => {
        const d = new Date(t.trip_date);
        const day = d.getDay();
        const time = String(t.departure_time).slice(0, 5);
        const dir = t.direction || 'IDA';
        const entry: ScheduleEntryLike = { time, direction: dir };
        if (day === 0) {
          sundayEntries.push(entry);
        } else if (day === 6) {
          saturdayEntries.push(entry);
        } else {
          weekdaysEntries.push(entry);
        }
      });
    }

    const passageGroups = discoverPassageGroups(
      {
        weekdays: weekdaysEntries,
        saturday: saturdayEntries,
        sunday: sundayEntries,
      },
      route.sections,
      route.origin,
      route.destination
    );

    if (isSimultaneous) {
      const wdMerged = orderScheduleTimesWithSections(weekdaysEntries, route.sections);
      const satMerged = orderScheduleTimesWithSections(saturdayEntries, route.sections);
      const sunMerged = orderScheduleTimesWithSections(sundayEntries, route.sections);
      return {
        weekdays: { ida: [...wdMerged], volta: [...wdMerged] },
        saturday: { ida: [...satMerged], volta: [...satMerged] },
        sunday: { ida: [...sunMerged], volta: [...sunMerged] },
        passageGroups,
      };
    }

    return {
      weekdays: {
        ida: orderScheduleTimesWithSections(weekdaysEntries, route.sections, 'IDA'),
        volta: orderScheduleTimesWithSections(weekdaysEntries, route.sections, 'VOLTA')
      },
      saturday: {
        ida: orderScheduleTimesWithSections(saturdayEntries, route.sections, 'IDA'),
        volta: orderScheduleTimesWithSections(saturdayEntries, route.sections, 'VOLTA')
      },
      sunday: {
        ida: orderScheduleTimesWithSections(sundayEntries, route.sections, 'IDA'),
        volta: orderScheduleTimesWithSections(sundayEntries, route.sections, 'VOLTA')
      },
      passageGroups,
    };
  };

  // Helper to retrieve saved legends for a route (merging localStorage + route.schedule across both directions)
  const getLegendsForRoute = (route: BusRoute): TimeLegendEntry[] => {
    const entriesMap = new Map<string, TimeLegendEntry>();
    const symbolTextMap = new Map<string, string>();

    const addLegendArray = (arr: any[]) => {
      arr.forEach((l: any) => {
        if (!l || !l.symbol) return;
        const sym = String(l.symbol).trim();
        if (!sym) return;
        const symKey = sym.toLowerCase();
        if (l.text && !symbolTextMap.has(symKey)) {
          symbolTextMap.set(symKey, String(l.text).trim());
        }
        if (l.day === 'weekdays' || l.day === 'saturday' || l.day === 'sunday') {
          const dir: 'ida' | 'volta' | 'both' =
            l.direction === 'volta' ? 'volta' : l.direction === 'both' ? 'both' : 'ida';
          const tList = getLegendTimesList(l);
          if (tList.length === 0) return;
          const key = `${l.day}_${dir}_${symKey}`;
          const existing = entriesMap.get(key);
          if (existing) {
            existing.times = Array.from(new Set([...(existing.times || []), ...tList])).sort();
            existing.time = existing.times[0] || '';
            if (!existing.text && l.text) existing.text = String(l.text).trim();
          } else {
            entriesMap.set(key, {
              id: `leg_${key}`,
              day: l.day,
              direction: dir,
              times: [...tList].sort(),
              time: tList[0] || '',
              symbol: sym,
              text: (l.text || symbolTextMap.get(symKey) || '').trim(),
            });
          }
        }
      });
    };

    try {
      const saved = localStorage.getItem(`consimp_route_legends_${route.id}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          addLegendArray(parsed);
        }
      }
    } catch (e) {
      // ignore
    }

    if (Array.isArray(route.route_legends)) {
      addLegendArray(route.route_legends);
    }

    // Mescla também legendas definidas diretamente em route.schedule (Ida e Volta)
    if (route.schedule) {
      (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
        const items = route.schedule?.[day];
        if (!Array.isArray(items)) return;
        items.forEach((item: any) => {
          if (!item?.legend_symbol || !item?.time) return;
          const sym = String(item.legend_symbol).trim();
          const symKey = sym.toLowerCase();
          const dir: 'ida' | 'volta' = item.direction === 'VOLTA' ? 'volta' : 'ida';
          if (item.legend_text && !symbolTextMap.has(symKey)) {
            symbolTextMap.set(symKey, String(item.legend_text).trim());
          }
          const key = `${day}_${dir}_${symKey}`;
          const existing = entriesMap.get(key);
          if (existing) {
            if (!existing.times?.includes(item.time)) {
              existing.times = [...(existing.times || []), item.time].sort();
              existing.time = existing.times[0] || '';
            }
            if (!existing.text && (item.legend_text || symbolTextMap.get(symKey))) {
              existing.text = (item.legend_text || symbolTextMap.get(symKey) || '').trim();
            }
          } else {
            entriesMap.set(key, {
              id: `leg_${key}`,
              day,
              direction: dir,
              times: [item.time],
              time: item.time,
              symbol: sym,
              text: (item.legend_text || symbolTextMap.get(symKey) || '').trim(),
            });
          }
        });
      });
    }

    return Array.from(entriesMap.values());
  };

  const handleCancelOrClose = () => {
    if (!isExporting) {
      onClose();
      return;
    }
    cancelRequestedRef.current = true;
    closeAfterCancelRef.current = true;
    setIsCancelling(true);
    setCurrentProgress(prev => ({
      ...prev,
      routeName: 'Cancelando exportação em lote...'
    }));
  };

  // Execute Batch Export into ZIP (background-safe: Web Lock + Worker timers + MessageChannel, zero requestAnimationFrame)
  const handleStartBatchExport = async () => {
    const selectedList = companyScopedRoutes.filter(r => selectedRouteIds.has(r.id));
    if (selectedList.length === 0) {
      addToast?.("Selecione pelo menos uma rota para exportar.", "warning");
      return;
    }

    cancelRequestedRef.current = false;
    closeAfterCancelRef.current = false;
    setIsCancelling(false);
    setIsExporting(true);
    setCompletedList([]);
    const zip = new JSZip();
    const total = selectedList.length;
    const titleTracker = createDocumentTitleProgressTracker();

    let successCount = 0;
    const usedZipEntryNames = new Set<string>();
    const sanitizeFilenamePart = (val: string) =>
      val.trim().replace(/[/\\?%*:|"<>]/g, '-').replace(/\s+/g, ' ').trim();

    try {
      await runWithBackgroundExportSession(async () => {
        const resolvedBatchCompanyNames = new Set<string>();

        for (let i = 0; i < total; i++) {
          if (cancelRequestedRef.current) break;

          const currentRoute = selectedList[i];
          const routeDisplayName = `${currentRoute.prefixo_linha || ''} ${currentRoute.origin} x ${currentRoute.destination}`.trim();
          const percent = Math.round((i / total) * 100);

          setCurrentProgress({
            current: i + 1,
            total,
            routeName: routeDisplayName,
            percent
          });
          titleTracker.update(`⏳ ${i + 1}/${total} (${percent}%) — Exportando Grades`);

          try {
            const routeCompany = selectedActingCompany || resolveRouteCompany(currentRoute);
            const rawActingDisplay = (
              routeCompany?.nome_fantasia ||
              routeCompany?.name ||
              routeCompany?.razao_social ||
              currentRoute.empresa_autuante ||
              systemSettings?.company_name ||
              'ViaLivre'
            ).trim();
            if (rawActingDisplay) {
              resolvedBatchCompanyNames.add(rawActingDisplay);
            }

            const compName = (
              routeCompany?.nome_fantasia || 
              routeCompany?.name || 
              routeCompany?.razao_social || 
              currentRoute.empresa_autuante ||
              systemSettings?.company_name || 
              'EMPRESA'
            ).toUpperCase();

            const phone = routeCompany?.contact_phone || (routeCompany as any)?.phone || systemSettings?.support_phone || '';
            const email = routeCompany?.contact_email || (routeCompany as any)?.email || systemSettings?.support_email || '';
            const totalPrice = toNum(currentRoute.price) + toNum(currentRoute.toll) + toNum(currentRoute.fees);
            const tariffStr = totalPrice > 0 ? formatFixed(totalPrice).replace('.', ',') : '0,00';
            const lineCodeStr = (currentRoute.prefixo_linha || currentRoute.code || '').trim();

            let routeSimultaneous = simultaneousDepartures || Boolean(currentRoute.simultaneous_departures);
            if (!routeSimultaneous && currentRoute.simultaneous_departures === undefined && currentRoute.id) {
              try {
                if (localStorage.getItem(`consimp_route_simultaneous_${currentRoute.id}`) === 'true') {
                  routeSimultaneous = true;
                }
              } catch {}
            }

            const schedule = await fetchRouteSchedule(currentRoute, routeSimultaneous);
            if (cancelRequestedRef.current) break;

            const legends = getLegendsForRoute(currentRoute);

            let observationsStr = (currentRoute.schedule_observations || '').trim();
            if (!observationsStr && currentRoute.id) {
              try {
                const savedObs = localStorage.getItem(`consimp_route_observations_${currentRoute.id}`);
                if (savedObs && savedObs.trim()) observationsStr = savedObs.trim();
              } catch {}
            }

            const sharedObsTrimmed = sharedObservationText.trim();
            if (sharedObservationMode === 'replace') {
              observationsStr = sharedObsTrimmed;
            } else if (sharedObservationMode === 'append' && sharedObsTrimmed) {
              observationsStr = observationsStr
                ? (observationsStr.includes(sharedObsTrimmed) ? observationsStr : `${observationsStr}\n${sharedObsTrimmed}`)
                : sharedObsTrimmed;
            }

            const nextSeq = ++renderSeqRef.current;

            // Mount the hidden poster element with this route's data and unique render sequence
            setRenderingRoute({
              seq: nextSeq,
              route: currentRoute,
              company: routeCompany,
              companyName: compName,
              contactPhone: phone,
              contactEmail: email,
              tariff: tariffStr,
              lineCode: lineCodeStr,
              schedule,
              legends,
              observations: observationsStr,
              isSimultaneous: routeSimultaneous
            });

            // Wait deterministically via MessageChannel + Worker timer (no requestAnimationFrame)
            const posterEl = await waitForRenderSequence(hiddenPosterRef, nextSeq, 2500);
            if (cancelRequestedRef.current) break;
            if (!posterEl) {
              throw new Error("Elemento do cartaz não encontrado no DOM");
            }

            await waitForNodeReadyForCapture(posterEl, { settleMs: 45, imageTimeoutMs: 3000 });
            if (cancelRequestedRef.current) break;

            const dataUrl = await captureElementToPngDataUrl(posterEl, {
              pixelRatio: 3,
              cacheBust: true,
              skipFonts: true,
              backgroundColor: '#ffffff',
              filter: (node: HTMLElement | any) => {
                if (node instanceof HTMLLinkElement && node.rel === 'stylesheet') {
                  return false;
                }
                return !node.classList?.contains('no-export');
              }
            });
            if (cancelRequestedRef.current) break;

            const pages = await sliceDataUrlToA4Pages(dataUrl, posterEl);

            // Sanitize filename parts: keep only route/line info on files inside the ZIP
            // ("Grade Horária - Empresa" is applied exclusively to the ZIP archive name)
            const cleanLineCode = sanitizeFilenamePart(lineCodeStr);
            const cleanOrigin = sanitizeFilenamePart(currentRoute.origin || 'Origem') || 'Origem';
            const cleanDest = sanitizeFilenamePart(currentRoute.destination || 'Destino') || 'Destino';
            const routeDetail = cleanLineCode
              ? `${cleanLineCode} - ${cleanOrigin} x ${cleanDest}`
              : `${cleanOrigin} x ${cleanDest}`;

            if (pages.length === 1) {
              const baseEntryName = routeDetail;
              let candidateFilename = `${baseEntryName}.png`;
              let dupIdx = 2;
              while (usedZipEntryNames.has(candidateFilename.toLowerCase())) {
                candidateFilename = `${baseEntryName} (${dupIdx++}).png`;
              }
              usedZipEntryNames.add(candidateFilename.toLowerCase());
              zip.file(candidateFilename, pages[0].dataUrl.split(',')[1], { base64: true });
            } else {
              pages.forEach((pg, pgIdx) => {
                const pageBase = `${routeDetail} - Página ${pgIdx + 1}`;
                let candidateFilename = `${pageBase}.png`;
                let dupIdx = 2;
                while (usedZipEntryNames.has(candidateFilename.toLowerCase())) {
                  candidateFilename = `${pageBase} (${dupIdx++}).png`;
                }
                usedZipEntryNames.add(candidateFilename.toLowerCase());
                zip.file(candidateFilename, pg.dataUrl.split(',')[1], { base64: true });
              });
            }
            successCount++;
            setCompletedList(prev => [...prev, { id: currentRoute.id, name: routeDisplayName, success: true }]);
          } catch (err: any) {
            if (cancelRequestedRef.current) break;
            console.error(`Erro ao gerar PNG para rota ${routeDisplayName}:`, err);
            setCompletedList(prev => [...prev, { id: currentRoute.id, name: routeDisplayName, success: false, error: err?.message || 'Erro ao renderizar' }]);
          }
        }

        if (cancelRequestedRef.current) {
          titleTracker.restore();
          addToast?.("Exportação em lote cancelada.", "warning");
          return;
        }

        // Finished processing all routes - generate zip
        setCurrentProgress({
          current: total,
          total,
          routeName: "Compactando arquivo ZIP...",
          percent: 100
        });
        titleTracker.update(`📦 Compactando ZIP (${successCount}/${total})...`);

        const zipBlob = await zip.generateAsync({ type: 'blob' });
        if (cancelRequestedRef.current) {
          titleTracker.restore();
          addToast?.("Exportação em lote cancelada.", "warning");
          return;
        }

        const selectedActingRaw = selectedActingCompany
          ? (
              selectedActingCompany.nome_fantasia ||
              selectedActingCompany.name ||
              selectedActingCompany.razao_social ||
              ''
            ).trim()
          : resolvedBatchCompanyNames.size === 1
            ? Array.from(resolvedBatchCompanyNames)[0]
            : (systemSettings?.company_name || 'ViaLivre').trim();

        const cleanZipCompany = sanitizeFilenamePart(selectedActingRaw) || 'ViaLivre';
        const zipFilename = `Grade Horária - ${cleanZipCompany}.zip`;

        triggerSafeFileDownload(zipBlob, zipFilename);

        addToast?.(`Exportação concluída! ${successCount} grades foram compactadas com sucesso em ${zipFilename}.`, "success");
        titleTracker.complete(`✅ ${successCount} grades exportadas!`);
      });
    } catch (zipErr) {
      if (!cancelRequestedRef.current) {
        console.error("Erro ao gerar arquivo compactado ZIP:", zipErr);
        addToast?.("Erro ao compactar o arquivo ZIP.", "error");
      }
      titleTracker.restore();
    } finally {
      const shouldCloseAfterCancel = cancelRequestedRef.current && closeAfterCancelRef.current;
      cancelRequestedRef.current = false;
      closeAfterCancelRef.current = false;
      setIsCancelling(false);
      setIsExporting(false);
      setIsMinimized(false);
      setRenderingRoute(null);
      if (shouldCloseAfterCancel) {
        onClose();
      }
    }
  };

  if (!isOpen) return null;

  return (
    <>
      {isExporting && isMinimized ? (
        <div className="fixed bottom-4 right-4 z-[250] w-[340px] max-w-[calc(100vw-2rem)] bg-slate-900 text-white rounded-2xl shadow-2xl border-2 border-yellow-400 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 size={18} className="animate-spin text-amber-400 shrink-0" />
              <span className="text-xs font-black uppercase tracking-wider text-yellow-300 truncate">
                Exportando em 2º plano ({currentProgress.current}/{currentProgress.total})
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsMinimized(false)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors shrink-0"
                title="Restaurar janela de exportação"
              >
                <Maximize2 size={14} />
              </button>
              <button
                type="button"
                onClick={handleCancelOrClose}
                disabled={isCancelling}
                className="p-1.5 rounded-lg bg-red-600/90 hover:bg-red-600 text-white transition-colors shrink-0 disabled:opacity-50"
                title="Cancelar exportação em lote"
              >
                <X size={14} />
              </button>
            </div>
          </div>
          <p className="text-[11px] text-slate-300 truncate font-medium">
            {currentProgress.routeName || 'Preparando grade...'}
          </p>
          <div className="flex items-center gap-2.5">
            <div className="flex-1 bg-slate-800 rounded-full h-2 overflow-hidden border border-slate-700">
              <div
                className="bg-gradient-to-r from-yellow-400 to-[#ff6a00] h-full transition-all duration-300 rounded-full"
                style={{ width: `${currentProgress.percent}%` }}
              />
            </div>
            <span className="text-xs font-mono font-black text-amber-400 shrink-0">
              {currentProgress.percent}%
            </span>
          </div>
        </div>
      ) : (
        <div
          onClick={() => { if (!isExporting) onClose(); }}
          className="fixed inset-0 z-[250] flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-1.5 sm:p-6 overflow-y-auto"
        >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 15 }}
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-zinc-900 w-full max-w-full xl:max-w-5xl max-h-[96dvh] rounded-2xl sm:rounded-3xl shadow-2xl border-2 border-yellow-400 flex flex-col overflow-hidden"
      >
        {/* Modal Header */}
        <div className="p-4 sm:p-5 sm:px-8 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white flex flex-wrap justify-between items-start sm:items-center gap-3 border-b border-slate-200 dark:border-slate-800 shrink-0 max-w-full">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-br from-amber-400 to-[#ff6a00] flex items-center justify-center text-slate-950 font-black shadow-lg shrink-0">
              <FolderArchive size={22} />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-xl font-black uppercase italic tracking-tight text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                <span>Exportação em Lote de Grades (ZIP)</span>
                <span className="text-[10px] not-italic font-sans font-black bg-amber-400 text-slate-950 px-2.5 py-0.5 rounded-full uppercase tracking-normal shrink-0">
                  Alta Resolução (PNG)
                </span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 break-words">
                Selecione as rotas desejadas para gerar e baixar um arquivo compactado (.ZIP) com todas as grades em PNG.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {isExporting && (
              <button
                type="button"
                onClick={() => setIsMinimized(true)}
                className="px-2.5 py-2 text-xs font-black uppercase tracking-wider bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-amber-300 rounded-xl flex items-center gap-1.5 transition-colors"
                title="Continuar exportação em segundo plano dentro da tela"
              >
                <Minimize2 size={15} />
                <span className="hidden sm:inline">2º Plano</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleCancelOrClose}
              disabled={isCancelling}
              title={isExporting ? 'Cancelar exportação e fechar' : 'Fechar janela'}
              className="p-2 text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
            >
              <X size={24} />
            </button>
          </div>
        </div>

        {/* Modal Controls and Filter Bar */}
        <div className="p-3.5 sm:p-5 bg-slate-50 dark:bg-zinc-950/60 border-b border-slate-200 dark:border-zinc-800 flex flex-col gap-3 shrink-0 max-w-full">
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
            {/* Search bar */}
            <div className="relative flex-1 lg:max-w-sm min-w-0">
              <Search className="absolute left-3.5 top-3 text-slate-400" size={16} />
              <input
                type="text"
                placeholder="Buscar por prefixo, linha, origem ou destino..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                disabled={isExporting}
                className="w-full min-w-0 pl-10 pr-4 py-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-900 dark:text-zinc-100 outline-none focus:border-amber-400 transition-all shadow-xs"
              />
            </div>

            {/* Empresa Atuante Selector */}
            <div className="flex items-center gap-2 bg-white dark:bg-zinc-900 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 shadow-xs min-w-0 flex-1 lg:max-w-md">
              {selectedActingCompany?.logo_url ? (
                <img
                  src={selectedActingCompany.logo_url}
                  alt={selectedActingCompany.nome_fantasia || selectedActingCompany.name}
                  className="w-5 h-5 rounded object-contain shrink-0 bg-white border border-slate-200"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <Building2 size={16} className="text-amber-500 shrink-0" />
              )}
              <span className="text-[10px] font-black uppercase text-slate-400 shrink-0 whitespace-nowrap">
                Empresa Atuante:
              </span>
              <div className="flex-1 min-w-0">
                <SearchableSelect
                  value={selectedCompanyId === 'AUTO' ? '' : selectedCompanyId}
                  onChange={(val) => handleChangeActingCompany(val || 'AUTO')}
                  disabled={isExporting}
                  emptyOptionLabel="Automático (Empresa vinculada à rota)"
                  placeholder="Automático (Empresa vinculada à rota)"
                  searchPlaceholder="Pesquisar empresa por nome, razão social ou CNPJ..."
                  buttonClassName="w-full text-xs font-black text-slate-800 dark:text-zinc-100 bg-transparent outline-none cursor-pointer truncate py-0.5"
                  options={[...companies]
                    .sort((a, b) =>
                      (a.nome_fantasia || a.name || a.razao_social || '').localeCompare(
                        b.nome_fantasia || b.name || b.razao_social || ''
                      )
                    )
                    .map((c) => ({
                      value: c.id,
                      label: c.nome_fantasia || c.name || c.razao_social || '',
                      sublabel: [c.razao_social, c.cnpj].filter(Boolean).join(' • ') || undefined,
                      searchText: buildSearchText(c.name, c.nome_fantasia, c.razao_social, c.cnpj),
                    }))}
                />
              </div>
            </div>

            {/* Quick Configuration Options */}
            <div className="flex items-center gap-2.5 sm:gap-3 flex-wrap">
              {/* Partidas / Paradas Simultâneas (por padrão segue o cadastro de cada rota) */}
              <label
                className={`flex items-center gap-2 cursor-pointer select-none px-3 py-2 rounded-xl border text-xs font-bold transition-all ${
                  simultaneousDepartures
                    ? 'bg-amber-400 border-amber-500 text-slate-950 font-black shadow-sm'
                    : 'bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:border-amber-400 shadow-xs'
                }`}
                title="Quando desmarcado, cada rota segue automaticamente a opção salva no cadastro da grade horária"
              >
                <input
                  type="checkbox"
                  checked={simultaneousDepartures}
                  onChange={(e) => setSimultaneousDepartures(e.target.checked)}
                  disabled={isExporting}
                  className="w-4 h-4 shrink-0 text-amber-600 rounded border-slate-300 focus:ring-amber-400 cursor-pointer"
                />
                <span>Forçar Paradas Simultâneas</span>
              </label>

              {/* Data de Vigência */}
              <div className="flex items-center gap-1.5 bg-white dark:bg-zinc-900 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 shadow-xs min-w-0">
                <Calendar size={14} className="text-amber-500 shrink-0" />
                <span className="text-[10px] font-black uppercase text-slate-400 shrink-0">Vigência:</span>
                <input
                  type="text"
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                  disabled={isExporting}
                  placeholder="DD/MM/AAAA"
                  className="w-24 min-w-0 text-xs font-mono font-bold bg-transparent outline-none dark:text-zinc-200"
                />
              </div>
            </div>
          </div>

          {/* Active Company Banner & Optional Route Filter */}
          {selectedActingCompany && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-amber-400 text-slate-950 shrink-0">
                  Empresa Ativa no ZIP
                </span>
                <span className="font-black text-slate-800 dark:text-amber-200 truncate">
                  {selectedActingCompany.nome_fantasia || selectedActingCompany.name || selectedActingCompany.razao_social}
                </span>
                <span className="hidden sm:inline text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                  (Logo, nome e SAC aplicados a todas as grades selecionadas)
                </span>
              </div>

              <label className="flex items-center gap-2 cursor-pointer select-none text-[11px] font-bold text-slate-700 dark:text-zinc-200 shrink-0">
                <input
                  type="checkbox"
                  checked={filterBySelectedCompany}
                  onChange={(e) => handleToggleFilterByCompany(e.target.checked)}
                  disabled={isExporting}
                  className="w-3.5 h-3.5 text-amber-600 rounded border-slate-300 focus:ring-amber-400 cursor-pointer"
                />
                <span>Filtrar apenas rotas vinculadas a esta empresa</span>
              </label>
            </div>
          )}

          {/* Shared Observation Controls for Selected Routes */}
          <div className="flex flex-col gap-2 px-3.5 py-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[10px] font-black uppercase text-slate-700 dark:text-zinc-200">
                <FileText size={14} className="text-[#08456c] dark:text-blue-400 shrink-0" />
                <span>Observação nas Rotas Selecionadas:</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'individual', label: 'Manter individual de cada rota' },
                  { id: 'replace', label: 'Aplicar comum (Substituir)' },
                  { id: 'append', label: 'Acrescentar comum' },
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isExporting}
                    onClick={() => setSharedObservationMode(opt.id as 'individual' | 'replace' | 'append')}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase transition-colors cursor-pointer ${
                      sharedObservationMode === opt.id
                        ? 'bg-[#08456c] text-white'
                        : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {sharedObservationMode !== 'individual' && (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="text"
                  value={sharedObservationText}
                  onChange={(e) => setSharedObservationText(e.target.value)}
                  disabled={isExporting || isSavingSharedObs}
                  placeholder="Digite a observação para aplicar em todas as rotas selecionadas..."
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-900 dark:text-zinc-100 outline-none focus:border-blue-500"
                />
                {onApplyObservationsToRoutes && (
                  <button
                    type="button"
                    disabled={isExporting || isSavingSharedObs || selectedRouteIds.size === 0}
                    onClick={async () => {
                      const targetIds = companyScopedRoutes.filter(r => selectedRouteIds.has(r.id)).map(r => r.id);
                      if (targetIds.length === 0) return;
                      setIsSavingSharedObs(true);
                      try {
                        await onApplyObservationsToRoutes(targetIds, sharedObservationText, sharedObservationMode);
                      } finally {
                        setIsSavingSharedObs(false);
                      }
                    }}
                    className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-black uppercase tracking-wider whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5"
                    title="Grava esta observação permanentemente no cadastro das rotas selecionadas"
                  >
                    {isSavingSharedObs ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                    <span>Salvar nas {companyScopedRoutes.filter(r => selectedRouteIds.has(r.id)).length} selecionadas</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Selection Toolbar */}
        <div className="px-4 sm:px-5 py-3 bg-white dark:bg-zinc-900 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 text-xs font-bold text-slate-600 dark:text-zinc-400 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-black text-slate-900 dark:text-zinc-100">
              {companyScopedRoutes.filter(r => selectedRouteIds.has(r.id)).length} de {companyScopedRoutes.length} rotas selecionadas
            </span>
            {companyScopedRoutes.filter(r => selectedRouteIds.has(r.id)).length > 0 && (
              <span className="px-2 py-0.5 bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 rounded-md text-[10px] font-black border border-amber-300 dark:border-amber-800">
                Pronto para compactar
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSelectAll}
              disabled={isExporting}
              className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 text-[11px] font-bold flex items-center gap-1.5 transition-colors"
            >
              <CheckSquare size={13} className="text-amber-500 shrink-0" />
              <span>Selecionar Todas</span>
            </button>
            <button
              type="button"
              onClick={handleDeselectAll}
              disabled={isExporting}
              className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 text-[11px] font-bold flex items-center gap-1.5 transition-colors"
            >
              <Square size={13} className="text-slate-400 shrink-0" />
              <span>Desmarcar Todas</span>
            </button>
          </div>
        </div>

        {/* Routes Selection Grid / List */}
        <div className="flex-1 overflow-y-auto p-5 custom-scrollbar bg-slate-100/60 dark:bg-zinc-950/40">
          {filteredRoutes.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <Bus size={40} className="text-slate-300 dark:text-zinc-700 mb-3" />
              <p className="text-sm font-black text-slate-400 uppercase">Nenhum itinerário encontrado</p>
              <p className="text-xs text-slate-400 mt-1">
                {filterBySelectedCompany
                  ? 'Nenhuma rota está vinculada diretamente à empresa selecionada. Desmarque o filtro para selecionar qualquer rota.'
                  : 'Verifique o termo digitado no campo de busca.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {filteredRoutes.map((route) => {
                const isSelected = selectedRouteIds.has(route.id);
                const routeLinkedCompany = resolveRouteCompany(route);
                const effectiveCompany = selectedActingCompany || routeLinkedCompany;
                const totalTimesCount = 
                  (route.schedule?.weekdays?.length || 0) +
                  (route.schedule?.saturday?.length || 0) +
                  (route.schedule?.sunday?.length || 0);

                return (
                  <div
                    key={route.id}
                    onClick={() => !isExporting && toggleRouteSelection(route.id)}
                    className={`p-4 rounded-2xl border-2 transition-all cursor-pointer select-none flex flex-col justify-between ${
                      isSelected
                        ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-400 shadow-md ring-1 ring-amber-400'
                        : 'bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 shadow-xs'
                    } ${isExporting ? 'opacity-60 pointer-events-none' : ''}`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="flex items-center flex-wrap gap-1.5">
                          <span className="font-mono font-black text-sm px-2.5 py-1 bg-slate-900 text-yellow-400 rounded-xl shadow-xs border border-slate-700">
                            {route.prefixo_linha || 'S/P'}
                          </span>
                          <span className="text-[10px] font-black uppercase text-slate-400">
                            {route.route_type || 'URBANO'}
                          </span>
                          {(simultaneousDepartures || route.simultaneous_departures) && (
                            <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-300 text-[#020617] border border-amber-500/60">
                              Simultâneas
                            </span>
                          )}
                          {(() => {
                            let hasObs = Boolean((route.schedule_observations || '').trim());
                            if (!hasObs && route.id) {
                              try {
                                const saved = localStorage.getItem(`consimp_route_observations_${route.id}`);
                                hasObs = Boolean(saved && saved.trim());
                              } catch {}
                            }
                            if (!hasObs) return null;
                            return (
                              <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950/60 text-[#08456c] dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                Obs
                              </span>
                            );
                          })()}
                        </div>
                        <div className="text-amber-500">
                          {isSelected ? <CheckSquare size={20} className="text-amber-500 fill-amber-100 dark:fill-amber-950" /> : <Square size={20} className="text-slate-300 dark:text-zinc-600" />}
                        </div>
                      </div>

                      <h4 className="font-black text-xs uppercase italic text-slate-800 dark:text-zinc-100 line-clamp-2 leading-snug">
                        {route.origin} <span className="text-amber-500 not-italic font-sans">x</span> {route.destination}
                      </h4>

                      {route.origin_station_platform && route.destination_station_platform && (
                        <p className="text-[9px] font-bold text-yellow-600 dark:text-yellow-400 mt-1 uppercase">
                          Plat: {route.origin_station_platform} ➔ {route.destination_station_platform}
                        </p>
                      )}

                      {(effectiveCompany || route.empresa_autuante) && (
                        <p className={`text-[10px] font-bold uppercase mt-1 truncate ${selectedActingCompany ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-zinc-400'}`}>
                          {selectedActingCompany ? 'Atuante: ' : (effectiveCompany || route.empresa_autuante) ? '• Autuante: ' : 'Empresa: '}
                          {selectedActingCompany
                            ? (selectedActingCompany.nome_fantasia || selectedActingCompany.name || selectedActingCompany.razao_social)
                            : (effectiveCompany?.nome_fantasia || effectiveCompany?.name || effectiveCompany?.razao_social || route.empresa_autuante)}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between border-t border-slate-100 dark:border-zinc-800 pt-2.5 mt-3 text-[10px] font-bold">
                      <span className="text-slate-500 dark:text-zinc-400">
                        {totalTimesCount > 0 ? `${totalTimesCount} horários cadastrados` : 'Sem horários diretos'}
                      </span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-black">
                        R$ {formatFixed(toNum(route.price) + toNum(route.toll) + toNum(route.fees))}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Batch Export In-Progress Overlay / Drawer */}
        <AnimatePresence>
          {isExporting && (
            <motion.div
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 30 }}
              className="p-5 bg-transparent no-glass border-t-2 border-yellow-400 shrink-0 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-10 h-10 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-black animate-pulse shrink-0">
                    <Loader2 size={22} className="animate-spin text-slate-950" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-yellow-300 bg-transparent">
                      Processando {currentProgress.current} de {currentProgress.total} grades
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-300 truncate bg-transparent">
                      {currentProgress.routeName}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <span className="text-xl font-mono font-black text-amber-600 dark:text-amber-400">
                    {currentProgress.percent}%
                  </span>
                  <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block uppercase">
                    Progresso Geral
                  </span>
                </div>
              </div>

              {/* Progress bar */}
              <div className="w-full bg-slate-200 dark:bg-slate-800 rounded-full h-3 overflow-hidden border border-slate-300 dark:border-slate-700">
                <div
                  className="bg-gradient-to-r from-yellow-400 to-[#ff6a00] h-full transition-all duration-300 rounded-full"
                  style={{ width: `${currentProgress.percent}%` }}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Modal Footer Actions */}
        <div className="p-3.5 sm:p-4 sm:px-8 bg-white dark:bg-zinc-900 border-t border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0 max-w-full">
          <p className="text-xs text-slate-500 dark:text-zinc-400 text-center sm:text-left">
            Cada grade é gerada individualmente em <strong>PNG Alta Resolução (3x)</strong> e adicionada ao arquivo <strong>.ZIP</strong>.
          </p>

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleCancelOrClose}
              disabled={isCancelling}
              className="flex-1 sm:flex-none px-5 sm:px-6 py-3 rounded-xl text-xs font-black uppercase border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isCancelling ? 'Cancelando...' : 'Cancelar'}
            </button>
            <button
              onClick={handleStartBatchExport}
              disabled={isExporting || companyScopedRoutes.filter(r => selectedRouteIds.has(r.id)).length === 0}
              className="flex-1 sm:flex-none px-5 sm:px-8 py-3 bg-gradient-to-r from-amber-400 to-[#ff6a00] hover:from-amber-500 hover:to-[#e65f00] text-slate-950 font-black rounded-xl text-xs uppercase flex items-center justify-center gap-2 shadow-xl border-2 border-slate-950 active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {isExporting ? (
                <>
                  <Loader2 size={16} className="animate-spin text-slate-950 shrink-0" />
                  <span>Gerando ZIP ({currentProgress.current}/{currentProgress.total})...</span>
                </>
              ) : (
                <>
                  <FileArchive size={16} className="text-slate-950 shrink-0" />
                  <span>Baixar ZIP ({companyScopedRoutes.filter(r => selectedRouteIds.has(r.id)).length} Rotas)</span>
                </>
              )}
            </button>
          </div>
        </div>
      </motion.div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* CONTAINER OFF-SCREEN / OCULTO PARA RENDERIZAR CADA CARTAZ DURANTE O LOTE */}
      {/* ========================================================================= */}
      <div 
        style={{ 
          position: 'fixed', 
          top: '-99999px', 
          left: '-99999px', 
          zIndex: -100, 
          pointerEvents: 'none', 
          opacity: 0 
        }}
      >
        {renderingRoute && batchPosterMetrics && (
          <div
            ref={hiddenPosterRef}
            data-render-seq={renderingRoute.seq}
            className="bg-white text-slate-900 w-[794px] min-h-[1123px] flex flex-row shadow-2xl relative select-text"
            style={{
              fontFamily: 'Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
              boxSizing: 'border-box',
              borderWidth: '6px',
              borderStyle: 'solid',
              borderColor: timetableColors.outer_border,
            }}
          >
            {/* Coluna Principal (Formato Folha A4) */}
            <div className="flex-1 min-w-0 flex flex-col justify-between bg-white">
              {/* 1. CABEÇALHO SUPERIOR */}
              <div
                data-a4-block="header"
                className="p-5 flex items-center justify-between shadow-md"
                style={{
                  backgroundColor: timetableColors.header_bg,
                  borderBottomWidth: '4px',
                  borderBottomStyle: 'solid',
                  borderBottomColor: timetableColors.header_border,
                  color: timetableColors.header_text,
                }}
              >
                <div className="flex items-center gap-4 min-w-0 w-full">
                  {renderingRoute.company?.logo_url ? (
                    <div className="w-16 h-16 bg-white rounded-2xl p-1.5 flex items-center justify-center shadow-xl border-4 border-white/90 shrink-0 overflow-hidden">
                      <img 
                        src={renderingRoute.company.logo_url} 
                        alt={renderingRoute.companyName} 
                        className="w-full h-full object-contain"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          const target = e.currentTarget as HTMLImageElement;
                          if (!target.src.endsWith('/Logo_ViaLivre.png')) {
                            target.src = '/Logo_ViaLivre.png';
                          }
                        }}
                      />
                    </div>
                  ) : (
                    <div className="w-16 h-16 bg-white rounded-full flex flex-col items-center justify-center text-[#ff6a00] shadow-xl border-4 border-white/90 shrink-0">
                      <Bus size={28} className="text-[#ff6a00]" />
                      <span className="text-[9px] font-black uppercase tracking-tighter leading-none mt-0.5 text-slate-900">
                        {renderingRoute.companyName.slice(0, 8)}
                      </span>
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <AutoFitText
                      as="h1"
                      minFontSize={batchPosterMetrics.headerTitleMinPx}
                      maxFontSize={batchPosterMetrics.headerTitleMaxPx}
                      maxLines={1}
                      lineHeight={1.1}
                      fitKey={`btitle-${renderingRoute.route.id}-${batchPosterMetrics.headerTitleMaxPx}`}
                      className="w-full font-black uppercase tracking-wider drop-shadow-sm whitespace-nowrap"
                      style={{ color: timetableColors.header_text }}
                    >
                      QUADRO DE HORÁRIOS
                    </AutoFitText>
                    <AutoFitText
                      as="p"
                      minFontSize={batchPosterMetrics.companyNameMinPx}
                      maxFontSize={batchPosterMetrics.companyNameMaxPx}
                      maxLines={2}
                      lineHeight={1.15}
                      fitKey={`bcomp-${renderingRoute.route.id}-${renderingRoute.companyName}`}
                      className="w-full font-black uppercase tracking-wide mt-1 drop-shadow-sm"
                      style={{ color: timetableColors.header_company_text }}
                    >
                      {renderingRoute.companyName}
                    </AutoFitText>
                  </div>
                </div>
              </div>

              {/* 2. LINHA / TRAJETO */}
              <div
                data-a4-block="banner"
                className="px-6 border-b-4 border-slate-200 text-center shadow-inner"
                style={{
                  backgroundColor: timetableColors.banner_bg,
                  paddingTop: `${batchPosterMetrics.routeBannerPadY}px`,
                  paddingBottom: `${batchPosterMetrics.routeBannerPadY}px`,
                }}
              >
                <AutoFitText
                  as="h2"
                  minFontSize={batchPosterMetrics.routeTitleMinPx}
                  maxFontSize={batchPosterMetrics.routeTitleMaxPx}
                  maxLines={1}
                  lineHeight={1.2}
                  fitKey={`broute-${renderingRoute.route.id}-${renderingRoute.lineCode}-${renderingRoute.route.origin}-${renderingRoute.route.destination}-${includeIda}-${includeVolta}`}
                  className="w-full font-black uppercase italic tracking-tight text-slate-900 flex items-center justify-center flex-nowrap whitespace-nowrap gap-x-2"
                >
                  {includeIda && includeVolta ? (
                    <>
                      {renderingRoute.lineCode && (
                        <span
                          className="not-italic font-mono font-black px-2.5 py-0.5 rounded-lg shadow-sm border border-slate-700 inline-flex items-center shrink-0 whitespace-nowrap"
                          style={{ fontSize: '0.72em', lineHeight: 1.15, backgroundColor: timetableColors.accent_badge_bg, color: timetableColors.accent_badge_text }}
                        >
                          {renderingRoute.lineCode}
                        </span>
                      )}
                      <span className="whitespace-nowrap">{renderingRoute.route.origin}</span>
                      <span className="text-slate-400 not-italic font-sans shrink-0" style={{ fontSize: '0.8em' }}>x</span>
                      <span className="whitespace-nowrap">{renderingRoute.route.destination}</span>
                    </>
                  ) : includeIda ? (
                    <>
                      {renderingRoute.lineCode && (
                        <span
                          className="not-italic font-mono font-black px-2.5 py-0.5 rounded-lg shadow-sm border border-slate-700 inline-flex items-center shrink-0 whitespace-nowrap"
                          style={{ fontSize: '0.72em', lineHeight: 1.15, backgroundColor: timetableColors.accent_badge_bg, color: timetableColors.accent_badge_text }}
                        >
                          {renderingRoute.lineCode}
                        </span>
                      )}
                      <span className="whitespace-nowrap">{renderingRoute.route.origin}</span>
                      <span className="text-amber-500 font-sans font-bold not-italic shrink-0">➔</span>
                      <span className="whitespace-nowrap">{renderingRoute.route.destination}</span>
                    </>
                  ) : (
                    <>
                      <span className="whitespace-nowrap">{renderingRoute.route.destination}</span>
                      <span className="text-amber-500 font-sans font-bold not-italic shrink-0">➔</span>
                      {renderingRoute.lineCode && (
                        <span
                          className="not-italic font-mono font-black px-2.5 py-0.5 rounded-lg shadow-sm border border-slate-700 inline-flex items-center shrink-0 whitespace-nowrap"
                          style={{ fontSize: '0.72em', lineHeight: 1.15, backgroundColor: timetableColors.accent_badge_bg, color: timetableColors.accent_badge_text }}
                        >
                          {renderingRoute.lineCode}
                        </span>
                      )}
                      <span className="whitespace-nowrap">{renderingRoute.route.origin}</span>
                    </>
                  )}
                </AutoFitText>

                {renderingRoute.isSimultaneous && (
                  <div className="mt-2.5 inline-block mx-auto py-1 px-5 bg-amber-300 text-slate-950 font-black text-xs uppercase tracking-widest rounded-lg border-2 border-slate-900 shadow-sm">
                    ★ Saídas Simultâneas ★
                  </div>
                )}
              </div>

              {/* 3. SEÇÕES DE HORÁRIOS */}
              <div
                className="flex-1 flex flex-col justify-start"
                style={{
                  padding: `${batchPosterMetrics.posterSectionPad}px`,
                  gap: `${batchPosterMetrics.posterSectionGap}px`,
                }}
              >
                {[
                  { key: 'weekdays' as const, label: 'Segunda a Sexta-feira' },
                  { key: 'saturday' as const, label: 'Sábados' },
                  { key: 'sunday' as const, label: 'Domingos e Feriados' }
                ].map(day => {
                  const dayTimes = renderingRoute.schedule[day.key];

                  const renderTimeList = (list: string[], dir: 'ida' | 'volta', isPassage = false) => {
                    const baseTimeColor = isPassage
                      ? timetableColors.passage_time_text
                      : timetableColors.departure_time_text;

                    if (list.length === 0) {
                      return (
                        <span
                          className="font-bold uppercase tracking-wider italic py-1 block text-center"
                          style={{
                            fontSize: `${Math.max(10, Math.min(12, batchPosterMetrics.timeFontPx - 2))}px`,
                            color: baseTimeColor,
                            opacity: 0.65,
                          }}
                        >
                          Nenhum horário cadastrado
                        </span>
                      );
                    }
                    return (
                      <div
                        className="flex flex-wrap items-center justify-center py-0.5"
                        style={{
                          columnGap: `${batchPosterMetrics.timeGapXPx}px`,
                          rowGap: `${batchPosterMetrics.timeGapYPx}px`,
                        }}
                      >
                        {list.map((time, idx) => {
                          const leg = renderingRoute.legends.find(l => {
                            if (l.day !== day.key) return false;
                            if (!matchesLegendDirection(l.direction, dir, renderingRoute.isSimultaneous)) return false;
                            return getLegendTimesList(l).includes(time);
                          });

                          return (
                            <React.Fragment key={`${time}-${idx}`}>
                              <span
                                className="inline-flex items-baseline font-black font-mono tracking-wider"
                                style={{
                                  fontSize: `${batchPosterMetrics.timeFontPx}px`,
                                  lineHeight: 1.2,
                                  color: leg ? timetableColors.legend_time_text : baseTimeColor,
                                }}
                              >
                                <span>{time}</span>
                                {leg && (
                                  <sup
                                    className="text-yellow-400 font-black ml-0.5 font-sans tracking-normal select-none drop-shadow-sm"
                                    style={{ fontSize: `${batchPosterMetrics.timeSupPx}px` }}
                                  >
                                    {leg.symbol}
                                  </sup>
                                )}
                              </span>
                              {idx < list.length - 1 && (
                                <span
                                  className="select-none font-sans"
                                  style={{
                                    fontSize: `${batchPosterMetrics.timeBulletPx}px`,
                                    color: baseTimeColor,
                                    opacity: 0.45,
                                  }}
                                >
                                  •
                                </span>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    );
                  };

                  const hasPassagesInRoute = (renderingRoute.schedule.passageGroups?.length || 0) > 0;

                  return (
                    <div
                      key={day.key}
                      data-a4-block={hasPassagesInRoute ? undefined : 'day'}
                      className="rounded-xl overflow-hidden border-2 shadow-md"
                      style={{
                        borderColor: timetableColors.departure_body_bg,
                        backgroundColor: timetableColors.departure_body_bg,
                      }}
                    >
                      <div
                        data-a4-block={hasPassagesInRoute ? 'day-header' : undefined}
                        className="px-4 flex items-center justify-between border-b-2 border-black/20"
                        style={{
                          backgroundColor: timetableColors.day_header_bg,
                          color: timetableColors.day_header_text,
                          paddingTop: `${batchPosterMetrics.dayHeaderPadY}px`,
                          paddingBottom: `${batchPosterMetrics.dayHeaderPadY}px`,
                        }}
                      >
                        <h3
                          className="font-black uppercase tracking-widest"
                          style={{ fontSize: `${batchPosterMetrics.dayHeaderPx}px`, lineHeight: 1.2, color: timetableColors.day_header_text }}
                        >
                          {day.label}
                        </h3>
                        {renderingRoute.isSimultaneous && (
                          <span className="text-[11px] font-bold uppercase tracking-wider opacity-80">
                            Saídas Simultâneas
                          </span>
                        )}
                      </div>

                      {(() => {
                        const routeLayout = resolveScheduleDisplayBlocks({
                          layoutConfig: loadRouteLayoutConfig(renderingRoute.route.id, renderingRoute.route.schedule_layout_config),
                          routeOrigin: renderingRoute.route.origin || 'Origem',
                          routeDestination: renderingRoute.route.destination || 'Destino',
                          includeIda,
                          includeVolta,
                          simultaneousDepartures: renderingRoute.isSimultaneous,
                          passageGroups: renderingRoute.schedule.passageGroups || [],
                        });
                        const rows = groupScheduleBlocksIntoRows(routeLayout.blocks);
                        return (
                          <div className="flex flex-col divide-y-2 divide-black/20">
                            {rows.map((row, rowIdx) => {
                              const isPair = row.length === 2;
                              const renderBlock = (block: ResolvedScheduleBlock) => {
                                const isPassage = block.kind === 'PASSAGEM';
                                const blockTimes = isPassage
                                  ? (block.passageTimesByDay?.[day.key] || [])
                                  : block.direction === 'VOLTA'
                                    ? dayTimes.volta
                                    : dayTimes.ida;
                                const headerBg = isPassage ? timetableColors.passage_header_bg : timetableColors.departure_header_bg;
                                const bodyBg = isPassage ? timetableColors.passage_body_bg : timetableColors.departure_body_bg;

                                return (
                                  <div key={block.id} className="flex flex-col min-w-0" style={{ backgroundColor: bodyBg }}>
                                    <div
                                      className="py-2 px-2.5 text-center border-b-2 border-black/20 flex flex-col items-center justify-center min-w-0 gap-0.5"
                                      style={{ minHeight: `${batchPosterMetrics.columnHeaderMinH}px`, backgroundColor: headerBg }}
                                    >
                                      {renderingRoute.isSimultaneous && block.id === 'saida_ida' ? (
                                        <div className="flex items-center justify-center gap-2">
                                          <span className="px-2 py-0.5 bg-yellow-400 text-slate-950 font-black text-[11px] uppercase rounded font-mono shadow-sm">
                                            SIMULTÂNEAS
                                          </span>
                                          <span
                                            className="font-black uppercase tracking-wider text-white"
                                            style={{ fontSize: `${batchPosterMetrics.columnHeaderMaxPx}px` }}
                                          >
                                            Saídas Simultâneas
                                          </span>
                                        </div>
                                      ) : (
                                        <>
                                          <AutoFitText
                                            as="span"
                                            minFontSize={batchPosterMetrics.columnHeaderMinPx}
                                            maxFontSize={batchPosterMetrics.columnHeaderMaxPx}
                                            maxLines={1}
                                            lineHeight={1.15}
                                            fitKey={`bblk-${renderingRoute.route.id}-${day.key}-${block.id}-${isPair ? 'h' : 'f'}`}
                                            className="w-full font-black uppercase tracking-wide text-white text-center block whitespace-nowrap"
                                            title={block.label}
                                          >
                                            {block.label}
                                          </AutoFitText>
                                        </>
                                      )}
                                    </div>
                                    <div
                                      className="flex-1 flex flex-col justify-center"
                                      style={{ padding: `${batchPosterMetrics.timeBlockPad}px` }}
                                    >
                                      {renderTimeList(blockTimes, isPassage ? 'ida' : (block.direction === 'VOLTA' ? 'volta' : 'ida'), isPassage)}
                                    </div>
                                  </div>
                                );
                              };
                              if (isPair) {
                                return (
                                  <div
                                    key={`brow-${rowIdx}`}
                                    data-a4-block={hasPassagesInRoute ? 'schedule-row' : undefined}
                                    className="grid grid-cols-2 divide-x-2 divide-[#08456c]"
                                  >
                                    {row.map(renderBlock)}
                                  </div>
                                );
                              }
                              return (
                                <div
                                  key={`brow-${rowIdx}`}
                                  data-a4-block={hasPassagesInRoute ? 'schedule-row' : undefined}
                                >
                                  {renderBlock(row[0])}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>

              {/* 3.5 LEGENDAS (SE EXISTIREM) */}
              {activeBatchLegends.length > 0 && (
                <div
                  data-a4-block="legend"
                  className="bg-slate-100 border-t-4 border-slate-300 px-5 text-slate-900 shadow-inner"
                  style={{
                    paddingTop: `${batchPosterMetrics.legendPadY}px`,
                    paddingBottom: `${batchPosterMetrics.legendPadY}px`,
                  }}
                >
                  <div className="flex items-center gap-2 mb-2 pb-1.5 border-b border-slate-200 min-w-0">
                    <span className="px-2.5 py-0.5 bg-[#08456c] text-yellow-300 font-black text-[11px] uppercase rounded font-mono shadow-xs shrink-0">
                      LEGENDA
                    </span>
                    <h4
                      className="font-black uppercase tracking-wider text-slate-800 truncate"
                      style={{ fontSize: `${batchPosterMetrics.legendTitlePx}px` }}
                    >
                      Observações de Itinerário / Outras Direções
                    </h4>
                  </div>
                  <div
                    className="grid gap-x-4 gap-y-2"
                    style={{
                      gridTemplateColumns: `repeat(${batchPosterMetrics.legendCols}, minmax(0, 1fr))`,
                    }}
                  >
                    {activeBatchLegends.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-start gap-2 bg-white rounded-xl border border-slate-200 shadow-xs min-w-0"
                        style={{ padding: `${batchPosterMetrics.legendItemPad}px` }}
                      >
                        <span
                          className="font-mono font-black text-slate-950 bg-yellow-400 px-2 py-0.5 rounded shrink-0 shadow-xs border border-yellow-500"
                          style={{ fontSize: `${batchPosterMetrics.legendSymbolPx}px` }}
                        >
                          {item.symbol}
                        </span>
                        <div className="min-w-0 flex-1">
                          <AutoFitText
                            as="span"
                            minFontSize={9}
                            maxFontSize={batchPosterMetrics.legendTextPx}
                            maxLines={3}
                            lineHeight={1.25}
                            fitKey={`bleg-${renderingRoute.route.id}-${item.id}-${item.text}`}
                            className="w-full font-black text-slate-900 uppercase block"
                          >
                            {item.text}
                          </AutoFitText>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 3.6 OBSERVAÇÕES: Notas gerais da grade horária */}
              {renderingRoute.observations.trim().length > 0 && (() => {
                const obsText = renderingRoute.observations.trim();
                const obsLines = obsText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
                let obsCols = 0;
                try {
                  const saved = Number(localStorage.getItem(`vialivre_timetable_obs_cols_${renderingRoute.route.id}`));
                  if ([2, 3, 4].includes(saved)) obsCols = saved;
                } catch {}
                const useMultiCol = obsCols > 1;
                return (
                <div
                  data-a4-block="observations"
                  className="bg-amber-50/90 border-t-4 border-amber-400 px-6"
                  style={{
                    paddingTop: `${batchPosterMetrics.obsPadY}px`,
                    paddingBottom: `${batchPosterMetrics.obsPadY}px`,
                  }}
                >
                  <div className="flex items-center gap-2 mb-1.5 pb-1 border-b border-amber-200/80 min-w-0">
                    <span className="px-2.5 py-0.5 bg-[#08456c] text-yellow-300 font-black text-[11px] uppercase rounded font-mono shadow-xs shrink-0">
                      OBS
                    </span>
                    <h4
                      className="font-black uppercase tracking-wider text-slate-800 truncate"
                      style={{ fontSize: `${batchPosterMetrics.obsTitlePx}px` }}
                    >
                      Observações da Grade Horária
                    </h4>
                  </div>
                  {useMultiCol && obsLines.length > 1 ? (
                    <div
                      className="grid gap-x-4 gap-y-1 font-bold text-slate-900 break-words leading-snug"
                      style={{
                        gridTemplateColumns: `repeat(${obsCols}, minmax(0, 1fr))`,
                        fontSize: `${batchPosterMetrics.obsTextPx}px`,
                      }}
                    >
                      {obsLines.map((line, idx) => (
                        <p key={idx} className="min-w-0 break-words">
                          {line}
                        </p>
                      ))}
                    </div>
                  ) : useMultiCol ? (
                    <p
                      className="font-bold text-slate-900 whitespace-pre-line break-words leading-snug"
                      style={{
                        fontSize: `${batchPosterMetrics.obsTextPx}px`,
                        columnCount: obsCols,
                        columnGap: '16px',
                      }}
                    >
                      {obsText}
                    </p>
                  ) : (
                    <p
                      className="font-bold text-slate-900 whitespace-pre-line break-words leading-snug"
                      style={{ fontSize: `${batchPosterMetrics.obsTextPx}px` }}
                    >
                      {obsText}
                    </p>
                  )}
                </div>
                );
              })()}

              {/* 4. TARIFA */}
              <div
                data-a4-block="tariff"
                className="px-6 text-center shadow-md"
                style={{
                  backgroundColor: timetableColors.tariff_bg,
                  borderTopWidth: '4px',
                  borderTopStyle: 'solid',
                  borderTopColor: timetableColors.tariff_border,
                  color: timetableColors.tariff_text,
                  paddingTop: `${batchPosterMetrics.tariffPadY}px`,
                  paddingBottom: `${batchPosterMetrics.tariffPadY}px`,
                }}
              >
                <AutoFitText
                  as="p"
                  minFontSize={batchPosterMetrics.tariffMinPx}
                  maxFontSize={batchPosterMetrics.tariffMaxPx}
                  maxLines={1}
                  lineHeight={1.15}
                  fitKey={`btariff-${renderingRoute.route.id}-${renderingRoute.tariff}`}
                  className="w-full font-black uppercase tracking-wider drop-shadow-sm"
                  style={{ color: timetableColors.tariff_text }}
                >
                  Tarifa: R$ {renderingRoute.tariff}
                </AutoFitText>
              </div>

              {/* 4.5 SEÇÕES: Origem, Destino e Tarifa por Seção na ordem cadastrada */}
              {(() => {
                const batchSections = getValidRouteSections(renderingRoute.route.sections);
                if (batchSections.length === 0) return null;
                return (
                  <div
                    data-a4-block="sections"
                    className="bg-[#fff7ed] border-t-2 border-orange-300 px-6"
                    style={{
                      paddingTop: `${batchPosterMetrics.sectionPadY}px`,
                      paddingBottom: `${batchPosterMetrics.sectionPadY}px`,
                    }}
                  >
                    <div className="flex items-center gap-2 mb-1.5 pb-1 border-b border-orange-200 min-w-0">
                      <span className="px-2 py-0.5 bg-[#08456c] text-yellow-300 font-black text-[10px] uppercase rounded font-mono shadow-xs shrink-0">
                        SEÇÕES
                      </span>
                      <h4
                        className="font-black uppercase tracking-wider text-orange-950 truncate"
                        style={{ fontSize: `${batchPosterMetrics.sectionTitlePx}px` }}
                      >
                        Tarifas por Seção
                      </h4>
                    </div>
                    <div
                      className={`grid gap-x-3 gap-y-1.5 ${
                        batchSections.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
                      }`}
                    >
                      {batchSections.map((sec, idx) => {
                        const secOrigin = (sec.origin || renderingRoute.route.origin || '').trim();
                        const secDest = (sec.destination || renderingRoute.route.destination || '').trim();
                        const secPrice = formatFixed(toNum(sec.price)).replace('.', ',');
                        return (
                          <div
                            key={`${sec.name || 'sec'}-${idx}`}
                            className="flex items-center justify-between gap-2 bg-white border border-orange-200 rounded-lg px-2.5 py-1.5 shadow-xs min-w-0"
                            style={{ fontSize: `${batchPosterMetrics.sectionTextPx}px` }}
                          >
                            <div className="flex items-center gap-1.5 min-w-0 flex-1">
                              <span className="w-4 h-4 rounded-full bg-orange-600 text-white font-black text-[9px] flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <span className="font-black text-slate-900 truncate">
                                {secOrigin} → {secDest}
                              </span>
                            </div>
                            <span className="font-black font-mono text-orange-700 whitespace-nowrap shrink-0">
                              R$ {secPrice}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* 5. RODAPÉ DE ATENDIMENTO */}
              <div
                data-a4-block="footer"
                className="text-white px-6 border-t-4 border-slate-900"
                style={{
                  backgroundColor: timetableColors.footer_bg,
                  paddingTop: `${batchPosterMetrics.sacPadY}px`,
                  paddingBottom: `${batchPosterMetrics.sacPadY}px`,
                }}
              >
                <div className="flex flex-col items-center justify-center text-center space-y-1.5 min-w-0">
                  <h4
                    className="font-black uppercase tracking-[0.25em]"
                    style={{ fontSize: `${batchPosterMetrics.sacTitlePx}px`, color: timetableColors.footer_title_text }}
                  >
                    SERVIÇO DE ATENDIMENTO AO CLIENTE
                  </h4>
                  <AutoFitText
                    as="div"
                    minFontSize={batchPosterMetrics.sacContactMinPx}
                    maxFontSize={batchPosterMetrics.sacContactMaxPx}
                    maxLines={2}
                    lineHeight={1.25}
                    fitKey={`bsac-${renderingRoute.route.id}-${renderingRoute.contactPhone}-${renderingRoute.contactEmail}`}
                    className="w-full font-bold text-slate-100 flex flex-wrap items-center justify-center gap-x-8 gap-y-1"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <Phone size={13} className="text-yellow-400 shrink-0" />
                      <span className="tracking-wide break-all">{renderingRoute.contactPhone || 'Telefone não informado'}</span>
                    </span>
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <Mail size={13} className="text-yellow-400 shrink-0" />
                      <span className="tracking-wide break-all">{renderingRoute.contactEmail || 'E-mail não informado'}</span>
                    </span>
                  </AutoFitText>
                </div>
              </div>
            </div>

            {/* DATA DE ATUALIZAÇÃO: Tarja Vertical */}
            <div
              className="w-14 text-white border-l-4 border-slate-900 flex flex-col items-center justify-center py-6 px-1 select-none shrink-0 overflow-hidden"
              style={{ backgroundColor: timetableColors.date_strip_bg }}
            >
              <AutoFitText
                as="div"
                axis="vertical"
                minFontSize={batchPosterMetrics.dateStripMinPx}
                maxFontSize={batchPosterMetrics.dateStripMaxPx}
                maxLines={0}
                lineHeight={1.1}
                fitKey={`bdate-${renderingRoute.route.id}-${effectiveDate}`}
                className="font-black uppercase whitespace-nowrap max-h-full"
                style={{
                  color: timetableColors.date_strip_text,
                  writingMode: 'vertical-rl',
                  transform: 'rotate(180deg)',
                  letterSpacing: batchPosterMetrics.dateStripLetterSpacing,
                }}
              >
                ATUALIZADO EM {effectiveDate}
              </AutoFitText>
            </div>
          </div>
        )}
      </div>
    </>
  );
};

export default BatchTimetableExportModal;
