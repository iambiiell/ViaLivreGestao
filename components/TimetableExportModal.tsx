import React, { useState, useRef, useEffect, useMemo } from 'react';
import jsPDF from 'jspdf';
import { BusRoute, Company, SystemSettings, ScheduleLayoutConfig, ScheduleDisplayBlockConfig } from '../types';
import { toNum, formatFixed } from '../utils/number';
import { AutoFitText } from './AutoFitText';
import { SearchableSelect } from './SearchableSelect';
import {
  A4_HEIGHT_MM,
  A4_WIDTH_MM,
  computeA4PageSlices,
  computePosterTypographyMetrics,
  discoverPassageGroups,
  getValidRouteSections,
  groupScheduleBlocksIntoRows,
  loadRouteLayoutConfig,
  orderScheduleTimesWithSections,
  resolveScheduleDisplayBlocks,
  ResolvedScheduleBlock,
  resolveTimetableColors,
  saveRouteLayoutConfigLocal,
  sliceDataUrlToA4Pages,
  TimetableColorsConfig,
} from '../utils/timetableFit';
import {
  captureElementToPngDataUrl,
  createDocumentTitleProgressTracker,
  runWithBackgroundExportSession,
  triggerSafeFileDownload,
  waitForNodeReadyForCapture,
} from '../utils/backgroundExport';
import {
  DirectionalDayTimes,
  LegendDayKey,
  LegendDirectionKey,
  createEmptyDirectionalDayTimes,
  getLegendTimesList,
  matchesLegendDirection,
  sortLegendsAlphabetically,
} from '../utils/legendUtils';
import { 
  X, 
  Download, 
  Loader2, 
  Calendar, 
  Phone, 
  Mail, 
  ZoomIn, 
  ZoomOut, 
  RotateCcw, 
  Bus, 
  DollarSign, 
  Building2, 
  SlidersHorizontal,
  Plus,
  Trash2,
  ArrowRight,
  ArrowLeftRight,
  Copy,
  CheckCircle2,
  Navigation,
  Tag,
  Info,
  Sparkles,
  Check,
  CheckSquare,
  Square,
  Eye,
  ListChecks,
  Pencil,
  FileText,
  Clock,
  AlertTriangle,
  ArrowUp,
  ArrowDown,
  Columns2,
  Rows3,
  MapPin
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

export interface DirectionalTimes {
  ida: string[];
  volta: string[];
}

export interface TimeLegendEntry {
  id: string;
  day: 'weekdays' | 'saturday' | 'sunday';
  direction: 'ida' | 'volta' | 'both';
  times: string[];
  time?: string;
  symbol: string;
  text: string;
}

export interface TimetableExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  route: BusRoute;
  company?: Company;
  actingCompanyName?: string;
  systemSettings?: SystemSettings;
  initialTimes?: {
    weekdays: string[] | DirectionalTimes | any;
    saturday: string[] | DirectionalTimes | any;
    sunday: string[] | DirectionalTimes | any;
  };
  initialLegends?: TimeLegendEntry[];
  onSyncLegendsWithRoute?: (legends: TimeLegendEntry[]) => void;
  initialObservations?: string;
  onSyncObservationsWithRoute?: (observations: string) => void;
  onSyncLayoutConfigWithRoute?: (layoutConfig: ScheduleLayoutConfig) => void;
  onAdjustSchedule?: (route: BusRoute) => void;
  addToast?: (message: string, type?: 'success' | 'error' | 'warning') => void;
}

const parseDirectionalTimes = (input: any, sections?: BusRoute['sections']): DirectionalTimes => {
  if (!input) return { ida: [], volta: [] };

  if (typeof input === 'object' && !Array.isArray(input)) {
    if (Array.isArray(input.entries)) {
      return {
        ida: orderScheduleTimesWithSections(input.entries, sections, 'IDA'),
        volta: orderScheduleTimesWithSections(input.entries, sections, 'VOLTA')
      };
    }
    if (Array.isArray(input.ida) || Array.isArray(input.volta)) {
      const hasSectionObj =
        (Array.isArray(input.ida) && input.ida.some((x: any) => x && typeof x === 'object')) ||
        (Array.isArray(input.volta) && input.volta.some((x: any) => x && typeof x === 'object'));
      if (hasSectionObj) {
        return {
          ida: orderScheduleTimesWithSections(input.ida || [], sections),
          volta: orderScheduleTimesWithSections(input.volta || [], sections)
        };
      }
      return {
        ida: Array.isArray(input.ida)
          ? Array.from(new Set<string>(input.ida.map((s: any) => String(s).trim()).filter(Boolean)))
          : [],
        volta: Array.isArray(input.volta)
          ? Array.from(new Set<string>(input.volta.map((s: any) => String(s).trim()).filter(Boolean)))
          : []
      };
    }
  }

  if (Array.isArray(input)) {
    return {
      ida: orderScheduleTimesWithSections(input, sections, 'IDA'),
      volta: orderScheduleTimesWithSections(input, sections, 'VOLTA')
    };
  }

  return { ida: [], volta: [] };
};

const getSimultaneousDayTimes = (
  input: any,
  fallbackSchedule: any,
  sections?: BusRoute['sections']
): string[] => {
  if (input && typeof input === 'object' && !Array.isArray(input) && Array.isArray(input.entries)) {
    return orderScheduleTimesWithSections(input.entries, sections);
  }
  if (Array.isArray(input)) {
    return orderScheduleTimesWithSections(input, sections);
  }
  if (Array.isArray(fallbackSchedule) && fallbackSchedule.length > 0) {
    return orderScheduleTimesWithSections(fallbackSchedule, sections);
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    return Array.from(
      new Set<string>([
        ...(Array.isArray(input.ida) ? input.ida : []),
        ...(Array.isArray(input.volta) ? input.volta : [])
      ].map((s: any) => String(s).trim()).filter(Boolean))
    );
  }
  return [];
};

export const TimetableExportModal: React.FC<TimetableExportModalProps> = ({
  isOpen,
  onClose,
  route,
  company,
  actingCompanyName,
  systemSettings,
  initialTimes,
  initialLegends,
  onSyncLegendsWithRoute,
  initialObservations,
  onSyncObservationsWithRoute,
  onSyncLayoutConfigWithRoute,
  onAdjustSchedule,
  addToast
}) => {
  const posterRef = useRef<HTMLDivElement>(null);
  const [isExporting, setIsExporting] = useState(false);
  
  // Controles solicitados: Opções de Horário de Ida e Horário de Volta
  const [includeIda, setIncludeIda] = useState(true);
  const [includeVolta, setIncludeVolta] = useState(true);
  const [simultaneousDepartures, setSimultaneousDepartures] = useState(false);
  
  // Effective date (defaults to current date formatted DD/MM/YYYY)
  const defaultDateStr = useMemo(() => {
    return new Date().toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }, []);
  const [effectiveDate, setEffectiveDate] = useState(defaultDateStr);

  // Default fare
  const defaultPrice = useMemo(() => {
    const total = toNum(route.price) + toNum(route.toll) + toNum(route.fees);
    return total > 0 ? formatFixed(total).replace('.', ',') : '0,00';
  }, [route]);
  const [tariff, setTariff] = useState(defaultPrice);

  // Código da Linha (ex: L-01 ou 102)
  const lineCode = useMemo(() => {
    return (route.prefixo_linha || route.code || '').trim();
  }, [route.prefixo_linha, route.code]);

  // Seções válidas cadastradas na ordem exata do sistema
  const validSections = useMemo(() => {
    return getValidRouteSections(route.sections);
  }, [route.sections]);

  // Organização e disposição customizável de Saídas e Passagens
  const [layoutConfig, setLayoutConfig] = useState<ScheduleLayoutConfig | undefined>(() => {
    return loadRouteLayoutConfig(route.id, route.schedule_layout_config) as ScheduleLayoutConfig | undefined;
  });
  const [isLayoutModalOpen, setIsLayoutModalOpen] = useState(false);

  const [timetableColors, setTimetableColors] = useState<TimetableColorsConfig>(() =>
    resolveTimetableColors(systemSettings?.timetable_colors)
  );

  useEffect(() => {
    setTimetableColors(resolveTimetableColors(systemSettings?.timetable_colors));
  }, [systemSettings?.timetable_colors, isOpen]);

  useEffect(() => {
    const handleSettingsUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      setTimetableColors(resolveTimetableColors(detail?.timetable_colors));
    };
    window.addEventListener('vialivre-system-settings-updated', handleSettingsUpdated);
    return () => window.removeEventListener('vialivre-system-settings-updated', handleSettingsUpdated);
  }, []);

  const passageGroups = useMemo(() => {
    const pickDayEntries = (dayKey: 'weekdays' | 'saturday' | 'sunday') => {
      const initDay = initialTimes?.[dayKey];
      if (initDay && typeof initDay === 'object' && !Array.isArray(initDay) && Array.isArray(initDay.entries)) {
        return initDay.entries;
      }
      if (Array.isArray(initDay)) return initDay;
      return route.schedule?.[dayKey] || [];
    };
    return discoverPassageGroups(
      {
        weekdays: pickDayEntries('weekdays'),
        saturday: pickDayEntries('saturday'),
        sunday: pickDayEntries('sunday'),
      },
      validSections,
      route.origin,
      route.destination
    );
  }, [initialTimes, route.schedule, validSections, route.origin, route.destination]);

  const resolvedLayout = useMemo(() => {
    return resolveScheduleDisplayBlocks({
      layoutConfig,
      routeOrigin: route.origin || 'Origem',
      routeDestination: route.destination || 'Destino',
      includeIda,
      includeVolta,
      simultaneousDepartures,
      passageGroups,
    });
  }, [layoutConfig, route.origin, route.destination, includeIda, includeVolta, simultaneousDepartures, passageGroups]);

  const layoutRows = useMemo(() => {
    return groupScheduleBlocksIntoRows(resolvedLayout.blocks);
  }, [resolvedLayout.blocks]);

  const commitLayoutConfig = (nextConfig: ScheduleLayoutConfig) => {
    setLayoutConfig(nextConfig);
    saveRouteLayoutConfigLocal(route.id, nextConfig);
    onSyncLayoutConfigWithRoute?.(nextConfig);
  };

  const handleSetLayoutMode = (mode: 'SIDE_BY_SIDE' | 'STACKED' | 'CUSTOM') => {
    const blocks: ScheduleDisplayBlockConfig[] = resolvedLayout.blocks.map(b => ({
      id: b.id,
      kind: b.kind,
      ...(b.direction ? { direction: b.direction } : {}),
      ...(b.section_name ? { section_name: b.section_name } : {}),
      ...(b.passage_point ? { passage_point: b.passage_point } : {}),
      label: b.label,
      layout_width:
        mode === 'STACKED'
          ? 'FULL'
          : mode === 'SIDE_BY_SIDE'
            ? (simultaneousDepartures && b.id === 'saida_ida' ? 'FULL' : 'HALF')
            : b.layout_width,
    }));
    commitLayoutConfig({ layout_mode: mode, blocks });
  };

  const handleMoveLayoutBlock = (index: number, delta: -1 | 1) => {
    const list = [...resolvedLayout.blocks];
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const [moved] = list.splice(index, 1);
    list.splice(targetIdx, 0, moved);
    commitLayoutConfig({
      layout_mode: resolvedLayout.layoutMode,
      blocks: list.map(b => ({
        id: b.id,
        kind: b.kind,
        ...(b.direction ? { direction: b.direction } : {}),
        ...(b.section_name ? { section_name: b.section_name } : {}),
        ...(b.passage_point ? { passage_point: b.passage_point } : {}),
        label: b.label,
        layout_width: b.layout_width,
      })),
    });
  };

  const handleToggleLayoutBlockWidth = (blockId: string) => {
    const blocks: ScheduleDisplayBlockConfig[] = resolvedLayout.blocks.map(b => ({
      id: b.id,
      kind: b.kind,
      ...(b.direction ? { direction: b.direction } : {}),
      ...(b.section_name ? { section_name: b.section_name } : {}),
      ...(b.passage_point ? { passage_point: b.passage_point } : {}),
      label: b.label,
      layout_width: b.id === blockId ? (b.effective_width === 'FULL' ? 'HALF' : 'FULL') : b.effective_width,
    }));
    commitLayoutConfig({ layout_mode: 'CUSTOM', blocks });
  };

  // Dynamic Company info strictly following the route's company
  const companyName = useMemo(() => {
    return (
      company?.nome_fantasia || 
      company?.name || 
      company?.razao_social || 
      systemSettings?.company_name || 
      'EMPRESA'
    ).toUpperCase();
  }, [company, systemSettings]);

  const exportCompanyDisplayName = useMemo(() => {
    const raw = (
      actingCompanyName ||
      route.empresa_autuante ||
      company?.nome_fantasia ||
      company?.name ||
      company?.razao_social ||
      systemSettings?.company_name ||
      'ViaLivre'
    ).trim();
    return raw.replace(/[/\\?%*:|"<>]/g, '-').replace(/\s+/g, ' ').trim() || 'ViaLivre';
  }, [actingCompanyName, route.empresa_autuante, company, systemSettings]);

  // Telefone e email devem seguir o cadastro da empresa da rota a ser exportada
  const defaultContactPhone = useMemo(() => {
    return company?.contact_phone || (company as any)?.phone || systemSettings?.support_phone || '';
  }, [company, systemSettings]);

  const defaultContactEmail = useMemo(() => {
    return company?.contact_email || (company as any)?.email || systemSettings?.support_email || '';
  }, [company, systemSettings]);

  const [contactPhone, setContactPhone] = useState(defaultContactPhone);
  const [contactEmail, setContactEmail] = useState(defaultContactEmail);

  // Sincronizar quando a empresa ou rota mudar
  useEffect(() => {
    setContactPhone(defaultContactPhone);
    setContactEmail(defaultContactEmail);
  }, [defaultContactPhone, defaultContactEmail]);

  // Times state (Segunda a Sexta, Sábado, Domingo) com separação de IDA e VOLTA
  const [times, setTimes] = useState<{
    weekdays: DirectionalTimes;
    saturday: DirectionalTimes;
    sunday: DirectionalTimes;
  }>({
    weekdays: { ida: [], volta: [] },
    saturday: { ida: [], volta: [] },
    sunday: { ida: [], volta: [] }
  });

  // Referência fiel aos horários originalmente cadastrados no sistema
  const originalRegisteredTimesRef = useRef<{
    weekdays: DirectionalTimes;
    saturday: DirectionalTimes;
    sunday: DirectionalTimes;
  }>({
    weekdays: { ida: [], volta: [] },
    saturday: { ida: [], volta: [] },
    sunday: { ida: [], volta: [] }
  });

  // Custom added time inputs
  const [newTimeInputs, setNewTimeInputs] = useState({
    weekdays: { ida: '', volta: '' },
    saturday: { ida: '', volta: '' },
    sunday: { ida: '', volta: '' }
  });

  const previewContainerRef = useRef<HTMLDivElement>(null);
  const userAdjustedZoomRef = useRef(false);
  const [activeDrawerTab, setActiveDrawerTab] = useState<'weekdays' | 'saturday' | 'sunday'>('weekdays');
  const [showConfigDrawer, setShowConfigDrawer] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(0.75);
  const [fitZoom, setFitZoom] = useState(0.75);
  const [posterHeight, setPosterHeight] = useState(1123);
  const [pageBreakOffsets, setPageBreakOffsets] = useState<number[]>([]);

  const normalizeLegendEntries = (entries: TimeLegendEntry[]): TimeLegendEntry[] => {
    const map = new Map<string, TimeLegendEntry>();
    const symbolTextMap = new Map<string, string>();

    entries.forEach((l) => {
      if (!l?.symbol) return;
      const sym = String(l.symbol).trim();
      if (!sym) return;
      const symKey = sym.toLowerCase();
      if (l.text && l.text.trim() && !symbolTextMap.has(symKey)) {
        symbolTextMap.set(symKey, l.text.trim());
      }
    });

    entries.forEach((l) => {
      if (!l?.symbol) return;
      const sym = String(l.symbol).trim();
      if (!sym) return;
      const symKey = sym.toLowerCase();
      const day: LegendDayKey =
        l.day === 'saturday' ? 'saturday' : l.day === 'sunday' ? 'sunday' : 'weekdays';
      const dirRaw = String(l.direction || 'ida').toLowerCase();
      const dir: 'ida' | 'volta' | 'both' =
        dirRaw === 'volta' ? 'volta' : dirRaw === 'both' || dirRaw === 'ambos' ? 'both' : 'ida';
      const tList = getLegendTimesList(l);
      const isPlaceholder = tList.length === 0;
      const compositeKey = isPlaceholder
        ? `placeholder_${symKey}`
        : `${day}_${dir}_${symKey}`;

      const existing = map.get(compositeKey);
      const resolvedText = (l.text || symbolTextMap.get(symKey) || '').trim();

      if (existing) {
        const mergedTimes = Array.from(new Set([...(existing.times || []), ...tList])).sort((a, b) =>
          a.localeCompare(b)
        );
        existing.times = mergedTimes;
        existing.time = mergedTimes[0] || '';
        if (!existing.text && resolvedText) existing.text = resolvedText;
      } else {
        map.set(compositeKey, {
          id: isPlaceholder ? `leg_placeholder_${symKey}` : `leg_${day}_${dir}_${symKey}`,
          day,
          direction: dir,
          times: tList,
          time: tList[0] || '',
          symbol: sym,
          text: resolvedText,
        });
      }
    });

    const timedSymbols = new Set<string>();
    map.forEach((entry) => {
      if (getLegendTimesList(entry).length > 0) {
        timedSymbols.add(entry.symbol.trim().toLowerCase());
      }
    });

    const result: TimeLegendEntry[] = [];
    map.forEach((entry) => {
      const symKey = entry.symbol.trim().toLowerCase();
      if (getLegendTimesList(entry).length === 0 && timedSymbols.has(symKey)) {
        return;
      }
      result.push(entry);
    });
    return result;
  };

  const loadMergedRouteLegends = (targetRouteId: string, providedInitial?: TimeLegendEntry[]): TimeLegendEntry[] => {
    const combined: TimeLegendEntry[] = [];
    if (Array.isArray(providedInitial)) {
      combined.push(...providedInitial);
    }
    try {
      const saved = localStorage.getItem(`consimp_route_legends_${targetRouteId}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          combined.push(...parsed);
        }
      }
    } catch {
      // ignore
    }
    return normalizeLegendEntries(combined);
  };

  const loadRouteObservations = (
    targetRouteId: string,
    providedInitial?: string,
    routeFallback?: string
  ): string => {
    if (typeof providedInitial === 'string' && providedInitial.trim().length > 0) {
      return providedInitial;
    }
    if (typeof routeFallback === 'string' && routeFallback.trim().length > 0) {
      return routeFallback;
    }
    try {
      const saved = localStorage.getItem(`consimp_route_observations_${targetRouteId}`);
      if (saved && saved.trim().length > 0) {
        return saved;
      }
    } catch {
      // ignore
    }
    return '';
  };

  // Legendas e outras direções da rota (ex: passa pelo centro, não passa pelo centro)
  const [timeLegends, setTimeLegends] = useState<TimeLegendEntry[]>(() =>
    loadMergedRouteLegends(route.id, initialLegends)
  );
  const timeLegendsRef = useRef<TimeLegendEntry[]>(timeLegends);
  const hasModifiedLegendsRef = useRef<boolean>(false);
  const prevModalKeyRef = useRef<string>(`${route.id}_${isOpen}`);

  // Observações gerais da grade horária
  const [scheduleObservations, setScheduleObservations] = useState<string>(() =>
    loadRouteObservations(route.id, initialObservations, route.schedule_observations)
  );
  const scheduleObservationsRef = useRef<string>(scheduleObservations);
  const [isObservationModalOpen, setIsObservationModalOpen] = useState(false);
  const [observationDraft, setObservationDraft] = useState<string>('');

  const TIME_COL_PRESETS = [0, 2, 3, 4, 5, 6, 8];
  const OBS_COL_PRESETS = [0, 2, 3, 4];
  const clampCustomCols = (val: number, max: number) => {
    if (!Number.isFinite(val) || val <= 0) return 0;
    return Math.min(max, Math.max(1, Math.round(val)));
  };

  // Quantidade de colunas no campo de observações (0 = Automático / 1 coluna)
  const [observationColumns, setObservationColumns] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(`vialivre_timetable_obs_cols_${route.id}`));
      if (Number.isFinite(saved) && saved >= 0 && saved <= 12) return Math.round(saved);
    } catch {}
    return 0;
  });
  const [observationColumnsDraft, setObservationColumnsDraft] = useState<number>(0);
  const [showCustomObsCols, setShowCustomObsCols] = useState<boolean>(false);
  const [showCustomObsDraftCols, setShowCustomObsDraftCols] = useState<boolean>(false);

  const handleChangeObservationColumns = (nextCols: number) => {
    const safeCols = clampCustomCols(nextCols, 12);
    setObservationColumns(safeCols);
    try {
      if (safeCols > 1) {
        localStorage.setItem(`vialivre_timetable_obs_cols_${route.id}`, String(safeCols));
      } else {
        localStorage.removeItem(`vialivre_timetable_obs_cols_${route.id}`);
      }
    } catch {}
  };

  // Quantidade de colunas na grade horária (0 = Automático / fluxo contínuo)
  const [timeColumns, setTimeColumns] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(`vialivre_timetable_cols_${route.id}`));
      if (Number.isFinite(saved) && saved >= 0 && saved <= 24) return Math.round(saved);
    } catch {}
    return 0;
  });
  const [showCustomTimeCols, setShowCustomTimeCols] = useState<boolean>(false);

  const handleChangeTimeColumns = (nextCols: number) => {
    const safeCols = clampCustomCols(nextCols, 24);
    setTimeColumns(safeCols);
    try {
      if (safeCols > 0) {
        localStorage.setItem(`vialivre_timetable_cols_${route.id}`, String(safeCols));
      } else {
        localStorage.removeItem(`vialivre_timetable_cols_${route.id}`);
      }
    } catch {}
  };

  const commitScheduleObservations = (nextValue: string, syncRoute = true) => {
    scheduleObservationsRef.current = nextValue;
    setScheduleObservations(nextValue);
    try {
      const trimmed = nextValue.trim();
      if (trimmed) {
        localStorage.setItem(`consimp_route_observations_${route.id}`, nextValue);
      } else {
        localStorage.removeItem(`consimp_route_observations_${route.id}`);
      }
      if (syncRoute) {
        onSyncObservationsWithRoute?.(trimmed);
      }
    } catch {
      // ignore
    }
  };

  const flushObservationsBeforeClose = () => {
    try {
      const latest = (scheduleObservationsRef.current || '').trim();
      if (latest) {
        localStorage.setItem(`consimp_route_observations_${route.id}`, scheduleObservationsRef.current);
      } else {
        localStorage.removeItem(`consimp_route_observations_${route.id}`);
      }
      onSyncObservationsWithRoute?.(latest);
    } catch {
      // ignore
    }
  };

  const commitTimeLegends = (
    updater: TimeLegendEntry[] | ((prev: TimeLegendEntry[]) => TimeLegendEntry[]),
    syncRoute = true
  ) => {
    const current = timeLegendsRef.current;
    const rawNext = typeof updater === 'function' ? updater(current) : updater;
    const normalized = normalizeLegendEntries(rawNext);
    hasModifiedLegendsRef.current = true;
    timeLegendsRef.current = normalized;
    setTimeLegends(normalized);
    try {
      localStorage.setItem(`consimp_route_legends_${route.id}`, JSON.stringify(normalized));
      if (syncRoute) {
        onSyncLegendsWithRoute?.(normalized);
      }
    } catch {
      // ignore
    }
    return normalized;
  };

  const flushLegendsBeforeClose = () => {
    try {
      const latest = normalizeLegendEntries(timeLegendsRef.current);
      timeLegendsRef.current = latest;
      localStorage.setItem(`consimp_route_legends_${route.id}`, JSON.stringify(latest));
      onSyncLegendsWithRoute?.(latest);
    } catch {
      // ignore
    }
  };

  const handleRequestClose = () => {
    flushLegendsBeforeClose();
    flushObservationsBeforeClose();
    onClose();
  };

  // Re-sincroniza quando abrir o modal ou trocar de rota
  useEffect(() => {
    const modalKey = `${route.id}_${isOpen}`;
    if (modalKey !== prevModalKeyRef.current) {
      prevModalKeyRef.current = modalKey;
      if (isOpen) {
        hasModifiedLegendsRef.current = false;
        const merged = loadMergedRouteLegends(route.id, initialLegends);
        timeLegendsRef.current = merged;
        setTimeLegends(merged);
        const resolvedObs = loadRouteObservations(route.id, initialObservations, route.schedule_observations);
        scheduleObservationsRef.current = resolvedObs;
        setScheduleObservations(resolvedObs);
        try {
          const savedCols = Number(localStorage.getItem(`vialivre_timetable_cols_${route.id}`));
          setTimeColumns([0, 2, 3, 4, 5, 6, 8].includes(savedCols) ? savedCols : 0);
          const savedObsCols = Number(localStorage.getItem(`vialivre_timetable_obs_cols_${route.id}`));
          setObservationColumns([0, 1, 2, 3, 4].includes(savedObsCols) ? savedObsCols : 0);
          setLayoutConfig(loadRouteLayoutConfig(route.id, route.schedule_layout_config) as ScheduleLayoutConfig | undefined);
        } catch {}
        try {
          localStorage.setItem(`consimp_route_legends_${route.id}`, JSON.stringify(merged));
          if (resolvedObs.trim()) {
            localStorage.setItem(`consimp_route_observations_${route.id}`, resolvedObs);
          }
        } catch {
          // ignore
        }
      }
    }
  }, [isOpen, route.id, route.schedule_observations, initialLegends, initialObservations]);

  // Modal de edição / criação de legenda para múltiplos dias e horários (independente de origem ou destino)
  const [isLegendModalOpen, setIsLegendModalOpen] = useState(false);
  const [legendFormDays, setLegendFormDays] = useState<LegendDayKey[]>(['weekdays', 'saturday']);
  const [legendFormActiveDay, setLegendFormActiveDay] = useState<LegendDayKey>('weekdays');
  const [legendFormCustomDir, setLegendFormCustomDir] = useState<'ida' | 'volta' | 'both'>('ida');
  const [legendFormTimesByDayDir, setLegendFormTimesByDayDir] = useState<DirectionalDayTimes>(
    () => createEmptyDirectionalDayTimes()
  );
  const [legendFormCustomInput, setLegendFormCustomInput] = useState<string>('');
  const [legendFormSymbol, setLegendFormSymbol] = useState<string>('*');
  const [legendFormText, setLegendFormText] = useState<string>('');
  const [editingLegendId, setEditingLegendId] = useState<string | null>(null);
  const [editingOriginalSymbol, setEditingOriginalSymbol] = useState<string | null>(null);
  const [pendingLegendConflict, setPendingLegendConflict] = useState<{
    mode: 'single' | 'bulk';
    conflicts: {
      day: LegendDayKey;
      dir: LegendDirectionKey;
      time: string;
      existingSymbol: string;
      existingText: string;
    }[];
    freeTimes: { day: LegendDayKey; dir: LegendDirectionKey; time: string }[];
    allTargetTimes: { day: LegendDayKey; dir: LegendDirectionKey; time: string }[];
  } | null>(null);

  const getLegendForTime = (day: LegendDayKey, direction: LegendDirectionKey, time: string) => {
    return timeLegends.find(l => {
      if (l.day !== day) return false;
      if (!matchesLegendDirection(l.direction, direction, simultaneousDepartures)) return false;
      return getLegendTimesList(l).includes(time);
    });
  };

  const findConflictingLegendForTime = (
    day: LegendDayKey,
    direction: LegendDirectionKey,
    time: string
  ): { existingSymbol: string; existingText: string } | null => {
    const cleanOrigKey = (editingOriginalSymbol || '').trim().toLowerCase();
    const matched = timeLegends.find(l => {
      if (cleanOrigKey && l.symbol.trim().toLowerCase() === cleanOrigKey) return false;
      if (l.day !== day) return false;
      const matchesDir = simultaneousDepartures
        ? matchesLegendDirection(l.direction, 'ida', true) || matchesLegendDirection(l.direction, 'volta', true)
        : matchesLegendDirection(l.direction, direction, false);
      if (!matchesDir) return false;
      return getLegendTimesList(l).includes(time);
    });
    if (!matched) return null;
    return {
      existingSymbol: matched.symbol,
      existingText: (matched.text || '').trim(),
    };
  };

  const activeLegendsList = useMemo(() => {
    const list: {
      legendId: string;
      originalLegend: TimeLegendEntry;
      symbol: string;
      text: string;
      appliedTimes: string[];
    }[] = [];

    timeLegends.forEach(leg => {
      const dayTimes = times[leg.day];
      if (!dayTimes) return;
      const tList = getLegendTimesList(leg);

      tList.forEach(time => {
        const existsInIda = matchesLegendDirection(leg.direction, 'ida', simultaneousDepartures) && dayTimes.ida?.includes(time);
        const existsInVolta = matchesLegendDirection(leg.direction, 'volta', simultaneousDepartures) && dayTimes.volta?.includes(time);
        if (!existsInIda && !existsInVolta) return;

        // Agrupa estritamente pelo símbolo para garantir que cada legenda nunca seja duplicada no cartaz
        const cleanSym = leg.symbol.trim().toLowerCase();
        const existing = list.find(item => item.symbol.trim().toLowerCase() === cleanSym);
        if (existing) {
          if (!existing.appliedTimes.includes(time)) {
            existing.appliedTimes.push(time);
          }
          if (!existing.text && leg.text) {
            existing.text = leg.text;
          }
        } else {
          list.push({
            legendId: leg.id,
            originalLegend: leg,
            symbol: leg.symbol,
            text: leg.text,
            appliedTimes: [time]
          });
        }
      });
    });

    list.forEach(item => item.appliedTimes.sort((a, b) => a.localeCompare(b)));
    return sortLegendsAlphabetically(list);
  }, [timeLegends, times, simultaneousDepartures]);

  const sortedDrawerLegends = useMemo(() => {
    const map = new Map<string, {
      legendId: string;
      originalLegend: TimeLegendEntry;
      symbol: string;
      text: string;
      idaCount: number;
      voltaCount: number;
      days: Set<LegendDayKey>;
      sampleTimes: string[];
    }>();

    timeLegends.forEach(leg => {
      if (!leg.symbol) return;
      const cleanSym = leg.symbol.trim().toLowerCase();
      const tList = getLegendTimesList(leg);
      const existing = map.get(cleanSym);

      if (existing) {
        if (leg.text && !existing.text) existing.text = leg.text;
        existing.days.add(leg.day);
        if (leg.direction === 'volta') existing.voltaCount += tList.length;
        else if (leg.direction === 'both') {
          existing.idaCount += tList.length;
          existing.voltaCount += tList.length;
        } else existing.idaCount += tList.length;
        tList.forEach(t => {
          if (!existing.sampleTimes.includes(t)) existing.sampleTimes.push(t);
        });
      } else {
        map.set(cleanSym, {
          legendId: leg.id,
          originalLegend: leg,
          symbol: leg.symbol.trim(),
          text: leg.text || '',
          idaCount: leg.direction === 'volta' ? 0 : tList.length,
          voltaCount: leg.direction === 'ida' ? 0 : tList.length,
          days: new Set<LegendDayKey>([leg.day]),
          sampleTimes: [...tList]
        });
      }
    });

    map.forEach(entry => entry.sampleTimes.sort((a, b) => a.localeCompare(b)));
    return sortLegendsAlphabetically(Array.from(map.values()));
  }, [timeLegends]);

  const posterMetrics = useMemo(() => {
    const legendLengths = activeLegendsList.map(l => (l.text || '').trim().length);
    const maxLegendTextLen = legendLengths.length > 0 ? Math.max(...legendLengths) : 0;
    const avgLegendTextLen =
      legendLengths.length > 0
        ? legendLengths.reduce((acc, len) => acc + len, 0) / legendLengths.length
        : 0;

    return computePosterTypographyMetrics({
      companyName,
      lineCode,
      origin: route.origin || '',
      destination: route.destination || '',
      includeIda,
      includeVolta,
      simultaneousDepartures,
      timeColumns,
      weekdaysIdaCount: times.weekdays.ida.length,
      weekdaysVoltaCount: times.weekdays.volta.length,
      saturdayIdaCount: times.saturday.ida.length,
      saturdayVoltaCount: times.saturday.volta.length,
      sundayIdaCount: times.sunday.ida.length,
      sundayVoltaCount: times.sunday.volta.length,
      legendCount: activeLegendsList.length,
      maxLegendTextLen,
      avgLegendTextLen,
      observationsText: scheduleObservations,
      observationColumns,
      sectionCount: validSections.length,
      passageBlockCount: passageGroups.length,
      tariffText: `Tarifa: R$ ${tariff}`,
      contactPhone:
        contactPhone ||
        company?.contact_phone ||
        (company as any)?.phone ||
        systemSettings?.support_phone ||
        '',
      contactEmail:
        contactEmail ||
        company?.contact_email ||
        (company as any)?.email ||
        systemSettings?.support_email ||
        '',
      effectiveDate,
    });
  }, [
    companyName,
    lineCode,
    route.origin,
    route.destination,
    includeIda,
    includeVolta,
    simultaneousDepartures,
    timeColumns,
    times,
    activeLegendsList,
    scheduleObservations,
    observationColumns,
    validSections.length,
    passageGroups.length,
    tariff,
    contactPhone,
    contactEmail,
    company,
    systemSettings,
    effectiveDate,
  ]);

  // Sincroniza automaticamente a descrição da legenda ao clicar ou digitar um símbolo
  const handleSelectSymbol = (sym: string) => {
    setLegendFormSymbol(sym);
    const cleanSym = sym.trim().toLowerCase();
    if (cleanSym) {
      const match = timeLegends.find(l => 
        l.symbol.trim().toLowerCase() === cleanSym && 
        l.text && l.text.trim()
      );
      if (match) {
        setLegendFormText(match.text.trim());
      }
    }
  };

  const handleEditLegend = (legend: TimeLegendEntry) => {
    setEditingLegendId(legend.id);
    setEditingOriginalSymbol(legend.symbol.trim());
    setLegendFormSymbol(legend.symbol);
    setLegendFormText(legend.text);
    setLegendFormCustomDir(legend.direction === 'volta' ? 'volta' : 'ida');
    setLegendFormCustomInput('');

    // Reúne todos os dias e sentidos (Origem e Destino) onde este símbolo está cadastrado
    const cleanSym = legend.symbol.trim().toLowerCase();
    const relatedEntries = timeLegends.filter(l => l.symbol.trim().toLowerCase() === cleanSym);
    const timesByDayDir = createEmptyDirectionalDayTimes();
    const activeDays: LegendDayKey[] = [];

    relatedEntries.forEach(entry => {
      const tList = getLegendTimesList(entry);
      const dayBucket = timesByDayDir[entry.day];
      if (!dayBucket) return;

      const entryDir = String(entry.direction || 'ida').toLowerCase();
      if (entryDir === 'volta') {
        dayBucket.volta = Array.from(new Set([...dayBucket.volta, ...tList])).sort();
      } else if (entryDir === 'both' || entryDir === 'ambos') {
        const daySchedule = times[entry.day];
        tList.forEach(t => {
          const inIda = daySchedule?.ida?.includes(t);
          const inVolta = daySchedule?.volta?.includes(t);
          if (inIda || !inVolta) {
            if (!dayBucket.ida.includes(t)) dayBucket.ida.push(t);
          }
          if (inVolta || !inIda) {
            if (!dayBucket.volta.includes(t)) dayBucket.volta.push(t);
          }
        });
        dayBucket.ida.sort();
        dayBucket.volta.sort();
      } else {
        dayBucket.ida = Array.from(new Set([...dayBucket.ida, ...tList])).sort();
      }

      if (tList.length > 0 && !activeDays.includes(entry.day)) {
        activeDays.push(entry.day);
      }
    });

    if (activeDays.length === 0) activeDays.push(legend.day);
    setLegendFormDays(activeDays);
    setLegendFormActiveDay(legend.day);
    setLegendFormTimesByDayDir(timesByDayDir);
    setPendingLegendConflict(null);
    setIsLegendModalOpen(true);
  };

  const handleOpenLegendModal = (
    day?: LegendDayKey,
    direction?: LegendDirectionKey,
    time?: string
  ) => {
    const targetDay: LegendDayKey = day || activeDrawerTab || 'weekdays';
    const targetDirection: LegendDirectionKey = direction || 'ida';

    if (time) {
      // Se este horário já possui legenda, abre diretamente para edição de múltiplos dias/sentidos
      const existing = timeLegends.find(l => {
        if (l.day !== targetDay) return false;
        if (!matchesLegendDirection(l.direction, targetDirection, simultaneousDepartures)) return false;
        return getLegendTimesList(l).includes(time);
      });

      if (existing) {
        handleEditLegend(existing);
        return;
      }
    }

    setLegendFormDays([targetDay]);
    setLegendFormActiveDay(targetDay);
    setLegendFormCustomDir(targetDirection);
    setLegendFormCustomInput('');
    setEditingLegendId(null);
    setEditingOriginalSymbol(null);

    const initialDirMap = createEmptyDirectionalDayTimes();
    if (time) {
      if (simultaneousDepartures) {
        initialDirMap[targetDay].ida = [time];
        initialDirMap[targetDay].volta = [time];
      } else {
        initialDirMap[targetDay][targetDirection] = [time];
      }
    }
    setLegendFormTimesByDayDir(initialDirMap);

    const usedSymbols = new Set(timeLegends.map(l => l.symbol));
    const candidates = ['*', '**', '***', '(1)', '(2)', '(3)', '(A)', '(B)'];
    const nextSym = candidates.find(c => !usedSymbols.has(c)) || '*';
    setLegendFormSymbol(nextSym);

    // Se o próximo símbolo sugerido já possui alguma descrição cadastrada, sincroniza automaticamente
    const match = timeLegends.find(l => 
      l.symbol.trim().toLowerCase() === nextSym.trim().toLowerCase() && 
      l.text && l.text.trim()
    );
    setLegendFormText(match ? match.text.trim() : '');
    setPendingLegendConflict(null);

    setIsLegendModalOpen(true);
  };

  const applyLegendTimeSelections = (
    items: { day: LegendDayKey; dir: LegendDirectionKey; time: string }[]
  ) => {
    if (items.length === 0) return;
    setLegendFormTimesByDayDir(prev => {
      const next: DirectionalDayTimes = {
        weekdays: { ida: [...prev.weekdays.ida], volta: [...prev.weekdays.volta] },
        saturday: { ida: [...prev.saturday.ida], volta: [...prev.saturday.volta] },
        sunday: { ida: [...prev.sunday.ida], volta: [...prev.sunday.volta] },
      };
      items.forEach(({ day, dir, time }) => {
        if (simultaneousDepartures) {
          if (!next[day].ida.includes(time)) {
            next[day].ida.push(time);
            next[day].ida.sort((a, b) => a.localeCompare(b));
          }
          if (!next[day].volta.includes(time)) {
            next[day].volta.push(time);
            next[day].volta.sort((a, b) => a.localeCompare(b));
          }
        } else {
          if (!next[day][dir].includes(time)) {
            next[day][dir].push(time);
            next[day][dir].sort((a, b) => a.localeCompare(b));
          }
        }
      });
      return next;
    });
  };

  const toggleLegendTimeForDayDir = (day: LegendDayKey, dir: LegendDirectionKey, t: string) => {
    const current = simultaneousDepartures
      ? legendFormTimesByDayDir[day]?.ida || []
      : legendFormTimesByDayDir[day]?.[dir] || [];

    if (current.includes(t)) {
      setLegendFormTimesByDayDir(prev => {
        if (simultaneousDepartures) {
          const updated = (prev[day].ida || []).filter(x => x !== t);
          return { ...prev, [day]: { ida: updated, volta: [...updated] } };
        }
        const updated = (prev[day][dir] || []).filter(x => x !== t);
        return {
          ...prev,
          [day]: {
            ...prev[day],
            [dir]: updated,
          },
        };
      });
      return;
    }

    const existing = findConflictingLegendForTime(day, dir, t);
    if (existing) {
      setPendingLegendConflict({
        mode: 'single',
        conflicts: [{ day, dir, time: t, ...existing }],
        freeTimes: [],
        allTargetTimes: [{ day, dir, time: t }],
      });
      return;
    }

    applyLegendTimeSelections([{ day, dir, time: t }]);
  };

  const handleSelectAllLegendTimesForDay = (day: LegendDayKey, target: 'ida' | 'volta' | 'both' = 'both') => {
    const candidates: { day: LegendDayKey; dir: LegendDirectionKey; time: string }[] = [];

    if (simultaneousDepartures) {
      const allUnified = Array.from(new Set([...(times[day].ida || []), ...(times[day].volta || [])])).sort();
      const selected = new Set([
        ...(legendFormTimesByDayDir[day]?.ida || []),
        ...(legendFormTimesByDayDir[day]?.volta || []),
      ]);
      allUnified.forEach(t => {
        if (!selected.has(t)) {
          candidates.push({ day, dir: 'ida', time: t });
        }
      });
    } else {
      if (target === 'ida' || target === 'both') {
        (times[day].ida || []).forEach(t => {
          if (!(legendFormTimesByDayDir[day]?.ida || []).includes(t)) {
            candidates.push({ day, dir: 'ida', time: t });
          }
        });
      }
      if (target === 'volta' || target === 'both') {
        (times[day].volta || []).forEach(t => {
          if (!(legendFormTimesByDayDir[day]?.volta || []).includes(t)) {
            candidates.push({ day, dir: 'volta', time: t });
          }
        });
      }
    }

    const conflicts: {
      day: LegendDayKey;
      dir: LegendDirectionKey;
      time: string;
      existingSymbol: string;
      existingText: string;
    }[] = [];
    const freeTimes: { day: LegendDayKey; dir: LegendDirectionKey; time: string }[] = [];

    candidates.forEach(item => {
      const existing = findConflictingLegendForTime(item.day, item.dir, item.time);
      if (existing) {
        conflicts.push({ ...item, ...existing });
      } else {
        freeTimes.push(item);
      }
    });

    if (conflicts.length > 0) {
      setPendingLegendConflict({
        mode: 'bulk',
        conflicts,
        freeTimes,
        allTargetTimes: candidates,
      });
      return;
    }

    applyLegendTimeSelections(candidates);
  };

  const handleClearAllLegendTimesForDay = (day: LegendDayKey) => {
    setLegendFormTimesByDayDir(prev => ({
      ...prev,
      [day]: { ida: [], volta: [] }
    }));
  };

  const handleAddCustomLegendTime = () => {
    if (!legendFormCustomInput.trim()) return;
    const parts = legendFormCustomInput
      .split(/[,;\s]+/)
      .map(s => s.trim())
      .filter(Boolean);

    const candidates: { day: LegendDayKey; dir: LegendDirectionKey; time: string }[] = [];
    const dayObj = legendFormTimesByDayDir[legendFormActiveDay];

    parts.forEach(t => {
      if (simultaneousDepartures) {
        if (!dayObj.ida.includes(t) || !dayObj.volta.includes(t)) {
          candidates.push({ day: legendFormActiveDay, dir: 'ida', time: t });
        }
      } else {
        if ((legendFormCustomDir === 'ida' || legendFormCustomDir === 'both') && !dayObj.ida.includes(t)) {
          candidates.push({ day: legendFormActiveDay, dir: 'ida', time: t });
        }
        if ((legendFormCustomDir === 'volta' || legendFormCustomDir === 'both') && !dayObj.volta.includes(t)) {
          candidates.push({ day: legendFormActiveDay, dir: 'volta', time: t });
        }
      }
    });

    const conflicts: {
      day: LegendDayKey;
      dir: LegendDirectionKey;
      time: string;
      existingSymbol: string;
      existingText: string;
    }[] = [];
    const freeTimes: { day: LegendDayKey; dir: LegendDirectionKey; time: string }[] = [];

    candidates.forEach(item => {
      const existing = findConflictingLegendForTime(item.day, item.dir, item.time);
      if (existing) {
        conflicts.push({ ...item, ...existing });
      } else {
        freeTimes.push(item);
      }
    });

    setLegendFormCustomInput('');

    if (conflicts.length > 0) {
      setPendingLegendConflict({
        mode: conflicts.length === 1 && freeTimes.length === 0 ? 'single' : 'bulk',
        conflicts,
        freeTimes,
        allTargetTimes: candidates,
      });
      return;
    }

    applyLegendTimeSelections(candidates);
  };

  const getDaySelectedCount = (day: LegendDayKey) => {
    if (simultaneousDepartures) {
      return Array.from(
        new Set([...(legendFormTimesByDayDir[day]?.ida || []), ...(legendFormTimesByDayDir[day]?.volta || [])])
      ).length;
    }
    return (
      (legendFormTimesByDayDir[day]?.ida?.length || 0) +
      (legendFormTimesByDayDir[day]?.volta?.length || 0)
    );
  };

  const totalSelectedLegendTimesCount = useMemo(() => {
    return (
      getDaySelectedCount('weekdays') +
      getDaySelectedCount('saturday') +
      getDaySelectedCount('sunday')
    );
  }, [legendFormTimesByDayDir, simultaneousDepartures]);

  const handleSaveLegend = () => {
    if (totalSelectedLegendTimesCount === 0) {
      addToast?.("Selecione pelo menos um horário em algum dos dias para aplicar a legenda.", "warning");
      return;
    }
    if (!legendFormText.trim()) {
      addToast?.("Digite o texto da legenda / itinerário (ex: Passa pelo Centro).", "warning");
      return;
    }

    const cleanSymbol = legendFormSymbol.trim() || '*';
    const cleanText = legendFormText.trim();
    const origSymKey = editingOriginalSymbol ? editingOriginalSymbol.trim().toLowerCase() : null;
    const newSymKey = cleanSymbol.toLowerCase();

    commitTimeLegends(prev => {
      const assignedByDayDir: Record<LegendDayKey, { ida: Set<string>; volta: Set<string> }> = {
        weekdays: {
          ida: new Set(legendFormTimesByDayDir.weekdays?.ida || []),
          volta: new Set(legendFormTimesByDayDir.weekdays?.volta || []),
        },
        saturday: {
          ida: new Set(legendFormTimesByDayDir.saturday?.ida || []),
          volta: new Set(legendFormTimesByDayDir.saturday?.volta || []),
        },
        sunday: {
          ida: new Set(legendFormTimesByDayDir.sunday?.ida || []),
          volta: new Set(legendFormTimesByDayDir.sunday?.volta || []),
        },
      };

      // Remove entradas antigas do símbolo editado/destino e limpa horários substituídos de outras legendas
      const updated: TimeLegendEntry[] = [];
      prev.forEach(l => {
        if (editingLegendId && l.id === editingLegendId) return;
        const lKey = l.symbol.trim().toLowerCase();
        if (origSymKey && lKey === origSymKey) return;
        if (lKey === newSymKey) return;

        const dayAssigned = assignedByDayDir[l.day];
        if (!dayAssigned) {
          updated.push(l);
          return;
        }

        const origTimes = getLegendTimesList(l);
        if (l.direction === 'both' && !simultaneousDepartures) {
          const remainingIda = origTimes.filter(t => !dayAssigned.ida.has(t));
          const remainingVolta = origTimes.filter(t => !dayAssigned.volta.has(t));
          const sameBoth =
            remainingIda.length === remainingVolta.length &&
            remainingIda.every((t, idx) => t === remainingVolta[idx]);
          if (sameBoth) {
            if (remainingIda.length > 0) {
              updated.push({ ...l, times: remainingIda, time: remainingIda[0] || '' });
            }
          } else {
            if (remainingIda.length > 0) {
              updated.push({ ...l, id: `${l.id}_ida`, direction: 'ida', times: remainingIda, time: remainingIda[0] || '' });
            }
            if (remainingVolta.length > 0) {
              updated.push({ ...l, id: `${l.id}_volta`, direction: 'volta', times: remainingVolta, time: remainingVolta[0] || '' });
            }
          }
          return;
        }

        const conflictsIda = matchesLegendDirection(l.direction, 'ida', simultaneousDepartures);
        const conflictsVolta = matchesLegendDirection(l.direction, 'volta', simultaneousDepartures);
        const remainingTimes = origTimes.filter(t => {
          if (conflictsIda && dayAssigned.ida.has(t)) return false;
          if (conflictsVolta && dayAssigned.volta.has(t)) return false;
          return true;
        });

        if (remainingTimes.length > 0) {
          updated.push({
            ...l,
            times: remainingTimes,
            time: remainingTimes[0] || '',
          });
        }
      });

      (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
        const idaSelected = [...(legendFormTimesByDayDir[day]?.ida || [])].sort();
        const voltaSelected = [...(legendFormTimesByDayDir[day]?.volta || [])].sort();

        if (idaSelected.length > 0) {
          updated.push({
            id: `leg_${day}_ida_${newSymKey}`,
            day,
            direction: 'ida',
            times: idaSelected,
            time: idaSelected[0] || '',
            symbol: cleanSymbol,
            text: cleanText
          });
        }

        if (voltaSelected.length > 0) {
          updated.push({
            id: `leg_${day}_volta_${newSymKey}`,
            day,
            direction: 'volta',
            times: voltaSelected,
            time: voltaSelected[0] || '',
            symbol: cleanSymbol,
            text: cleanText
          });
        }
      });

      return updated;
    });

    setEditingLegendId(null);
    setEditingOriginalSymbol(null);
    setPendingLegendConflict(null);
    addToast?.(`Legenda salva com sucesso para todos os ${totalSelectedLegendTimesCount} horário(s) selecionados!`, "success");
    setIsLegendModalOpen(false);
  };

  const handleRemoveLegend = (idOrSymbol: string) => {
    commitTimeLegends(prev => {
      const target = prev.find(l => l.id === idOrSymbol);
      const sym = (
        target?.symbol ||
        editingOriginalSymbol ||
        idOrSymbol
      ).trim().toLowerCase();
      return prev.filter(l => l.id !== idOrSymbol && (sym ? l.symbol.trim().toLowerCase() !== sym : true));
    });
    setEditingLegendId(null);
    setEditingOriginalSymbol(null);
    addToast?.("Legenda removida de todos os horários.", "warning");
    setIsLegendModalOpen(false);
  };

  // Populate times when modal opens or initialTimes change
  useEffect(() => {
    const registered = initialTimes ? {
      weekdays: parseDirectionalTimes(initialTimes.weekdays, route.sections),
      saturday: parseDirectionalTimes(initialTimes.saturday, route.sections),
      sunday: parseDirectionalTimes(initialTimes.sunday, route.sections)
    } : {
      weekdays: parseDirectionalTimes(route.schedule?.weekdays, route.sections),
      saturday: parseDirectionalTimes(route.schedule?.saturday, route.sections),
      sunday: parseDirectionalTimes(route.schedule?.sunday, route.sections)
    };

    originalRegisteredTimesRef.current = registered;

    let routeSimultaneous = Boolean(route.simultaneous_departures);
    if (route.simultaneous_departures === undefined && route.id) {
      try {
        const savedSim = localStorage.getItem(`consimp_route_simultaneous_${route.id}`);
        if (savedSim === 'true') routeSimultaneous = true;
      } catch {}
    }

    setSimultaneousDepartures(routeSimultaneous);

    if (routeSimultaneous) {
      setIncludeIda(true);
      setIncludeVolta(true);
      const syncDay = (dayKey: 'weekdays' | 'saturday' | 'sunday') => {
        const merged = getSimultaneousDayTimes(
          initialTimes?.[dayKey],
          route.schedule?.[dayKey],
          route.sections
        );
        return { ida: [...merged], volta: [...merged] };
      };
      setTimes({
        weekdays: syncDay('weekdays'),
        saturday: syncDay('saturday'),
        sunday: syncDay('sunday')
      });
    } else {
      setTimes({
        weekdays: { ida: [...registered.weekdays.ida], volta: [...registered.weekdays.volta] },
        saturday: { ida: [...registered.saturday.ida], volta: [...registered.saturday.volta] },
        sunday: { ida: [...registered.sunday.ida], volta: [...registered.sunday.volta] }
      });
    }
    setTariff(defaultPrice);
    setEffectiveDate(defaultDateStr);
  }, [initialTimes, route, defaultPrice, defaultDateStr, isOpen]);

  // Adjust zoom automatically to fit viewport width (especially on tablets & phones)
  useEffect(() => {
    if (!isOpen) {
      userAdjustedZoomRef.current = false;
      return;
    }

    const updateSizes = () => {
      const container = previewContainerRef.current;
      if (container) {
        const horizontalPadding = window.innerWidth < 640 ? 20 : 48;
        const availableWidth = Math.max(240, container.clientWidth - horizontalPadding);
        const calculatedFit = Math.min(0.85, Math.max(0.3, Math.floor((availableWidth / 794) * 100) / 100));
        setFitZoom(calculatedFit);
        if (!userAdjustedZoomRef.current) {
          setZoomLevel(calculatedFit);
        }
      }
      if (posterRef.current) {
        const measuredHeight = posterRef.current.offsetHeight;
        if (measuredHeight > 0) {
          setPosterHeight(measuredHeight);
        }
        const { slices } = computeA4PageSlices(posterRef.current);
        setPageBreakOffsets(slices.length > 1 ? slices.slice(1).map((s) => s.startY) : []);
      }
    };

    updateSizes();
    const rafId = requestAnimationFrame(updateSizes);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateSizes);
      if (previewContainerRef.current) observer.observe(previewContainerRef.current);
      if (posterRef.current) observer.observe(posterRef.current);
    }

    window.addEventListener('resize', updateSizes);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updateSizes);
      observer?.disconnect();
    };
  }, [isOpen, showConfigDrawer, includeIda, includeVolta, simultaneousDepartures, timeColumns, times, timeLegends, scheduleObservations, observationColumns, validSections.length, layoutConfig, passageGroups.length]);

  const handleToggleIda = (checked: boolean) => {
    if (!checked && !includeVolta) {
      addToast?.("Pelo menos uma opção (Ida ou Volta) deve estar selecionada.", "warning");
      return;
    }
    setIncludeIda(checked);
  };

  const handleToggleVolta = (checked: boolean) => {
    if (!checked && !includeIda) {
      addToast?.("Pelo menos uma opção (Ida ou Volta) deve estar selecionada.", "warning");
      return;
    }
    setIncludeVolta(checked);
  };

  const handleAddTime = (day: 'weekdays' | 'saturday' | 'sunday', direction: 'ida' | 'volta') => {
    const val = newTimeInputs[day][direction].trim();
    if (!val) return;
    let formatted = val;
    if (/^\d:\d{2}$/.test(formatted)) formatted = `0${formatted}`;
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(formatted)) {
      addToast?.("Formato de horário inválido. Utilize HH:MM", "error");
      return;
    }

    if (times[day][direction].includes(formatted)) {
      addToast?.(`Este horário já está cadastrado`, "warning");
      return;
    }

    if (simultaneousDepartures) {
      setTimes(prev => {
        const nextList = Array.from(new Set([...prev[day].ida, formatted]));
        const updated = validSections.length > 0 ? nextList : nextList.sort((a, b) => a.localeCompare(b));
        return {
          ...prev,
          [day]: {
            ida: updated,
            volta: [...updated]
          }
        };
      });
      setNewTimeInputs(prev => ({
        ...prev,
        [day]: { ida: '', volta: '' }
      }));
      return;
    }

    setTimes(prev => {
      const nextList = [...prev[day][direction], formatted];
      return {
        ...prev,
        [day]: {
          ...prev[day],
          [direction]: validSections.length > 0 ? nextList : nextList.sort((a, b) => a.localeCompare(b))
        }
      };
    });
    setNewTimeInputs(prev => ({
      ...prev,
      [day]: {
        ...prev[day],
        [direction]: ''
      }
    }));
  };

  const handleRemoveTime = (day: 'weekdays' | 'saturday' | 'sunday', direction: 'ida' | 'volta', timeToRemove: string) => {
    // Também limpa horários de legendas associadas
    commitTimeLegends(prev => prev.map(l => {
      if (l.day === day && (simultaneousDepartures || matchesLegendDirection(l.direction, direction, false))) {
        const tList = (l.times && l.times.length > 0) ? l.times : (l.time ? [l.time] : []);
        const remaining = tList.filter(t => t !== timeToRemove);
        return {
          ...l,
          times: remaining,
          time: remaining[0] || ''
        };
      }
      return l;
    }).filter(l => (l.times && l.times.length > 0) || l.time));

    if (simultaneousDepartures) {
      setTimes(prev => {
        const filtered = prev[day].ida.filter(t => t !== timeToRemove);
        return {
          ...prev,
          [day]: {
            ida: filtered,
            volta: filtered
          }
        };
      });
      return;
    }

    setTimes(prev => ({
      ...prev,
      [day]: {
        ...prev[day],
        [direction]: prev[day][direction].filter(t => t !== timeToRemove)
      }
    }));
  };

  const [pendingClearKey, setPendingClearKey] = useState<string | null>(null);

  const handleClearDayTimesInModal = (
    day: 'weekdays' | 'saturday' | 'sunday',
    direction?: 'ida' | 'volta'
  ) => {
    const confirmKey = `${day}_${direction || 'all'}`;
    if (pendingClearKey !== confirmKey) {
      setPendingClearKey(confirmKey);
      window.setTimeout(() => {
        setPendingClearKey(prev => (prev === confirmKey ? null : prev));
      }, 3500);
      return;
    }

    setPendingClearKey(null);
    const clearAllDirs = simultaneousDepartures || !direction;

    commitTimeLegends(prev =>
      prev.filter(l => {
        if (l.day !== day) return true;
        if (clearAllDirs) return false;
        return !matchesLegendDirection(l.direction, direction!, false);
      })
    );

    if (clearAllDirs) {
      setTimes(prev => ({
        ...prev,
        [day]: { ida: [], volta: [] }
      }));
      const dayLabel = day === 'weekdays' ? 'Segunda a Sexta' : day === 'saturday' ? 'Sábado' : 'Domingo';
      addToast?.(`Todos os horários de ${dayLabel} foram removidos da visualização!`, 'warning');
    } else {
      setTimes(prev => ({
        ...prev,
        [day]: {
          ...prev[day],
          [direction!]: []
        }
      }));
      const dayLabel = day === 'weekdays' ? 'Segunda a Sexta' : day === 'saturday' ? 'Sábado' : 'Domingo';
      addToast?.(`Horários de ${direction!.toUpperCase()} em ${dayLabel} removidos!`, 'warning');
    }
  };

  const handleCopyTimes = (day: 'weekdays' | 'saturday' | 'sunday', from: 'ida' | 'volta', to: 'ida' | 'volta') => {
    setTimes(prev => ({
      ...prev,
      [day]: {
        ...prev[day],
        [to]: [...prev[day][from]]
      }
    }));
    const dayLabel = day === 'weekdays' ? 'Segunda a Sexta' : day === 'saturday' ? 'Sábado' : 'Domingo';
    addToast?.(`Horários de ${from.toUpperCase()} copiados para ${to.toUpperCase()} em ${dayLabel}!`, "success");
  };

  const handleToggleSimultaneous = (checked: boolean) => {
    setSimultaneousDepartures(checked);
    const registered = originalRegisteredTimesRef.current;
    if (checked) {
      setIncludeIda(true);
      setIncludeVolta(true);
      const syncDay = (dayKey: 'weekdays' | 'saturday' | 'sunday') => {
        const merged = getSimultaneousDayTimes(
          initialTimes?.[dayKey],
          route.schedule?.[dayKey],
          route.sections
        );
        return { ida: [...merged], volta: [...merged] };
      };
      setTimes({
        weekdays: syncDay('weekdays'),
        saturday: syncDay('saturday'),
        sunday: syncDay('sunday')
      });
      addToast?.("Partidas simultâneas ativadas: horários equalizados de acordo com o cadastro!", "success");
    } else {
      setTimes({
        weekdays: { ida: [...registered.weekdays.ida], volta: [...registered.weekdays.volta] },
        saturday: { ida: [...registered.saturday.ida], volta: [...registered.saturday.volta] },
        sunday: { ida: [...registered.sunday.ida], volta: [...registered.sunday.volta] }
      });
      addToast?.("Partidas simultâneas desmarcadas: horários de Ida e Volta restaurados de acordo com o cadastro!", "warning");
    }
  };

  const handleSyncSimultaneous = () => {
    handleToggleSimultaneous(true);
  };

  // High-Resolution Export (pixelRatio: 3) ajustado para Folha A4 com suporte a segundo plano
  const handleDownloadPNG = async () => {
    if (!posterRef.current) return;
    setIsExporting(true);
    const titleTracker = createDocumentTitleProgressTracker();
    titleTracker.update('⏳ Exportando Grade (PNG)...');

    try {
      await runWithBackgroundExportSession(async () => {
        if (!posterRef.current) return;
        await waitForNodeReadyForCapture(posterRef.current, { settleMs: 45, imageTimeoutMs: 3000 });

        const dataUrl = await captureElementToPngDataUrl(posterRef.current, {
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

        const pages = await sliceDataUrlToA4Pages(dataUrl, posterRef.current);

        if (pages.length === 1) {
          const exportFilename = `Grade Horária - ${exportCompanyDisplayName}.png`;
          triggerSafeFileDownload(pages[0].dataUrl, exportFilename);
          addToast?.("Grade de horários exportada com sucesso em alta resolução (PNG A4)!", "success");
          titleTracker.complete('✅ Grade PNG exportada!');
        } else {
          pages.forEach((pg, idx) => {
            const pageName = `Grade Horária - ${exportCompanyDisplayName} - Página ${idx + 1}.png`;
            triggerSafeFileDownload(pg.dataUrl, pageName);
          });
          addToast?.(`Grade exportada em ${pages.length} páginas A4 (PNG) sem separar os quadros de horários!`, "success");
          titleTracker.complete(`✅ Grade PNG (${pages.length} páginas)!`);
        }
      });
    } catch (error) {
      console.error("Erro ao gerar PNG do quadro de horários:", error);
      addToast?.("Não foi possível gerar a imagem PNG. Tente novamente.", "error");
      titleTracker.restore();
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportPng = handleDownloadPNG;

  // Exportação em PDF diretamente formatada para Folha de Tamanho A4 (210mm x 297mm) com quebra de página entre quadros
  const handleDownloadPDF = async () => {
    if (!posterRef.current) return;
    setIsExporting(true);
    const titleTracker = createDocumentTitleProgressTracker();
    titleTracker.update('⏳ Exportando Grade (PDF)...');

    try {
      await runWithBackgroundExportSession(async () => {
        if (!posterRef.current) return;
        await waitForNodeReadyForCapture(posterRef.current, { settleMs: 45, imageTimeoutMs: 3000 });

        const dataUrl = await captureElementToPngDataUrl(posterRef.current, {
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

        const pages = await sliceDataUrlToA4Pages(dataUrl, posterRef.current);

        // Criação do documento PDF em padrão internacional Folha A4
        const pdf = new jsPDF({
          orientation: 'portrait',
          unit: 'mm',
          format: 'a4'
        });

        pages.forEach((pg, idx) => {
          if (idx > 0) {
            pdf.addPage('a4', 'portrait');
          }
          if (pg.isSinglePage && (pg.heightPx / pg.widthPx) * A4_WIDTH_MM <= A4_HEIGHT_MM + 1.5) {
            pdf.addImage(pg.dataUrl, 'PNG', 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM, undefined, 'FAST');
          } else {
            const uniformScale = Math.min(A4_WIDTH_MM / pg.widthPx, A4_HEIGHT_MM / pg.heightPx);
            const drawW = pg.widthPx * uniformScale;
            const drawH = pg.heightPx * uniformScale;
            const offsetX = Math.max(0, (A4_WIDTH_MM - drawW) / 2);
            pdf.addImage(pg.dataUrl, 'PNG', offsetX, 0, drawW, drawH, undefined, 'FAST');
          }
        });

        const exportFilename = `Grade Horária - ${exportCompanyDisplayName}.pdf`;

        const pdfBlob = pdf.output('blob');
        triggerSafeFileDownload(pdfBlob, exportFilename);

        addToast?.(
          pages.length > 1
            ? `Grade exportada em PDF com ${pages.length} páginas A4 sem separar os quadros de horários!`
            : "Grade de horários exportada com sucesso em PDF (Folha A4)!",
          "success"
        );
        titleTracker.complete('✅ Grade PDF exportada!');
      });
    } catch (error) {
      console.error("Erro ao gerar PDF do quadro de horários:", error);
      addToast?.("Não foi possível gerar o arquivo PDF. Tente novamente.", "error");
      titleTracker.restore();
    } finally {
      setIsExporting(false);
    }
  };

  if (!isOpen) return null;

  const renderTimeBlock = (
    list: string[], 
    dayKey?: 'weekdays' | 'saturday' | 'sunday',
    direction?: 'ida' | 'volta',
    emptyText = "SEM OPERAÇÃO / NÃO HÁ PARTIDAS CADASTRADAS",
    isPassage = false
  ) => {
    const baseTimeColor = isPassage
      ? timetableColors.passage_time_text
      : timetableColors.departure_time_text;

    if (!list || list.length === 0) {
      return (
        <span
          className="font-bold uppercase tracking-wider text-center italic py-1.5 block"
          style={{
            fontSize: `${Math.max(10, Math.min(12, posterMetrics.timeFontPx - 2))}px`,
            color: baseTimeColor,
            opacity: 0.65,
          }}
        >
          {emptyText}
        </span>
      );
    }

    if (timeColumns > 0) {
      return (
        <div
          className="grid items-center justify-items-center py-0.5 w-full"
          style={{
            gridTemplateColumns: `repeat(${timeColumns}, minmax(0, 1fr))`,
            columnGap: `${posterMetrics.timeGapXPx}px`,
            rowGap: `${posterMetrics.timeGapYPx}px`,
          }}
        >
          {list.map((time, idx) => {
            const leg = dayKey && direction ? getLegendForTime(dayKey, direction, time) : null;
            return (
              <span
                key={`${time}-${idx}`}
                onClick={() => dayKey && direction && handleOpenLegendModal(dayKey, direction, time)}
                className="inline-flex items-baseline justify-center font-black font-mono tracking-wider cursor-pointer group transition-transform hover:scale-105"
                style={{
                  fontSize: `${posterMetrics.timeFontPx}px`,
                  lineHeight: 1.25,
                  color: leg ? timetableColors.legend_time_text : baseTimeColor,
                }}
                title={
                  leg
                    ? `Horário ${time} • Legenda: ${leg.symbol} (${leg.text}) - Clique para editar`
                    : `Horário ${time} - Clique para associar uma legenda/direção`
                }
              >
                <span className="group-hover:underline">{time}</span>
                {leg && (
                  <sup
                    className="text-yellow-400 font-black ml-0.5 font-sans tracking-normal select-none drop-shadow-sm"
                    style={{ fontSize: `${posterMetrics.timeSupPx}px` }}
                  >
                    {leg.symbol}
                  </sup>
                )}
              </span>
            );
          })}
        </div>
      );
    }

    return (
      <div
        className="flex flex-wrap items-center justify-center py-0.5"
        style={{
          columnGap: `${posterMetrics.timeGapXPx}px`,
          rowGap: `${posterMetrics.timeGapYPx}px`,
        }}
      >
        {list.map((time, idx) => {
          const leg = dayKey && direction ? getLegendForTime(dayKey, direction, time) : null;
          return (
            <React.Fragment key={`${time}-${idx}`}>
              <span 
                onClick={() => dayKey && direction && handleOpenLegendModal(dayKey, direction, time)}
                className="inline-flex items-baseline font-black font-mono tracking-wider cursor-pointer group transition-transform hover:scale-105"
                style={{
                  fontSize: `${posterMetrics.timeFontPx}px`,
                  lineHeight: 1.2,
                  color: leg ? timetableColors.legend_time_text : baseTimeColor,
                }}
                title={
                  leg 
                    ? `Horário ${time} • Legenda: ${leg.symbol} (${leg.text}) - Clique para editar`
                    : `Horário ${time} - Clique para associar uma legenda/direção`
                }
              >
                <span className="group-hover:underline">{time}</span>
                {leg && (
                  <sup
                    className="text-yellow-400 font-black ml-0.5 font-sans tracking-normal select-none drop-shadow-sm"
                    style={{ fontSize: `${posterMetrics.timeSupPx}px` }}
                  >
                    {leg.symbol}
                  </sup>
                )}
              </span>
              {idx < list.length - 1 && (
                <span
                  className="select-none font-sans"
                  style={{
                    fontSize: `${posterMetrics.timeBulletPx}px`,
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

  const daysConfig: { key: 'weekdays' | 'saturday' | 'sunday'; label: string; badge: string }[] = [
    { key: 'weekdays', label: 'Segunda a Sexta-feira', badge: 'Dias Úteis' },
    { key: 'saturday', label: 'Sábados', badge: 'Sábado' },
    { key: 'sunday', label: 'Domingos e Feriados', badge: 'Domingo' }
  ];

  return (
    <div className="fixed inset-0 z-[250] flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-1.5 sm:p-4 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 15 }}
        className="bg-white dark:bg-zinc-900 w-full max-w-full xl:max-w-7xl max-h-[96dvh] rounded-2xl sm:rounded-3xl shadow-2xl border-2 border-slate-200 dark:border-zinc-800 flex flex-col overflow-hidden"
      >
        {/* Modal Top Header */}
        <div className="p-3 sm:p-4 sm:px-6 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white flex flex-wrap justify-between items-center gap-3 border-b border-slate-200 dark:border-slate-800 shrink-0 max-w-full">
          <div className="flex items-center gap-3 min-w-0 flex-1 basis-[210px] order-1">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#ff6a00] flex items-center justify-center text-white font-black shadow-md shrink-0">
              <Bus size={20} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-lg font-black uppercase italic tracking-tight text-slate-900 dark:text-white leading-tight break-words">
                Exportar Grade de Horários
              </h2>
              <p className="text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider break-words">
                {route.prefixo_linha ? `${route.prefixo_linha} • ` : ''}{route.origin} x {route.destination}
              </p>
            </div>
          </div>

          <button
            onClick={handleRequestClose}
            className="p-2 text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors shrink-0 order-2 lg:order-3"
            title="Fechar"
            aria-label="Fechar"
          >
            <X size={22} />
          </button>

          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-start sm:justify-end order-3 lg:order-2">
            <button
              onClick={() => {
                flushLegendsBeforeClose();
                flushObservationsBeforeClose();
                if (onAdjustSchedule) {
                  onAdjustSchedule(route);
                } else {
                  setShowConfigDrawer(!showConfigDrawer);
                }
              }}
              className="px-3 sm:px-3.5 py-2 rounded-xl text-xs font-black uppercase flex items-center gap-1.5 transition-all border bg-amber-400 hover:bg-amber-300 text-slate-950 border-amber-300 shadow-md active:scale-95 shrink-0"
              title="Abrir tela de cadastro da rota na área Grade Horária"
            >
              <Clock size={15} />
              <span>Ajustar Horários</span>
            </button>

            <button
              onClick={() => setShowConfigDrawer(!showConfigDrawer)}
              className={`px-3 py-2 rounded-xl text-xs font-black uppercase flex items-center justify-center gap-1.5 transition-all border shrink-0 ${
                showConfigDrawer 
                  ? 'bg-slate-900 dark:bg-slate-700 text-amber-300 border-amber-400 shadow-sm' 
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
              title="Ajuste rápido de horários para a folha A4"
            >
              <SlidersHorizontal size={15} />
              <span className="lg:hidden">{showConfigDrawer ? 'Ocultar Painel' : 'Configurar'}</span>
            </button>

            <button
              onClick={handleDownloadPDF}
              disabled={isExporting}
              className="px-3 sm:px-3.5 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white rounded-xl text-xs font-black uppercase flex items-center gap-1.5 shadow-md active:scale-95 transition-all border border-slate-800 dark:border-slate-700 disabled:opacity-50 shrink-0"
              title="Exportar grade em documento PDF formatado para folha A4"
            >
              <FileText size={15} className="text-rose-400" />
              <span>PDF (A4)</span>
            </button>

            <button
              onClick={handleDownloadPNG}
              disabled={isExporting}
              className="px-3.5 sm:px-4 py-2 bg-[#ff6a00] hover:bg-[#e65f00] text-white rounded-xl text-xs font-black uppercase flex items-center gap-2 shadow-lg active:scale-95 transition-all border border-orange-400 disabled:opacity-50 shrink-0"
              title="Baixar imagem em alta resolução ajustada em folha A4 (300 DPI)"
            >
              {isExporting ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  <span>Gerando...</span>
                </>
              ) : (
                <>
                  <Download size={16} />
                  <span>PNG (A4)</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Barra Superior de Controles e Seleção de Sentidos (Ida / Volta) */}
        <div className="p-3 sm:px-6 bg-slate-100 dark:bg-zinc-950 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2.5 text-xs shrink-0 max-w-full">
          {/* Controles de Sentido Solicitados */}
          <div className="flex items-center gap-2 flex-wrap w-full xl:w-auto min-w-0">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 mr-1 w-full sm:w-auto">
              Sentidos na Grade:
            </span>

            {/* Checkbox Opção Horário de Ida */}
            <label 
              className={`flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-bold transition-all select-none max-w-full min-w-0 ${
                simultaneousDepartures
                  ? 'opacity-60 cursor-not-allowed bg-slate-100 dark:bg-zinc-800/80 border-slate-200 dark:border-zinc-700 text-slate-500'
                  : includeIda 
                    ? 'bg-yellow-100 dark:bg-yellow-950/60 border-yellow-400 text-slate-900 dark:text-yellow-200 shadow-sm cursor-pointer' 
                    : 'bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 text-slate-400 hover:text-slate-600 cursor-pointer'
              }`}
              title={simultaneousDepartures ? "Desative 'Partidas simultâneas' para filtrar apenas Ida ou Volta" : "Incluir coluna de saída do Ponto de Origem"}
            >
              <input
                type="checkbox"
                checked={includeIda}
                disabled={simultaneousDepartures}
                onChange={(e) => handleToggleIda(e.target.checked)}
                className="w-4 h-4 shrink-0 text-yellow-500 rounded border-slate-300 focus:ring-yellow-400 focus:ring-2 cursor-pointer disabled:cursor-not-allowed"
              />
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="px-1.5 py-0.5 bg-yellow-400 text-slate-950 rounded text-[9px] font-black uppercase shrink-0">
                  IDA
                </span>
                <span className="truncate max-w-[150px] sm:max-w-[200px]" title={route.origin}>
                  Origem: {route.origin}
                </span>
              </span>
            </label>

            {/* Checkbox Opção Horário de Volta */}
            <label 
              className={`flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-bold transition-all select-none max-w-full min-w-0 ${
                simultaneousDepartures
                  ? 'opacity-60 cursor-not-allowed bg-slate-100 dark:bg-zinc-800/80 border-slate-200 dark:border-zinc-700 text-slate-500'
                  : includeVolta 
                    ? 'bg-amber-100 dark:bg-amber-950/60 border-amber-400 text-slate-900 dark:text-amber-200 shadow-sm cursor-pointer' 
                    : 'bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 text-slate-400 hover:text-slate-600 cursor-pointer'
              }`}
              title={simultaneousDepartures ? "Desative 'Partidas simultâneas' para filtrar apenas Ida ou Volta" : "Incluir coluna de saída do Ponto de Destino"}
            >
              <input
                type="checkbox"
                checked={includeVolta}
                disabled={simultaneousDepartures}
                onChange={(e) => handleToggleVolta(e.target.checked)}
                className="w-4 h-4 shrink-0 text-amber-500 rounded border-slate-300 focus:ring-amber-400 focus:ring-2 cursor-pointer disabled:cursor-not-allowed"
              />
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="px-1.5 py-0.5 bg-amber-400 text-slate-950 rounded text-[9px] font-black uppercase shrink-0">
                  VOLTA
                </span>
                <span className="truncate max-w-[150px] sm:max-w-[200px]" title={route.destination}>
                  Destino: {route.destination}
                </span>
              </span>
            </label>

            {/* Checkbox Partidas Simultâneas */}
            <label className={`flex items-center gap-2 cursor-pointer select-none px-2.5 sm:px-3 py-1.5 rounded-xl border transition-all max-w-full ${
              simultaneousDepartures
                ? 'bg-amber-400 border-amber-500 text-slate-950 font-black shadow-sm'
                : 'bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 text-slate-800 dark:text-zinc-200 hover:border-amber-400 shadow-sm'
            }`}>
              <input
                type="checkbox"
                checked={simultaneousDepartures}
                onChange={(e) => handleToggleSimultaneous(e.target.checked)}
                className="w-4 h-4 shrink-0 text-amber-600 rounded border-slate-300 focus:ring-amber-400 focus:ring-2 cursor-pointer"
              />
              <span className="text-xs font-bold">
                Partidas simultâneas
              </span>
            </label>

            {/* Botão de Legendas / Outras Direções */}
            <button
              type="button"
              onClick={() => handleOpenLegendModal()}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-bold transition-all ${
                activeLegendsList.length > 0
                  ? 'bg-amber-100 dark:bg-amber-950/60 border-amber-400 text-slate-900 dark:text-amber-200 shadow-sm'
                  : 'bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:border-amber-400 shadow-sm'
              }`}
              title="Adicionar ou editar legendas/direções para horários específicos (ex: Passa pelo Centro)"
            >
              <Tag size={13} className="text-amber-500 shrink-0" />
              <span>Legendas ({activeLegendsList.length})</span>
            </button>

            {/* Botão de Observações Gerais da Grade */}
            <button
              type="button"
              onClick={() => {
                setObservationDraft(scheduleObservations);
                setObservationColumnsDraft(observationColumns);
                setIsObservationModalOpen(true);
              }}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-bold transition-all ${
                scheduleObservations.trim().length > 0
                  ? 'bg-amber-100 dark:bg-amber-950/60 border-amber-400 text-slate-900 dark:text-amber-200 shadow-sm'
                  : 'bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:border-amber-400 shadow-sm'
              }`}
              title="Adicionar ou editar observações gerais para exportar junto à grade horária"
            >
              <FileText size={13} className="text-amber-500 shrink-0" />
              <span>Observações</span>
              {scheduleObservations.trim().length > 0 && (
                <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
              )}
            </button>

            {/* Seletor de Quantidade de Colunas na Grade Horária */}
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[10px] font-black uppercase text-slate-500 dark:text-zinc-400 shrink-0">
                Colunas:
              </span>
              <SearchableSelect
                value={showCustomTimeCols || !TIME_COL_PRESETS.includes(timeColumns) ? '__custom__' : String(timeColumns)}
                onChange={(val) => {
                  if (val === '__custom__') {
                    setShowCustomTimeCols(true);
                    if (TIME_COL_PRESETS.includes(timeColumns) && timeColumns === 0) {
                      handleChangeTimeColumns(7);
                    }
                    return;
                  }
                  setShowCustomTimeCols(false);
                  handleChangeTimeColumns(Number(val) || 0);
                }}
                searchPlaceholder="Pesquisar colunas..."
                className="w-36 shrink-0"
                buttonClassName="w-full px-2.5 py-1.5 bg-white dark:bg-zinc-900 border-2 border-yellow-400/70 dark:border-zinc-700 rounded-xl text-xs font-bold text-slate-800 dark:text-zinc-200 outline-none focus:border-amber-400 transition-all shadow-sm"
                options={[
                  { value: '0', label: 'Automático', sublabel: 'Fluxo contínuo com separadores' },
                  { value: '2', label: '2 colunas' },
                  { value: '3', label: '3 colunas' },
                  { value: '4', label: '4 colunas' },
                  { value: '5', label: '5 colunas' },
                  { value: '6', label: '6 colunas' },
                  { value: '8', label: '8 colunas' },
                  { value: '__custom__', label: 'Personalizado', sublabel: 'Definir de 1 a 24 colunas' }
                ]}
              />
              {(showCustomTimeCols || !TIME_COL_PRESETS.includes(timeColumns)) && (
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={timeColumns > 0 ? timeColumns : 1}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    if (!Number.isNaN(parsed)) handleChangeTimeColumns(parsed);
                  }}
                  title="Quantidade personalizada de colunas (1 a 24)"
                  aria-label="Quantidade personalizada de colunas da grade horária"
                  className="w-16 px-2 py-1.5 bg-white dark:bg-zinc-900 border-2 border-yellow-400 rounded-xl text-xs font-black font-mono text-center text-slate-900 dark:text-zinc-100 outline-none focus:border-amber-500 shadow-sm shrink-0"
                />
              )}
            </div>

            {/* Botão de Ordem e Disposição (Saídas e Passagens) */}
            <button
              type="button"
              onClick={() => setIsLayoutModalOpen(true)}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-bold transition-all shrink-0 ${
                passageGroups.length > 0 || resolvedLayout.layoutMode !== 'SIDE_BY_SIDE'
                  ? 'bg-emerald-100 dark:bg-emerald-950/60 border-emerald-400 text-emerald-900 dark:text-emerald-200 shadow-sm'
                  : 'bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:border-emerald-400 shadow-sm'
              }`}
              title="Organizar ordem e disposição (lado a lado ou um abaixo do outro) das saídas e passagens"
            >
              <SlidersHorizontal size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Ordem / Layout</span>
            </button>
          </div>

          {/* Quick Date, Tariff, Folha e Zoom Controls */}
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap w-full xl:w-auto">
            <div className="flex items-center gap-1.5 bg-white dark:bg-zinc-900 px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-300 dark:border-zinc-700 shadow-sm min-w-0">
              <Calendar size={13} className="text-slate-400 shrink-0" />
              <span className="text-[10px] font-black uppercase text-slate-500 shrink-0">Vigência:</span>
              <input
                type="text"
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
                placeholder="DD/MM/AAAA"
                className="w-24 min-w-0 text-xs font-bold bg-transparent outline-none text-slate-800 dark:text-zinc-200"
              />
            </div>

            <div className="flex items-center gap-1.5 bg-white dark:bg-zinc-900 px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-300 dark:border-zinc-700 shadow-sm min-w-0">
              <DollarSign size={13} className="text-emerald-500 shrink-0" />
              <span className="text-[10px] font-black uppercase text-slate-500 shrink-0">Tarifa:</span>
              <input
                type="text"
                value={tariff}
                onChange={(e) => setTariff(e.target.value)}
                placeholder="0,00"
                className="w-16 min-w-0 text-xs font-bold bg-transparent outline-none text-slate-800 dark:text-zinc-200"
              />
            </div>

            {/* Folha A4 Badge */}
            <div className="flex flex-wrap items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-blue-50 dark:bg-blue-950/40 text-[#08456c] dark:text-blue-300 rounded-xl border border-blue-200 dark:border-blue-800 text-[11px] font-black uppercase tracking-wider shadow-xs">
              <span>Folha A4</span>
              <span className="text-[9px] font-bold text-slate-500 dark:text-slate-400 font-mono">(210 × 297 mm)</span>
            </div>

            {/* Zoom Controls */}
            <div className="flex items-center gap-1 bg-white dark:bg-zinc-900 p-1 rounded-xl border border-slate-300 dark:border-zinc-700 shadow-sm shrink-0">
              <button
                type="button"
                onClick={() => {
                  userAdjustedZoomRef.current = true;
                  setZoomLevel(prev => Math.max(0.3, Number((prev - 0.1).toFixed(2))));
                }}
                className="p-1.5 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-lg"
                title="Reduzir Visualização"
              >
                <ZoomOut size={13} />
              </button>
              <span className="text-[10px] font-black px-1 text-slate-600 dark:text-zinc-300 min-w-[36px] text-center">
                {Math.round(zoomLevel * 100)}%
              </span>
              <button
                type="button"
                onClick={() => {
                  userAdjustedZoomRef.current = true;
                  setZoomLevel(prev => Math.min(1.2, Number((prev + 0.1).toFixed(2))));
                }}
                className="p-1.5 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-lg"
                title="Aumentar Visualização"
              >
                <ZoomIn size={13} />
              </button>
              <button
                type="button"
                onClick={() => {
                  userAdjustedZoomRef.current = false;
                  setZoomLevel(fitZoom);
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                title="Ajustar à Tela"
              >
                <RotateCcw size={12} />
              </button>
            </div>
          </div>
        </div>

        {/* Collapsible Edit Times Drawer (Separado por Ida e Volta para cada Dia) */}
        <AnimatePresence>
          {showConfigDrawer && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="bg-slate-50 dark:bg-zinc-900 border-b-2 border-slate-200 dark:border-zinc-700 overflow-hidden shrink-0"
            >
              <div className="p-3 sm:p-5 space-y-4 text-xs max-h-[42vh] overflow-y-auto custom-scrollbar">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-zinc-800 pb-3">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-black uppercase text-[11px] text-slate-700 dark:text-zinc-300">
                      Dia da Semana:
                    </span>
                    <div className="flex flex-wrap gap-1 bg-slate-200 dark:bg-zinc-800 p-1 rounded-xl max-w-full">
                      {daysConfig.map(day => (
                        <button
                          key={day.key}
                          type="button"
                          onClick={() => setActiveDrawerTab(day.key)}
                          className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-black uppercase transition-all ${
                            activeDrawerTab === day.key
                              ? 'bg-amber-400 text-slate-950 shadow-sm'
                              : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {day.badge}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => handleCopyTimes(activeDrawerTab, 'ida', 'volta')}
                      className="px-2.5 py-1.5 bg-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700 rounded-lg text-[10px] font-bold uppercase flex items-center gap-1.5 hover:border-amber-400"
                      title="Copiar lista de horários da Ida para a Volta neste dia"
                    >
                      <Copy size={12} />
                      <span>Copiar Ida ➔ Volta</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyTimes(activeDrawerTab, 'volta', 'ida')}
                      className="px-2.5 py-1.5 bg-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700 rounded-lg text-[10px] font-bold uppercase flex items-center gap-1.5 hover:border-amber-400"
                      title="Copiar lista de horários da Volta para a Ida neste dia"
                    >
                      <Copy size={12} />
                      <span>Copiar Volta ➔ Ida</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSyncSimultaneous}
                      className="px-2.5 py-1.5 bg-amber-400 text-slate-950 font-black rounded-lg text-[10px] uppercase flex items-center gap-1.5 hover:bg-amber-300"
                      title="Sincronizar horários para partidas simultâneas em todos os dias"
                    >
                      <ArrowLeftRight size={12} />
                      <span>Equalizar Ida/Volta</span>
                    </button>
                    {(times[activeDrawerTab].ida.length > 0 || times[activeDrawerTab].volta.length > 0) && (
                      <button
                        type="button"
                        onClick={() => handleClearDayTimesInModal(activeDrawerTab)}
                        className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase flex items-center gap-1.5 transition-all border ${
                          pendingClearKey === `${activeDrawerTab}_all`
                            ? 'bg-red-600 text-white border-red-700 shadow-sm'
                            : 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 border-red-200 dark:border-red-800 hover:bg-red-600 hover:text-white'
                        }`}
                        title="Apagar todos os horários cadastrados neste dia"
                      >
                        <Trash2 size={12} />
                        <span>
                          {pendingClearKey === `${activeDrawerTab}_all`
                            ? 'Confirmar Apagar Dia'
                            : 'Apagar Todos do Dia'}
                        </span>
                      </button>
                    )}
                    {onAdjustSchedule && (
                      <button
                        type="button"
                        onClick={() => {
                          flushLegendsBeforeClose();
                          flushObservationsBeforeClose();
                          onAdjustSchedule(route);
                        }}
                        className="px-2.5 py-1.5 bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-black rounded-lg text-[10px] uppercase flex items-center gap-1.5 shadow-xs"
                        title="Ir para o cadastro deste itinerário na aba Grade Horária"
                      >
                        <Clock size={12} />
                        <span>Editar no Cadastro (Grade Horária)</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Subseções: Quando Partidas Simultâneas estiver ativo, exibe bloco unificado com horários sincronizados */}
                {simultaneousDepartures ? (
                  <div className="bg-white dark:bg-zinc-950 p-4 rounded-2xl border-2 border-amber-400 dark:border-amber-500/80 space-y-3 shadow-sm">
                    <div className="flex flex-wrap justify-between items-center border-b border-slate-100 dark:border-zinc-800 pb-2.5 gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-0.5 bg-amber-400 text-slate-950 font-black rounded text-[10px] uppercase shadow-sm">
                          SIMULTÂNEAS
                        </span>
                        <span className="font-black uppercase text-slate-800 dark:text-zinc-200 text-xs sm:text-sm">
                          Saídas Simultâneas (Ida e Volta)
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                          (Horários idênticos partindo de {route.origin} e de {route.destination})
                        </span>
                      </div>
                      <span className="text-[10px] bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 px-2.5 py-0.5 rounded-full font-bold border border-amber-200 dark:border-amber-800">
                        {times[activeDrawerTab].ida.length} horários simultâneos
                      </span>
                    </div>

                    <div className="flex flex-wrap sm:flex-nowrap gap-2 w-full max-w-md">
                      <input
                        type="text"
                        placeholder="HH:MM (ex: 06:30)"
                        value={newTimeInputs[activeDrawerTab].ida}
                        onChange={(e) => setNewTimeInputs(p => ({
                          ...p,
                          [activeDrawerTab]: { ida: e.target.value, volta: e.target.value }
                        }))}
                        onKeyDown={(e) => e.key === 'Enter' && handleAddTime(activeDrawerTab, 'ida')}
                        className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-300 dark:border-zinc-700 text-xs font-mono dark:bg-zinc-900 dark:text-zinc-200 outline-none focus:border-amber-400"
                      />
                      <button
                        onClick={() => handleAddTime(activeDrawerTab, 'ida')}
                        className="px-4 py-2 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-xl font-black uppercase text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all shrink-0"
                        title="Adicionar Horário de Saída Simultânea"
                      >
                        <Plus size={15} />
                        <span>Adicionar</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto custom-scrollbar p-1">
                      {times[activeDrawerTab].ida.length === 0 ? (
                        <p className="text-xs text-slate-400 italic py-2">
                          Nenhum horário cadastrado para este dia.
                        </p>
                      ) : (
                        times[activeDrawerTab].ida.map(t => {
                          const leg = getLegendForTime(activeDrawerTab, 'ida', t);
                          return (
                            <span key={t} className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-50 dark:bg-amber-950/70 text-slate-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 rounded-lg font-mono text-xs font-bold shadow-xs">
                              <span>{t}</span>
                              {leg && (
                                <span className="bg-amber-400 text-slate-950 px-1 rounded text-[9px] font-black" title={leg.text}>
                                  {leg.symbol}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenLegendModal(activeDrawerTab, 'ida', t)}
                                className="text-amber-700 dark:text-amber-400 hover:text-amber-900 p-0.5 rounded hover:bg-amber-200 dark:hover:bg-amber-900/50"
                                title={leg ? `Editar legenda: ${leg.text}` : 'Adicionar legenda a este horário (ex: Passa pelo Centro)'}
                              >
                                <Tag size={12} />
                              </button>
                              <button 
                                onClick={() => handleRemoveTime(activeDrawerTab, 'ida', t)} 
                                className="text-red-500 hover:text-red-700 ml-0.5 hover:scale-110 transition-transform"
                                title="Remover horário"
                              >
                                <X size={13} />
                              </button>
                            </span>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : (
                  /* Subseções Lado a Lado: Horário de Ida (Origem) e Horário de Volta (Destino) */
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Bloco de Horários: IDA */}
                    <div className="bg-white dark:bg-zinc-950 p-3.5 rounded-2xl border-2 border-yellow-400/60 dark:border-yellow-400/40 space-y-2.5 shadow-sm min-w-0">
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 dark:border-zinc-800 pb-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="px-2 py-0.5 bg-yellow-400 text-slate-950 font-black rounded text-[10px] uppercase shrink-0">
                            IDA
                          </span>
                          <span className="font-black uppercase text-slate-800 dark:text-zinc-200 text-xs truncate">
                            Ponto de Origem: {route.origin}
                          </span>
                        </div>
                        <span className="text-[10px] bg-yellow-50 dark:bg-yellow-950 text-yellow-700 dark:text-yellow-300 px-2 py-0.5 rounded-full font-bold border border-yellow-200 dark:border-yellow-800 shrink-0">
                          {times[activeDrawerTab].ida.length} horários
                        </span>
                      </div>

                      <div className="flex flex-wrap sm:flex-nowrap gap-1.5">
                        <input
                          type="text"
                          placeholder="HH:MM (ex: 06:30)"
                          value={newTimeInputs[activeDrawerTab].ida}
                          onChange={(e) => setNewTimeInputs(p => ({
                            ...p,
                            [activeDrawerTab]: { ...p[activeDrawerTab], ida: e.target.value }
                          }))}
                          onKeyDown={(e) => e.key === 'Enter' && handleAddTime(activeDrawerTab, 'ida')}
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-mono dark:bg-zinc-900 dark:text-zinc-200"
                        />
                        <button
                          onClick={() => handleAddTime(activeDrawerTab, 'ida')}
                          className="px-3 py-1.5 bg-yellow-400 hover:bg-yellow-500 text-slate-950 rounded-lg font-black uppercase text-xs flex items-center justify-center gap-1 shadow-sm shrink-0"
                          title="Adicionar Horário de Ida"
                        >
                          <Plus size={15} />
                          <span>Adicionar</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto custom-scrollbar p-1">
                        {times[activeDrawerTab].ida.length === 0 ? (
                          <p className="text-[11px] text-slate-400 italic py-2">
                            Nenhum horário de ida cadastrado para este dia.
                          </p>
                        ) : (
                          times[activeDrawerTab].ida.map(t => {
                            const leg = getLegendForTime(activeDrawerTab, 'ida', t);
                            return (
                              <span key={t} className="inline-flex items-center gap-1 px-2 py-0.5 bg-yellow-50 dark:bg-yellow-950 text-slate-900 dark:text-yellow-200 border border-yellow-300 dark:border-yellow-700 rounded-md font-mono text-[11px] font-bold">
                                <span>{t}</span>
                                {leg && (
                                  <button
                                    type="button"
                                    onClick={() => handleEditLegend(leg)}
                                    className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 px-1 rounded text-[9px] font-black transition-colors"
                                    title={`Legenda: ${leg.symbol} (${leg.text}) - Clique para editar`}
                                  >
                                    {leg.symbol}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => leg ? handleEditLegend(leg) : handleOpenLegendModal(activeDrawerTab, 'ida', t)}
                                  className="text-amber-700 dark:text-amber-400 hover:text-amber-900 ml-0.5 p-0.5"
                                  title={leg ? `Editar legenda: ${leg.text}` : 'Adicionar legenda a este horário (ex: Passa pelo Centro)'}
                                >
                                  {leg ? <Pencil size={11} /> : <Tag size={11} />}
                                </button>
                                <button 
                                  onClick={() => handleRemoveTime(activeDrawerTab, 'ida', t)} 
                                  className="text-red-500 hover:text-red-700 ml-0.5"
                                  title="Remover horário"
                                >
                                  <X size={12} />
                                </button>
                              </span>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* Bloco de Horários: VOLTA */}
                    <div className="bg-white dark:bg-zinc-950 p-3.5 rounded-2xl border-2 border-amber-400/60 dark:border-amber-400/40 space-y-2.5 shadow-sm min-w-0">
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 dark:border-zinc-800 pb-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="px-2 py-0.5 bg-amber-400 text-slate-950 font-black rounded text-[10px] uppercase shrink-0">
                            VOLTA
                          </span>
                          <span className="font-black uppercase text-slate-800 dark:text-zinc-200 text-xs truncate">
                            Ponto de Destino: {route.destination}
                          </span>
                        </div>
                        <span className="text-[10px] bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 px-2 py-0.5 rounded-full font-bold border border-amber-200 dark:border-amber-800 shrink-0">
                          {times[activeDrawerTab].volta.length} horários
                        </span>
                      </div>

                      <div className="flex flex-wrap sm:flex-nowrap gap-1.5">
                        <input
                          type="text"
                          placeholder="HH:MM (ex: 07:00)"
                          value={newTimeInputs[activeDrawerTab].volta}
                          onChange={(e) => setNewTimeInputs(p => ({
                            ...p,
                            [activeDrawerTab]: { ...p[activeDrawerTab], volta: e.target.value }
                          }))}
                          onKeyDown={(e) => e.key === 'Enter' && handleAddTime(activeDrawerTab, 'volta')}
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-mono dark:bg-zinc-900 dark:text-zinc-200"
                        />
                        <button
                          onClick={() => handleAddTime(activeDrawerTab, 'volta')}
                          className="px-3 py-1.5 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-lg font-black uppercase text-xs flex items-center justify-center gap-1 shadow-sm shrink-0"
                          title="Adicionar Horário de Volta"
                        >
                          <Plus size={15} />
                          <span>Adicionar</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto custom-scrollbar p-1">
                        {times[activeDrawerTab].volta.length === 0 ? (
                          <p className="text-[11px] text-slate-400 italic py-2">
                            Nenhum horário de volta cadastrado para este dia.
                          </p>
                        ) : (
                          times[activeDrawerTab].volta.map(t => {
                            const leg = getLegendForTime(activeDrawerTab, 'volta', t);
                            return (
                              <span key={t} className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 dark:bg-amber-950 text-slate-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 rounded-md font-mono text-[11px] font-bold">
                                <span>{t}</span>
                                {leg && (
                                  <button
                                    type="button"
                                    onClick={() => handleEditLegend(leg)}
                                    className="bg-amber-400 hover:bg-amber-500 text-slate-950 px-1 rounded text-[9px] font-black transition-colors"
                                    title={`Legenda: ${leg.symbol} (${leg.text}) - Clique para editar`}
                                  >
                                    {leg.symbol}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => leg ? handleEditLegend(leg) : handleOpenLegendModal(activeDrawerTab, 'volta', t)}
                                  className="text-amber-700 dark:text-amber-400 hover:text-amber-900 ml-0.5 p-0.5"
                                  title={leg ? `Editar legenda: ${leg.text}` : 'Adicionar legenda a este horário (ex: Passa pelo Centro)'}
                                >
                                  {leg ? <Pencil size={11} /> : <Tag size={11} />}
                                </button>
                                <button 
                                  onClick={() => handleRemoveTime(activeDrawerTab, 'volta', t)} 
                                  className="text-red-500 hover:text-red-700 ml-0.5"
                                  title="Remover horário"
                                >
                                  <X size={12} />
                                </button>
                              </span>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Bloco de Gestão de Outras Direções e Legendas de Horário */}
                <div className="bg-amber-50/50 dark:bg-zinc-950 p-4 rounded-2xl border-2 border-amber-300/80 dark:border-amber-500/40 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 dark:border-zinc-800 pb-2.5">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 bg-amber-400 text-slate-950 rounded-lg">
                        <Tag size={15} />
                      </div>
                      <div>
                        <h4 className="text-xs sm:text-sm font-black uppercase text-slate-900 dark:text-zinc-100">
                          Outras Direções e Legendas (Variações de Itinerário)
                        </h4>
                        <p className="text-[11px] text-slate-600 dark:text-zinc-400">
                          Configure variações de trajeto por horário (ex: passa pelo centro, via expressa). A legenda será exportada na grade logo acima da Tarifa.
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenLegendModal(activeDrawerTab, 'ida')}
                      className="px-3 py-1.5 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-xl font-black uppercase text-xs flex items-center gap-1.5 shadow-sm transition-all active:scale-95"
                    >
                      <Plus size={14} />
                      <span>Nova Legenda</span>
                    </button>
                  </div>

                  {sortedDrawerLegends.length === 0 ? (
                    <div className="p-3 bg-white dark:bg-zinc-900 rounded-xl border border-dashed border-amber-300 dark:border-zinc-700 text-center">
                      <p className="text-xs text-slate-600 dark:text-zinc-400">
                        Nenhuma legenda de itinerário criada ainda. Clique em <strong>Nova Legenda</strong> ou no ícone <Tag size={12} className="inline text-amber-500" /> ao lado de qualquer horário para adicionar observações como "Passa pelo Centro".
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {sortedDrawerLegends.map(entry => {
                        const dayNames = Array.from(entry.days).map(d =>
                          d === 'weekdays' ? 'Úteis' : d === 'saturday' ? 'Sáb' : 'Dom'
                        );
                        return (
                          <div 
                            key={entry.legendId}
                            onClick={() => handleEditLegend(entry.originalLegend)}
                            className="flex items-start justify-between p-2.5 bg-white dark:bg-zinc-900 hover:bg-amber-50/50 dark:hover:bg-zinc-800/80 rounded-xl border border-amber-200 dark:border-zinc-700 hover:border-amber-400 shadow-xs cursor-pointer group transition-all"
                            title="Clique para editar esta legenda"
                          >
                            <div className="flex items-start gap-2 min-w-0">
                              <span className="font-mono font-black text-slate-950 bg-amber-400 px-2 py-0.5 rounded text-xs shrink-0 mt-0.5 shadow-xs">
                                {entry.symbol}
                              </span>
                              <div className="min-w-0">
                                <span className="font-bold text-xs text-slate-900 dark:text-zinc-100 block leading-tight truncate group-hover:text-amber-600">
                                  {entry.text || 'Sem descrição'}
                                </span>
                                <span className="text-[10px] text-slate-500 dark:text-zinc-400 block font-mono mt-0.5 truncate">
                                  {simultaneousDepartures
                                    ? `${entry.sampleTimes.length} horário(s)`
                                    : `Origem: ${entry.idaCount} • Destino: ${entry.voltaCount}`}
                                  {' '}• {dayNames.join(', ')}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0 ml-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleEditLegend(entry.originalLegend);
                                }}
                                className="px-2 py-1 text-slate-700 dark:text-zinc-200 hover:text-amber-700 hover:bg-amber-100 dark:hover:bg-zinc-800 rounded-lg flex items-center gap-1 text-[11px] font-bold transition-colors"
                                title="Editar esta legenda"
                              >
                                <Pencil size={11} />
                                <span>Editar</span>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveLegend(entry.legendId);
                                }}
                                className="p-1 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-zinc-800 rounded-lg transition-colors"
                                title="Remover esta legenda"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Observações Gerais da Grade Horária */}
                <div className="bg-amber-50/40 dark:bg-zinc-950 p-4 rounded-2xl border border-amber-200 dark:border-zinc-800 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 bg-amber-400 text-slate-950 rounded-lg">
                        <FileText size={14} />
                      </div>
                      <div>
                        <h4 className="text-xs font-black uppercase text-slate-900 dark:text-zinc-100">
                          Observações da Grade Horária
                        </h4>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                          Notas exibidas no cartaz exportado (PNG e PDF) logo acima da Tarifa.
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-black uppercase text-slate-500 dark:text-zinc-400 shrink-0">
                          Colunas:
                        </span>
                        <SearchableSelect
                          value={showCustomObsCols || !OBS_COL_PRESETS.includes(observationColumns) ? '__custom__' : String(observationColumns)}
                          onChange={(val) => {
                            if (val === '__custom__') {
                              setShowCustomObsCols(true);
                              if (observationColumns === 0) handleChangeObservationColumns(5);
                              return;
                            }
                            setShowCustomObsCols(false);
                            handleChangeObservationColumns(Number(val) || 0);
                          }}
                          searchPlaceholder="Pesquisar colunas..."
                          className="w-32 shrink-0"
                          buttonClassName="w-full px-2.5 py-1 bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700 rounded-lg text-[11px] font-bold text-slate-800 dark:text-zinc-200 outline-none focus:border-amber-400 transition-all"
                          options={[
                            { value: '0', label: 'Automático', sublabel: '1 coluna' },
                            { value: '2', label: '2 colunas' },
                            { value: '3', label: '3 colunas' },
                            { value: '4', label: '4 colunas' },
                            { value: '__custom__', label: 'Personalizado', sublabel: 'Definir de 1 a 12 colunas' }
                          ]}
                        />
                        {(showCustomObsCols || !OBS_COL_PRESETS.includes(observationColumns)) && (
                          <input
                            type="number"
                            min={1}
                            max={12}
                            value={observationColumns > 0 ? observationColumns : 1}
                            onChange={(e) => {
                              const parsed = parseInt(e.target.value, 10);
                              if (!Number.isNaN(parsed)) handleChangeObservationColumns(parsed);
                            }}
                            title="Quantidade personalizada de colunas (1 a 12)"
                            aria-label="Quantidade personalizada de colunas das observações"
                            className="w-14 px-2 py-1 bg-white dark:bg-zinc-900 border border-amber-400 rounded-lg text-[11px] font-black font-mono text-center text-slate-900 dark:text-zinc-100 outline-none focus:border-amber-500 shrink-0"
                          />
                        )}
                      </div>
                      {scheduleObservations.trim().length > 0 && (
                        <button
                          type="button"
                          onClick={() => commitScheduleObservations('', true)}
                          className="px-2.5 py-1 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 text-red-600 dark:text-red-400 rounded-lg text-[10px] font-black uppercase flex items-center gap-1 border border-red-200 dark:border-red-800 transition-colors"
                        >
                          <Trash2 size={11} />
                          <span>Limpar</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    value={scheduleObservations}
                    onChange={(e) => commitScheduleObservations(e.target.value, true)}
                    placeholder="Ex: • Os horários podem sofrer alterações em feriados.&#10;• Embarque permitido apenas nos pontos sinalizados."
                    className="w-full px-3 py-2 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl text-xs font-medium text-slate-800 dark:text-zinc-100 outline-none focus:border-amber-400 resize-y"
                  />
                </div>

                {/* Informações e Contatos da Empresa da Rota */}
                <div className="bg-white dark:bg-zinc-950 p-4 rounded-2xl border border-slate-200 dark:border-zinc-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    {company?.logo_url ? (
                      <div className="w-12 h-12 bg-white rounded-xl p-1 border border-slate-200 dark:border-zinc-700 shadow-sm flex items-center justify-center shrink-0 overflow-hidden">
                        <img 
                          src={company.logo_url} 
                          alt={companyName} 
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
                      <div className="w-12 h-12 bg-amber-50 dark:bg-amber-950/40 rounded-xl flex items-center justify-center text-amber-600 border border-amber-200 dark:border-amber-800 shrink-0">
                        <Building2 size={24} />
                      </div>
                    )}
                    <div>
                      <span className="text-[10px] font-black uppercase text-amber-600 tracking-wider block">
                        Empresa da Rota
                      </span>
                      <h4 className="text-sm font-black uppercase text-slate-800 dark:text-zinc-100 leading-tight">
                        {companyName}
                      </h4>
                      <p className="text-[10px] text-slate-400">
                        {company?.logo_url ? 'Logo cadastrada vinculada à imagem' : 'Sem logo cadastrada (configure na tela de Empresas)'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
                    <div className="flex-1 min-w-0 sm:min-w-[170px] w-full sm:w-auto">
                      <label className="block text-[9px] font-black uppercase text-slate-400 mb-0.5">
                        Telefone (Cadastro da Empresa)
                      </label>
                      <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 dark:bg-zinc-900 rounded-lg border border-slate-200 dark:border-zinc-700">
                        <Phone size={12} className="text-amber-500 shrink-0" />
                        <input
                          type="text"
                          value={contactPhone}
                          onChange={(e) => setContactPhone(e.target.value)}
                          placeholder={company?.contact_phone || '(00) 0000-0000'}
                          className="w-full min-w-0 text-xs font-mono font-bold bg-transparent outline-none dark:text-zinc-200"
                        />
                      </div>
                    </div>

                    <div className="flex-1 min-w-0 sm:min-w-[190px] w-full sm:w-auto">
                      <label className="block text-[9px] font-black uppercase text-slate-400 mb-0.5">
                        E-mail (Cadastro da Empresa)
                      </label>
                      <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 dark:bg-zinc-900 rounded-lg border border-slate-200 dark:border-zinc-700">
                        <Mail size={12} className="text-amber-500 shrink-0" />
                        <input
                          type="text"
                          value={contactEmail}
                          onChange={(e) => setContactEmail(e.target.value)}
                          placeholder={company?.contact_email || 'contato@empresa.com'}
                          className="w-full min-w-0 text-xs font-mono font-bold bg-transparent outline-none dark:text-zinc-200"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Live Poster Preview Container */}
        <div
          ref={previewContainerRef}
          className="w-full max-w-full flex-1 overflow-x-auto overflow-y-auto p-2 sm:p-6 bg-slate-200 dark:bg-zinc-950/70 custom-scrollbar"
        >
          <div
            className="mx-auto shrink-0 relative"
            style={{
              width: `${Math.round(794 * zoomLevel)}px`,
              height: `${Math.round(posterHeight * zoomLevel)}px`,
            }}
          >
            <div 
              style={{ 
                width: '794px',
                transform: `scale(${zoomLevel})`, 
                transformOrigin: 'top left',
                transition: 'transform 0.15s ease-out'
              }}
              className="shrink-0"
            >
              {/* ========================================================================= */}
              {/* O CARTAZ DE EXPORTAÇÃO (Formato Folha A4: 794x1123px / 210x297mm)         */}
              {/* ========================================================================= */}
              <div
                ref={posterRef}
                id="timetable-poster-element"
              className="bg-white text-slate-900 w-[794px] min-h-[1123px] flex flex-row shadow-2xl relative select-text"
              style={{
                fontFamily: 'Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
                boxSizing: 'border-box',
                borderWidth: '6px',
                borderStyle: 'solid',
                borderColor: timetableColors.outer_border,
              }}
            >
              {/* Visual indicators for automatic A4 page breaks in preview */}
              {pageBreakOffsets.map((offsetY, idx) => (
                <div
                  key={`a4-break-${idx}`}
                  className="no-export absolute left-0 right-0 z-30 pointer-events-none flex items-center"
                  style={{ top: `${offsetY}px` }}
                >
                  <div className="w-full border-t-2 border-dashed border-rose-500 flex justify-center">
                    <span className="bg-rose-500 text-white text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full -translate-y-1/2 shadow">
                      Quebra de Página A4 — Página {idx + 2}
                    </span>
                  </div>
                </div>
              ))}

              {/* Coluna Principal (Conteúdo do Cartaz A4) */}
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
                    {/* Logo da Empresa cadastrada ou Iniciais */}
                    {company?.logo_url ? (
                      <div className="w-16 h-16 bg-white rounded-2xl p-1.5 flex items-center justify-center shadow-xl border-4 border-white/90 shrink-0 overflow-hidden">
                        <img 
                          src={company.logo_url} 
                          alt={companyName} 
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
                          {companyName.slice(0, 8)}
                        </span>
                      </div>
                    )}

                    {/* Textos em Caixa Alta */}
                    <div className="min-w-0 flex-1">
                      <AutoFitText
                        as="h1"
                        minFontSize={posterMetrics.headerTitleMinPx}
                        maxFontSize={posterMetrics.headerTitleMaxPx}
                        maxLines={1}
                        lineHeight={1.1}
                        fitKey={`title-${posterMetrics.headerTitleMaxPx}`}
                        className="w-full font-black uppercase tracking-wider drop-shadow-sm whitespace-nowrap"
                        style={{ color: timetableColors.header_text }}
                      >
                        QUADRO DE HORÁRIOS
                      </AutoFitText>
                      <AutoFitText
                        as="p"
                        minFontSize={posterMetrics.companyNameMinPx}
                        maxFontSize={posterMetrics.companyNameMaxPx}
                        maxLines={2}
                        lineHeight={1.15}
                        fitKey={`comp-${companyName}-${posterMetrics.companyNameMaxPx}`}
                        className="w-full font-black uppercase tracking-wide mt-1 drop-shadow-sm"
                        style={{ color: timetableColors.header_company_text }}
                      >
                        {companyName}
                      </AutoFitText>
                    </div>
                  </div>
                </div>

                {/* 2. LINHA / TRAJETO E SENTIDOS SELECIONADOS */}
                <div
                  data-a4-block="banner"
                  className="px-6 border-b-4 border-slate-200 text-center shadow-inner"
                  style={{
                    backgroundColor: timetableColors.banner_bg,
                    paddingTop: `${posterMetrics.routeBannerPadY}px`,
                    paddingBottom: `${posterMetrics.routeBannerPadY}px`,
                  }}
                >
                  <AutoFitText
                    as="h2"
                    minFontSize={posterMetrics.routeTitleMinPx}
                    maxFontSize={posterMetrics.routeTitleMaxPx}
                    maxLines={1}
                    lineHeight={1.2}
                    fitKey={`route-${lineCode}-${route.origin}-${route.destination}-${includeIda}-${includeVolta}-${posterMetrics.routeTitleMaxPx}`}
                    className="w-full font-black uppercase italic tracking-tight text-slate-900 flex items-center justify-center flex-nowrap whitespace-nowrap gap-x-2"
                  >
                    {includeIda && includeVolta ? (
                      <>
                        {lineCode && (
                          <span
                            className="not-italic font-mono font-black px-2.5 py-0.5 rounded-lg shadow-sm border border-slate-700 inline-flex items-center shrink-0 whitespace-nowrap"
                            style={{
                              fontSize: '0.72em',
                              lineHeight: 1.15,
                              backgroundColor: timetableColors.accent_badge_bg,
                              color: timetableColors.accent_badge_text,
                            }}
                          >
                            {lineCode}
                          </span>
                        )}
                        <span className="whitespace-nowrap">{route.origin}</span>
                        <span className="text-slate-400 not-italic font-sans shrink-0" style={{ fontSize: '0.8em' }}>x</span>
                        <span className="whitespace-nowrap">{route.destination}</span>
                      </>
                    ) : includeIda ? (
                      <>
                        {lineCode && (
                          <span
                            className="not-italic font-mono font-black px-2.5 py-0.5 rounded-lg shadow-sm border border-slate-700 inline-flex items-center shrink-0 whitespace-nowrap"
                            style={{
                              fontSize: '0.72em',
                              lineHeight: 1.15,
                              backgroundColor: timetableColors.accent_badge_bg,
                              color: timetableColors.accent_badge_text,
                            }}
                          >
                            {lineCode}
                          </span>
                        )}
                        <span className="whitespace-nowrap">{route.origin}</span>
                        <span className="text-amber-500 font-sans font-bold not-italic shrink-0">➔</span>
                        <span className="whitespace-nowrap">{route.destination}</span>
                      </>
                    ) : (
                      <>
                        <span className="whitespace-nowrap">{route.destination}</span>
                        <span className="text-amber-500 font-sans font-bold not-italic shrink-0">➔</span>
                        {lineCode && (
                          <span
                            className="not-italic font-mono font-black px-2.5 py-0.5 rounded-lg shadow-sm border border-slate-700 inline-flex items-center shrink-0 whitespace-nowrap"
                            style={{
                              fontSize: '0.72em',
                              lineHeight: 1.15,
                              backgroundColor: timetableColors.accent_badge_bg,
                              color: timetableColors.accent_badge_text,
                            }}
                          >
                            {lineCode}
                          </span>
                        )}
                        <span className="whitespace-nowrap">{route.origin}</span>
                      </>
                    )}
                  </AutoFitText>

                  {/* Controle Condicional: "Saídas Simultâneas" */}
                  {simultaneousDepartures && (
                    <div className="mt-2.5 inline-block mx-auto py-1 px-5 bg-amber-300 text-slate-950 font-black text-xs uppercase tracking-widest rounded-lg border-2 border-slate-900 shadow-sm">
                      ★ Saídas Simultâneas ★
                    </div>
                  )}
                </div>

                {/* 3. SEÇÕES DE HORÁRIOS SEPARADAS POR DIAS E COLUNAS */}
                <div
                  className="flex-1 flex flex-col justify-start"
                  style={{
                    padding: `${posterMetrics.posterSectionPad}px`,
                    gap: `${posterMetrics.posterSectionGap}px`,
                  }}
                >
                  {daysConfig.map((day) => {
                    const dayTimes = times[day.key];
                    const hasPassagesInDay = layoutRows.some(r => r.some(b => b.kind === 'PASSAGEM'));

                    return (
                      <div 
                        key={day.key}
                        data-a4-block={hasPassagesInDay ? undefined : 'day'}
                        className="rounded-2xl overflow-hidden border-2 shadow-md"
                        style={{
                          borderColor: timetableColors.departure_body_bg,
                          backgroundColor: timetableColors.departure_body_bg,
                        }}
                      >
                        {/* Cabeçalho do Dia (Ex: Segunda a Sexta-feira) */}
                        <div
                          data-a4-block={hasPassagesInDay ? 'day-header' : undefined}
                          className="px-5 flex items-center justify-between border-b-2 border-black/20"
                          style={{
                            backgroundColor: timetableColors.day_header_bg,
                            color: timetableColors.day_header_text,
                            paddingTop: `${posterMetrics.dayHeaderPadY}px`,
                            paddingBottom: `${posterMetrics.dayHeaderPadY}px`,
                          }}
                        >
                          <h3
                            className="font-black uppercase tracking-widest"
                            style={{ fontSize: `${posterMetrics.dayHeaderPx}px`, lineHeight: 1.2, color: timetableColors.day_header_text }}
                          >
                            {day.label}
                          </h3>
                          {simultaneousDepartures && (
                            <span className="text-[11px] font-bold uppercase tracking-wider opacity-80">
                              Saídas Simultâneas
                            </span>
                          )}
                        </div>

                        {/* Conteúdo: blocos ordenados conforme organização do usuário (Saídas e Passagens) */}
                        <div className="flex flex-col divide-y-2 divide-black/20">
                          {layoutRows.map((row, rowIdx) => {
                            const isPair = row.length === 2;
                            const renderBlock = (block: ResolvedScheduleBlock) => {
                              const isPassage = block.kind === 'PASSAGEM';
                              const blockTimes = isPassage
                                ? (block.passageTimesByDay?.[day.key] || [])
                                : block.direction === 'VOLTA'
                                  ? dayTimes.volta
                                  : dayTimes.ida;

                              const headerBgColor = isPassage ? timetableColors.passage_header_bg : timetableColors.departure_header_bg;
                              const bodyBgColor = isPassage ? timetableColors.passage_body_bg : timetableColors.departure_body_bg;

                              return (
                                <div key={block.id} className="flex flex-col min-w-0" style={{ backgroundColor: bodyBgColor }}>
                                  <div
                                    className="py-2 px-3 text-center border-b-2 border-black/20 flex flex-col items-center justify-center min-w-0 gap-0.5"
                                    style={{ minHeight: `${posterMetrics.columnHeaderMinH}px`, backgroundColor: headerBgColor }}
                                  >
                                    {simultaneousDepartures && block.id === 'saida_ida' ? (
                                      <div className="flex items-center justify-center gap-2">
                                        <span className="px-2 py-0.5 bg-yellow-400 text-slate-950 font-black text-[11px] uppercase rounded font-mono shadow-sm">
                                          SIMULTÂNEAS
                                        </span>
                                        <span
                                          className="font-black uppercase tracking-wider text-white"
                                          style={{ fontSize: `${posterMetrics.columnHeaderMaxPx}px` }}
                                        >
                                          Saídas Simultâneas
                                        </span>
                                      </div>
                                    ) : (
                                      <>
                                        <AutoFitText
                                          as="span"
                                          minFontSize={posterMetrics.columnHeaderMinPx}
                                          maxFontSize={posterMetrics.columnHeaderMaxPx}
                                          maxLines={1}
                                          lineHeight={1.15}
                                          fitKey={`blk-${day.key}-${block.id}-${block.label}-${posterMetrics.columnHeaderMaxPx}-${isPair ? 'h' : 'f'}`}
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
                                    style={{ padding: `${posterMetrics.timeBlockPad}px` }}
                                  >
                                    {isPassage
                                      ? renderTimeBlock(blockTimes, undefined, undefined, 'SEM HORÁRIO DE PASSAGEM', true)
                                      : renderTimeBlock(blockTimes, day.key, block.direction === 'VOLTA' ? 'volta' : 'ida', undefined, false)}
                                  </div>
                                </div>
                              );
                            };

                            if (isPair) {
                              return (
                                <div
                                  key={`row-${rowIdx}`}
                                  data-a4-block={hasPassagesInDay ? 'schedule-row' : undefined}
                                  className="grid grid-cols-2 divide-x-2 divide-[#08456c]"
                                >
                                  {row.map(renderBlock)}
                                </div>
                              );
                            }

                            return (
                              <div
                                key={`row-${rowIdx}`}
                                data-a4-block={hasPassagesInDay ? 'schedule-row' : undefined}
                              >
                                {renderBlock(row[0])}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* 3.5 LEGENDA / ITINERÁRIOS E OUTRAS DIREÇÕES (ACIMA DA TARIFA) */}
                {activeLegendsList.length > 0 && (
                  <div
                    data-a4-block="legend"
                    className="bg-slate-100 border-t-4 border-slate-300 px-6 text-slate-900 shadow-inner"
                    style={{
                      paddingTop: `${posterMetrics.legendPadY}px`,
                      paddingBottom: `${posterMetrics.legendPadY}px`,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2 pb-1.5 border-b border-slate-200">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-2.5 py-0.5 bg-[#08456c] text-yellow-300 font-black text-[11px] uppercase rounded font-mono shadow-xs shrink-0">
                          LEGENDA
                        </span>
                        <h4
                          className="font-black uppercase tracking-wider text-slate-800 truncate"
                          style={{ fontSize: `${posterMetrics.legendTitlePx}px` }}
                        >
                          Observações de Itinerário / Outras Direções
                        </h4>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">
                          {activeLegendsList.length} {activeLegendsList.length === 1 ? 'variação cadastrada' : 'variações cadastradas'}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleOpenLegendModal(activeDrawerTab, 'ida')}
                          className="no-export px-2 py-0.5 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-lg text-[10px] font-black uppercase flex items-center gap-1 shadow-xs transition-colors"
                          title="Adicionar nova variação de legenda"
                        >
                          <Plus size={11} />
                          <span>Nova</span>
                        </button>
                      </div>
                    </div>

                    <div
                      className="grid gap-x-4 gap-y-2"
                      style={{
                        gridTemplateColumns: `repeat(${posterMetrics.legendCols}, minmax(0, 1fr))`,
                      }}
                    >
                      {activeLegendsList.map((item) => (
                        <div 
                          key={item.legendId} 
                          onClick={() => handleEditLegend(item.originalLegend)}
                          className="flex items-start justify-between gap-2 bg-white hover:bg-amber-50/70 rounded-xl border border-slate-200 hover:border-amber-400 shadow-xs cursor-pointer group transition-all min-w-0"
                          style={{ padding: `${posterMetrics.legendItemPad}px` }}
                          title={`Clique para editar a legenda "${item.text}"`}
                        >
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <span
                              className="font-mono font-black text-slate-950 bg-yellow-400 px-2 py-0.5 rounded shrink-0 shadow-xs border border-yellow-500"
                              style={{ fontSize: `${posterMetrics.legendSymbolPx}px` }}
                            >
                              {item.symbol}
                            </span>
                            <div className="min-w-0 flex-1">
                              <AutoFitText
                                as="span"
                                minFontSize={9}
                                maxFontSize={posterMetrics.legendTextPx}
                                maxLines={3}
                                lineHeight={1.25}
                                fitKey={`leg-${item.legendId}-${item.text}-${posterMetrics.legendTextPx}-${posterMetrics.legendCols}`}
                                className="w-full font-black text-slate-900 uppercase block group-hover:text-amber-900"
                              >
                                {item.text}
                              </AutoFitText>
                            </div>
                          </div>

                          <div className="no-export opacity-0 group-hover:opacity-100 flex items-center gap-1 shrink-0 text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded text-[10px] font-bold border border-amber-300 transition-opacity">
                            <Pencil size={10} />
                            <span>Editar</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 3.6 OBSERVAÇÕES: Notas gerais da grade horária */}
                {scheduleObservations.trim().length > 0 && (() => {
                  const obsText = scheduleObservations.trim();
                  const obsLines = obsText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
                  const useMultiCol = observationColumns > 1;
                  return (
                  <div
                    data-a4-block="observations"
                    onClick={() => {
                      setObservationDraft(scheduleObservations);
                      setObservationColumnsDraft(observationColumns);
                      setIsObservationModalOpen(true);
                    }}
                    className="bg-amber-50/90 border-t-4 border-amber-400 px-6 cursor-pointer group hover:bg-amber-50 transition-colors"
                    style={{
                      paddingTop: `${posterMetrics.obsPadY}px`,
                      paddingBottom: `${posterMetrics.obsPadY}px`,
                    }}
                    title="Clique para editar as observações da grade horária"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5 pb-1 border-b border-amber-200/80">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-2.5 py-0.5 bg-[#08456c] text-yellow-300 font-black text-[11px] uppercase rounded font-mono shadow-xs shrink-0">
                          OBS
                        </span>
                        <h4
                          className="font-black uppercase tracking-wider text-slate-800 truncate"
                          style={{ fontSize: `${posterMetrics.obsTitlePx}px` }}
                        >
                          Observações da Grade Horária
                        </h4>
                      </div>
                      <div className="no-export opacity-0 group-hover:opacity-100 flex items-center gap-1 shrink-0 text-amber-800 bg-amber-100 px-2 py-0.5 rounded text-[10px] font-bold border border-amber-300 transition-opacity">
                        <Pencil size={10} />
                        <span>Editar</span>
                      </div>
                    </div>
                    {useMultiCol && obsLines.length > 1 ? (
                      <div
                        className="grid gap-x-4 gap-y-1 font-bold text-slate-900 break-words leading-snug"
                        style={{
                          gridTemplateColumns: `repeat(${observationColumns}, minmax(0, 1fr))`,
                          fontSize: `${posterMetrics.obsTextPx}px`,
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
                          fontSize: `${posterMetrics.obsTextPx}px`,
                          columnCount: observationColumns,
                          columnGap: '16px',
                        }}
                      >
                        {obsText}
                      </p>
                    ) : (
                      <p
                        className="font-bold text-slate-900 whitespace-pre-line break-words leading-snug"
                        style={{ fontSize: `${posterMetrics.obsTextPx}px` }}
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
                    paddingTop: `${posterMetrics.tariffPadY}px`,
                    paddingBottom: `${posterMetrics.tariffPadY}px`,
                  }}
                >
                  <AutoFitText
                    as="p"
                    minFontSize={posterMetrics.tariffMinPx}
                    maxFontSize={posterMetrics.tariffMaxPx}
                    maxLines={1}
                    lineHeight={1.15}
                    fitKey={`tariff-${tariff}-${posterMetrics.tariffMaxPx}`}
                    className="w-full font-black uppercase tracking-wider drop-shadow-sm"
                    style={{ color: timetableColors.tariff_text }}
                  >
                    Tarifa: R$ {tariff}
                  </AutoFitText>
                </div>

                {/* 4.5 SEÇÕES: Origem, Destino e Tarifa por Seção na ordem cadastrada */}
                {validSections.length > 0 && (
                  <div
                    data-a4-block="sections"
                    className="bg-[#fff7ed] border-t-2 border-orange-300 px-6"
                    style={{
                      paddingTop: `${posterMetrics.sectionPadY}px`,
                      paddingBottom: `${posterMetrics.sectionPadY}px`,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5 pb-1 border-b border-orange-200">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-2 py-0.5 bg-[#08456c] text-yellow-300 font-black text-[10px] uppercase rounded font-mono shadow-xs shrink-0">
                          SEÇÕES
                        </span>
                        <h4
                          className="font-black uppercase tracking-wider text-orange-950 truncate"
                          style={{ fontSize: `${posterMetrics.sectionTitlePx}px` }}
                        >
                          Tarifas por Seção
                        </h4>
                      </div>
                    </div>
                    <div
                      className={`grid gap-x-3 gap-y-1.5 ${
                        validSections.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
                      }`}
                    >
                      {validSections.map((sec, idx) => {
                        const secOrigin = (sec.origin || route.origin || '').trim();
                        const secDest = (sec.destination || route.destination || '').trim();
                        const secPrice = formatFixed(toNum(sec.price)).replace('.', ',');
                        return (
                          <div
                            key={`${sec.name || 'sec'}-${idx}`}
                            className="flex items-center justify-between gap-2 bg-white border border-orange-200 rounded-lg px-2.5 py-1.5 shadow-xs min-w-0"
                            style={{ fontSize: `${posterMetrics.sectionTextPx}px` }}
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
                )}

                {/* 5. RODAPÉ DE ATENDIMENTO */}
                <div
                  data-a4-block="footer"
                  className="text-white px-6 border-t-4 border-slate-900"
                  style={{
                    backgroundColor: timetableColors.footer_bg,
                    paddingTop: `${posterMetrics.sacPadY}px`,
                    paddingBottom: `${posterMetrics.sacPadY}px`,
                  }}
                >
                  <div className="flex flex-col items-center justify-center text-center space-y-1.5 min-w-0">
                    <h4
                      className="font-black uppercase tracking-[0.25em]"
                      style={{ fontSize: `${posterMetrics.sacTitlePx}px`, color: timetableColors.footer_title_text }}
                    >
                      SERVIÇO DE ATENDIMENTO AO CLIENTE
                    </h4>
                    <AutoFitText
                      as="div"
                      minFontSize={posterMetrics.sacContactMinPx}
                      maxFontSize={posterMetrics.sacContactMaxPx}
                      maxLines={2}
                      lineHeight={1.25}
                      fitKey={`sac-${contactPhone}-${contactEmail}-${posterMetrics.sacContactMaxPx}`}
                      className="w-full font-bold text-slate-100 flex flex-wrap items-center justify-center gap-x-8 gap-y-1"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <Phone size={13} className="text-yellow-400 shrink-0" />
                        <span className="tracking-wide break-all">
                          {contactPhone || company?.contact_phone || (company as any)?.phone || systemSettings?.support_phone || 'Telefone não informado'}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <Mail size={13} className="text-yellow-400 shrink-0" />
                        <span className="tracking-wide break-all">
                          {contactEmail || company?.contact_email || (company as any)?.email || systemSettings?.support_email || 'E-mail não informado'}
                        </span>
                      </span>
                    </AutoFitText>
                  </div>
                </div>

              </div>

              {/* DATA DE ATUALIZAÇÃO: Tarja Vertical Rotacionada na Lateral Direita */}
              <div 
                className="w-14 text-white border-l-4 border-slate-900 flex flex-col items-center justify-center py-6 px-1 select-none shrink-0 overflow-hidden"
                style={{ backgroundColor: timetableColors.date_strip_bg }}
              >
                <AutoFitText
                  as="div"
                  axis="vertical"
                  minFontSize={posterMetrics.dateStripMinPx}
                  maxFontSize={posterMetrics.dateStripMaxPx}
                  maxLines={0}
                  lineHeight={1.1}
                  fitKey={`date-${effectiveDate}-${posterMetrics.dateStripMaxPx}`}
                  className="font-black uppercase whitespace-nowrap max-h-full"
                  style={{
                    color: timetableColors.date_strip_text,
                    writingMode: 'vertical-rl',
                    transform: 'rotate(180deg)',
                    letterSpacing: posterMetrics.dateStripLetterSpacing,
                  }}
                >
                  ATUALIZADO EM {effectiveDate}
                </AutoFitText>
              </div>

            </div>
            {/* Fim do Cartaz */}
            </div>
          </div>
        </div>

        {/* Modal Bottom Footer Actions */}
        <div className="p-3 sm:p-4 sm:px-6 bg-white dark:bg-zinc-900 border-t border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row justify-between items-center gap-3 shrink-0 max-w-full">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs text-slate-500 dark:text-zinc-400 font-medium">
            <span className="px-2 py-0.5 bg-blue-100 dark:bg-blue-900/60 text-[#08456c] dark:text-blue-200 font-black rounded text-[10px] uppercase font-mono">
              Folha A4 • 210x297mm
            </span>
            <span className="hidden md:inline">
              Ajustado perfeitamente para impressão e exportação em folha A4 (proporção 1:√2 em 300 DPI).
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-stretch sm:justify-end">
            <button
              onClick={handleRequestClose}
              className="flex-1 sm:flex-none justify-center px-3.5 sm:px-4 py-2.5 rounded-xl text-xs font-black uppercase border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors flex items-center"
            >
              Fechar
            </button>
            <button
              onClick={handleDownloadPDF}
              disabled={isExporting}
              className="flex-1 sm:flex-none justify-center px-3.5 sm:px-5 py-2.5 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-black uppercase flex items-center gap-2 shadow-md active:scale-95 transition-all border border-slate-700 disabled:opacity-50 whitespace-nowrap"
              title="Salvar grade em arquivo PDF de página única formato A4"
            >
              <FileText size={16} className="text-rose-400 shrink-0" />
              <span>Baixar PDF (A4)</span>
            </button>
            <button
              onClick={handleDownloadPNG}
              disabled={isExporting}
              className="flex-1 sm:flex-none justify-center px-4 sm:px-6 py-2.5 bg-[#ff6a00] hover:bg-[#e65f00] text-white rounded-xl text-xs font-black uppercase flex items-center gap-2 shadow-xl active:scale-95 transition-all border border-orange-400 disabled:opacity-50 whitespace-nowrap"
              title="Baixar imagem PNG de alta resolução ajustada para folha A4"
            >
              {isExporting ? (
                <>
                  <Loader2 size={16} className="animate-spin shrink-0" />
                  <span>Gerando...</span>
                </>
              ) : (
                <>
                  <Download size={16} className="shrink-0" />
                  <span>Baixar PNG (A4)</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* MODAL / DIALOG: ADICIONAR / EDITAR LEGENDA DE HORÁRIO ESPECÍFICO           */}
        {/* ========================================================================= */}
        <AnimatePresence>
          {isLegendModalOpen && (
            <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/60 backdrop-blur-sm p-2 sm:p-4 lg:p-6">
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 10 }}
                className="bg-white dark:bg-zinc-900 border-2 border-amber-400 dark:border-amber-500/80 rounded-2xl sm:rounded-3xl shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[94dvh]"
              >
                {/* Cabeçalho do Modal de Legenda */}
                <div className="p-3.5 sm:p-5 bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 flex items-start sm:items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="p-2 bg-slate-950 text-amber-400 rounded-xl shadow-md shrink-0">
                      <Tag size={18} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-black text-sm sm:text-base uppercase tracking-tight text-slate-950 leading-tight">
                          {editingLegendId ? 'Editar Legenda de Horário' : 'Nova Legenda de Horário'}
                        </h3>
                        {editingLegendId && (
                          <span className="px-2 py-0.5 bg-slate-950 text-amber-300 text-[10px] font-black uppercase rounded-md tracking-wider">
                            Modo Edição
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-bold text-slate-900/80 uppercase tracking-wide break-words">
                        Variações de itinerário com múltiplos horários e escolha de símbolo
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsLegendModalOpen(false)}
                    className="p-1.5 text-slate-900 hover:bg-black/10 rounded-xl transition-colors shrink-0"
                  >
                    <X size={20} />
                  </button>
                </div>

                {/* Corpo do Formulário de Legenda */}
                <div className="p-5 space-y-5 overflow-y-auto max-h-[75vh] custom-scrollbar">
                  {/* 1. Dias da Operação (Origem e Destino livres por horário) */}
                  <div className="bg-slate-50 dark:bg-zinc-800/50 p-4 rounded-2xl border border-slate-200 dark:border-zinc-700 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-zinc-700 pb-2">
                      <div className="flex items-center gap-2">
                        <Calendar size={16} className="text-amber-500 shrink-0" />
                        <div>
                          <label className="text-xs font-black uppercase text-slate-800 dark:text-zinc-200">
                            1. Dias e Horários (Origem e Destino)
                          </label>
                          <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                            Associe esta legenda a horários da Origem, do Destino ou de ambos os sentidos ao mesmo tempo.
                          </p>
                        </div>
                      </div>

                      <div className="px-3 py-1.5 bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 rounded-xl text-[11px] font-bold text-slate-900 dark:text-amber-200 shrink-0">
                        {simultaneousDepartures
                          ? 'Partidas Simultâneas (Ida e Volta)'
                          : 'Origem & Destino livres por horário'}
                      </div>
                    </div>

                    {/* Checkboxes de Dias */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {[
                        { id: 'weekdays', label: 'Segunda a Sexta (Úteis)', short: 'Dias Úteis' },
                        { id: 'saturday', label: 'Sábados', short: 'Sábado' },
                        { id: 'sunday', label: 'Domingos e Feriados', short: 'Domingo' }
                      ].map(d => {
                        const dayId = d.id as LegendDayKey;
                        const isDayActive = legendFormDays.includes(dayId);
                        const count = getDaySelectedCount(dayId);
                        return (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => {
                              setLegendFormDays(prev => {
                                if (prev.includes(dayId)) {
                                  if (prev.length === 1) return prev;
                                  return prev.filter(x => x !== dayId);
                                } else {
                                  return [...prev, dayId];
                                }
                              });
                              setLegendFormActiveDay(dayId);
                            }}
                            className={`p-2.5 rounded-xl border text-left flex items-center justify-between transition-all ${
                              isDayActive
                                ? 'bg-amber-400 border-amber-500 text-slate-950 font-black shadow-xs'
                                : 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:border-amber-300'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {isDayActive ? <CheckSquare size={15} className="text-slate-950 shrink-0" /> : <Square size={15} className="text-slate-400 shrink-0" />}
                              <span className="text-xs truncate">{d.label}</span>
                            </div>
                            {count > 0 && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-black bg-slate-950 text-amber-300 shrink-0">
                                {count}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Seleção de Múltiplos Horários por Dia e Sentido */}
                  <div className="bg-slate-50 dark:bg-zinc-800/40 p-4 rounded-2xl border border-slate-200 dark:border-zinc-700 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-zinc-700 pb-2">
                      {/* Abas dos dias selecionados */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {legendFormDays.map(dayKey => (
                          <button
                            key={dayKey}
                            type="button"
                            onClick={() => setLegendFormActiveDay(dayKey)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase transition-all ${
                              legendFormActiveDay === dayKey
                                ? 'bg-slate-950 text-amber-400 shadow-xs'
                                : 'bg-slate-200 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 hover:bg-slate-300'
                            }`}
                          >
                            {dayKey === 'weekdays' ? 'Dias Úteis' : dayKey === 'saturday' ? 'Sábado' : 'Domingo'} ({getDaySelectedCount(dayKey)})
                          </button>
                        ))}
                      </div>

                      {/* Ações rápidas */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!simultaneousDepartures && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSelectAllLegendTimesForDay(legendFormActiveDay, 'ida')}
                              className="px-2 py-1 bg-white dark:bg-zinc-800 hover:bg-amber-50 dark:hover:bg-zinc-700 border border-slate-300 dark:border-zinc-600 rounded-lg text-[10px] font-bold text-slate-700 dark:text-zinc-300 transition-colors"
                            >
                              Todos Origem
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectAllLegendTimesForDay(legendFormActiveDay, 'volta')}
                              className="px-2 py-1 bg-white dark:bg-zinc-800 hover:bg-amber-50 dark:hover:bg-zinc-700 border border-slate-300 dark:border-zinc-600 rounded-lg text-[10px] font-bold text-slate-700 dark:text-zinc-300 transition-colors"
                            >
                              Todos Destino
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleSelectAllLegendTimesForDay(legendFormActiveDay, 'both')}
                          className="px-2.5 py-1 bg-white dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 border border-slate-300 dark:border-zinc-600 rounded-lg text-[10px] font-bold text-slate-700 dark:text-zinc-300 transition-colors"
                        >
                          Todos ({legendFormActiveDay === 'weekdays' ? 'Úteis' : legendFormActiveDay === 'saturday' ? 'Sáb' : 'Dom'})
                        </button>
                        <button
                          type="button"
                          onClick={() => handleClearAllLegendTimesForDay(legendFormActiveDay)}
                          className="px-2.5 py-1 bg-white dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 border border-slate-300 dark:border-zinc-600 rounded-lg text-[10px] font-bold text-slate-700 dark:text-zinc-300 transition-colors"
                        >
                          Limpar
                        </button>
                      </div>
                    </div>

                    {/* Grade de chips clicáveis para Origem (IDA) e Destino (VOLTA) */}
                    {simultaneousDepartures ? (
                      (() => {
                        const avUnified = Array.from(
                          new Set([...(times[legendFormActiveDay].ida || []), ...(times[legendFormActiveDay].volta || [])])
                        ).sort();
                        const selectedSet = new Set([
                          ...(legendFormTimesByDayDir[legendFormActiveDay]?.ida || []),
                          ...(legendFormTimesByDayDir[legendFormActiveDay]?.volta || []),
                        ]);
                        const allDisplayTimes = Array.from(new Set([...avUnified, ...Array.from(selectedSet)])).sort();

                        if (allDisplayTimes.length === 0) {
                          return (
                            <div className="p-3 bg-amber-50/60 dark:bg-amber-950/30 rounded-xl border border-dashed border-amber-300 dark:border-amber-800 text-center">
                              <p className="text-xs text-amber-800 dark:text-amber-300">
                                Não há horários cadastrados em {legendFormActiveDay === 'weekdays' ? 'Dias Úteis' : legendFormActiveDay === 'saturday' ? 'Sábados' : 'Domingos'}. Digite horários avulsos abaixo.
                              </p>
                            </div>
                          );
                        }

                        return (
                          <div className="flex flex-wrap gap-2 p-2.5 bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-700 max-h-40 overflow-y-auto custom-scrollbar">
                            {allDisplayTimes.map(t => {
                              const isSelected = selectedSet.has(t);
                              const existingLeg = !isSelected
                                ? findConflictingLegendForTime(legendFormActiveDay, 'ida', t)
                                : null;
                              return (
                                <button
                                  type="button"
                                  key={`sim-${t}`}
                                  onClick={() => toggleLegendTimeForDayDir(legendFormActiveDay, 'ida', t)}
                                  title={
                                    existingLeg
                                      ? `Já possui legenda cadastrada: [${existingLeg.existingSymbol}] ${existingLeg.existingText || 'Sem descrição'}`
                                      : undefined
                                  }
                                  className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold flex items-center gap-1.5 transition-all active:scale-95 ${
                                    isSelected
                                      ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-500 shadow-sm font-black'
                                      : existingLeg
                                        ? 'bg-amber-50 dark:bg-amber-950/30 text-slate-800 dark:text-amber-100 hover:bg-amber-100 dark:hover:bg-amber-950/60 border border-amber-300 dark:border-amber-700'
                                        : 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700 border border-slate-200 dark:border-zinc-700'
                                  }`}
                                >
                                  {isSelected ? (
                                    <Check size={13} className="stroke-[3] text-slate-950" />
                                  ) : (
                                    <Square size={13} className="text-slate-400 dark:text-zinc-500" />
                                  )}
                                  <span>{t}</span>
                                  {existingLeg && (
                                    <span className="px-1 py-0.2 bg-slate-900 text-amber-300 rounded text-[9px] font-black leading-tight">
                                      {existingLeg.existingSymbol}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        );
                      })()
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {([
                          { dir: 'ida' as const, badge: 'ORIGEM (IDA)', pointLabel: route.origin || 'Origem', badgeCls: 'bg-yellow-400 text-slate-950' },
                          { dir: 'volta' as const, badge: 'DESTINO (VOLTA)', pointLabel: route.destination || 'Destino', badgeCls: 'bg-amber-400 text-slate-950' },
                        ]).map(({ dir, badge, pointLabel, badgeCls }) => {
                          const selectedForDir = legendFormTimesByDayDir[legendFormActiveDay]?.[dir] || [];
                          const availableForDir = Array.from(
                            new Set([...(times[legendFormActiveDay]?.[dir] || []), ...selectedForDir])
                          ).sort();

                          return (
                            <div
                              key={dir}
                              className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-700 p-2.5 flex flex-col gap-2"
                            >
                              <div className="flex items-center justify-between gap-1.5 border-b border-slate-100 dark:border-zinc-800 pb-1.5">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase shrink-0 ${badgeCls}`}>
                                    {badge}
                                  </span>
                                  <span className="text-[11px] font-bold text-slate-700 dark:text-zinc-200 truncate" title={pointLabel}>
                                    {pointLabel}
                                  </span>
                                </div>
                                <span className="text-[10px] font-mono font-black text-amber-600 dark:text-amber-400 shrink-0">
                                  {selectedForDir.length}/{availableForDir.length}
                                </span>
                              </div>

                              {availableForDir.length === 0 ? (
                                <p className="text-[11px] text-slate-400 dark:text-zinc-500 italic py-2 text-center">
                                  Sem horários neste sentido.
                                </p>
                              ) : (
                                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto custom-scrollbar">
                                  {availableForDir.map(t => {
                                    const isSelected = selectedForDir.includes(t);
                                    const existingLeg = !isSelected
                                      ? findConflictingLegendForTime(legendFormActiveDay, dir, t)
                                      : null;
                                    return (
                                      <button
                                        type="button"
                                        key={`${dir}-${t}`}
                                        onClick={() => toggleLegendTimeForDayDir(legendFormActiveDay, dir, t)}
                                        title={
                                          existingLeg
                                            ? `Já possui legenda cadastrada: [${existingLeg.existingSymbol}] ${existingLeg.existingText || 'Sem descrição'}`
                                            : undefined
                                        }
                                        className={`px-2.5 py-1 rounded-xl text-xs font-mono font-bold flex items-center gap-1 transition-all active:scale-95 ${
                                          isSelected
                                            ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-500 shadow-sm font-black'
                                            : existingLeg
                                              ? 'bg-amber-50 dark:bg-amber-950/30 text-slate-800 dark:text-amber-100 hover:bg-amber-100 dark:hover:bg-amber-950/60 border border-amber-300 dark:border-amber-700'
                                              : 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700 border border-slate-200 dark:border-zinc-700'
                                        }`}
                                      >
                                        {isSelected ? (
                                          <Check size={12} className="stroke-[3] text-slate-950" />
                                        ) : (
                                          <Square size={12} className="text-slate-400 dark:text-zinc-500" />
                                        )}
                                        <span>{t}</span>
                                        {existingLeg && (
                                          <span className="px-1 py-0.2 bg-slate-900 text-amber-300 rounded text-[9px] font-black leading-tight">
                                            {existingLeg.existingSymbol}
                                          </span>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Adicionar horário avulso para o dia ativo */}
                    <div className="flex flex-wrap sm:flex-nowrap gap-2 items-center pt-1">
                      {!simultaneousDepartures && (
                        <SearchableSelect
                          value={legendFormCustomDir}
                          onChange={(val) => setLegendFormCustomDir(val as 'ida' | 'volta' | 'both')}
                          searchPlaceholder="Pesquisar sentido..."
                          className="w-48 shrink-0"
                          buttonClassName="w-full px-3 py-2 bg-white dark:bg-zinc-900 border-2 border-yellow-400/70 dark:border-zinc-700 rounded-xl text-xs font-bold text-slate-800 dark:text-zinc-200 outline-none focus:border-amber-400 transition-all"
                          options={[
                            { value: 'ida', label: `Origem (${route.origin})` },
                            { value: 'volta', label: `Destino (${route.destination})` },
                            { value: 'both', label: 'Origem e Destino' }
                          ]}
                        />
                      )}
                      <input
                        type="text"
                        value={legendFormCustomInput}
                        onChange={(e) => setLegendFormCustomInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleAddCustomLegendTime()}
                        placeholder={`Outro horário para ${legendFormActiveDay === 'weekdays' ? 'Dias Úteis' : legendFormActiveDay === 'saturday' ? 'Sábado' : 'Domingo'} (ex: 06:30, 08:00)`}
                        className="flex-1 min-w-0 px-3 py-2 bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-zinc-100 outline-none focus:border-amber-500"
                      />
                      <button
                        type="button"
                        onClick={handleAddCustomLegendTime}
                        className="px-3 py-2 bg-slate-200 dark:bg-zinc-700 hover:bg-amber-400 hover:text-slate-950 text-slate-800 dark:text-zinc-200 rounded-xl text-xs font-bold flex items-center gap-1 transition-all shrink-0"
                      >
                        <Plus size={14} />
                        <span>Adicionar</span>
                      </button>
                    </div>

                    {/* Resumo de todos os horários marcados em todos os dias e sentidos */}
                    {totalSelectedLegendTimesCount > 0 && (
                      <div className="pt-2 border-t border-slate-200 dark:border-zinc-700 space-y-1.5">
                        <div className="text-[10px] font-black uppercase text-slate-500 flex items-center justify-between">
                          <span>Horários Selecionados para Sincronização ({totalSelectedLegendTimesCount}):</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {(['weekdays', 'saturday', 'sunday'] as const).map(d => {
                            const idaList = legendFormTimesByDayDir[d]?.ida || [];
                            const voltaList = legendFormTimesByDayDir[d]?.volta || [];
                            if (idaList.length === 0 && voltaList.length === 0) return null;
                            const dLabel = d === 'weekdays' ? 'Úteis' : d === 'saturday' ? 'Sáb' : 'Dom';
                            return (
                              <div key={d} className="flex flex-wrap items-center gap-1.5 bg-amber-100/70 dark:bg-amber-950/60 p-1.5 rounded-lg border border-amber-300 dark:border-amber-800">
                                <span className="text-[9px] font-black uppercase px-1.5 py-0.5 bg-amber-400 text-slate-950 rounded">
                                  {dLabel}
                                </span>
                                {simultaneousDepartures ? (
                                  <div className="flex flex-wrap gap-1">
                                    {Array.from(new Set([...idaList, ...voltaList])).sort().map(t => (
                                      <span key={`${d}-sim-${t}`} className="px-1.5 py-0.5 bg-white dark:bg-zinc-800 rounded font-mono text-[10px] font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1">
                                        <span>{t}</span>
                                        <button type="button" onClick={() => toggleLegendTimeForDayDir(d, 'ida', t)} className="text-red-500 hover:text-red-700">
                                          <X size={10} />
                                        </button>
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <>
                                    {idaList.map(t => (
                                      <span key={`${d}-ida-${t}`} className="px-1.5 py-0.5 bg-white dark:bg-zinc-800 rounded font-mono text-[10px] font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1">
                                        <span className="text-[8px] font-sans font-black text-amber-600 uppercase">Ori</span>
                                        <span>{t}</span>
                                        <button type="button" onClick={() => toggleLegendTimeForDayDir(d, 'ida', t)} className="text-red-500 hover:text-red-700">
                                          <X size={10} />
                                        </button>
                                      </span>
                                    ))}
                                    {voltaList.map(t => (
                                      <span key={`${d}-volta-${t}`} className="px-1.5 py-0.5 bg-white dark:bg-zinc-800 rounded font-mono text-[10px] font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1">
                                        <span className="text-[8px] font-sans font-black text-orange-600 uppercase">Des</span>
                                        <span>{t}</span>
                                        <button type="button" onClick={() => toggleLegendTimeForDayDir(d, 'volta', t)} className="text-red-500 hover:text-red-700">
                                          <X size={10} />
                                        </button>
                                      </span>
                                    ))}
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 3. Identificação e Escolha do Símbolo */}
                  <div className="bg-slate-50 dark:bg-zinc-800/40 p-4 rounded-2xl border border-slate-200 dark:border-zinc-700 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-zinc-700 pb-2">
                      <div>
                        <label className="text-xs font-black uppercase text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                          <Tag size={15} className="text-amber-500" />
                          <span>Identificação do Símbolo da Legenda</span>
                        </label>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                          Identifique e selecione qual símbolo deseja utilizar nos horários.
                        </p>
                      </div>

                      {/* Caixa de exibição do símbolo atualmente ativo */}
                      <div className="flex items-center gap-2 bg-amber-400 px-3 py-1.5 rounded-xl border border-amber-500 shadow-sm">
                        <span className="text-[10px] font-black uppercase text-slate-900 tracking-wider">
                          Símbolo Atual:
                        </span>
                        <span className="font-mono font-black text-sm text-slate-950 bg-white/90 px-2 py-0.5 rounded shadow-xs">
                          {legendFormSymbol || '*'}
                        </span>
                      </div>
                    </div>

                    {/* Campo de digitação personalizada */}
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 dark:text-zinc-400 mb-1">
                        Digitar Símbolo ou Sigla Personalizada (até 6 caracteres):
                      </label>
                      <input
                        type="text"
                        maxLength={6}
                        value={legendFormSymbol}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLegendFormSymbol(val);
                          const cleanSym = val.trim().toLowerCase();
                          if (cleanSym) {
                            const match = timeLegends.find(l => 
                              l.symbol.trim().toLowerCase() === cleanSym && 
                              l.text && l.text.trim()
                            );
                            if (match) {
                              setLegendFormText(match.text.trim());
                            }
                          }
                        }}
                        placeholder="Ex: *, **, (1), (A), CTR, EXP, 1, A"
                        className="w-full px-3 py-2 bg-white dark:bg-zinc-900 border-2 border-slate-300 dark:border-zinc-700 rounded-xl text-xs font-mono font-black text-slate-900 dark:text-zinc-100 outline-none focus:border-amber-500"
                      />
                      {(() => {
                        const cleanSym = legendFormSymbol.trim().toLowerCase();
                        const matched = cleanSym ? timeLegends.find(l => l.symbol.trim().toLowerCase() === cleanSym && l.text && l.text.trim()) : null;
                        if (!matched) return null;
                        return (
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-950/60 px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-800/80 mt-1.5">
                            <Check size={13} className="text-amber-600 shrink-0" />
                            <span className="truncate">Símbolo já cadastrado: descrição sincronizada automaticamente ("{matched.text}")</span>
                          </div>
                        );
                      })()}
                    </div>

                    {/* Paleta de Símbolos por Categorias */}
                    <div className="space-y-2 pt-1">
                      <span className="text-[10px] font-black uppercase text-slate-400 block tracking-wider">
                        Símbolos e Ícones para Identificação Rápida:
                      </span>

                      {/* Ícones & Emojis Visuais */}
                      <div>
                        <span className="text-[9px] font-bold text-slate-500 dark:text-zinc-400 block mb-1">
                          Ícones Operacionais & Visuais:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { label: 'Ônibus', sym: '🚌', text: 'Atendimento com Ônibus Convencional' },
                            { label: 'Expresso', sym: '⚡', text: 'Linha Expressa sem paradas intermediárias' },
                            { label: 'Via Centro', sym: '📍', text: 'Passa pelo Centro Comercial' },
                            { label: 'Especial', sym: '⭐', text: 'Horário com Atendimento Especial' },
                            { label: 'Noturno', sym: '🌙', text: 'Horário Noturno / Corujão' },
                            { label: 'Centro', sym: '🏢', text: 'Atendimento aos Centros Empresariais' },
                            { label: 'Escolar', sym: '🏫', text: 'Atendimento aos Estudantes e Escolas' },
                            { label: 'Hospital', sym: '🏥', text: 'Atendimento à Região Hospitalar' },
                            { label: 'Aeroporto', sym: '✈️', text: 'Atendimento direto ao Terminal Aeroportuário' },
                            { label: 'Circular', sym: '🔄', text: 'Linha Circular / Retorno Contínuo' },
                            { label: 'Semidireto', sym: '⏱️', text: 'Viagem Semidireta / Poucas Paradas' }
                          ].map(item => (
                            <button
                              type="button"
                              key={item.sym}
                              onClick={() => {
                                handleSelectSymbol(item.sym);
                                if (!legendFormText) setLegendFormText(item.text);
                              }}
                              className={`px-2.5 py-1 rounded-lg text-xs font-mono font-black transition-all flex items-center gap-1 ${
                                legendFormSymbol === item.sym
                                  ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-500 shadow-xs scale-105'
                                  : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 border border-slate-200 dark:border-zinc-700'
                              }`}
                            >
                              <span>{item.sym}</span>
                              <span className="text-[9px] opacity-70 font-sans font-normal">({item.label})</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Marcadores e Asteriscos */}
                      <div>
                        <span className="text-[9px] font-bold text-slate-500 dark:text-zinc-400 block mb-1">
                          Asteriscos & Marcadores:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {['*', '**', '***', '****', '†', '‡', '§'].map(sym => (
                            <button
                              type="button"
                              key={sym}
                              onClick={() => handleSelectSymbol(sym)}
                              className={`px-2.5 py-1 rounded-lg text-xs font-mono font-black transition-all ${
                                legendFormSymbol === sym
                                  ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-500 shadow-xs scale-105'
                                  : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 border border-slate-200 dark:border-zinc-700'
                              }`}
                            >
                              {sym}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Números */}
                      <div>
                        <span className="text-[9px] font-bold text-slate-500 dark:text-zinc-400 block mb-1">
                          Numéricos:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {['(1)', '(2)', '(3)', '(4)', '[1]', '[2]', '¹', '²'].map(sym => (
                            <button
                              type="button"
                              key={sym}
                              onClick={() => handleSelectSymbol(sym)}
                              className={`px-2.5 py-1 rounded-lg text-xs font-mono font-black transition-all ${
                                legendFormSymbol === sym
                                  ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-500 shadow-xs scale-105'
                                  : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 border border-slate-200 dark:border-zinc-700'
                              }`}
                            >
                              {sym}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Letras */}
                      <div>
                        <span className="text-[9px] font-bold text-slate-500 dark:text-zinc-400 block mb-1">
                          Alfabéticos:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {['(A)', '(B)', '(C)', '(D)', '[A]', '[B]', 'A', 'B'].map(sym => (
                            <button
                              type="button"
                              key={sym}
                              onClick={() => handleSelectSymbol(sym)}
                              className={`px-2.5 py-1 rounded-lg text-xs font-mono font-black transition-all ${
                                legendFormSymbol === sym
                                  ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-500 shadow-xs scale-105'
                                  : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 border border-slate-200 dark:border-zinc-700'
                              }`}
                            >
                              {sym}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Formas Geométricas */}
                      <div>
                        <span className="text-[9px] font-bold text-slate-500 dark:text-zinc-400 block mb-1">
                          Formas Geométricas:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {['▲', '●', '◆', '■', '★'].map(sym => (
                            <button
                              type="button"
                              key={sym}
                              onClick={() => handleSelectSymbol(sym)}
                              className={`px-2.5 py-1 rounded-lg text-xs font-mono font-black transition-all ${
                                legendFormSymbol === sym
                                  ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-500 shadow-xs scale-105'
                                  : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 border border-slate-200 dark:border-zinc-700'
                              }`}
                            >
                              {sym}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Siglas e Abreviaturas */}
                      <div>
                        <span className="text-[9px] font-bold text-slate-500 dark:text-zinc-400 block mb-1">
                          Abreviaturas de Itinerário:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { label: 'Centro', sym: 'CTR' },
                            { label: 'Expresso', sym: 'EXP' },
                            { label: 'Direto', sym: 'DIR' },
                            { label: 'Rodoviária', sym: 'ROD' },
                            { label: 'Escolar', sym: 'ESC' },
                            { label: 'Variante', sym: 'VAR' }
                          ].map(item => (
                            <button
                              type="button"
                              key={item.sym}
                              onClick={() => handleSelectSymbol(item.sym)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-black transition-all flex items-center gap-1 ${
                                legendFormSymbol === item.sym
                                  ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-500 shadow-xs scale-105'
                                  : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 border border-slate-200 dark:border-zinc-700'
                              }`}
                            >
                              <span>{item.sym}</span>
                              <span className="text-[9px] opacity-60 font-sans font-normal">({item.label})</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* PRÉVIA VISUAL EM TEMPO REAL NO CARTAZ */}
                    <div className="mt-3 p-3.5 bg-[#08456c] rounded-2xl border-2 border-yellow-400 text-white space-y-2 shadow-inner">
                      <div className="flex items-center justify-between border-b border-blue-400/30 pb-1.5">
                        <span className="text-[10px] font-black uppercase tracking-wider text-yellow-300 flex items-center gap-1.5">
                          <Eye size={13} className="text-yellow-400" />
                          <span>Prévia de Como Aparecerá no Cartaz</span>
                        </span>
                        <span className="text-[9px] font-bold text-blue-200/80 uppercase">
                          Simulação em Tempo Real
                        </span>
                      </div>

                      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                        {/* Prévia Instantânea (Mini-Card) */}
                        <div className="bg-slate-900/60 p-2.5 rounded-xl border border-blue-400/20 text-center w-full sm:w-auto">
                          <span className="text-[9px] text-blue-300 block uppercase font-bold mb-1">
                            Prévia Visual Instantânea (Mini-Card):
                          </span>
                          <div className="inline-flex items-center gap-2 bg-white/10 px-3 py-1.5 rounded-xl border border-yellow-400/60 shadow-xs">
                            <span className="font-mono text-sm font-black text-white">
                              {legendFormTimesByDayDir[legendFormActiveDay]?.ida?.[0] ||
                                legendFormTimesByDayDir[legendFormActiveDay]?.volta?.[0] ||
                                '06:30'}
                            </span>
                            <span className="px-2 py-0.5 bg-yellow-400 text-slate-950 font-black text-xs font-mono rounded-md shadow-xs">
                              {legendFormSymbol || '*'}
                            </span>
                          </div>
                        </div>

                        {/* No Rodapé de Legendas */}
                        <div className="bg-slate-900/60 p-2.5 rounded-xl border border-blue-400/20 flex-1 w-full text-left">
                          <span className="text-[9px] text-blue-300 block uppercase font-bold">
                            No Rodapé da Grade (acima da Tarifa):
                          </span>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="px-2 py-0.5 bg-yellow-400 text-slate-950 font-black text-xs font-mono rounded shrink-0 shadow-xs">
                              {legendFormSymbol || '*'}
                            </span>
                            <div className="min-w-0">
                              <span className="text-xs font-black text-white uppercase block truncate">
                                {legendFormText || 'Ex: Passa pelo Centro da Cidade'}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 4. Descrição da Legenda / Outra Direção */}
                  <div className="bg-slate-50 dark:bg-zinc-800/40 p-4 rounded-2xl border border-slate-200 dark:border-zinc-700 space-y-2">
                    <label className="block text-xs font-black uppercase text-slate-800 dark:text-zinc-200">
                      Texto da Legenda / Variação de Itinerário
                    </label>
                    <input
                      type="text"
                      value={legendFormText}
                      onChange={(e) => setLegendFormText(e.target.value)}
                      placeholder="Ex: Passa pelo Centro da Cidade"
                      className="w-full px-3.5 py-2.5 bg-white dark:bg-zinc-900 border-2 border-amber-400 dark:border-zinc-700 rounded-xl text-xs font-bold text-slate-900 dark:text-zinc-100 outline-none focus:border-amber-500 shadow-sm"
                    />

                    {/* Sugestões Rápidas */}
                    <div className="space-y-1 pt-1">
                      <span className="text-[10px] font-bold text-slate-400 block uppercase">
                        Sugestões Rápidas de Itinerário:
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          'Passa pelo Centro da Cidade',
                          'Não passa pelo Centro (Via Expressa)',
                          'Via Bairro / Periférico',
                          'Atendimento Escolar',
                          'Direto / Sem Paradas Intermediárias',
                          'Via Rodovia / Variante'
                        ].map(preset => (
                          <button
                            type="button"
                            key={preset}
                            onClick={() => setLegendFormText(preset)}
                            className="px-2.5 py-1 bg-white dark:bg-zinc-800 hover:bg-amber-100 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 rounded-lg text-[10px] font-semibold transition-colors border border-slate-200 dark:border-zinc-700"
                          >
                            + {preset}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Rodapé de Ações do Modal de Legenda */}
                <div className="p-3.5 sm:p-4 bg-slate-50 dark:bg-zinc-950 border-t border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div>
                    {editingLegendId && (
                      <button
                        type="button"
                        onClick={() => handleRemoveLegend(editingLegendId)}
                        className="px-3 py-2 bg-red-100 dark:bg-red-950/60 hover:bg-red-200 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors"
                      >
                        <Trash2 size={13} />
                        <span>Excluir Legenda</span>
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => {
                        setPendingLegendConflict(null);
                        setIsLegendModalOpen(false);
                      }}
                      className="px-4 py-2 bg-slate-200 dark:bg-zinc-800 hover:bg-slate-300 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 rounded-xl text-xs font-bold transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveLegend}
                      className="px-4 sm:px-5 py-2 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow-md transition-all active:scale-95"
                    >
                      <CheckCircle2 size={15} />
                      <span>Salvar Legenda ({totalSelectedLegendTimesCount} horários)</span>
                    </button>
                  </div>
                </div>

                {/* Diálogo de Confirmação ao Selecionar Horário com Legenda já Cadastrada */}
                <AnimatePresence>
                  {pendingLegendConflict && (
                    <div className="fixed inset-0 z-[340] flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-3 sm:p-4">
                      <motion.div
                        initial={{ opacity: 0, scale: 0.95, y: 10 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: 10 }}
                        className="bg-white dark:bg-zinc-900 w-full max-w-lg rounded-2xl shadow-2xl border-2 border-amber-400 overflow-hidden"
                      >
                        <div className="p-4 sm:px-5 bg-slate-900 text-white flex items-center justify-between gap-3 border-b border-slate-800">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="p-2 bg-amber-400 text-slate-950 rounded-xl shrink-0">
                              <AlertTriangle size={18} />
                            </div>
                            <div className="min-w-0">
                              <h4 className="text-sm font-black uppercase tracking-tight truncate">
                                {pendingLegendConflict.conflicts.length === 1
                                  ? 'Horário já Possui Legenda Cadastrada'
                                  : `${pendingLegendConflict.conflicts.length} Horários já Possuem Legenda`}
                              </h4>
                              <p className="text-[11px] text-slate-400 truncate">
                                Deseja substituir a legenda cadastrada ou manter a atual?
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPendingLegendConflict(null)}
                            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
                          >
                            <X size={18} />
                          </button>
                        </div>

                        <div className="p-4 sm:p-5 space-y-3.5 max-h-[60vh] overflow-y-auto custom-scrollbar">
                          <div className="space-y-2">
                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400 block">
                              Legenda cadastrada atualmente:
                            </span>
                            <div className="space-y-2 max-h-48 overflow-y-auto pr-1 custom-scrollbar">
                              {pendingLegendConflict.conflicts.map((item, idx) => {
                                const dayTxt =
                                  item.day === 'weekdays'
                                    ? 'Dias Úteis'
                                    : item.day === 'saturday'
                                      ? 'Sábado'
                                      : 'Domingo';
                                const dirTxt = simultaneousDepartures
                                  ? ''
                                  : item.dir === 'volta'
                                    ? ` • Destino (${route.destination || 'Destino'})`
                                    : ` • Origem (${route.origin || 'Origem'})`;
                                return (
                                  <div
                                    key={`${item.day}-${item.dir}-${item.time}-${idx}`}
                                    className="p-3 bg-amber-50 dark:bg-amber-950/30 rounded-xl border border-amber-300 dark:border-amber-800 space-y-1.5"
                                  >
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-mono font-black text-xs px-2 py-0.5 bg-slate-900 text-amber-300 rounded-md">
                                        {item.time}
                                      </span>
                                      <span className="text-[10px] font-black uppercase text-slate-600 dark:text-zinc-300">
                                        {dayTxt}{dirTxt}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2 bg-white dark:bg-zinc-900 p-2 rounded-lg border border-amber-200 dark:border-zinc-700">
                                      <span className="font-mono font-black text-xs px-2 py-0.5 bg-amber-400 text-slate-950 rounded shadow-2xs shrink-0">
                                        {item.existingSymbol}
                                      </span>
                                      <span className="text-xs font-bold text-slate-800 dark:text-zinc-100 break-words">
                                        {item.existingText || 'Sem descrição cadastrada'}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {(legendFormSymbol.trim() || legendFormText.trim()) && (
                            <div className="p-3 bg-slate-100 dark:bg-zinc-800/70 rounded-xl border border-slate-200 dark:border-zinc-700 space-y-1">
                              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400 block">
                                Se substituir, será aplicada a legenda:
                              </span>
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-black text-xs px-2 py-0.5 bg-[#08456c] text-yellow-300 rounded shrink-0">
                                  {legendFormSymbol.trim() || '*'}
                                </span>
                                <span className="text-xs font-bold text-slate-800 dark:text-zinc-100 break-words">
                                  {legendFormText.trim() || 'Nova legenda em edição'}
                                </span>
                              </div>
                            </div>
                          )}

                          <p className="text-xs text-slate-600 dark:text-zinc-300 font-medium leading-relaxed">
                            {pendingLegendConflict.mode === 'bulk' && pendingLegendConflict.freeTimes.length > 0
                              ? `Você pode manter as legendas existentes (selecionando apenas os ${pendingLegendConflict.freeTimes.length} horário(s) livres) ou substituir todas.`
                              : 'Escolha se deseja manter a legenda cadastrada atualmente ou substituir pela nova legenda.'}
                          </p>
                        </div>

                        <div className="p-3.5 sm:px-5 bg-slate-50 dark:bg-zinc-950 border-t border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-end gap-2">
                          {pendingLegendConflict.mode === 'bulk' && (
                            <button
                              type="button"
                              onClick={() => setPendingLegendConflict(null)}
                              className="px-3.5 py-2 bg-slate-200 dark:bg-zinc-800 hover:bg-slate-300 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 rounded-xl text-xs font-bold transition-colors mr-auto"
                            >
                              Cancelar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (pendingLegendConflict.mode === 'bulk' && pendingLegendConflict.freeTimes.length > 0) {
                                applyLegendTimeSelections(pendingLegendConflict.freeTimes);
                              }
                              setPendingLegendConflict(null);
                            }}
                            className="px-4 py-2 bg-white dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-100 border-2 border-slate-300 dark:border-zinc-600 rounded-xl text-xs font-black uppercase transition-colors"
                          >
                            {pendingLegendConflict.mode === 'bulk' && pendingLegendConflict.freeTimes.length > 0
                              ? `Manter (${pendingLegendConflict.freeTimes.length} livres)`
                              : 'Manter Legenda Atual'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              applyLegendTimeSelections(pendingLegendConflict.allTargetTimes);
                              setPendingLegendConflict(null);
                            }}
                            className="px-4 py-2 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-xl text-xs font-black uppercase flex items-center gap-1.5 shadow-md active:scale-95 transition-all"
                          >
                            <Check size={14} />
                            <span>
                              {pendingLegendConflict.conflicts.length > 1 ? 'Substituir Legendas' : 'Substituir Legenda'}
                            </span>
                          </button>
                        </div>
                      </motion.div>
                    </div>
                  )}
                </AnimatePresence>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* MODAL DE EDIÇÃO DE OBSERVAÇÕES GERAIS DA GRADE */}
        <AnimatePresence>
          {isObservationModalOpen && (
            <div className="fixed inset-0 z-[310] flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-2 sm:p-4">
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 12 }}
                className="bg-white dark:bg-zinc-900 w-full max-w-2xl rounded-2xl shadow-2xl border-2 border-amber-400 flex flex-col overflow-hidden"
              >
                <div className="p-4 sm:px-6 bg-slate-900 text-white flex items-center justify-between gap-3 border-b border-slate-800">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 bg-amber-400 text-slate-950 rounded-xl shrink-0">
                      <FileText size={18} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm sm:text-base font-black uppercase tracking-tight truncate">
                        Observações da Grade Horária
                      </h3>
                      <p className="text-[11px] text-slate-400 truncate">
                        Texto exibido na folha A4 logo acima da Tarifa (PNG, PDF e Lote).
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsObservationModalOpen(false)}
                    className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
                  >
                    <X size={20} />
                  </button>
                </div>

                <div className="p-4 sm:p-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="block text-xs font-black uppercase text-slate-700 dark:text-zinc-200">
                      Texto das Observações
                    </label>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] font-black uppercase text-slate-500 dark:text-zinc-400 shrink-0">
                        Colunas:
                      </span>
                      <SearchableSelect
                        value={showCustomObsDraftCols || !OBS_COL_PRESETS.includes(observationColumnsDraft) ? '__custom__' : String(observationColumnsDraft)}
                        onChange={(val) => {
                          if (val === '__custom__') {
                            setShowCustomObsDraftCols(true);
                            if (observationColumnsDraft === 0) setObservationColumnsDraft(5);
                            return;
                          }
                          setShowCustomObsDraftCols(false);
                          setObservationColumnsDraft(Number(val) || 0);
                        }}
                        searchPlaceholder="Pesquisar colunas..."
                        className="w-36 shrink-0"
                        buttonClassName="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-zinc-950 border-2 border-slate-200 dark:border-zinc-700 rounded-xl text-xs font-bold text-slate-800 dark:text-zinc-200 outline-none focus:border-amber-400 transition-all"
                        options={[
                          { value: '0', label: 'Automático', sublabel: '1 coluna' },
                          { value: '2', label: '2 colunas' },
                          { value: '3', label: '3 colunas' },
                          { value: '4', label: '4 colunas' },
                          { value: '__custom__', label: 'Personalizado', sublabel: 'Definir de 1 a 12 colunas' }
                        ]}
                      />
                      {(showCustomObsDraftCols || !OBS_COL_PRESETS.includes(observationColumnsDraft)) && (
                        <input
                          type="number"
                          min={1}
                          max={12}
                          value={observationColumnsDraft > 0 ? observationColumnsDraft : 1}
                          onChange={(e) => {
                            const parsed = parseInt(e.target.value, 10);
                            if (!Number.isNaN(parsed)) setObservationColumnsDraft(clampCustomCols(parsed, 12));
                          }}
                          title="Quantidade personalizada de colunas (1 a 12)"
                          aria-label="Quantidade personalizada de colunas das observações"
                          className="w-16 px-2 py-1.5 bg-slate-50 dark:bg-zinc-950 border-2 border-amber-400 rounded-xl text-xs font-black font-mono text-center text-slate-900 dark:text-zinc-100 outline-none focus:border-amber-500 shrink-0"
                        />
                      )}
                    </div>
                  </div>
                  <textarea
                    rows={5}
                    value={observationDraft}
                    onChange={(e) => setObservationDraft(e.target.value)}
                    placeholder="Ex: • Os horários podem sofrer alterações em feriados.&#10;• Embarque permitido apenas nos pontos sinalizados."
                    className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-zinc-950 border-2 border-slate-200 dark:border-zinc-700 focus:border-amber-400 rounded-xl text-xs sm:text-sm font-medium text-slate-900 dark:text-zinc-100 outline-none resize-y"
                    autoFocus
                  />
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Você pode usar múltiplas linhas e distribuí-las na quantidade de colunas desejada (até 12). Se ficar em branco, a caixa de observações não aparecerá na grade exportada.
                  </p>
                </div>

                <div className="p-3.5 sm:px-6 bg-slate-50 dark:bg-zinc-950 border-t border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    {observationDraft.trim().length > 0 && (
                      <button
                        type="button"
                        onClick={() => setObservationDraft('')}
                        className="px-3 py-2 bg-red-100 dark:bg-red-950/60 hover:bg-red-200 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors"
                      >
                        <Trash2 size={13} />
                        <span>Limpar Texto</span>
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => setIsObservationModalOpen(false)}
                      className="px-4 py-2 bg-slate-200 dark:bg-zinc-800 hover:bg-slate-300 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 rounded-xl text-xs font-bold transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const trimmed = observationDraft.trim();
                        commitScheduleObservations(trimmed, true);
                        handleChangeObservationColumns(observationColumnsDraft);
                        setIsObservationModalOpen(false);
                        addToast?.(
                          trimmed
                            ? 'Observações salvas na grade horária!'
                            : 'Observações removidas da grade horária.',
                          trimmed ? 'success' : 'warning'
                        );
                      }}
                      className="px-5 py-2 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow-md transition-all active:scale-95"
                    >
                      <CheckCircle2 size={15} />
                      <span>Salvar Observações</span>
                    </button>
                  </div>
                </div>
              </motion.div>
            </div>
          )}

          {isLayoutModalOpen && (
            <div className="fixed inset-0 z-[310] flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-2 sm:p-4">
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 12 }}
                className="bg-white dark:bg-zinc-900 w-full max-w-2xl rounded-2xl shadow-2xl border-2 border-emerald-400 flex flex-col overflow-hidden"
              >
                <div className="p-4 sm:px-6 bg-slate-900 text-white flex items-center justify-between gap-3 border-b border-slate-800">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 bg-emerald-400 text-slate-950 rounded-xl shrink-0">
                      <SlidersHorizontal size={18} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm sm:text-base font-black uppercase tracking-tight truncate">
                        Ordem e Disposição (Saídas e Passagens)
                      </h3>
                      <p className="text-[11px] text-slate-400 truncate">
                        Defina se os quadros ficam lado a lado, um abaixo do outro e em qual ordem aparecem na folha A4.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsLayoutModalOpen(false)}
                    className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
                  >
                    <X size={20} />
                  </button>
                </div>

                <div className="p-4 sm:p-6 space-y-4 max-h-[70vh] overflow-y-auto">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-black uppercase text-slate-600 dark:text-zinc-300">
                      Modo de Exibição
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSetLayoutMode('SIDE_BY_SIDE')}
                        className={`px-3 py-1.5 rounded-xl border text-[10px] font-black uppercase flex items-center gap-1.5 transition-all cursor-pointer ${
                          resolvedLayout.layoutMode === 'SIDE_BY_SIDE'
                            ? 'bg-emerald-600 border-emerald-700 text-white shadow-sm'
                            : 'bg-white dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:border-emerald-400'
                        }`}
                      >
                        <Columns2 size={13} />
                        Lado a lado
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetLayoutMode('STACKED')}
                        className={`px-3 py-1.5 rounded-xl border text-[10px] font-black uppercase flex items-center gap-1.5 transition-all cursor-pointer ${
                          resolvedLayout.layoutMode === 'STACKED'
                            ? 'bg-emerald-600 border-emerald-700 text-white shadow-sm'
                            : 'bg-white dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:border-emerald-400'
                        }`}
                      >
                        <Rows3 size={13} />
                        Um abaixo do outro
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetLayoutMode('CUSTOM')}
                        className={`px-3 py-1.5 rounded-xl border text-[10px] font-black uppercase flex items-center gap-1.5 transition-all cursor-pointer ${
                          resolvedLayout.layoutMode === 'CUSTOM'
                            ? 'bg-emerald-600 border-emerald-700 text-white shadow-sm'
                            : 'bg-white dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:border-emerald-400'
                        }`}
                      >
                        <SlidersHorizontal size={13} />
                        Personalizado
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {resolvedLayout.blocks.map((block, bIdx) => (
                      <div
                        key={block.id}
                        className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border-2 ${
                          block.kind === 'PASSAGEM'
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-300 dark:border-emerald-700'
                            : 'bg-slate-50 dark:bg-zinc-800/60 border-slate-200 dark:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span className="w-6 h-6 rounded-lg bg-slate-900 dark:bg-zinc-700 text-yellow-400 font-black text-[10px] flex items-center justify-center shrink-0">
                            {bIdx + 1}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[9px] font-black uppercase shrink-0 ${
                              block.kind === 'PASSAGEM' ? 'bg-emerald-600 text-white' : 'bg-[#08456c] text-white'
                            }`}
                          >
                            {block.kind === 'PASSAGEM' ? 'Passagem' : 'Saída'}
                          </span>
                          <div className="min-w-0">
                            <span className="text-xs font-black text-slate-900 dark:text-zinc-100 truncate block">
                              {block.label}
                            </span>
                            {block.sublabel && (
                              <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400 truncate block">
                                {block.sublabel}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleLayoutBlockWidth(block.id)}
                            className={`px-2.5 py-1 rounded-lg border text-[10px] font-black uppercase transition-all cursor-pointer ${
                              block.effective_width === 'FULL'
                                ? 'bg-emerald-100 dark:bg-emerald-950/60 border-emerald-400 text-emerald-800 dark:text-emerald-200'
                                : 'bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:border-emerald-400'
                            }`}
                          >
                            {block.effective_width === 'FULL' ? 'Linha inteira' : 'Lado a lado'}
                          </button>
                          <button
                            type="button"
                            disabled={bIdx === 0}
                            onClick={() => handleMoveLayoutBlock(bIdx, -1)}
                            className="p-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 disabled:opacity-30 hover:border-emerald-400 cursor-pointer disabled:cursor-not-allowed"
                            title="Mover para cima"
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            type="button"
                            disabled={bIdx === resolvedLayout.blocks.length - 1}
                            onClick={() => handleMoveLayoutBlock(bIdx, 1)}
                            className="p-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 disabled:opacity-30 hover:border-emerald-400 cursor-pointer disabled:cursor-not-allowed"
                            title="Mover para baixo"
                          >
                            <ArrowDown size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {passageGroups.length === 0 && (
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400 italic">
                      Nenhum horário de passagem cadastrado ainda nesta rota. Você pode adicionar passagens na aba Horários do cadastro do itinerário.
                    </p>
                  )}
                </div>

                <div className="p-3.5 sm:px-6 bg-slate-50 dark:bg-zinc-950 border-t border-slate-200 dark:border-zinc-800 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setIsLayoutModalOpen(false)}
                    className="px-5 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow-md transition-all"
                  >
                    <CheckCircle2 size={15} />
                    <span>Concluir</span>
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
};

export default TimetableExportModal;
