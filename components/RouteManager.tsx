import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { BusRoute, RouteStatus, Company, City, User, LedColor, RouteSection, TicketingConfig, Trip, TicketSale, BusStation, SystemSettings, ScheduleEntryType, PassagePointRef, ScheduleLayoutConfig, ScheduleDisplayBlockConfig } from '../types';
import { Plus, Navigation, Trash2, X, Pencil, Save, Clock, ListChecks, Type, Search, LayoutGrid, Palette, Zap, Binary, Hash, ArrowRight, ArrowUp, ArrowDown, BarChart3, Users, DollarSign, Activity, FileSpreadsheet, Crosshair, Minimize2, MapPin, Bus, Download, FolderArchive, Tag, Sparkles, Building2, FileText, ChevronDown, ChevronUp, Columns2, Rows3, SlidersHorizontal } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { db } from '../services/database';
import { postgresClient } from '../services/database';
import { useConfirmDialog, ConfirmDialogModal } from './ConfirmDialog';
import TimetableExportModal, { TimeLegendEntry } from './TimetableExportModal';
import BatchTimetableExportModal from './BatchTimetableExportModal';
import LegendSymbolSelectorModal, { OperationDayKey } from './LegendSymbolSelectorModal';
import { toNum, formatFixed } from '../utils/number';
import { collectMissingFields, isPositiveNumber } from '../utils/validation';
import {
  DirectionalDayTimes,
  createEmptyDirectionalDayTimes,
  getLegendTimesList,
  legendMatchesQuery,
  matchesLegendDirection,
  sortLegendsAlphabetically,
} from '../utils/legendUtils';
import { compareRoutesLikeMainScreen } from '../utils/routeSort';
import BatchObservationsModal from './BatchObservationsModal';
import { QuickStatusFilterBar } from './QuickStatusFilterBar';
import { QuickStatusFilter, isRouteActive, matchesQuickStatus } from '../utils/statusFilter';
import { matchesNormalizedSearch, buildSearchText } from '../utils/search';
import { SearchableSelect } from './SearchableSelect';
import {
  orderScheduleTimesWithSections,
  ScheduleEntryLike,
  isPassageEntry,
  makePassageBlockId,
  discoverPassageGroups,
  resolveScheduleDisplayBlocks,
  loadRouteLayoutConfig,
  saveRouteLayoutConfigLocal,
} from '../utils/timetableFit';

interface RouteManagerProps {
  routes: BusRoute[];
  companies: Company[];
  cities: City[];
  trips: Trip[];
  currentUser: User | null;
  ticketingConfig: TicketingConfig | null;
  busStations?: BusStation[];
  systemSettings?: SystemSettings;
  onAddRoute: (route: BusRoute) => void;
  onUpdateRoute: (route: BusRoute) => void;
  onBatchUpdateRoutes?: (routes: BusRoute[]) => Promise<boolean>;
  onDeleteRoute: (id: string) => void;
  addToast: (message: string, type?: 'success' | 'error' | 'warning') => void;
}

type ModalTab = 'geral' | 'secoes' | 'horario' | 'letreiro';

const DEFAULT_SIGN_ITEM = { text: 'VIALIVRE GESTÃO', modo: 'FIXO' as const, cor: 'AMBAR' as const };

const initialForm: Partial<BusRoute> = {
  prefixo_linha: '',
  origin: '',
  destination: '',
  price: 0,
  toll: 0,
  fees: 0,
  duration_minutes: 0,
  status: RouteStatus.ACTIVE,
  sections: [],
  schedule: { weekdays: [], saturday: [], sunday: [] },
  letreiro_principal: '',
  letreiro_principal_modo: 'FIXO',
  letreiro_principal_cor: 'AMBAR',
  via1: '',
  via1_modo: 'FIXO',
  via1_cor: 'AMBAR',
  via2: '',
  via2_modo: 'FIXO',
  via2_cor: 'AMBAR',
  via3: '',
  via3_modo: 'FIXO',
  via3_cor: 'AMBAR',
  route_type: 'URBANO',
  payment_type: 'QUALQUER_UM',
  payment_methods_accepted: ['DINHEIRO', 'PIX', 'CREDITO', 'DEBITO'],
  estimated_travel_time_text: '',
  empresa_autuante: '',
  empresa_autuante_id: '',
  exibir_codigo_letreiro: false,
  letreiro_cor: '#ffaa00',
  simultaneous_departures: false,
  schedule_observations: ''
};

const RouteManager: React.FC<RouteManagerProps> = ({ 
  routes = [], 
  companies = [], 
  cities = [], 
  ticketingConfig,
  trips = [],
  busStations = [],
  systemSettings,
  onAddRoute, 
  onUpdateRoute, 
  onBatchUpdateRoutes,
  onDeleteRoute, 
  addToast 
}) => {
  const [formData, setFormData] = useState<Partial<BusRoute>>(initialForm);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ModalTab>('geral');
  const [errors, setErrors] = useState<Set<string>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedAutuanteFilter, setSelectedAutuanteFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<QuickStatusFilter>('ALL');
  const [isBatchObsOpen, setIsBatchObsOpen] = useState(false);
  const [batchObsInitialText, setBatchObsInitialText] = useState('');
  const [batchObsInitialIds, setBatchObsInitialIds] = useState<string[]>([]);
  const [panelLedColor, setPanelLedColor] = useState<string>(() => {
    try {
      return localStorage.getItem('vialivre_letreiro_custom_color') || '#ffaa00';
    } catch {
      return '#ffaa00';
    }
  });

  const handleUpdateLedColor = (color: string) => {
    setPanelLedColor(color);
    setFormData(prev => ({ ...prev, letreiro_cor: color }));
    try {
      localStorage.setItem('vialivre_letreiro_custom_color', color);
    } catch {}
  };

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [selectedDirection, setSelectedDirection] = useState<'IDA' | 'VOLTA'>('IDA');
  const [selectedScope, setSelectedScope] = useState<string>('');
  const [scheduleEntryMode, setScheduleEntryMode] = useState<ScheduleEntryType>('SAIDA');
  const [passageSectionName, setPassageSectionName] = useState<string>('');
  const [passagePoint, setPassagePoint] = useState<PassagePointRef>('ORIGIN');
  const [passageDirection, setPassageDirection] = useState<'IDA' | 'VOLTA'>('IDA');
  const [passageLabel, setPassageLabel] = useState<string>('');
  const [editingPassageGroupId, setEditingPassageGroupId] = useState<string | null>(null);
  const [showLayoutOrganizer, setShowLayoutOrganizer] = useState<boolean>(false);
  const [showAllScopes, setShowAllScopes] = useState<boolean>(false);
  const [currentSignIdx, setCurrentSignIdx] = useState(0);
  const [newTimes, setNewTimes] = useState({ weekdays: '', saturday: '', sunday: '' });
  const [bulkInput, setBulkInput] = useState({ weekdays: '', saturday: '', sunday: '' });
  const [showBulk, setShowBulk] = useState({ weekdays: false, saturday: false, sunday: false });
  const [collapsedDays, setCollapsedDays] = useState<Record<'weekdays' | 'saturday' | 'sunday', boolean>>({
    weekdays: false,
    saturday: false,
    sunday: false,
  });
  const toggleDayCollapsed = (dayKey: 'weekdays' | 'saturday' | 'sunday') => {
    setCollapsedDays(prev => ({ ...prev, [dayKey]: !prev[dayKey] }));
  };
  const [focusedRouteId, setFocusedRouteId] = useState<string | null>(null);

  // Timetable PNG Export State
  const [exportModalRoute, setExportModalRoute] = useState<BusRoute | null>(null);
  const [exportModalTimes, setExportModalTimes] = useState<{
    weekdays: { ida: string[]; volta: string[]; entries?: ScheduleEntryLike[] };
    saturday: { ida: string[]; volta: string[]; entries?: ScheduleEntryLike[] };
    sunday: { ida: string[]; volta: string[]; entries?: ScheduleEntryLike[] };
  }>({
    weekdays: { ida: [], volta: [] },
    saturday: { ida: [], volta: [] },
    sunday: { ida: [], volta: [] }
  });
  const [isFetchingTimetable, setIsFetchingTimetable] = useState(false);

  // Batch export modal state (Exportação em Lote ZIP)
  const [isBatchExportOpen, setIsBatchExportOpen] = useState(false);

  // Legend modal state for route schedule registration
  const [legendModalOpen, setLegendModalOpen] = useState(false);
  const [activeLegendTimeContext, setActiveLegendTimeContext] = useState<{
    day: 'weekdays' | 'saturday' | 'sunday';
    time: string;
    direction: 'IDA' | 'VOLTA';
    section_name?: string;
    entry_type?: ScheduleEntryType;
    passage_point?: PassagePointRef;
    currentSymbol?: string;
    originalSymbol?: string;
    currentText?: string;
  } | null>(null);

  // Inline section edit state
  const [editingSectionIdx, setEditingSectionIdx] = useState<number | null>(null);
  const [sectionDraft, setSectionDraft] = useState<{
    name: string;
    origin: string;
    destination: string;
    price: number;
  }>({ name: '', origin: '', destination: '', price: 0 });

  // Stored route legends (únicas por símbolo)
  const [routeLegends, setRouteLegends] = useState<Array<{
    id: string;
    symbol: string;
    text: string;
  }>>([]);
  const [exportModalLegends, setExportModalLegends] = useState<TimeLegendEntry[]>([]);

  // Busca e filtro rápido para auditoria visual de legendas (.schedule-legend-manager)
  const [legendSearchQuery, setLegendSearchQuery] = useState('');
  const [selectedLegendSymbolFilter, setSelectedLegendSymbolFilter] = useState('');
  const isLegendAuditActive =
    legendSearchQuery.trim().length > 0 || selectedLegendSymbolFilter.trim().length > 0;
  const clearLegendAudit = () => {
    setLegendSearchQuery('');
    setSelectedLegendSymbolFilter('');
  };

  // Mapeamento direcional (Origem/Ida e Destino/Volta) de horários por símbolo a partir de formData.schedule
  const symbolTimesDirMap = useMemo(() => {
    const map: Record<string, DirectionalDayTimes> = {};
    (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
      (formData.schedule?.[day] || []).forEach(item => {
        if (item.legend_symbol && item.time) {
          const symKey = item.legend_symbol.trim().toLowerCase();
          if (!map[symKey]) {
            map[symKey] = createEmptyDirectionalDayTimes();
          }
          const dirKey = item.direction === 'VOLTA' ? 'volta' : 'ida';
          if (!map[symKey][day][dirKey].includes(item.time)) {
            map[symKey][day][dirKey].push(item.time);
          }
        }
      });
    });
    Object.values(map).forEach(dayObj => {
      (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
        dayObj[day].ida.sort((a, b) => a.localeCompare(b));
        dayObj[day].volta.sort((a, b) => a.localeCompare(b));
      });
    });
    return map;
  }, [formData.schedule]);

  // Mapeamento consolidado (compatibilidade)
  const symbolTimesMap = useMemo(() => {
    const map: Record<string, Record<OperationDayKey, string[]>> = {};
    Object.entries(symbolTimesDirMap).forEach(([symKey, dirObj]) => {
      map[symKey] = {
        weekdays: Array.from(new Set([...dirObj.weekdays.ida, ...dirObj.weekdays.volta])).sort((a, b) => a.localeCompare(b)),
        saturday: Array.from(new Set([...dirObj.saturday.ida, ...dirObj.saturday.volta])).sort((a, b) => a.localeCompare(b)),
        sunday: Array.from(new Set([...dirObj.sunday.ida, ...dirObj.sunday.volta])).sort((a, b) => a.localeCompare(b)),
      };
    });
    return map;
  }, [symbolTimesDirMap]);

  // Lista consolidada e estritamente desduplicada de legendas do itinerário (em ordem alfabética)
  const distinctRouteLegends = useMemo(() => {
    const map = new Map<string, { id: string; symbol: string; text: string; timesCount: number }>();

    // 1. Horários no formulário atual
    (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
      (formData.schedule?.[day] || []).forEach(item => {
        if (item.legend_symbol) {
          const sym = item.legend_symbol.trim();
          const key = sym.toLowerCase();
          if (!map.has(key)) {
            map.set(key, {
              id: `leg_${key}_${Date.now()}`,
              symbol: sym,
              text: item.legend_text || '',
              timesCount: 0
            });
          }
          const entry = map.get(key)!;
          entry.timesCount += 1;
          if (item.legend_text && !entry.text) entry.text = item.legend_text;
        }
      });
    });

    // 2. Legendas salvas em routeLegends
    routeLegends.forEach(leg => {
      if (leg && leg.symbol) {
        const sym = leg.symbol.trim();
        const key = sym.toLowerCase();
        if (!map.has(key)) {
          map.set(key, {
            id: leg.id || `leg_${key}`,
            symbol: sym,
            text: leg.text || '',
            timesCount: 0
          });
        } else if (leg.text && !map.get(key)!.text) {
          map.get(key)!.text = leg.text;
        }
      }
    });

    return sortLegendsAlphabetically(Array.from(map.values()));
  }, [formData.schedule, routeLegends]);

  const filteredDistinctLegends = useMemo(() => {
    if (!isLegendAuditActive) return distinctRouteLegends;
    return distinctRouteLegends.filter(leg =>
      legendMatchesQuery(leg, legendSearchQuery, selectedLegendSymbolFilter)
    );
  }, [distinctRouteLegends, isLegendAuditActive, legendSearchQuery, selectedLegendSymbolFilter]);

  const matchesScheduleItemLegendAudit = useCallback(
    (item: { legend_symbol?: string; legend_text?: string }) => {
      if (!isLegendAuditActive) return true;
      const itemSym = (item.legend_symbol || '').trim();
      if (!itemSym) return false;
      const symLower = itemSym.toLowerCase();
      const resolvedText =
        item.legend_text ||
        distinctRouteLegends.find(l => l.symbol.trim().toLowerCase() === symLower)?.text ||
        '';
      return legendMatchesQuery(
        { symbol: itemSym, text: resolvedText },
        legendSearchQuery,
        selectedLegendSymbolFilter
      );
    },
    [isLegendAuditActive, distinctRouteLegends, legendSearchQuery, selectedLegendSymbolFilter]
  );

  const legendAuditStats = useMemo(() => {
    let idaCount = 0;
    let voltaCount = 0;
    let visibleDirScopeCount = 0;
    (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
      (formData.schedule?.[day] || []).forEach(item => {
        if (!matchesScheduleItemLegendAudit(item)) return;
        if (item.direction === 'VOLTA') voltaCount += 1;
        else idaCount += 1;
        if (item.direction === selectedDirection && (item.section_name || '') === (selectedScope || '')) {
          visibleDirScopeCount += 1;
        }
      });
    });
    return {
      idaCount,
      voltaCount,
      totalAllDirs: idaCount + voltaCount,
      visibleDirScopeCount,
    };
  }, [formData.schedule, matchesScheduleItemLegendAudit, selectedDirection, selectedScope]);

  const formPassageGroups = useMemo(() => {
    return discoverPassageGroups(
      formData.schedule,
      formData.sections,
      formData.origin,
      formData.destination
    );
  }, [formData.schedule, formData.sections, formData.origin, formData.destination]);

  const formResolvedLayout = useMemo(() => {
    return resolveScheduleDisplayBlocks({
      layoutConfig: formData.schedule_layout_config,
      routeOrigin: formData.origin || 'Origem',
      routeDestination: formData.destination || 'Destino',
      includeIda: true,
      includeVolta: true,
      simultaneousDepartures: Boolean(formData.simultaneous_departures),
      passageGroups: formPassageGroups,
    });
  }, [
    formData.schedule_layout_config,
    formData.origin,
    formData.destination,
    formData.simultaneous_departures,
    formPassageGroups,
  ]);

  const commitFormLayoutConfig = (nextConfig: ScheduleLayoutConfig) => {
    setFormData(prev => ({ ...prev, schedule_layout_config: nextConfig }));
    if (editingId) saveRouteLayoutConfigLocal(editingId, nextConfig);
  };

  const handleSetFormLayoutMode = (mode: 'SIDE_BY_SIDE' | 'STACKED' | 'CUSTOM') => {
    const blocks: ScheduleDisplayBlockConfig[] = formResolvedLayout.blocks.map(b => ({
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
            ? (formData.simultaneous_departures && b.id === 'saida_ida' ? 'FULL' : 'HALF')
            : b.layout_width,
    }));
    commitFormLayoutConfig({ layout_mode: mode, blocks });
  };

  const handleMoveFormLayoutBlock = (index: number, delta: -1 | 1) => {
    const list = [...formResolvedLayout.blocks];
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const [moved] = list.splice(index, 1);
    list.splice(targetIdx, 0, moved);
    commitFormLayoutConfig({
      layout_mode: formResolvedLayout.layoutMode,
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

  const handleToggleFormBlockWidth = (blockId: string) => {
    const blocks: ScheduleDisplayBlockConfig[] = formResolvedLayout.blocks.map(b => ({
      id: b.id,
      kind: b.kind,
      ...(b.direction ? { direction: b.direction } : {}),
      ...(b.section_name ? { section_name: b.section_name } : {}),
      ...(b.passage_point ? { passage_point: b.passage_point } : {}),
      label: b.label,
      layout_width: b.id === blockId ? (b.effective_width === 'FULL' ? 'HALF' : 'FULL') : b.effective_width,
    }));
    commitFormLayoutConfig({ layout_mode: 'CUSTOM', blocks });
  };

  const getRouteLegendEntriesForAudit = useCallback(
    (route: BusRoute): Array<{ symbol: string; text: string; timesCount: number }> => {
      const map = new Map<string, { symbol: string; text: string; timesCount: number }>();
      const sched =
        formData.id === route.id && formData.schedule ? formData.schedule : route.schedule;

      if (sched) {
        (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
          (sched[day] || []).forEach((item: any) => {
            if (!item?.legend_symbol) return;
            const sym = String(item.legend_symbol).trim();
            const key = sym.toLowerCase();
            if (!map.has(key)) {
              map.set(key, {
                symbol: sym,
                text: String(item.legend_text || '').trim(),
                timesCount: 0,
              });
            }
            const entry = map.get(key)!;
            entry.timesCount += 1;
            if (item.legend_text && !entry.text) entry.text = String(item.legend_text).trim();
          });
        });
      }

      if (Array.isArray(route.route_legends)) {
        route.route_legends.forEach((l: any) => {
          if (!l?.symbol) return;
          const sym = String(l.symbol).trim();
          const key = sym.toLowerCase();
          const tList = getLegendTimesList(l);
          if (!map.has(key)) {
            map.set(key, {
              symbol: sym,
              text: String(l.text || '').trim(),
              timesCount: tList.length,
            });
          } else {
            const existing = map.get(key)!;
            if (l.text && !existing.text) existing.text = String(l.text).trim();
            if (existing.timesCount === 0 && tList.length > 0) existing.timesCount = tList.length;
          }
        });
      }

      try {
        const saved = localStorage.getItem(`consimp_route_legends_${route.id}`);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            parsed.forEach((l: any) => {
              if (!l?.symbol) return;
              const sym = String(l.symbol).trim();
              const key = sym.toLowerCase();
              const tList = getLegendTimesList(l);
              if (!map.has(key)) {
                map.set(key, {
                  symbol: sym,
                  text: String(l.text || '').trim(),
                  timesCount: tList.length,
                });
              } else {
                const existing = map.get(key)!;
                if (l.text && !existing.text) existing.text = String(l.text).trim();
                if (existing.timesCount === 0 && tList.length > 0) existing.timesCount = tList.length;
              }
            });
          }
        }
      } catch {
        // ignore
      }

      return sortLegendsAlphabetically(Array.from(map.values()));
    },
    [formData.id, formData.schedule, formData.route_legends]
  );

  const handleOpenExportModal = async (route: BusRoute) => {
    setIsFetchingTimetable(true);
    const weekdaysEntries: ScheduleEntryLike[] = [];
    const saturdayEntries: ScheduleEntryLike[] = [];
    const sundayEntries: ScheduleEntryLike[] = [];

    try {
      // 1. Busca os horários da tabela 'timetables' no Aiven PostgreSQL para a rota selecionada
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
                    ...(entryType === 'PASSAGEM' ? { entry_type: 'PASSAGEM' as const } : {}),
                    ...(passagePt === 'ORIGIN' || passagePt === 'DESTINATION' ? { passage_point: passagePt as PassagePointRef } : {}),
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
      console.warn("Consulta à tabela timetables do Supabase:", err);
    }

    // 2. Se a tabela 'timetables' não tiver horários, busca no schedule da própria rota (preservando section_name e passagens)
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
            ...(entryType === 'PASSAGEM' ? { entry_type: 'PASSAGEM' as const } : {}),
            ...(passagePt === 'ORIGIN' || passagePt === 'DESTINATION' ? { passage_point: passagePt as PassagePointRef } : {}),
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

    // 3. Fallback com viagens da tabela trips caso ainda esteja vazio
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

    setExportModalTimes({
      weekdays: {
        ida: orderScheduleTimesWithSections(weekdaysEntries, route.sections, 'IDA'),
        volta: orderScheduleTimesWithSections(weekdaysEntries, route.sections, 'VOLTA'),
        entries: weekdaysEntries
      },
      saturday: {
        ida: orderScheduleTimesWithSections(saturdayEntries, route.sections, 'IDA'),
        volta: orderScheduleTimesWithSections(saturdayEntries, route.sections, 'VOLTA'),
        entries: saturdayEntries
      },
      sunday: {
        ida: orderScheduleTimesWithSections(sundayEntries, route.sections, 'IDA'),
        volta: orderScheduleTimesWithSections(sundayEntries, route.sections, 'VOLTA'),
        entries: sundayEntries
      }
    });

    let resolvedObs = typeof route.schedule_observations === 'string' ? route.schedule_observations : '';
    if (!resolvedObs && route.id) {
      try {
        const savedObs = localStorage.getItem(`consimp_route_observations_${route.id}`);
        if (savedObs) resolvedObs = savedObs;
      } catch {}
    }

    const initialLegends = getInitialLegendsForRoute(route);
    const resolvedLayoutConfig = loadRouteLayoutConfig(route.id, route.schedule_layout_config) as ScheduleLayoutConfig | undefined;
    setExportModalLegends(initialLegends);
    setExportModalRoute({
      ...route,
      schedule_observations: resolvedObs,
      ...(resolvedLayoutConfig ? { schedule_layout_config: resolvedLayoutConfig } : {}),
    });
    setIsFetchingTimetable(false);
  };

  const buildLegendEntriesFromSchedule = (
    sched: BusRoute['schedule'] | undefined,
    extraLegends: Array<{ symbol: string; text: string }> = []
  ): TimeLegendEntry[] => {
    const symMap = new Map<string, { symbol: string; text: string; timesByDayDir: DirectionalDayTimes }>();

    if (sched) {
      (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
        (sched[day] || []).forEach((item: any) => {
          if (!item?.legend_symbol || !item?.time) return;
          const sym = String(item.legend_symbol).trim();
          const key = sym.toLowerCase();
          if (!symMap.has(key)) {
            symMap.set(key, {
              symbol: sym,
              text: (item.legend_text || '').trim(),
              timesByDayDir: createEmptyDirectionalDayTimes(),
            });
          }
          const entry = symMap.get(key)!;
          if (item.legend_text && !entry.text) entry.text = String(item.legend_text).trim();
          const dirKey = item.direction === 'VOLTA' ? 'volta' : 'ida';
          if (!entry.timesByDayDir[day][dirKey].includes(item.time)) {
            entry.timesByDayDir[day][dirKey].push(item.time);
          }
        });
      });
    }

    extraLegends.forEach(l => {
      if (!l?.symbol) return;
      const sym = l.symbol.trim();
      const key = sym.toLowerCase();
      if (!symMap.has(key)) {
        symMap.set(key, {
          symbol: sym,
          text: (l.text || '').trim(),
          timesByDayDir: createEmptyDirectionalDayTimes(),
        });
      } else if (l.text && !symMap.get(key)!.text) {
        symMap.get(key)!.text = l.text.trim();
      }
    });

    const list: TimeLegendEntry[] = [];
    symMap.forEach((entry) => {
      let totalCount = 0;
      const symKey = entry.symbol.trim().toLowerCase();
      (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
        const idaTimes = Array.from(new Set(entry.timesByDayDir[day].ida)).sort();
        const voltaTimes = Array.from(new Set(entry.timesByDayDir[day].volta)).sort();
        totalCount += idaTimes.length + voltaTimes.length;
        if (idaTimes.length > 0) {
          list.push({
            id: `leg_${day}_ida_${symKey}`,
            day,
            direction: 'ida',
            times: idaTimes,
            time: idaTimes[0] || '',
            symbol: entry.symbol,
            text: entry.text,
          });
        }
        if (voltaTimes.length > 0) {
          list.push({
            id: `leg_${day}_volta_${symKey}`,
            day,
            direction: 'volta',
            times: voltaTimes,
            time: voltaTimes[0] || '',
            symbol: entry.symbol,
            text: entry.text,
          });
        }
      });

      if (totalCount === 0) {
        list.push({
          id: `leg_placeholder_${symKey}`,
          day: 'weekdays',
          direction: 'ida',
          times: [],
          time: '',
          symbol: entry.symbol,
          text: entry.text,
        });
      }
    });

    return list;
  };

  const getInitialLegendsForRoute = (targetRoute: BusRoute): TimeLegendEntry[] => {
    const list: TimeLegendEntry[] = [];
    const symMap = new Map<string, { symbol: string; text: string; timesByDayDir: DirectionalDayTimes }>();

    const ensureEntry = (symRaw: string, textRaw?: string) => {
      const sym = symRaw.trim();
      const key = sym.toLowerCase();
      if (!symMap.has(key)) {
        symMap.set(key, {
          symbol: sym,
          text: (textRaw || '').trim(),
          timesByDayDir: createEmptyDirectionalDayTimes(),
        });
      }
      const entry = symMap.get(key)!;
      if (textRaw && !entry.text) entry.text = textRaw.trim();
      return entry;
    };

    const mergeStoredArray = (arr: any[]) => {
      arr.forEach((l: any) => {
        if (!l || !l.symbol) return;
        const entry = ensureEntry(String(l.symbol), l.text ? String(l.text) : '');
        if (l.day === 'weekdays' || l.day === 'saturday' || l.day === 'sunday') {
          const dayKey = l.day as OperationDayKey;
          const dayTimes = getLegendTimesList(l);
          const dirRaw = String(l.direction || '').toLowerCase();
          dayTimes.forEach((t: string) => {
            if (dirRaw === 'volta') {
              if (!entry.timesByDayDir[dayKey].volta.includes(t)) entry.timesByDayDir[dayKey].volta.push(t);
            } else if (dirRaw === 'both' || dirRaw === 'ambos') {
              if (!entry.timesByDayDir[dayKey].ida.includes(t)) entry.timesByDayDir[dayKey].ida.push(t);
              if (!entry.timesByDayDir[dayKey].volta.includes(t)) entry.timesByDayDir[dayKey].volta.push(t);
            } else {
              if (!entry.timesByDayDir[dayKey].ida.includes(t)) entry.timesByDayDir[dayKey].ida.push(t);
            }
          });
        }
      });
    };

    // 1. Carrega dados salvos no localStorage para a rota (preservando ida/volta)
    try {
      const saved = localStorage.getItem(`consimp_route_legends_${targetRoute.id}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          mergeStoredArray(parsed);
        }
      }
    } catch (e) {
      console.warn("Erro ao carregar legendas do localStorage:", e);
    }

    // 2. Mescla com route_legends persistidas na própria rota
    if (Array.isArray(targetRoute.route_legends)) {
      mergeStoredArray(targetRoute.route_legends);
    }

    // 3. Mescla com legendas cadastradas no schedule da rota ou formData ativo (preservando IDA e VOLTA)
    const sched = (formData.id === targetRoute.id && formData.schedule) ? formData.schedule : targetRoute.schedule;
    if (sched) {
      (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
        const items = sched[day];
        if (Array.isArray(items)) {
          items.forEach((item: any) => {
            if (item.legend_symbol && item.time) {
              const entry = ensureEntry(String(item.legend_symbol), item.legend_text ? String(item.legend_text) : '');
              const dirKey = item.direction === 'VOLTA' ? 'volta' : 'ida';
              if (!entry.timesByDayDir[day][dirKey].includes(item.time)) {
                entry.timesByDayDir[day][dirKey].push(item.time);
              }
            }
          });
        }
      });
    }

    // 4. Mescla com routeLegends em memória somente se estiver editando a mesma rota
    if (formData.id === targetRoute.id) {
      routeLegends.forEach(l => {
        if (l?.symbol) ensureEntry(l.symbol, l.text);
      });
    }

    // 5. Converte map para lista de TimeLegendEntry (com IDs determinísticos para evitar duplicidade)
    symMap.forEach((entry) => {
      let totalTimes = 0;
      const symKey = entry.symbol.trim().toLowerCase();
      (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
        const idaTimes = Array.from(new Set(entry.timesByDayDir[day].ida)).sort();
        const voltaTimes = Array.from(new Set(entry.timesByDayDir[day].volta)).sort();
        totalTimes += idaTimes.length + voltaTimes.length;

        if (idaTimes.length > 0) {
          list.push({
            id: `leg_${day}_ida_${symKey}`,
            day,
            direction: 'ida',
            times: idaTimes,
            time: idaTimes[0] || '',
            symbol: entry.symbol,
            text: entry.text
          });
        }
        if (voltaTimes.length > 0) {
          list.push({
            id: `leg_${day}_volta_${symKey}`,
            day,
            direction: 'volta',
            times: voltaTimes,
            time: voltaTimes[0] || '',
            symbol: entry.symbol,
            text: entry.text
          });
        }
      });

      if (totalTimes === 0) {
        list.push({
          id: `leg_placeholder_${symKey}`,
          day: 'weekdays',
          direction: 'ida',
          times: [],
          time: '',
          symbol: entry.symbol,
          text: entry.text
        });
      }
    });

    return list;
  };

  const handleSyncLegendsWithRoute = (syncedLegends: TimeLegendEntry[]) => {
    // 1. Atualiza lista de símbolos distintos em routeLegends
    const distinctMap = new Map<string, { id: string; symbol: string; text: string }>();
    syncedLegends.forEach(l => {
      if (l.symbol && !distinctMap.has(l.symbol.trim().toLowerCase())) {
        const symKey = l.symbol.trim().toLowerCase();
        distinctMap.set(symKey, {
          id: l.id || `leg_${symKey}`,
          symbol: l.symbol.trim(),
          text: l.text || ''
        });
      }
    });
    const newRouteLegends = Array.from(distinctMap.values());
    setRouteLegends(newRouteLegends);

    if (exportModalRoute) {
      try {
        localStorage.setItem(`consimp_route_legends_${exportModalRoute.id}`, JSON.stringify(syncedLegends));
      } catch (e) {
        console.error(e);
      }

      // 2. Se a rota aberta para edição no formulário for a mesma do pop-up de exportação, sincroniza os horários e route_legends em formData
      if (formData.id === exportModalRoute.id) {
        setFormData(prev => {
          const prevSched = prev.schedule || { weekdays: [], saturday: [], sunday: [] };
          const isSimForm = Boolean(prev.simultaneous_departures);
          const nextSchedule = {
            weekdays: [...(prevSched.weekdays || [])],
            saturday: [...(prevSched.saturday || [])],
            sunday: [...(prevSched.sunday || [])]
          };

          (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
            nextSchedule[day] = nextSchedule[day].map(item => {
              const itemDir = item.direction === 'VOLTA' ? 'volta' : 'ida';
              const matched = syncedLegends.find(l =>
                l.day === day &&
                matchesLegendDirection(l.direction, itemDir, isSimForm) &&
                getLegendTimesList(l).includes(item.time)
              );
              if (matched) {
                return {
                  ...item,
                  legend_symbol: matched.symbol,
                  legend_text: matched.text
                };
              } else if (item.legend_symbol) {
                const copy = { ...item };
                delete copy.legend_symbol;
                delete copy.legend_text;
                return copy;
              }
              return item;
            });
          });

          return {
            ...prev,
            schedule: nextSchedule,
            route_legends: syncedLegends
          };
        });
      }

      // 3. Atualiza e persiste também no estado global e banco (schedule + route_legends)
      const targetRoute = routes.find(r => r.id === exportModalRoute.id) || exportModalRoute;
      if (targetRoute) {
        const isSimRoute = Boolean(targetRoute.simultaneous_departures);
        const baseSchedule = targetRoute.schedule || { weekdays: [], saturday: [], sunday: [] };
        const updatedSchedule = {
          weekdays: [...(baseSchedule.weekdays || [])],
          saturday: [...(baseSchedule.saturday || [])],
          sunday: [...(baseSchedule.sunday || [])]
        };

        (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
          updatedSchedule[day] = updatedSchedule[day].map(item => {
            const itemDir = item.direction === 'VOLTA' ? 'volta' : 'ida';
            const matched = syncedLegends.find(l =>
              l.day === day &&
              matchesLegendDirection(l.direction, itemDir, isSimRoute) &&
              getLegendTimesList(l).includes(item.time)
            );
            if (matched) {
              return {
                ...item,
                legend_symbol: matched.symbol,
                legend_text: matched.text
              };
            } else if (item.legend_symbol) {
              const copy = { ...item };
              delete copy.legend_symbol;
              delete copy.legend_text;
              return copy;
            }
            return item;
          });
        });

        onUpdateRoute({
          ...targetRoute,
          schedule: updatedSchedule,
          route_legends: syncedLegends
        });
      }
    }
  };

  const handleSyncObservationsWithRoute = (observations: string) => {
    if (!exportModalRoute) return;
    const trimmed = observations.trim();
    try {
      localStorage.setItem(`consimp_route_observations_${exportModalRoute.id}`, trimmed);
    } catch (e) {
      console.error(e);
    }

    setExportModalRoute(prev => (prev ? { ...prev, schedule_observations: trimmed } : prev));

    if (formData.id === exportModalRoute.id) {
      setFormData(prev => ({
        ...prev,
        schedule_observations: trimmed
      }));
    }

    const targetRoute = routes.find(r => r.id === exportModalRoute.id) || exportModalRoute;
    if (targetRoute && (targetRoute.schedule_observations || '') !== trimmed) {
      onUpdateRoute({
        ...targetRoute,
        schedule_observations: trimmed
      });
    }
  };

  const handleSyncLayoutConfigWithRoute = (layoutConfig: ScheduleLayoutConfig) => {
    if (!exportModalRoute) return;
    saveRouteLayoutConfigLocal(exportModalRoute.id, layoutConfig);
    setExportModalRoute(prev => (prev ? { ...prev, schedule_layout_config: layoutConfig } : prev));

    if (formData.id === exportModalRoute.id) {
      setFormData(prev => ({
        ...prev,
        schedule_layout_config: layoutConfig
      }));
    }

    const targetRoute = routes.find(r => r.id === exportModalRoute.id) || exportModalRoute;
    if (targetRoute) {
      onUpdateRoute({
        ...targetRoute,
        schedule_layout_config: layoutConfig
      });
    }
  };

  const { isOpen: isConfirmOpen, options: confirmOptions, confirm, handleClose: handleConfirmClose } = useConfirmDialog();

  const handleDeleteRouteClick = async (route: BusRoute) => {
    const ok = await confirm({
      title: 'Excluir Itinerário',
      message: `Tem certeza que deseja excluir o itinerário ${route.prefixo_linha} (${route.origin} x ${route.destination})? Esta operação é permanente.`,
      confirmText: 'Excluir Itinerário',
      type: 'danger'
    });
    if (ok) {
      onDeleteRoute(route.id);
      addToast("Itinerário excluído com sucesso!", "success");
      if (focusedRouteId === route.id) setFocusedRouteId(null);
    }
  };

  // Statistics State
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [statsRoute, setStatsRoute] = useState<BusRoute | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [routeMetrics, setRouteMetrics] = useState({
    totalTrips: 0,
    totalPassengers: 0,
    totalRevenue: 0,
    recentSales: [] as TicketSale[]
  });

  const activeSigns = useMemo(() => {
    const items = [
      { text: formData.letreiro_principal || '', modo: formData.letreiro_principal_modo || 'FIXO', cor: 'BRANCO' },
      { text: formData.via1 || '', modo: formData.via1_modo || 'FIXO', cor: 'BRANCO' },
      { text: formData.via2 || '', modo: formData.via2_modo || 'FIXO', cor: 'BRANCO' },
      { text: formData.via3 || '', modo: formData.via3_modo || 'FIXO', cor: 'BRANCO' }
    ].filter(s => s.text && s.text.trim() !== "");
    return items.length > 0 ? items : [{ text: 'VIALIVRE GESTÃO', modo: 'FIXO' as const, cor: 'BRANCO' as const }];
  }, [formData]);

  useEffect(() => {
    if (activeTab !== 'letreiro') return;
    const current = activeSigns[currentSignIdx % activeSigns.length];
    const duration = current.modo === 'FIXO' ? 3000 : 8000;
    const timer = setTimeout(() => { 
      setCurrentSignIdx(prev => (prev + 1) % activeSigns.length); 
    }, duration);
    return () => clearTimeout(timer);
  }, [currentSignIdx, activeSigns, activeTab]);

  useEffect(() => {
    if (statsRoute) {
      loadRouteStats(statsRoute.id);
    }
  }, [statsRoute]);

  const loadRouteStats = async (routeId: string) => {
    setStatsLoading(true);
    try {
      const allSales = await db.getSales();
      const routeTrips = trips.filter(t => t.route_id === routeId);
      const tripIds = new Set(routeTrips.map(t => t.id));
      
      const routeSales = allSales.filter(s => tripIds.has(s.trip_id) || s.route_id === routeId);
      
      const revenue = routeSales.reduce((acc, s) => acc + toNum(s.total_price), 0);
      
      setRouteMetrics({
        totalTrips: routeTrips.length,
        totalPassengers: routeSales.length,
        totalRevenue: revenue,
        recentSales: routeSales.slice(-5).reverse()
      });
    } catch (e) {
      addToast("Erro ao carregar estatísticas.", "error");
    } finally {
      setStatsLoading(false);
    }
  };

  const getResolvedRouteObservation = useCallback((route: BusRoute): string => {
    const direct = typeof route.schedule_observations === 'string' ? route.schedule_observations.trim() : '';
    if (direct) return direct;
    try {
      const saved = localStorage.getItem(`consimp_route_observations_${route.id}`);
      if (saved && saved.trim()) return saved.trim();
    } catch {}
    return '';
  }, []);

  const handleApplyBatchObservations = async (
    routeIds: string[],
    observationText: string,
    mode: 'replace' | 'append'
  ) => {
    const idSet = new Set(routeIds);
    const trimmedNew = observationText.trim();
    const updatedList: BusRoute[] = [];

    routes.forEach(r => {
      if (!idSet.has(r.id)) return;
      const currentObs = getResolvedRouteObservation(r);
      let nextObs = trimmedNew;
      if (mode === 'append') {
        if (currentObs && trimmedNew) {
          nextObs = currentObs.includes(trimmedNew) ? currentObs : `${currentObs}\n${trimmedNew}`;
        } else {
          nextObs = currentObs || trimmedNew;
        }
      }
      try {
        localStorage.setItem(`consimp_route_observations_${r.id}`, nextObs);
      } catch {}
      if (formData.id === r.id) {
        setFormData(prev => ({ ...prev, schedule_observations: nextObs }));
      }
      updatedList.push({
        ...r,
        schedule_observations: nextObs,
      });
    });

    if (updatedList.length === 0) return;

    if (onBatchUpdateRoutes) {
      const ok = await onBatchUpdateRoutes(updatedList);
      if (ok) {
        addToast(
          trimmedNew
            ? `Observação aplicada em ${updatedList.length} rota(s) com sucesso!`
            : `Observações removidas em ${updatedList.length} rota(s).`,
          'success'
        );
      }
    } else {
      for (const updated of updatedList) {
        onUpdateRoute(updated);
      }
    }
  };

  const resolveRouteAutuanteName = useCallback(
    (route: BusRoute): string => {
      const linkedCompany =
        (route.empresa_autuante_id && companies.find(c => c.id === route.empresa_autuante_id)) ||
        (!route.empresa_autuante_id && route.company_id && companies.find(c => c.id === route.company_id)) ||
        (route.empresa_autuante &&
          companies.find(c => {
            const target = route.empresa_autuante!.trim().toLowerCase();
            return (
              (c.nome_fantasia && c.nome_fantasia.trim().toLowerCase() === target) ||
              (c.name && c.name.trim().toLowerCase() === target) ||
              (c.razao_social && c.razao_social.trim().toLowerCase() === target)
            );
          })) ||
        null;
      return (
        linkedCompany?.nome_fantasia ||
        linkedCompany?.name ||
        linkedCompany?.razao_social ||
        route.empresa_autuante ||
        ''
      ).trim();
    },
    [companies]
  );

  const distinctAutuanteCompanies = useMemo(() => {
    const map = new Map<string, string>(); // value -> label

    // 1. Das empresas cadastradas no sistema (sempre prevalecem sobre nomes antigos salvos em rotas)
    companies.forEach(c => {
      const label = (c.nome_fantasia || c.name || c.razao_social || '').trim();
      if (c.id && label) {
        map.set(c.id, label);
      }
    });

    // 2. Apenas itinerários cuja empresa atuante não corresponde a nenhuma empresa cadastrada por ID
    routes.forEach(r => {
      if (r.empresa_autuante_id && map.has(r.empresa_autuante_id)) return;
      if (!r.empresa_autuante_id && r.company_id && map.has(r.company_id)) return;

      const trimmed = resolveRouteAutuanteName(r);
      if (trimmed) {
        let exists = false;
        map.forEach((lbl) => {
          if (lbl.trim().toLowerCase() === trimmed.toLowerCase()) exists = true;
        });
        if (!exists) {
          map.set(r.empresa_autuante_id || trimmed, trimmed);
        }
      }
    });

    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [companies, routes, resolveRouteAutuanteName]);

  const routeStatusCounts = useMemo(() => {
    const active = routes.filter(isRouteActive).length;
    return {
      all: routes.length,
      active,
      inactive: routes.length - active,
    };
  }, [routes]);

  const filteredRoutes = useMemo(() => {
    const search = searchTerm.toLowerCase().trim();
    return routes.filter(r => {
      if (!matchesQuickStatus(isRouteActive(r), statusFilter)) {
        return false;
      }

      const resolvedAutuanteName = resolveRouteAutuanteName(r);

      // 1. Filtro por Empresa Atuante Selecionada
      if (selectedAutuanteFilter) {
        const target = selectedAutuanteFilter.toLowerCase();
        const matchesId = r.empresa_autuante_id === selectedAutuanteFilter || (!r.empresa_autuante_id && r.company_id === selectedAutuanteFilter);
        const matchesName = resolvedAutuanteName.toLowerCase() === target || (r.empresa_autuante || '').toLowerCase() === target;
        
        // Verifica também se o id selecionado corresponde ao nome da empresa
        const comp = companies.find(c => c.id === selectedAutuanteFilter);
        const compName = (comp?.nome_fantasia || comp?.name || comp?.razao_social || '').toLowerCase();
        const matchesCompName = compName && (resolvedAutuanteName.toLowerCase() === compName || (r.empresa_autuante || '').toLowerCase() === compName);

        if (!matchesId && !matchesName && !matchesCompName) {
          return false;
        }
      }

      // 2. Filtro de Auditoria por Legenda (.schedule-legend-manager)
      if (isLegendAuditActive) {
        const routeLegendsList = getRouteLegendEntriesForAudit(r);
        const hasMatchingLegend = routeLegendsList.some(leg =>
          legendMatchesQuery(leg, legendSearchQuery, selectedLegendSymbolFilter)
        );
        if (!hasMatchingLegend) {
          return false;
        }
      }

      // 3. Busca por termo (linha, destino, origem, empresa atuante, CNPJ, observação ou legenda — ignora acentos e pontuação)
      if (search) {
        const comp = companies.find(c => c.id === r.company_id || c.id === r.empresa_autuante_id);
        const matchesFields = matchesNormalizedSearch(
          search,
          r.prefixo_linha,
          r.code,
          r.name,
          r.destination,
          r.origin,
          r.via1,
          r.via2,
          r.via3,
          ...(r.stops || []),
          getResolvedRouteObservation(r),
          resolvedAutuanteName,
          r.empresa_autuante,
          comp?.name,
          comp?.nome_fantasia,
          comp?.razao_social,
          comp?.cnpj
        );
        const matchesRouteLegend = getRouteLegendEntriesForAudit(r).some(leg =>
          legendMatchesQuery(leg, search)
        );

        if (!matchesFields && !matchesRouteLegend) {
          return false;
        }
      }

      return true;
    }).sort(compareRoutesLikeMainScreen);
  }, [
    routes,
    searchTerm,
    selectedAutuanteFilter,
    statusFilter,
    companies,
    isLegendAuditActive,
    legendSearchQuery,
    selectedLegendSymbolFilter,
    getRouteLegendEntriesForAudit,
    resolveRouteAutuanteName,
    getResolvedRouteObservation,
  ]);

  const allServiceClasses = useMemo(() => {
    const base = [
      'Convencional', 'Convencional DD', 'Executivo', 'Executivo DD', 
      'Leito', 'Leito DD', 'Semi-Leito', 'Semi-Leito DD', 'Urbano', 'Cama'
    ];
    if (ticketingConfig?.custom_vehicle_classes) {
      ticketingConfig.custom_vehicle_classes.forEach(cvc => {
        if (!base.includes(cvc.label)) {
          base.push(cvc.label);
        }
      });
    }
    return base.sort();
  }, [ticketingConfig]);

  const getLedColorClass = (color: LedColor) => {
    switch (color) {
      case 'AMBAR': return 'text-yellow-500';
      case 'BRANCO': return 'text-slate-100';
      case 'VERDE': return 'text-emerald-400';
      default: return 'text-yellow-500';
    }
  };

  const handleToggleSimultaneousDepartures = (checked: boolean) => {
    setFormData(prev => {
      if (!checked) {
        return { ...prev, simultaneous_departures: false };
      }

      const syncDayItems = (items: BusRoute['schedule']['weekdays']) => {
        const scopeMap = new Map<string, Map<string, { ida?: typeof items[number]; volta?: typeof items[number] }>>();
        items.forEach(item => {
          const scopeKey = item.section_name || '';
          if (!scopeMap.has(scopeKey)) scopeMap.set(scopeKey, new Map());
          const timeMap = scopeMap.get(scopeKey)!;
          const existing = timeMap.get(item.time) || {};
          if (item.direction === 'VOLTA') existing.volta = item;
          else existing.ida = item;
          timeMap.set(item.time, existing);
        });

        const merged: typeof items = [];
        scopeMap.forEach((timeMap, scopeKey) => {
          Array.from(timeMap.keys())
            .sort((a, b) => a.localeCompare(b))
            .forEach(time => {
              const pair = timeMap.get(time)!;
              const sym = pair.ida?.legend_symbol || pair.volta?.legend_symbol;
              const legText = pair.ida?.legend_text || pair.volta?.legend_text;
              merged.push({
                time,
                direction: 'IDA',
                section_name: scopeKey || undefined,
                destination: prev.destination || pair.ida?.destination || 'Ponto de Destino',
                ...(sym ? { legend_symbol: sym, legend_text: legText || '' } : {}),
              });
              merged.push({
                time,
                direction: 'VOLTA',
                section_name: scopeKey || undefined,
                origin: prev.origin || pair.volta?.origin || 'Ponto de Origem',
                ...(sym ? { legend_symbol: sym, legend_text: legText || '' } : {}),
              });
            });
        });

        return merged.sort((a, b) => a.time.localeCompare(b.time));
      };

      return {
        ...prev,
        simultaneous_departures: true,
        schedule: {
          weekdays: syncDayItems(prev.schedule?.weekdays || []),
          saturday: syncDayItems(prev.schedule?.saturday || []),
          sunday: syncDayItems(prev.schedule?.sunday || []),
        }
      };
    });
    addToast(
      checked
        ? 'Paradas Simultâneas ativadas: horários unificados para Ida e Volta e aplicados na exportação!'
        : 'Paradas Simultâneas desativadas: edição individual por sentido reativada.',
      checked ? 'success' : 'warning'
    );
  };

  const addTime = (dayType: 'weekdays' | 'saturday' | 'sunday') => {
    const time = newTimes[dayType];
    if (!time) return;

    const formattedTime = /^\d:\d{2}$/.test(time) ? `0${time}` : time;
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(formattedTime)) {
      addToast("Formato inválido. Use HH:MM", "error");
      return;
    }

    const currentSchedule = [...(formData.schedule?.[dayType] || [])];

    if (scheduleEntryMode === 'PASSAGEM') {
      const secName = passageSectionName.trim();
      const activeSection = secName
        ? (formData.sections || []).find(s => (s.name || '').trim() === secName)
        : undefined;
      const secOrigin = (activeSection?.origin || formData.origin || 'Ponto de Origem').trim();
      const secDest = (activeSection?.destination || formData.destination || 'Ponto de Destino').trim();
      const resolvedPointName = (passageLabel.trim() || (passagePoint === 'DESTINATION' ? secDest : secOrigin)).trim();

      const exists = currentSchedule.some(
        t =>
          isPassageEntry(t) &&
          t.time === formattedTime &&
          (t.section_name || '').trim() === secName &&
          ((t.passage_point || 'ORIGIN').toUpperCase() === passagePoint) &&
          ((String(t.direction || 'IDA').toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA') === passageDirection)
      );
      if (exists) {
        addToast(`Este horário de passagem já está cadastrado neste ponto (${passageDirection}).`, "warning");
        return;
      }

      const updated = [
        ...currentSchedule,
        {
          time: formattedTime,
          direction: passageDirection,
          entry_type: 'PASSAGEM' as const,
          section_name: secName || undefined,
          passage_point: passagePoint,
          point_name: resolvedPointName,
          origin: secOrigin,
          destination: secDest,
        }
      ].sort((a, b) => a.time.localeCompare(b.time));

      setFormData(prev => ({
        ...prev,
        schedule: { ...prev.schedule!, [dayType]: updated }
      }));
      setNewTimes(prev => ({ ...prev, [dayType]: '' }));
      return;
    }

    const scopeVal = selectedScope || undefined;
    const activeSection = scopeVal
      ? (formData.sections || []).find(s => (s.name || '').trim() === scopeVal.trim())
      : undefined;
    const effectiveOrigin = (activeSection?.origin || formData.origin || 'Ponto de Origem').trim();
    const effectiveDestination = (activeSection?.destination || formData.destination || 'Ponto de Destino').trim();

    if (formData.simultaneous_departures) {
      const hasIda = currentSchedule.some(t => !isPassageEntry(t) && t.time === formattedTime && t.direction === 'IDA' && t.section_name === scopeVal);
      const hasVolta = currentSchedule.some(t => !isPassageEntry(t) && t.time === formattedTime && t.direction === 'VOLTA' && t.section_name === scopeVal);
      if (hasIda && hasVolta) return;

      const updated = [...currentSchedule];
      if (!hasIda) {
        updated.push({
          time: formattedTime,
          direction: 'IDA',
          entry_type: 'SAIDA',
          section_name: scopeVal,
          origin: effectiveOrigin,
          destination: effectiveDestination
        });
      }
      if (!hasVolta) {
        updated.push({
          time: formattedTime,
          direction: 'VOLTA',
          entry_type: 'SAIDA',
          section_name: scopeVal,
          origin: effectiveDestination,
          destination: effectiveOrigin
        });
      }
      updated.sort((a, b) => a.time.localeCompare(b.time));
      setFormData(prev => ({
        ...prev,
        schedule: { ...prev.schedule!, [dayType]: updated }
      }));
      setNewTimes(prev => ({ ...prev, [dayType]: '' }));
      return;
    }

    if (currentSchedule.some(t => !isPassageEntry(t) && t.time === formattedTime && t.direction === selectedDirection && t.section_name === scopeVal)) return;

    const newSchedule = {
      ...formData.schedule!,
      [dayType]: [...currentSchedule, { 
        time: formattedTime, 
        direction: selectedDirection, 
        entry_type: 'SAIDA' as const,
        section_name: scopeVal,
        origin: selectedDirection === 'IDA' ? effectiveOrigin : effectiveDestination,
        destination: selectedDirection === 'IDA' ? effectiveDestination : effectiveOrigin
      }]
    };

    setFormData(prev => ({ ...prev, schedule: newSchedule }));
    setNewTimes(prev => ({ ...prev, [dayType]: '' }));
  };

  const addBulkTimes = (dayType: 'weekdays' | 'saturday' | 'sunday') => {
    const rawInput = bulkInput[dayType];
    if (!rawInput) return;

    const candidates = rawInput
      .split(/[\s,;\n]+/)
      .map(t => t.trim())
      .filter(Boolean);

    if (candidates.length === 0) {
      addToast("Nenhum horário detectado na entrada em massa.", "warning");
      return;
    }

    const currentSchedule = [...(formData.schedule?.[dayType] || [])];
    const updatedList = [...currentSchedule];
    let addedCount = 0;
    let formatError = false;

    if (scheduleEntryMode === 'PASSAGEM') {
      const secName = passageSectionName.trim();
      const activeSection = secName
        ? (formData.sections || []).find(s => (s.name || '').trim() === secName)
        : undefined;
      const secOrigin = (activeSection?.origin || formData.origin || 'Ponto de Origem').trim();
      const secDest = (activeSection?.destination || formData.destination || 'Ponto de Destino').trim();
      const resolvedPointName = (passageLabel.trim() || (passagePoint === 'DESTINATION' ? secDest : secOrigin)).trim();

      candidates.forEach(time => {
        let formattedTime = time;
        if (/^\d:\d{2}$/.test(formattedTime)) formattedTime = `0${formattedTime}`;
        if (/^([01]\d|2[0-3]):([0-5]\d)$/.test(formattedTime)) {
          const exists = updatedList.some(
            t =>
              isPassageEntry(t) &&
              t.time === formattedTime &&
              (t.section_name || '').trim() === secName &&
              ((t.passage_point || 'ORIGIN').toUpperCase() === passagePoint) &&
              ((String(t.direction || 'IDA').toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA') === passageDirection)
          );
          if (!exists) {
            updatedList.push({
              time: formattedTime,
              direction: passageDirection,
              entry_type: 'PASSAGEM',
              section_name: secName || undefined,
              passage_point: passagePoint,
              point_name: resolvedPointName,
              origin: secOrigin,
              destination: secDest,
            });
            addedCount++;
          }
        } else {
          formatError = true;
        }
      });
    } else {
      const scopeVal = selectedScope || undefined;
      const activeSection = scopeVal
        ? (formData.sections || []).find(s => (s.name || '').trim() === scopeVal.trim())
        : undefined;
      const effectiveOrigin = (activeSection?.origin || formData.origin || 'Ponto de Origem').trim();
      const effectiveDestination = (activeSection?.destination || formData.destination || 'Ponto de Destino').trim();

      candidates.forEach(time => {
        let formattedTime = time;
        if (/^\d:\d{2}$/.test(formattedTime)) {
          formattedTime = `0${formattedTime}`;
        }

        if (/^([01]\d|2[0-3]):([0-5]\d)$/.test(formattedTime)) {
          if (formData.simultaneous_departures) {
            let addedThisTime = false;
            if (!updatedList.some(t => !isPassageEntry(t) && t.time === formattedTime && t.direction === 'IDA' && t.section_name === scopeVal)) {
              updatedList.push({
                time: formattedTime,
                direction: 'IDA',
                entry_type: 'SAIDA',
                section_name: scopeVal,
                origin: effectiveOrigin,
                destination: effectiveDestination
              });
              addedThisTime = true;
            }
            if (!updatedList.some(t => !isPassageEntry(t) && t.time === formattedTime && t.direction === 'VOLTA' && t.section_name === scopeVal)) {
              updatedList.push({
                time: formattedTime,
                direction: 'VOLTA',
                entry_type: 'SAIDA',
                section_name: scopeVal,
                origin: effectiveDestination,
                destination: effectiveOrigin
              });
              addedThisTime = true;
            }
            if (addedThisTime) addedCount++;
          } else if (!updatedList.some(t => !isPassageEntry(t) && t.time === formattedTime && t.direction === selectedDirection && t.section_name === scopeVal)) {
            updatedList.push({
              time: formattedTime,
              direction: selectedDirection,
              entry_type: 'SAIDA',
              section_name: scopeVal,
              origin: selectedDirection === 'IDA' ? effectiveOrigin : effectiveDestination,
              destination: selectedDirection === 'IDA' ? effectiveDestination : effectiveOrigin
            });
            addedCount++;
          }
        } else {
          formatError = true;
        }
      });
    }

    if (addedCount > 0) {
      const newSchedule = {
        ...formData.schedule!,
        [dayType]: updatedList.sort((a, b) => a.time.localeCompare(b.time))
      };
      setFormData(prev => ({ ...prev, schedule: newSchedule }));
      setBulkInput(prev => ({ ...prev, [dayType]: '' }));
      setShowBulk(prev => ({ ...prev, [dayType]: false }));
      addToast(`${addedCount} horário(s) adicionado(s) em massa!`, "success");
    } else {
      if (formatError) {
        addToast("Formato inválido encontrado nos horários informados. Use HH:MM separados por espaço/vírgula.", "error");
      } else {
        addToast("Nenhum horário novo ou válido foi adicionado.", "warning");
      }
    }
  };

  const handleAddSection = () => {
    const nameInput = document.getElementById('new-section-name') as HTMLInputElement;
    const originInput = document.getElementById('sec-origin') as HTMLInputElement;
    const destInput = document.getElementById('sec-dest') as HTMLInputElement;
    
    const name = nameInput?.value.trim();
    if (!name) {
        addToast("Informe o nome da seção", "warning");
        return;
    }
    
    const newSection: RouteSection = {
        name,
        origin: originInput?.value.trim() || formData.origin?.trim() || '',
        destination: destInput?.value.trim() || formData.destination?.trim() || '',
        price: toNum(formData.price)
    };
    
    setFormData(prev => ({ ...prev, sections: [...(prev.sections || []), newSection] }));
    if (nameInput) nameInput.value = '';
  };

  const handleStartEditSection = (idx: number) => {
    const target = (formData.sections || [])[idx];
    if (!target) return;
    setEditingSectionIdx(idx);
    setSectionDraft({
      name: target.name || '',
      origin: target.origin || '',
      destination: target.destination || '',
      price: toNum(target.price)
    });
  };

  const handleCancelEditSection = () => {
    setEditingSectionIdx(null);
  };

  const handleSaveEditSection = () => {
    if (editingSectionIdx === null) return;
    const target = (formData.sections || [])[editingSectionIdx];
    if (!target) {
      setEditingSectionIdx(null);
      return;
    }

    const cleanName = sectionDraft.name.trim();
    if (!cleanName) {
      addToast("Informe o nome da seção", "warning");
      return;
    }

    const cleanOrigin = sectionDraft.origin.trim() || formData.origin?.trim() || '';
    const cleanDest = sectionDraft.destination.trim() || formData.destination?.trim() || '';
    const oldName = (target.name || '').trim();
    const renameOccurred = oldName.length > 0 && oldName !== cleanName;
    const endpointsChanged =
      (target.origin || '').trim() !== cleanOrigin || (target.destination || '').trim() !== cleanDest;

    const updatedSection: RouteSection = {
      ...target,
      name: cleanName,
      origin: cleanOrigin,
      destination: cleanDest,
      price: toNum(sectionDraft.price)
    };

    setFormData(prev => {
      const nextSections = [...(prev.sections || [])];
      nextSections[editingSectionIdx] = updatedSection;

      if (!renameOccurred && !endpointsChanged) {
        return { ...prev, sections: nextSections };
      }

      const oldOrigin = (target.origin || '').trim();
      const oldDest = (target.destination || '').trim();
      const migrateDay = (arr: any[] | undefined) =>
        (arr || []).map(item => {
          if (!item || typeof item.section_name !== 'string' || item.section_name.trim() !== oldName) {
            return item;
          }
          if (isPassageEntry(item)) {
            const pt: PassagePointRef = String(item.passage_point || 'ORIGIN').toUpperCase() === 'DESTINATION' ? 'DESTINATION' : 'ORIGIN';
            const oldRef = pt === 'DESTINATION' ? oldDest : oldOrigin;
            const newRef = pt === 'DESTINATION' ? cleanDest : cleanOrigin;
            const shouldUpdatePtName = !item.point_name || item.point_name.trim() === oldRef;
            return {
              ...item,
              section_name: cleanName,
              origin: cleanOrigin,
              destination: cleanDest,
              point_name: shouldUpdatePtName ? newRef : item.point_name,
            };
          }
          const isVolta = String(item.direction || '').toUpperCase() === 'VOLTA';
          return {
            ...item,
            section_name: cleanName,
            origin: isVolta ? cleanDest : cleanOrigin,
            destination: isVolta ? cleanOrigin : cleanDest
          };
        });

      let nextLayoutConfig = prev.schedule_layout_config;
      if (nextLayoutConfig && Array.isArray(nextLayoutConfig.blocks) && renameOccurred) {
        const oldIds = [
          { oldId: makePassageBlockId(oldName, 'ORIGIN', 'IDA'), newId: makePassageBlockId(cleanName, 'ORIGIN', 'IDA') },
          { oldId: makePassageBlockId(oldName, 'ORIGIN', 'VOLTA'), newId: makePassageBlockId(cleanName, 'ORIGIN', 'VOLTA') },
          { oldId: makePassageBlockId(oldName, 'DESTINATION', 'IDA'), newId: makePassageBlockId(cleanName, 'DESTINATION', 'IDA') },
          { oldId: makePassageBlockId(oldName, 'DESTINATION', 'VOLTA'), newId: makePassageBlockId(cleanName, 'DESTINATION', 'VOLTA') },
        ];
        nextLayoutConfig = {
          ...nextLayoutConfig,
          blocks: nextLayoutConfig.blocks.map(b => {
            if (b.kind !== 'PASSAGEM') return b;
            const match = oldIds.find(m => m.oldId === b.id);
            if (match) {
              return { ...b, id: match.newId, section_name: cleanName };
            }
            return b;
          }),
        };
      }

      return {
        ...prev,
        sections: nextSections,
        ...(nextLayoutConfig ? { schedule_layout_config: nextLayoutConfig } : {}),
        schedule: {
          weekdays: migrateDay(prev.schedule?.weekdays),
          saturday: migrateDay(prev.schedule?.saturday),
          sunday: migrateDay(prev.schedule?.sunday)
        }
      };
    });

    if (renameOccurred && selectedScope && selectedScope.trim() === oldName) {
      setSelectedScope(cleanName);
    }
    if (renameOccurred && passageSectionName && passageSectionName.trim() === oldName) {
      setPassageSectionName(cleanName);
    }
    if (renameOccurred && editingPassageGroupId) {
      const prefix = `passagem::${oldName || '__route__'}::`;
      if (editingPassageGroupId.startsWith(prefix)) {
        setEditingPassageGroupId(editingPassageGroupId.replace(prefix, `passagem::${cleanName || '__route__'}::`));
      }
    }

    setEditingSectionIdx(null);
    addToast("Seção atualizada com sucesso!", "success");
  };

  const migrateEditingPassageGroup = (updates: {
    passage_point?: PassagePointRef;
    direction?: 'IDA' | 'VOLTA';
    resetPointName?: boolean;
  }) => {
    const activeGroup = editingPassageGroupId
      ? formPassageGroups.find(pg => pg.id === editingPassageGroupId)
      : undefined;

    if (!activeGroup) {
      if (updates.direction) setPassageDirection(updates.direction);
      if (updates.passage_point) {
        setPassagePoint(updates.passage_point);
        if (updates.resetPointName) setPassageLabel('');
      }
      return;
    }

    const nextSection = activeGroup.section_name;
    const nextPoint: PassagePointRef = updates.passage_point || activeGroup.passage_point;
    const nextDirection: 'IDA' | 'VOLTA' = updates.direction || activeGroup.direction;
    const nextGroupId = makePassageBlockId(nextSection, nextPoint, nextDirection);

    if (nextGroupId === activeGroup.id) {
      setPassagePoint(nextPoint);
      setPassageDirection(nextDirection);
      return;
    }

    const conflict = formPassageGroups.find(pg => pg.id === nextGroupId);
    if (conflict) {
      const ptText = nextPoint === 'DESTINATION' ? 'Destino' : 'Origem';
      addToast(
        `Já existe uma passagem cadastrada para ${conflict.point_name} (${ptText} • ${nextDirection}).`,
        'warning'
      );
      return;
    }

    const secObj = nextSection
      ? (formData.sections || []).find(s => (s.name || '').trim() === nextSection)
      : undefined;
    const defaultPointName = nextPoint === 'DESTINATION'
      ? String(secObj?.destination || formData.destination || 'Destino').trim()
      : String(secObj?.origin || formData.origin || 'Origem').trim();
    const nextPointName = updates.resetPointName
      ? defaultPointName
      : (passageLabel.trim() || activeGroup.point_name || defaultPointName);

    const migrateDay = (list?: any[]) =>
      (list || []).map(item => {
        if (!isPassageEntry(item)) return item;
        const itemSec = String(item.section_name || '').trim();
        const itemPt: PassagePointRef =
          String(item.passage_point || 'ORIGIN').toUpperCase() === 'DESTINATION' ? 'DESTINATION' : 'ORIGIN';
        const itemDir: 'IDA' | 'VOLTA' =
          String(item.direction || 'IDA').toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA';
        if (
          itemSec === activeGroup.section_name &&
          itemPt === activeGroup.passage_point &&
          itemDir === activeGroup.direction
        ) {
          return {
            ...item,
            passage_point: nextPoint,
            direction: nextDirection,
            point_name: nextPointName,
          };
        }
        return item;
      });

    let nextLayoutConfig = formData.schedule_layout_config;
    if (nextLayoutConfig && Array.isArray(nextLayoutConfig.blocks)) {
      nextLayoutConfig = {
        ...nextLayoutConfig,
        blocks: nextLayoutConfig.blocks.map(b => {
          if (b.kind !== 'PASSAGEM' || b.id !== activeGroup.id) return b;
          return {
            ...b,
            id: nextGroupId,
            passage_point: nextPoint,
            direction: nextDirection,
            section_name: nextSection,
            label: `Passagem: ${nextPointName}`,
          };
        }),
      };
      if (editingId) {
        saveRouteLayoutConfigLocal(editingId, nextLayoutConfig);
      }
    }

    setFormData(prev => ({
      ...prev,
      ...(nextLayoutConfig ? { schedule_layout_config: nextLayoutConfig } : {}),
      schedule: {
        weekdays: migrateDay(prev.schedule?.weekdays),
        saturday: migrateDay(prev.schedule?.saturday),
        sunday: migrateDay(prev.schedule?.sunday),
      },
    }));

    setPassageSectionName(nextSection);
    setPassagePoint(nextPoint);
    setPassageDirection(nextDirection);
    setPassageLabel(nextPointName);
    setEditingPassageGroupId(nextGroupId);

    const ptLabel = nextPoint === 'DESTINATION' ? 'Destino' : 'Origem';
    addToast(`Passagem atualizada para ${nextPointName} (${ptLabel} • ${nextDirection}).`, 'success');
  };

  const removeTime = (
    dayType: 'weekdays' | 'saturday' | 'sunday',
    time: string,
    direction: 'IDA' | 'VOLTA',
    section_name?: string,
    entry_type?: ScheduleEntryType,
    passage_point?: PassagePointRef
  ) => {
    const currentSchedule = formData.schedule?.[dayType] || [];
    const targetIsPassage = entry_type === 'PASSAGEM';
    const newSchedule = {
      ...formData.schedule!,
      [dayType]: currentSchedule.filter(t => {
        if (targetIsPassage) {
          return !(
            isPassageEntry(t) &&
            t.time === time &&
            (t.section_name || '').trim() === (section_name || '').trim() &&
            String(t.passage_point || 'ORIGIN').toUpperCase() === (passage_point || 'ORIGIN') &&
            ((String(t.direction || 'IDA').toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA') === direction)
          );
        }
        if (isPassageEntry(t)) return true;
        if (formData.simultaneous_departures) {
          return !(t.time === time && (t.section_name || '') === (section_name || ''));
        }
        return !(t.time === time && t.direction === direction && t.section_name === section_name);
      })
    };
    setFormData({ ...formData, schedule: newSchedule });
  };

  const handleClearDayTimes = async (dayType: 'weekdays' | 'saturday' | 'sunday') => {
    const currentSchedule = formData.schedule?.[dayType] || [];
    const isPassageMode = scheduleEntryMode === 'PASSAGEM';
    const scopeVal = isPassageMode ? passageSectionName.trim() : (selectedScope || '');
    const matchingItems = currentSchedule.filter(t => {
      if (isPassageMode) {
        return (
          isPassageEntry(t) &&
          (t.section_name || '').trim() === scopeVal &&
          String(t.passage_point || 'ORIGIN').toUpperCase() === passagePoint &&
          ((String(t.direction || 'IDA').toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA') === passageDirection)
        );
      }
      return !isPassageEntry(t) && (t.section_name || '') === scopeVal;
    });
    if (matchingItems.length === 0) return;

    const dayLabel =
      dayType === 'weekdays' ? 'Dias Úteis' : dayType === 'saturday' ? 'Sábados' : 'Domingos';
    const scopeText = isPassageMode
      ? ` nas passagens (${scopeVal || 'Rota Integral'} — ${passagePoint === 'DESTINATION' ? 'Destino' : 'Origem'} — ${passageDirection})`
      : scopeVal
        ? ` na seção "${scopeVal}"`
        : '';
    const uniqueCount = !isPassageMode && formData.simultaneous_departures
      ? new Set(matchingItems.map(i => i.time)).size
      : matchingItems.length;

    const ok = await confirm({
      title: `Apagar horários de ${dayLabel}`,
      message: `Tem certeza que deseja apagar todos os ${uniqueCount} horário(s) cadastrado(s) em ${dayLabel}${scopeText}?`,
      confirmText: 'Apagar Todos',
      type: 'danger'
    });
    if (!ok) return;

    const remainingDayItems = currentSchedule.filter(t => {
      if (isPassageMode) {
        return !(
          isPassageEntry(t) &&
          (t.section_name || '').trim() === scopeVal &&
          String(t.passage_point || 'ORIGIN').toUpperCase() === passagePoint &&
          ((String(t.direction || 'IDA').toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA') === passageDirection)
        );
      }
      return isPassageEntry(t) || (t.section_name || '') !== scopeVal;
    });
    const nextSchedule = {
      weekdays: [...(formData.schedule?.weekdays || [])],
      saturday: [...(formData.schedule?.saturday || [])],
      sunday: [...(formData.schedule?.sunday || [])],
      [dayType]: remainingDayItems
    };

    const updatedLegends = buildLegendEntriesFromSchedule(nextSchedule, routeLegends);

    if (formData.id) {
      try {
        localStorage.setItem(`consimp_route_legends_${formData.id}`, JSON.stringify(updatedLegends));
      } catch {
        // ignore
      }
    }

    setFormData(prev => ({
      ...prev,
      schedule: nextSchedule,
      route_legends: updatedLegends
    }));

    addToast(`Todos os horários de ${dayLabel}${scopeText} foram removidos.`, 'warning');
  };

  const handleCurrencyChange = (value: string, field: keyof BusRoute) => {
    const numericValue = value.replace(/\D/g, '');
    const floatValue = (parseFloat(numericValue) || 0) / 100;
    setFormData({ ...formData, [field]: floatValue });
  };

  const formatCurrencyValue = (value: number | string | undefined) => {
    return toNum(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  };

  const handleOpenModal = (route?: BusRoute, defaultTab: ModalTab = 'geral') => {
    setErrors(new Set());
    setFormError(null);
    setSelectedScope('');
    setScheduleEntryMode('SAIDA');
    setPassageSectionName('');
    setPassagePoint('ORIGIN');
    setPassageLabel('');
    setEditingPassageGroupId(null);
    setShowLayoutOrganizer(false);
    setShowAllScopes(false);
    setEditingSectionIdx(null);
    setCollapsedDays({ weekdays: false, saturday: false, sunday: false });
    if (route) {
        setEditingId(route.id);
        let resolvedSimultaneous = Boolean(route.simultaneous_departures);
        if (!resolvedSimultaneous && route.id) {
          try {
            if (localStorage.getItem(`consimp_route_simultaneous_${route.id}`) === 'true') {
              resolvedSimultaneous = true;
            }
          } catch {}
        }
        let resolvedObservations = typeof route.schedule_observations === 'string' ? route.schedule_observations : '';
        if (!resolvedObservations && route.id) {
          try {
            const savedObs = localStorage.getItem(`consimp_route_observations_${route.id}`);
            if (savedObs) resolvedObservations = savedObs;
          } catch {}
        }
        const resolvedAutuante = resolveRouteAutuanteName(route);
        const resolvedLayoutConfig = loadRouteLayoutConfig(route.id, route.schedule_layout_config) as ScheduleLayoutConfig | undefined;
        const data = { 
          ...initialForm, 
          ...route,
          empresa_autuante: resolvedAutuante || route.empresa_autuante || '',
          price: toNum(route.price),
          toll: toNum(route.toll),
          boarding_fee: toNum(route.boarding_fee),
          fees: toNum(route.fees),
          duration_minutes: toNum(route.duration_minutes),
          exibir_codigo_letreiro: route.exibir_codigo_letreiro ?? false,
          simultaneous_departures: resolvedSimultaneous,
          schedule_observations: resolvedObservations,
          ...(resolvedLayoutConfig ? { schedule_layout_config: resolvedLayoutConfig } : {}),
          sections: (route.sections || [])
            .filter((s: any) => s && !s.__route_meta__ && (s.name || s.origin || s.destination))
            .map((s: any) => ({ ...s, price: toNum(s.price) }))
        };
        setFormData(data);
        if (route.letreiro_cor) {
          setPanelLedColor(route.letreiro_cor);
        } else {
          try {
            const saved = localStorage.getItem('vialivre_letreiro_custom_color');
            if (saved) setPanelLedColor(saved);
          } catch {}
        }

        // Carrega legendas vinculadas (mesclando localStorage, route_legends e route.schedule)
        try {
          const saved = localStorage.getItem(`consimp_route_legends_${route.id}`);
          const parsed = saved ? JSON.parse(saved) : [];
          const hasStoredEntries = Array.isArray(parsed) && parsed.length > 0;
          const hasRouteEntries = Array.isArray(route.route_legends) && route.route_legends.length > 0;
          const storedEntries: any[] = [
            ...(Array.isArray(route.route_legends) ? route.route_legends : []),
            ...(Array.isArray(parsed) ? parsed : []),
          ];

          if (hasStoredEntries || hasRouteEntries) {
            const syncedSched = {
              weekdays: [...(data.schedule?.weekdays || [])],
              saturday: [...(data.schedule?.saturday || [])],
              sunday: [...(data.schedule?.sunday || [])],
            };
            (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
              syncedSched[day] = syncedSched[day].map((item: any) => {
                const itemDir = item.direction === 'VOLTA' ? 'volta' : 'ida';
                const matched = storedEntries.find((l: any) =>
                  l?.day === day &&
                  matchesLegendDirection(l.direction, itemDir, resolvedSimultaneous) &&
                  getLegendTimesList(l).includes(item.time)
                );
                if (matched && matched.symbol) {
                  return {
                    ...item,
                    legend_symbol: String(matched.symbol).trim(),
                    legend_text: String(matched.text || '').trim(),
                  };
                }
                return item;
              });
            });
            data.schedule = syncedSched;
            setFormData(data);
          }

          const cleanMap = new Map<string, { id: string; symbol: string; text: string }>();

          // 1. Extrai dos horários cadastrados na rota
          (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
            (data.schedule?.[day as keyof typeof data.schedule] || []).forEach((item: any) => {
              if (item.legend_symbol) {
                const sym = item.legend_symbol.trim();
                const key = sym.toLowerCase();
                if (!cleanMap.has(key)) {
                  cleanMap.set(key, {
                    id: `leg_${key}`,
                    symbol: sym,
                    text: item.legend_text || ''
                  });
                } else if (item.legend_text && !cleanMap.get(key)!.text) {
                  cleanMap.get(key)!.text = item.legend_text;
                }
              }
            });
          });

          // 2. Mescla com legendas do route_legends e storage
          storedEntries.forEach((l: any) => {
            if (l && l.symbol) {
              const sym = String(l.symbol).trim();
              const key = sym.toLowerCase();
              if (!cleanMap.has(key)) {
                cleanMap.set(key, {
                  id: l.id || `leg_${key}`,
                  symbol: sym,
                  text: l.text || ''
                });
              } else if (l.text && !cleanMap.get(key)!.text) {
                cleanMap.get(key)!.text = l.text;
              }
            }
          });

          setRouteLegends(Array.from(cleanMap.values()));
        } catch {
          setRouteLegends([]);
        }
    } else {
        setEditingId(null);
        setFormData(initialForm);
        setRouteLegends([]);
    }
    setActiveTab(defaultTab);
    setIsModalOpen(true);
  };

  const handleSaveLegendForMultiTimes = (
    symbol: string,
    text: string,
    selectedTimesByDay: Record<'weekdays' | 'saturday' | 'sunday', string[]>,
    originalSymbol?: string,
    selectedTimesByDayDir?: DirectionalDayTimes
  ) => {
    const cleanSym = symbol.trim();
    const cleanText = text.trim();
    const origSym = originalSymbol?.trim();
    const cleanOrigKey = origSym ? origSym.toLowerCase() : null;
    const cleanNewKey = cleanSym.toLowerCase();

    let appliedCount = 0;

    let updatedScheduleSnapshot: BusRoute['schedule'] | undefined;

    setFormData(prev => {
      const nextSchedule = {
        weekdays: [...(prev.schedule?.weekdays || [])],
        saturday: [...(prev.schedule?.saturday || [])],
        sunday: [...(prev.schedule?.sunday || [])]
      };

      (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
        const idaSet = new Set(
          selectedTimesByDayDir ? selectedTimesByDayDir[day]?.ida || [] : selectedTimesByDay[day] || []
        );
        const voltaSet = new Set(
          selectedTimesByDayDir ? selectedTimesByDayDir[day]?.volta || [] : selectedTimesByDay[day] || []
        );
        const list = [...nextSchedule[day]];
        const existingIdaTimes = new Set(list.filter(i => i.direction !== 'VOLTA').map(i => i.time));
        const existingVoltaTimes = new Set(list.filter(i => i.direction === 'VOLTA').map(i => i.time));

        // 1. Atualiza horários existentes respeitando cada sentido (ou unificado em Paradas Simultâneas)
        const updatedList = list.map(item => {
          const itemSymKey = item.legend_symbol ? item.legend_symbol.trim().toLowerCase() : null;
          const wasThisLegend = itemSymKey === cleanNewKey || (cleanOrigKey && itemSymKey === cleanOrigKey);
          const itemDir = item.direction === 'VOLTA' ? 'volta' : 'ida';
          const isSelected = prev.simultaneous_departures
            ? (idaSet.has(item.time) || voltaSet.has(item.time))
            : (itemDir === 'volta' ? voltaSet.has(item.time) : idaSet.has(item.time));

          if (isSelected) {
            appliedCount++;
            return {
              ...item,
              legend_symbol: cleanSym,
              legend_text: cleanText
            };
          } else if (wasThisLegend) {
            // Estava marcado com esta legenda, mas foi desmarcado no seletor: remove a legenda deste horário
            const copy = { ...item };
            delete copy.legend_symbol;
            delete copy.legend_text;
            return copy;
          }
          return item;
        });

        // 2. Adiciona horários customizados inseridos no seletor nos seus respectivos sentidos
        idaSet.forEach(t => {
          if (!existingIdaTimes.has(t)) {
            appliedCount++;
            updatedList.push({
              time: t,
              direction: 'IDA',
              section_name: selectedScope || undefined,
              destination: prev.destination || 'Ponto de Destino',
              legend_symbol: cleanSym,
              legend_text: cleanText
            });
          }
        });

        voltaSet.forEach(t => {
          if (!existingVoltaTimes.has(t)) {
            appliedCount++;
            updatedList.push({
              time: t,
              direction: 'VOLTA',
              section_name: selectedScope || undefined,
              origin: prev.origin || 'Ponto de Origem',
              legend_symbol: cleanSym,
              legend_text: cleanText
            });
          }
        });

        updatedList.sort((a, b) => a.time.localeCompare(b.time));
        nextSchedule[day] = updatedList;
      });

      updatedScheduleSnapshot = nextSchedule;
      return {
        ...prev,
        schedule: nextSchedule
      };
    });

    // Mantém exatamente uma definição por símbolo em routeLegends e sincroniza o localStorage completo
    setRouteLegends(prev => {
      const filtered = prev.filter(l => {
        const k = l.symbol.trim().toLowerCase();
        if (cleanOrigKey && k === cleanOrigKey && cleanOrigKey !== cleanNewKey) return false;
        if (k === cleanNewKey) return false;
        return true;
      });

      const nextList = [
        ...filtered,
        {
          id: `leg_${cleanNewKey}_${Date.now()}`,
          symbol: cleanSym,
          text: cleanText
        }
      ];

      if (formData.id) {
        try {
          const fullEntries = buildLegendEntriesFromSchedule(updatedScheduleSnapshot || formData.schedule, nextList);
          localStorage.setItem(`consimp_route_legends_${formData.id}`, JSON.stringify(fullEntries));
        } catch (e) {
          console.error(e);
        }
      }
      return nextList;
    });

    addToast(`Legenda [${cleanSym}] configurada para ${appliedCount} horário(s)!`, 'success');
  };

  const handleRemoveLegendFromSingleTime = (
    dayType: 'weekdays' | 'saturday' | 'sunday',
    time: string,
    direction?: 'IDA' | 'VOLTA',
    section_name?: string
  ) => {
    setFormData(prev => {
      const nextSchedule = {
        weekdays: [...(prev.schedule?.weekdays || [])],
        saturday: [...(prev.schedule?.saturday || [])],
        sunday: [...(prev.schedule?.sunday || [])]
      };

      nextSchedule[dayType] = nextSchedule[dayType].map(item => {
        const matchDirection = prev.simultaneous_departures || !direction || item.direction === direction;
        const matchSection = section_name === undefined || (item.section_name || '') === (section_name || '');
        if (item.time === time && matchDirection && matchSection) {
          const copy = { ...item };
          delete copy.legend_symbol;
          delete copy.legend_text;
          return copy;
        }
        return item;
      });

      if (prev.id) {
        try {
          const fullEntries = buildLegendEntriesFromSchedule(nextSchedule, routeLegends);
          localStorage.setItem(`consimp_route_legends_${prev.id}`, JSON.stringify(fullEntries));
        } catch (e) {
          console.error(e);
        }
      }

      return {
        ...prev,
        schedule: nextSchedule
      };
    });

    addToast(`Legenda desvinculada do horário ${time}.`, 'warning');
  };

  const handleRemoveLegendFromMultiTimes = (
    symbol: string,
    targetDay?: 'weekdays' | 'saturday' | 'sunday',
    targetTime?: string
  ) => {
    const cleanSymKey = symbol.trim().toLowerCase();
    let nextScheduleSnapshot: BusRoute['schedule'] | undefined;

    setFormData(prev => {
      const nextSchedule = {
        weekdays: [...(prev.schedule?.weekdays || [])],
        saturday: [...(prev.schedule?.saturday || [])],
        sunday: [...(prev.schedule?.sunday || [])]
      };

      (['weekdays', 'saturday', 'sunday'] as const).forEach(day => {
        nextSchedule[day] = nextSchedule[day].map(item => {
          const itemSymKey = item.legend_symbol ? item.legend_symbol.trim().toLowerCase() : '';
          const matchSym = itemSymKey === cleanSymKey;

          const shouldRemove = targetTime && targetDay
            ? (day === targetDay && item.time === targetTime)
            : matchSym;

          if (shouldRemove && item.legend_symbol) {
            const copy = { ...item };
            delete copy.legend_symbol;
            delete copy.legend_text;
            return copy;
          }
          return item;
        });
      });

      nextScheduleSnapshot = nextSchedule;
      return {
        ...prev,
        schedule: nextSchedule
      };
    });

    if (!targetTime) {
      setRouteLegends(prev => {
        const nextList = prev.filter(l => l.symbol.trim().toLowerCase() !== cleanSymKey);
        if (formData.id) {
          try {
            const fullEntries = buildLegendEntriesFromSchedule(nextScheduleSnapshot || formData.schedule, nextList);
            localStorage.setItem(`consimp_route_legends_${formData.id}`, JSON.stringify(fullEntries));
          } catch (e) {
            console.error(e);
          }
        }
        return nextList;
      });
      addToast(`Legenda [${symbol}] removida de todos os horários da rota.`, 'warning');
    } else {
      addToast(`Legenda [${symbol}] removida do horário ${targetTime}.`, 'warning');
    }
  };

  const handleSaveLegendForTime = (
    dayType: 'weekdays' | 'saturday' | 'sunday',
    time: string,
    direction: 'IDA' | 'VOLTA',
    section_name: string | undefined,
    symbol: string,
    text: string
  ) => {
    const dirMap = createEmptyDirectionalDayTimes();
    const dirKey = direction === 'VOLTA' ? 'volta' : 'ida';
    dirMap[dayType][dirKey] = [time];
    handleSaveLegendForMultiTimes(
      symbol,
      text,
      {
        weekdays: dayType === 'weekdays' ? [time] : [],
        saturday: dayType === 'saturday' ? [time] : [],
        sunday: dayType === 'sunday' ? [time] : []
      },
      symbol,
      dirMap
    );
  };

  const handleRemoveLegendFromTime = (
    dayType: 'weekdays' | 'saturday' | 'sunday',
    time: string,
    direction: 'IDA' | 'VOLTA',
    section_name: string | undefined
  ) => {
    handleRemoveLegendFromSingleTime(dayType, time, direction, section_name);
  };

  const fieldClass = (field: string, defaultBorder = 'border-yellow-400') =>
    `w-full px-5 py-4 border-2 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100 outline-none transition-all ${
      errors.has(field) ? 'border-red-500 ring-2 ring-red-500/20' : defaultBorder
    }`;

  const handleSave = () => {
    const isInterOrRoad = formData.route_type === 'RODOVIARIA' || formData.route_type === 'INTERMUNICIPAL';
    const result = collectMissingFields([
      ...(companies.length > 0 ? [
        { key: 'company_id', label: 'Empresa Operadora', valid: !!formData.company_id },
        { key: 'empresa_autuante_id', label: 'Empresa Autuante na Rota', valid: !!(formData.empresa_autuante_id || formData.company_id) },
      ] : []),
      { key: 'prefixo_linha', label: 'Cód. Linha', valid: !!formData.prefixo_linha?.trim() },
      { key: 'route_type', label: 'Tipo de Estrada/Serviço', valid: !!formData.route_type?.trim() },
      { key: 'origin', label: 'Ponto de Origem', valid: !!formData.origin?.trim() },
      { key: 'destination', label: 'Ponto de Destino', valid: !!formData.destination?.trim() },
      { key: 'price', label: 'Tarifa Base R$ (maior que R$ 0,00)', valid: isPositiveNumber(formData.price) },
      ...(isInterOrRoad ? [
        { key: 'origin_station_id', label: 'Rodoviária de Origem', valid: !!formData.origin_station_id?.trim() },
        { key: 'origin_station_platform', label: 'Plataforma Origem', valid: !!formData.origin_station_platform?.trim() },
        { key: 'destination_station_id', label: 'Rodoviária de Destino', valid: !!formData.destination_station_id?.trim() },
        { key: 'destination_station_platform', label: 'Plataforma Destino', valid: !!formData.destination_station_platform?.trim() },
      ] : [])
    ]);

    if (!result.isValid) {
      setErrors(result.errors);
      const msg = `Preencha todos os campos obrigatórios: ${result.missingLabels.join(', ')}.`;
      setFormError(msg);
      setActiveTab('geral');
      addToast(msg, "error");
      return;
    }

    setErrors(new Set());
    setFormError(null);

    const selectedAutuante = companies.find(c => c.id === (formData.empresa_autuante_id || formData.company_id));
    const autuanteName = selectedAutuante?.nome_fantasia || selectedAutuante?.name || formData.empresa_autuante || '';
    const cleanSections = (formData.sections || []).filter((s: any) => s && !s.__route_meta__ && (s.name || s.origin || s.destination));
    const isSimultaneous = Boolean(formData.simultaneous_departures);
    const builtFromSchedule = buildLegendEntriesFromSchedule(formData.schedule, routeLegends);
    const existingExtraEntries = Array.isArray(formData.route_legends) ? formData.route_legends : [];
    const symbolsWithScheduleTimes = new Set(
      builtFromSchedule
        .filter(e => getLegendTimesList(e).length > 0)
        .map(e => e.symbol.trim().toLowerCase())
    );
    const preservedTimedExtras = existingExtraEntries.filter((e: any) => {
      if (!e?.symbol) return false;
      const symKey = String(e.symbol).trim().toLowerCase();
      return !symbolsWithScheduleTimes.has(symKey) &&
        routeLegends.some(rl => rl.symbol.trim().toLowerCase() === symKey) &&
        getLegendTimesList(e).length > 0;
    });
    const preservedSymKeys = new Set(preservedTimedExtras.map((e: any) => String(e.symbol).trim().toLowerCase()));
    const finalRouteLegends = [
      ...builtFromSchedule.filter(e => !preservedSymKeys.has(e.symbol.trim().toLowerCase())),
      ...preservedTimedExtras
    ];

    const cleanedObservations = (formData.schedule_observations || '').trim();
    const route = { 
      ...formData,
      prefixo_linha: formData.prefixo_linha?.trim() || '',
      origin: formData.origin?.trim() || '',
      destination: formData.destination?.trim() || '',
      estimated_travel_time_text: formData.estimated_travel_time_text?.trim() || '',
      letreiro_cor: panelLedColor,
      display_main_color: panelLedColor,
      letreiro_principal_cor: panelLedColor,
      sections: cleanSections,
      empresa_autuante_id: formData.empresa_autuante_id || formData.company_id,
      empresa_autuante: autuanteName,
      simultaneous_departures: isSimultaneous,
      route_legends: finalRouteLegends,
      schedule_observations: cleanedObservations,
      ...(formData.schedule_layout_config ? { schedule_layout_config: formData.schedule_layout_config } : {})
    } as BusRoute;
    if (editingId) {
      try {
        localStorage.setItem(`consimp_route_simultaneous_${editingId}`, String(isSimultaneous));
        localStorage.setItem(`consimp_route_legends_${editingId}`, JSON.stringify(finalRouteLegends));
        localStorage.setItem(`consimp_route_observations_${editingId}`, cleanedObservations);
        if (formData.schedule_layout_config) {
          saveRouteLayoutConfigLocal(editingId, formData.schedule_layout_config);
        }
      } catch {}
      onUpdateRoute({ ...route, id: editingId });
    } else {
      onAddRoute(route);
    }
    setIsModalOpen(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center bg-white dark:bg-zinc-900 p-4 sm:p-8 rounded-2xl sm:rounded-[2.5rem] border-2 border-yellow-400 gap-4">
        <div className="flex-1 w-full min-w-0">
            <h2 className="text-2xl sm:text-3xl font-black text-slate-800 dark:text-zinc-100 uppercase italic">Gestão de Itinerários</h2>
            <p className="text-xs font-bold text-slate-400 uppercase mt-1">Consulte e gerencie itinerários cadastrados por linha, destino ou empresa atuante</p>
            
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mt-5">
              <div className="relative flex-1">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input 
                  type="text" 
                  placeholder="Buscar por linha, destino ou empresa atuante..." 
                  className="w-full pl-12 pr-10 py-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-800 border-2 border-yellow-400 text-xs font-bold outline-none dark:text-zinc-100 shadow-inner" 
                  value={searchTerm} 
                  onChange={e => setSearchTerm(e.target.value)} 
                />
                {searchTerm && (
                  <button 
                    type="button" 
                    onClick={() => setSearchTerm('')} 
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-white p-1"
                    title="Limpar busca"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>

              {/* Seletor de Consulta por Empresa Atuante */}
              <div className="relative min-w-[240px] sm:max-w-xs">
                <Building2 className="absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-500 pointer-events-none z-10" size={18} />
                <SearchableSelect
                  value={selectedAutuanteFilter}
                  onChange={(val) => setSelectedAutuanteFilter(val)}
                  buttonClassName="w-full pl-10 pr-3 py-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-800 border-2 border-yellow-400 text-xs font-bold outline-none text-slate-800 dark:text-zinc-100 shadow-inner cursor-pointer"
                  placeholder={`Todas as Empresas Atuantes (${routes.length})`}
                  emptyOptionLabel={`Todas as Empresas Atuantes (${routes.length})`}
                  searchPlaceholder="Pesquisar empresa por nome, razão social ou CNPJ..."
                  allowClear
                  options={distinctAutuanteCompanies.map(item => {
                    const comp = companies.find(c => c.id === item.value);
                    return {
                      value: item.value,
                      label: item.label,
                      sublabel: [comp?.razao_social, comp?.cnpj].filter(Boolean).join(' • ') || undefined,
                      searchText: buildSearchText(item.label, comp?.nome_fantasia, comp?.name, comp?.razao_social, comp?.cnpj)
                    };
                  })}
                />
              </div>
            </div>

            <div className="mt-3">
              <QuickStatusFilterBar
                value={statusFilter}
                onChange={setStatusFilter}
                counts={routeStatusCounts}
                compact
              />
            </div>

            {/* Badges de Filtros Ativos */}
            {(selectedAutuanteFilter || searchTerm || isLegendAuditActive || statusFilter !== 'ALL') && (
              <div className="flex flex-wrap items-center gap-2 mt-3 pt-2">
                <span className="text-[10px] font-black uppercase text-slate-400">Filtrando:</span>
                {statusFilter !== 'ALL' && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 rounded-full font-black text-[10px] uppercase">
                    Status: {statusFilter === 'ACTIVE' ? 'Ativos' : 'Inativos'}
                    <button
                      type="button"
                      onClick={() => setStatusFilter('ALL')}
                      className="hover:text-red-500 ml-1"
                      title="Remover filtro de status"
                    >
                      <X size={12} />
                    </button>
                  </span>
                )}
                {selectedAutuanteFilter && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/30 rounded-full font-black text-[10px] uppercase">
                    <Building2 size={12} />
                    Empresa Atuante: {distinctAutuanteCompanies.find(a => a.value === selectedAutuanteFilter)?.label || selectedAutuanteFilter}
                    <button 
                      type="button" 
                      onClick={() => setSelectedAutuanteFilter('')} 
                      className="hover:text-red-500 ml-1"
                      title="Remover filtro"
                    >
                      <X size={12} />
                    </button>
                  </span>
                )}
                {searchTerm && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-yellow-400/20 text-yellow-800 dark:text-yellow-300 border border-yellow-400/40 rounded-full font-black text-[10px] uppercase">
                    <Search size={12} />
                    "{searchTerm}"
                    <button 
                      type="button" 
                      onClick={() => setSearchTerm('')} 
                      className="hover:text-red-500 ml-1"
                      title="Limpar busca"
                    >
                      <X size={12} />
                    </button>
                  </span>
                )}
                {isLegendAuditActive && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/40 rounded-full font-black text-[10px] uppercase">
                    <Tag size={12} />
                    Legenda: {selectedLegendSymbolFilter ? `[${selectedLegendSymbolFilter}]` : `"${legendSearchQuery}"`}
                    <button
                      type="button"
                      onClick={clearLegendAudit}
                      className="hover:text-red-500 ml-1"
                      title="Limpar filtro de legenda"
                    >
                      <X size={12} />
                    </button>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => { setSelectedAutuanteFilter(''); setSearchTerm(''); setStatusFilter('ALL'); clearLegendAudit(); }}
                  className="text-[10px] text-slate-400 hover:text-red-500 underline ml-2 cursor-pointer font-bold uppercase"
                >
                  Limpar filtros
                </button>
                <span className="text-slate-400 ml-auto font-mono text-[10px] font-bold">
                  {filteredRoutes.length} de {routes.length} itinerário(s)
                </span>
              </div>
            )}
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-3 w-full md:w-auto shrink-0">
          <button 
            onClick={() => handleOpenModal()} 
            className="w-full sm:w-auto justify-center bg-yellow-400 text-slate-900 px-6 sm:px-8 py-3.5 sm:py-4 rounded-2xl font-black uppercase text-[10px] shadow-xl border-2 border-slate-900 active:scale-95 transition-all flex items-center gap-2 shrink-0"
          >
            <Plus size={18}/> Novo Itinerário
          </button>
          <div className="flex flex-col gap-2.5 w-full sm:w-auto">
            <button 
              onClick={() => setIsBatchExportOpen(true)} 
              className="w-full justify-center bg-slate-900 text-yellow-400 hover:bg-black px-5 sm:px-6 py-3.5 sm:py-4 rounded-2xl font-black uppercase text-[10px] shadow-xl border-2 border-slate-800 active:scale-95 transition-all flex items-center gap-2 shrink-0"
              title="Exportar várias rotas em arquivo compactado (ZIP)"
            >
              <FolderArchive size={18}/> Exportação em Lote (ZIP)
            </button>
            <button
              type="button"
              onClick={() => {
                setBatchObsInitialText('');
                setBatchObsInitialIds([]);
                setIsBatchObsOpen(true);
              }}
              className="w-full justify-center bg-blue-50 dark:bg-blue-950/50 text-[#08456c] dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 px-5 sm:px-6 py-3.5 sm:py-4 rounded-2xl font-black uppercase text-[10px] shadow-sm border-2 border-blue-200 dark:border-blue-800 active:scale-95 transition-all flex items-center gap-2 shrink-0 cursor-pointer"
              title="Adicionar ou atualizar observações em várias rotas ao mesmo tempo"
            >
              <FileText size={18} /> Observações em Lote
            </button>
          </div>
        </div>
      </div>

      {focusedRouteId ? (() => {
        const route = routes.find(r => r.id === focusedRouteId);
        if (!route) return null;
        const focusedObs = getResolvedRouteObservation(route);
        return (
          <motion.div 
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white dark:bg-zinc-900 p-8 md:p-12 rounded-[3rem] border-4 border-yellow-400 shadow-2xl space-y-8"
          >
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 pb-6 border-b-2 border-yellow-400/30">
              <div className="flex items-center gap-4">
                <div className="h-16 px-6 bg-slate-900 text-yellow-400 rounded-2xl flex items-center justify-center font-black text-2xl border-2 border-slate-800 shadow-lg">{route.prefixo_linha}</div>
                <div>
                  <div className="flex items-center flex-wrap gap-2">
                    <span className="text-[10px] font-black bg-yellow-400 text-slate-900 px-3 py-1 rounded-full uppercase">Modo de Foco Ativo</span>
                    {Boolean(focusedObs) && (
                      <span
                        title={focusedObs}
                        className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950/60 text-[#08456c] dark:text-blue-300 border border-blue-200 dark:border-blue-800"
                      >
                        Obs
                      </span>
                    )}
                  </div>
                  <h3 className="text-2xl font-black text-slate-900 dark:text-zinc-100 uppercase italic mt-2">{route.origin} x {route.destination}</h3>
                  <p className="text-xs font-bold text-slate-400 uppercase mt-1">Tipo: {route.route_type} • Status: {route.status}</p>
                </div>
              </div>
              <button 
                onClick={() => setFocusedRouteId(null)}
                className="px-6 py-4 bg-slate-900 dark:bg-zinc-800 text-yellow-400 rounded-2xl font-black uppercase text-xs shadow-xl flex items-center gap-2 border-2 border-slate-800 hover:bg-black transition-all"
              >
                <Minimize2 size={18} /> Sair do Modo de Foco
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* Tarifa & Info */}
              <div className="bg-slate-50 dark:bg-zinc-950 p-6 rounded-3xl border-2 border-slate-100 dark:border-zinc-800 space-y-4">
                <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 flex items-center gap-2">
                  <DollarSign size={16} className="text-emerald-500"/> Tarifas e Custos
                </h4>
                <div className="space-y-2 text-sm font-bold">
                  <div className="flex justify-between"><span className="text-slate-500">Tarifa Base:</span><span>R$ {formatFixed(route.price)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Pedágio:</span><span>R$ {formatFixed(route.toll)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Taxas:</span><span>R$ {formatFixed(route.fees)}</span></div>
                  <div className="flex justify-between pt-3 border-t border-slate-200 dark:border-zinc-800 text-emerald-600 font-black text-base">
                    <span>Total:</span><span>R$ {formatFixed(toNum(route.price) + toNum(route.toll) + toNum(route.fees))}</span>
                  </div>
                </div>
              </div>

              {/* Plataformas e Estações */}
              <div className="bg-slate-50 dark:bg-zinc-950 p-6 rounded-3xl border-2 border-slate-100 dark:border-zinc-800 space-y-4">
                <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 flex items-center gap-2">
                  <MapPin size={16} className="text-yellow-500"/> Plataformas e Partida
                </h4>
                <div className="space-y-2 text-xs font-bold text-slate-700 dark:text-zinc-300">
                  <p><span className="text-slate-400 uppercase">Origem:</span> {route.origin} {route.origin_station_platform ? `(Plat: ${route.origin_station_platform})` : ''}</p>
                  <p><span className="text-slate-400 uppercase">Destino:</span> {route.destination} {route.destination_station_platform ? `(Plat: ${route.destination_station_platform})` : ''}</p>
                  <p><span className="text-slate-400 uppercase">Duração Estimada:</span> {route.duration_minutes} min</p>
                </div>
              </div>

              {/* Veículos / Frota */}
              <div className="bg-slate-50 dark:bg-zinc-950 p-6 rounded-3xl border-2 border-slate-100 dark:border-zinc-800 space-y-4">
                <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 flex items-center gap-2">
                  <Bus size={16} className="text-blue-500"/> Status da Frota / Veículos
                </h4>
                <div className="space-y-2 text-xs font-bold text-slate-700 dark:text-zinc-300">
                  <p className="text-emerald-600 font-black uppercase">Operação Ativa e Sincronizada</p>
                  <p className="text-[10px] text-slate-400">Linha habilitada para emissão de bilhetes e controle de catraca.</p>
                </div>
              </div>
            </div>

            {/* Paradas e Horários */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-slate-50 dark:bg-zinc-950 p-6 rounded-3xl border-2 border-slate-100 dark:border-zinc-800 space-y-4">
                <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 flex items-center gap-2">
                  <MapPin size={16} className="text-indigo-500"/> Paradas e Seções ({route.stops?.length || 0})
                </h4>
                <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto custom-scrollbar p-2">
                  {route.stops && route.stops.length > 0 ? (
                    route.stops.map((stop, i) => (
                      <span key={i} className="px-3 py-1.5 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl text-[10px] font-black text-slate-800 dark:text-zinc-200 uppercase">
                        {i + 1}. {stop}
                      </span>
                    ))
                  ) : (
                    <p className="text-xs text-slate-400 italic">Nenhuma parada intermediária cadastrada.</p>
                  )}
                </div>
              </div>

              <div className="bg-slate-50 dark:bg-zinc-950 p-6 rounded-3xl border-2 border-slate-100 dark:border-zinc-800 space-y-4">
                <div className="flex justify-between items-center flex-wrap gap-2">
                  <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 flex items-center gap-2">
                    <Clock size={16} className="text-yellow-500"/> Horários Cadastrados
                  </h4>
                  <button
                    onClick={() => handleOpenExportModal(route)}
                    disabled={isFetchingTimetable}
                    className="px-3.5 py-1.5 bg-[#ff6a00] hover:bg-[#e65f00] text-white rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow-md active:scale-95 transition-all border border-orange-400/40"
                    title="Exportar Grade de Horários em Alta Resolução"
                  >
                    <Download size={13} /> Exportar Grade (PNG)
                  </button>
                </div>
                <div className="space-y-3 max-h-48 overflow-y-auto custom-scrollbar text-xs font-bold">
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase">Dias Úteis:</span>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {route.schedule?.weekdays?.map((s, idx) => (
                        <span key={idx} className="px-2 py-1 bg-yellow-400/20 text-yellow-600 dark:text-yellow-400 rounded-md text-[10px] font-mono">{s.time} ({s.direction})</span>
                      )) || <span className="text-slate-400 italic text-[10px]">Nenhum horário</span>}
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase">Sábados:</span>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {route.schedule?.saturday?.map((s, idx) => (
                        <span key={idx} className="px-2 py-1 bg-blue-400/20 text-blue-600 dark:text-blue-400 rounded-md text-[10px] font-mono">{s.time} ({s.direction})</span>
                      )) || <span className="text-slate-400 italic text-[10px]">Nenhum horário</span>}
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase">Domingos:</span>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {route.schedule?.sunday?.map((s, idx) => (
                        <span key={idx} className="px-2 py-1 bg-purple-400/20 text-purple-600 dark:text-purple-400 rounded-md text-[10px] font-mono">{s.time} ({s.direction})</span>
                      )) || <span className="text-slate-400 italic text-[10px]">Nenhum horário</span>}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        );
      })() : filteredRoutes.length === 0 ? (
        <div className="bg-white dark:bg-zinc-900 p-12 rounded-[2.5rem] border-2 border-dashed border-amber-300 dark:border-zinc-800 text-center space-y-4">
          <div className="w-16 h-16 bg-amber-100 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 rounded-3xl mx-auto flex items-center justify-center">
            <Building2 size={32} />
          </div>
          <h3 className="text-lg font-black uppercase text-slate-800 dark:text-zinc-100">
            Nenhum Itinerário Encontrado
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto uppercase font-bold">
            {isLegendAuditActive
              ? 'Nenhuma rota encontrada com a legenda filtrada.'
              : selectedAutuanteFilter 
                ? `Não há itinerários cadastrados para a empresa atuante selecionada.` 
                : `Nenhum itinerário corresponde aos termos pesquisados.`}
          </p>
          {(selectedAutuanteFilter || searchTerm || isLegendAuditActive || statusFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => { setSelectedAutuanteFilter(''); setSearchTerm(''); setStatusFilter('ALL'); clearLegendAudit(); }}
              className="px-6 py-3 bg-yellow-400 text-slate-900 rounded-2xl font-black text-xs uppercase shadow-md hover:bg-yellow-300 transition-all cursor-pointer"
            >
              Limpar Filtros e Ver Todos ({routes.length})
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredRoutes.map(route => {
            const matchingAuditLegends = isLegendAuditActive
              ? getRouteLegendEntriesForAudit(route).filter(leg =>
                  legendMatchesQuery(leg, legendSearchQuery, selectedLegendSymbolFilter)
                )
              : [];
            const autuanteDisplayName = resolveRouteAutuanteName(route);
            const routeObs = getResolvedRouteObservation(route);
            const routeActive = isRouteActive(route);
            return (
            <div key={route.id} className="bg-white dark:bg-zinc-900 p-6 rounded-[2.5rem] border-2 border-yellow-400 shadow-sm hover:shadow-xl transition-all h-full flex flex-col">
              <div className="flex items-center gap-3 mb-6">
                  <div className="h-12 min-w-fit px-4 bg-slate-900 text-yellow-400 rounded-2xl flex items-center justify-center font-black text-xl border-2 border-slate-800 shrink-0">{route.prefixo_linha}</div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-black dark:text-white uppercase italic leading-tight break-words">{route.origin} x {route.destination}</h3>
                    <div className="text-[8px] font-black text-slate-400 uppercase flex items-center flex-wrap gap-1 mt-0.5">
                      <span>{route.route_type}</span>
                      {!routeActive && (
                        <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                          {route.status || 'Inativa'}
                        </span>
                      )}
                      {route.simultaneous_departures && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-300 text-[#020617] font-black border border-amber-500/60">
                          • Paradas Simultâneas
                        </span>
                      )}
                      {Boolean(routeObs) && (
                        <span
                          title={routeObs}
                          className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950/60 text-[#08456c] dark:text-blue-300 border border-blue-200 dark:border-blue-800"
                        >
                          Obs
                        </span>
                      )}
                      {autuanteDisplayName && (
                        <button
                          type="button"
                          onClick={() => setSelectedAutuanteFilter(route.empresa_autuante_id || (!route.empresa_autuante_id && route.company_id) || autuanteDisplayName || '')}
                          className="text-amber-600 dark:text-amber-400 font-bold hover:underline cursor-pointer inline-flex items-center gap-0.5"
                          title="Filtrar itinerários desta empresa atuante"
                        >
                          • Autuante: {autuanteDisplayName}
                        </button>
                      )}
                    </div>
                    {route.origin_station_platform && route.destination_station_platform && (
                      <p className="text-[9px] font-bold text-yellow-600 dark:text-yellow-400 mt-1 uppercase">
                        Plat: {route.origin_station_platform} ➔ {route.destination_station_platform}
                      </p>
                    )}
                    {isLegendAuditActive && matchingAuditLegends.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {matchingAuditLegends.map((leg, lIdx) => (
                          <span
                            key={`${route.id}-leg-${lIdx}`}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-[9px] font-bold text-slate-800 dark:text-amber-200"
                          >
                            <span className="font-mono font-black text-amber-700 dark:text-yellow-400">{leg.symbol}</span>
                            <span className="truncate max-w-[130px]">{leg.text || 'Associada'}</span>
                            <span className="text-[8px] text-slate-500 dark:text-zinc-400">({leg.timesCount})</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
              </div>
              <div className="flex justify-between items-center pt-4 border-t dark:border-zinc-800 mt-auto">
                  <div className="flex flex-col">
                      <span className="text-[8px] font-black text-black dark:text-white uppercase">Tarifa Final</span>
                      <span className="text-emerald-600 font-black">R$ {formatFixed(toNum(route.price) + toNum(route.toll) + toNum(route.fees))}</span>
                  </div>
                  <div className="flex gap-1 items-center">
                      <button onClick={() => handleOpenExportModal(route)} className="p-2 text-[#ff6a00] hover:bg-orange-50 dark:hover:bg-orange-950/30 rounded-xl transition-all" title="Exportar Grade (PNG)"><Download size={18} /></button>
                      <button onClick={() => setFocusedRouteId(route.id)} className="p-2 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-900/10 rounded-xl transition-all" title="Modo de Foco"><Crosshair size={18} /></button>
                      <button onClick={() => { setStatsRoute(route); setShowStatsModal(true); }} className="p-2 text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-900/10 rounded-xl transition-all" title="Estatísticas"><BarChart3 size={18} /></button>
                      <button onClick={() => handleOpenModal(route)} className="p-2 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/10 rounded-xl transition-all" title="Editar"><Pencil size={18} /></button>
                      <button onClick={() => handleDeleteRouteClick(route)} className="p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/10 rounded-xl transition-all" title="Excluir"><Trash2 size={18} /></button>
                  </div>
              </div>

              {/* Botão de Destaque para Exportar Grade (PNG) */}
              <button
                onClick={() => handleOpenExportModal(route)}
                disabled={isFetchingTimetable}
                className="w-full mt-3 py-2.5 px-4 bg-gradient-to-r from-[#ff6a00] to-[#e65f00] hover:from-[#e65f00] hover:to-[#cc5400] text-white rounded-2xl font-black text-[10px] uppercase tracking-wider flex items-center justify-center gap-2 shadow-sm hover:shadow-md active:scale-98 transition-all border border-orange-400/40"
              >
                <Download size={14} /> Exportar Grade (PNG)
              </button>
            </div>
          );
          })}
        </div>
      )}

      <ConfirmDialogModal isOpen={isConfirmOpen} options={confirmOptions} onClose={handleConfirmClose} />

      {/* Statistics Modal */}
      <AnimatePresence>
        {showStatsModal && statsRoute && (
          <div className="modal-container route-stats-popup fixed inset-0 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-black/70 z-[200] backdrop-blur-md">
            <motion.div 
               initial={{ opacity: 0, scale: 0.9, y: 20 }}
               animate={{ opacity: 1, scale: 1, y: 0 }}
               exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="w-full max-w-4xl"
            >
              <div className="max-h-[90vh] overflow-y-auto w-full max-w-4xl bg-white dark:bg-zinc-950 rounded-[3rem] shadow-2xl flex flex-col border-4 border-indigo-400 overflow-hidden">
                <div className="p-8 border-b-2 border-indigo-400 bg-slate-50 dark:bg-zinc-900 flex justify-between items-center">
                    <div>
                      <h3 className="text-xl font-black text-slate-900 dark:text-zinc-100 uppercase italic">Estatísticas da Rota</h3>
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{statsRoute.prefixo_linha} - {statsRoute.origin} x {statsRoute.destination}</p>
                    </div>
                    <button onClick={() => { setShowStatsModal(false); setStatsRoute(null); }} className="text-slate-400 hover:rotate-90 transition-transform"><X size={32}/></button>
                </div>

                <div className="p-8 space-y-8 bg-white dark:bg-zinc-950 flex-1">
                  {statsLoading ? (
                    <div className="flex flex-col items-center justify-center py-12 gap-4">
                      <Activity className="animate-spin text-indigo-500" size={48} />
                      <p className="text-sm font-black text-slate-400 uppercase italic">Calculando métricas...</p>
                    </div>
                  ) : (
                    <div className="space-y-8">
                      {/* Metrics Grid */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                        <div className="bg-slate-50 dark:bg-zinc-900 p-6 rounded-3xl border-2 border-slate-100 dark:border-zinc-800 text-center">
                          <div className="w-12 h-12 bg-blue-100 dark:bg-blue-900/30 text-blue-600 rounded-2xl flex items-center justify-center mx-auto mb-4">
                            <Activity size={24} />
                          </div>
                          <p className="text-[9px] font-black text-slate-400 uppercase mb-1">Viagens Realizadas</p>
                          <p className="text-2xl font-black text-slate-900 dark:text-zinc-100">{routeMetrics.totalTrips}</p>
                        </div>
                        <div className="bg-slate-50 dark:bg-zinc-900 p-6 rounded-3xl border-2 border-slate-100 dark:border-zinc-800 text-center">
                          <div className="w-12 h-12 bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 rounded-2xl flex items-center justify-center mx-auto mb-4">
                            <Users size={24} />
                          </div>
                          <p className="text-[9px] font-black text-slate-400 uppercase mb-1">Passageiros</p>
                          <p className="text-2xl font-black text-slate-900 dark:text-zinc-100">{routeMetrics.totalPassengers}</p>
                        </div>
                        <div className="bg-slate-50 dark:bg-zinc-900 p-6 rounded-3xl border-2 border-slate-100 dark:border-zinc-800 text-center">
                          <div className="w-12 h-12 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 rounded-2xl flex items-center justify-center mx-auto mb-4">
                            <DollarSign size={24} />
                          </div>
                          <p className="text-[9px] font-black text-slate-400 uppercase mb-1">Receita Gerada</p>
                          <p className="text-2xl font-black text-emerald-600 italic">R$ {routeMetrics.totalRevenue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
                        </div>
                      </div>

                      {/* Recent Sales List */}
                      <div className="space-y-4">
                        <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                          <ListChecks size={14} /> Vendas Recentes nesta Rota
                        </h4>
                        <div className="space-y-2">
                          {routeMetrics.recentSales.length === 0 ? (
                             <div className="text-center py-8 bg-slate-50 dark:bg-zinc-900 rounded-2xl text-slate-400 text-[10px] font-black uppercase italic">Nenhuma venda registrada para esta rota</div>
                          ) : (
                            routeMetrics.recentSales.map(sale => (
                              <div key={sale.id} className="bg-slate-50 dark:bg-zinc-900 p-4 rounded-2xl border border-slate-100 dark:border-zinc-800 flex justify-between items-center transition-all hover:border-indigo-400">
                                <div>
                                  <p className="text-[10px] font-black text-slate-900 dark:text-zinc-100 uppercase">{sale.passenger_name}</p>
                                  <p className="text-[8px] font-black text-slate-400 uppercase">{new Date(sale.created_at).toLocaleDateString()} {sale.departure_time || ''}</p>
                                </div>
                                <div className="text-right">
                                  <p className="text-[10px] font-black text-emerald-600">R$ {formatFixed(sale.total_price)}</p>
                                  <p className="text-[8px] font-black text-slate-500 uppercase">{sale.payment_method}</p>
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="p-8 border-t-2 border-indigo-400 bg-slate-50 dark:bg-zinc-900 flex justify-center">
                    <button onClick={() => { setShowStatsModal(false); setStatsRoute(null); }} className="px-12 py-4 bg-indigo-600 text-white rounded-[2rem] font-black uppercase text-xs shadow-xl border-2 border-indigo-900 flex items-center justify-center gap-2">Fechar Relatório</button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 dark:bg-black/70 z-[120] flex items-center justify-center p-2 sm:p-4 lg:p-6 backdrop-blur-md">
          <div className="bg-white dark:bg-zinc-950 w-full max-w-6xl rounded-2xl sm:rounded-[3rem] shadow-2xl flex flex-col h-[92dvh] sm:h-[88vh] border-4 border-yellow-400 overflow-hidden">
            <div className="p-4 sm:p-8 border-b-2 border-yellow-400 bg-slate-50 dark:bg-zinc-900 flex justify-between items-center gap-3 shrink-0">
                <h3 className="text-lg sm:text-xl font-black text-slate-900 dark:text-zinc-100 uppercase italic min-w-0 truncate">Configuração de Linha</h3>
                <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:rotate-90 transition-transform shrink-0"><X size={28}/></button>
            </div>

            <div className="flex flex-wrap bg-slate-50 dark:bg-zinc-900 px-2 sm:px-4 border-b-2 border-yellow-400 shrink-0">
                {[
                    { id: 'geral', label: 'Cadastro', icon: Navigation },
                    { id: 'secoes', label: 'Seções', icon: ListChecks },
                    { id: 'horario', label: 'Grade Horária', icon: Clock },
                    { id: 'letreiro', label: 'Painel Digital', icon: Type }
                ].map(tab => (
                    <button key={tab.id} onClick={() => setActiveTab(tab.id as ModalTab)} className={`flex items-center gap-2 px-3 sm:px-6 py-3 sm:py-4 text-[10px] font-black uppercase transition-all border-b-4 shrink-0 ${activeTab === tab.id ? 'border-yellow-400 text-yellow-600' : 'border-transparent text-slate-400'}`}>
                        <tab.icon size={14} /> {tab.label}
                    </button>
                ))}
            </div>

            <div className="p-4 sm:p-8 space-y-6 overflow-y-auto custom-scrollbar flex-1 bg-white dark:bg-zinc-950">
                {formError && (
                  <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border-2 border-red-400 text-red-700 dark:text-red-300 text-xs font-bold">
                    {formError}
                  </div>
                )}
                {activeTab === 'geral' && (
                    <div className="space-y-6 animate-in fade-in">
                        {/* primeira linha: Empresa Operadora e Empresa Autuante na Rota */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div>
                                <label className="block text-[10px] font-black text-black dark:text-white uppercase mb-1 ml-2">Empresa Operadora *</label>
                                <SearchableSelect
                                    value={formData.company_id || ''}
                                    onChange={(cId) => {
                                        const comp = companies.find(c => c.id === cId);
                                        const autuanteIsSameOrEmpty = !formData.empresa_autuante_id || formData.empresa_autuante_id === formData.company_id;
                                        setFormData({
                                            ...formData,
                                            company_id: cId,
                                            empresa_autuante_id: autuanteIsSameOrEmpty ? cId : formData.empresa_autuante_id,
                                            empresa_autuante: autuanteIsSameOrEmpty ? (comp?.nome_fantasia || comp?.name || comp?.razao_social || '') : formData.empresa_autuante
                                        });
                                    }}
                                    buttonClassName={fieldClass('company_id')}
                                    placeholder="Selecione a empresa operadora..."
                                    emptyOptionLabel="Selecione a empresa operadora..."
                                    searchPlaceholder="Pesquisar empresa por nome, razão social ou CNPJ..."
                                    allowClear
                                    options={companies.map(c => ({
                                        value: c.id,
                                        label: c.nome_fantasia || c.name || c.razao_social || '',
                                        sublabel: [c.razao_social, c.cnpj].filter(Boolean).join(' • ') || undefined,
                                        searchText: buildSearchText(c.nome_fantasia, c.name, c.razao_social, c.cnpj)
                                    }))}
                                />
                            </div>

                            <div>
                                <div className="flex items-center justify-between mb-1 ml-2">
                                    <label className="text-[10px] font-black text-black dark:text-white uppercase">Empresa Autuante na Rota *</label>
                                    <span className="text-[9px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-tight">Fiscalização / Responsável</span>
                                </div>
                                <SearchableSelect
                                    value={formData.empresa_autuante_id || formData.company_id || ''}
                                    onChange={(autuanteId) => {
                                        const comp = companies.find(c => c.id === autuanteId);
                                        setFormData({
                                            ...formData,
                                            empresa_autuante_id: autuanteId,
                                            empresa_autuante: comp?.nome_fantasia || comp?.name || comp?.razao_social || ''
                                        });
                                    }}
                                    buttonClassName={fieldClass('empresa_autuante_id')}
                                    placeholder="Selecione a empresa autuante..."
                                    emptyOptionLabel="Selecione a empresa autuante..."
                                    searchPlaceholder="Pesquisar empresa por nome, razão social ou CNPJ..."
                                    allowClear
                                    options={companies.map(c => ({
                                        value: c.id,
                                        label: `${c.nome_fantasia || c.name || c.razao_social}${c.id === formData.company_id ? ' (Mesma da Operadora)' : ''}`,
                                        sublabel: [c.razao_social, c.cnpj].filter(Boolean).join(' • ') || undefined,
                                        searchText: buildSearchText(c.nome_fantasia, c.name, c.razao_social, c.cnpj)
                                    }))}
                                />
                            </div>
                        </div>

                        {/* segunda linha: Cód. Linha, Tipo de Estrada/Serviço, Tempo de Viagem e Status */}
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                            <div>
                                <label className="block text-[10px] font-black text-black dark:text-white uppercase mb-1 ml-2">Cód. Linha *</label>
                                <input className={fieldClass('prefixo_linha')} value={formData.prefixo_linha || ''} onChange={e => setFormData({...formData, prefixo_linha: e.target.value})} placeholder="501" />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-black dark:text-white uppercase mb-1 ml-2">Tipo de Estrada/Serviço *</label>
                                <SearchableSelect
                                    value={formData.route_type || 'URBANO'}
                                    onChange={(val) => setFormData({
                                        ...formData,
                                        route_type: val as any,
                                        origin_station_id: undefined,
                                        origin_station_platform: undefined,
                                        destination_station_id: undefined,
                                        destination_station_platform: undefined
                                    })}
                                    buttonClassName={fieldClass('route_type')}
                                    placeholder="Selecione..."
                                    searchPlaceholder="Pesquisar tipo de serviço..."
                                    options={[
                                        { value: 'URBANO', label: 'Urbano / Municipal' },
                                        { value: 'RODOVIARIA', label: 'Rodoviário' },
                                        { value: 'INTERMUNICIPAL', label: 'Intermunicipal / Linha' }
                                    ]}
                                />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-black dark:text-white uppercase mb-1 ml-2">Tempo de Viagem</label>
                                <input 
                                    className="w-full px-5 py-4 border-2 border-slate-200 dark:border-zinc-800 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100 placeholder:text-slate-300 pointer-events-auto" 
                                    value={formData.estimated_travel_time_text || ''} 
                                    onChange={e => setFormData({...formData, estimated_travel_time_text: e.target.value})} 
                                    placeholder="Ex: 1h 30m ou 45 min" 
                                />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-black dark:text-white uppercase mb-1 ml-2">Status da Linha *</label>
                                <SearchableSelect
                                    value={formData.status || RouteStatus.ACTIVE}
                                    onChange={(val) => setFormData({ ...formData, status: val as RouteStatus })}
                                    buttonClassName={fieldClass('status')}
                                    placeholder="Selecione..."
                                    searchPlaceholder="Pesquisar status..."
                                    options={[
                                        { value: RouteStatus.ACTIVE, label: 'Ativa' },
                                        { value: RouteStatus.INACTIVE, label: 'Inativa' },
                                        { value: RouteStatus.PLANNING, label: 'Planejamento' },
                                        { value: RouteStatus.MAINTENANCE, label: 'Manutenção' }
                                    ]}
                                />
                            </div>
                        </div>

                        {/* terceira linha: Ponto de Origem, Rodoviária de Origem e Plataforma Origem */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                            <div>
                                <label className="block text-[10px] font-black text-black dark:text-white uppercase mb-1 ml-2">Ponto de Origem *</label>
                                <input className={fieldClass('origin')} value={formData.origin || ''} onChange={e => setFormData({...formData, origin: e.target.value})} placeholder="ORIGEM" />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-yellow-500 uppercase mb-1 ml-2">
                                  Rodoviária de Origem {formData.route_type === 'RODOVIARIA' || formData.route_type === 'INTERMUNICIPAL' ? '*' : '(Opcional)'}
                                </label>
                                <SearchableSelect
                                    value={formData.origin_station_id || ''}
                                    onChange={(statId) => {
                                        setFormData({
                                            ...formData,
                                            origin_station_id: statId,
                                            origin_station_platform: ''
                                        });
                                    }}
                                    buttonClassName={fieldClass('origin_station_id', 'border-yellow-500')}
                                    placeholder="Selecione..."
                                    emptyOptionLabel="Selecione..."
                                    searchPlaceholder="Pesquisar rodoviária por nome, endereço ou cidade..."
                                    allowClear
                                    options={busStations.map(s => ({
                                        value: s.id,
                                        label: s.name,
                                        sublabel: s.address || undefined,
                                        searchText: buildSearchText(s.name, s.address, s.platforms)
                                    }))}
                                />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-yellow-500 uppercase mb-1 ml-2">
                                  Plataforma Origem {formData.route_type === 'RODOVIARIA' || formData.route_type === 'INTERMUNICIPAL' ? '*' : '(Opcional)'}
                                </label>
                                <SearchableSelect
                                    value={formData.origin_station_platform || ''}
                                    onChange={(val) => setFormData({ ...formData, origin_station_platform: val })}
                                    buttonClassName={fieldClass('origin_station_platform', 'border-yellow-500')}
                                    placeholder="Selecione..."
                                    emptyOptionLabel="Selecione..."
                                    searchPlaceholder="Pesquisar plataforma..."
                                    allowClear
                                    options={(busStations.find(x => x.id === formData.origin_station_id)?.platforms || '')
                                      .split(',')
                                      .map(p => p.trim())
                                      .filter(Boolean)
                                      .map(p => ({ value: p, label: p }))}
                                />
                            </div>
                        </div>

                        {/* quarta linha: Ponto de Destino, Rodoviária de Destino e Plataforma Destino */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                            <div>
                                <label className="block text-[10px] font-black text-black dark:text-white uppercase mb-1 ml-2">Ponto de Destino *</label>
                                <input className={fieldClass('destination')} value={formData.destination || ''} onChange={e => setFormData({...formData, destination: e.target.value})} placeholder="DESTINO" />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-yellow-500 uppercase mb-1 ml-2">
                                  Rodoviária de Destino {formData.route_type === 'RODOVIARIA' || formData.route_type === 'INTERMUNICIPAL' ? '*' : '(Opcional)'}
                                </label>
                                <SearchableSelect
                                    value={formData.destination_station_id || ''}
                                    onChange={(statId) => {
                                        setFormData({
                                            ...formData,
                                            destination_station_id: statId,
                                            destination_station_platform: ''
                                        });
                                    }}
                                    buttonClassName={fieldClass('destination_station_id', 'border-yellow-500')}
                                    placeholder="Selecione..."
                                    emptyOptionLabel="Selecione..."
                                    searchPlaceholder="Pesquisar rodoviária por nome, endereço ou cidade..."
                                    allowClear
                                    options={busStations.map(s => ({
                                        value: s.id,
                                        label: s.name,
                                        sublabel: s.address || undefined,
                                        searchText: buildSearchText(s.name, s.address, s.platforms)
                                    }))}
                                />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-yellow-500 uppercase mb-1 ml-2">
                                  Plataforma Destino {formData.route_type === 'RODOVIARIA' || formData.route_type === 'INTERMUNICIPAL' ? '*' : '(Opcional)'}
                                </label>
                                <SearchableSelect
                                    value={formData.destination_station_platform || ''}
                                    onChange={(val) => setFormData({ ...formData, destination_station_platform: val })}
                                    buttonClassName={fieldClass('destination_station_platform', 'border-yellow-500')}
                                    placeholder="Selecione..."
                                    emptyOptionLabel="Selecione..."
                                    searchPlaceholder="Pesquisar plataforma..."
                                    allowClear
                                    options={(busStations.find(x => x.id === formData.destination_station_id)?.platforms || '')
                                      .split(',')
                                      .map(p => p.trim())
                                      .filter(Boolean)
                                      .map(p => ({ value: p, label: p }))}
                                />
                            </div>
                        </div>

                        {/* última linha: Tarifa Base, Pedágio, Taxa de Embarque e Tarifa Final */}
                        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                            <div>
                                <label className="block text-[10px] font-black text-black dark:text-white uppercase mb-1 ml-2">Tarifa Base R$ *</label>
                                <input type="text" className={fieldClass('price')} value={formatCurrencyValue(formData.price)} onChange={e => handleCurrencyChange(e.target.value, 'price')} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-black dark:text-white uppercase mb-1 ml-2">Pedágio R$</label>
                                <input type="text" className="w-full px-5 py-4 border-2 border-slate-100 dark:border-zinc-800 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100" value={formatCurrencyValue(formData.toll)} onChange={e => handleCurrencyChange(e.target.value, 'toll')} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-black dark:text-white uppercase mb-1 ml-2">Taxa de Embarque R$</label>
                                <input type="text" className="w-full px-5 py-4 border-2 border-slate-100 dark:border-zinc-800 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100" value={formatCurrencyValue(formData.boarding_fee)} onChange={e => handleCurrencyChange(e.target.value, 'boarding_fee')} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Tarifa Final R$</label>
                                <div className="w-full px-5 py-4 border-2 border-emerald-400 dark:border-emerald-600 rounded-2xl font-black bg-emerald-50 dark:bg-emerald-950/20 text-emerald-600 dark:text-emerald-400">
                                    {formatCurrencyValue(toNum(formData.price) + toNum(formData.toll) + toNum(formData.boarding_fee) + toNum(formData.fees))}
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {activeTab === 'horario' && (
                    <div className="space-y-6 sm:space-y-8 animate-in fade-in">
                        {/* Seletor de Escopo do Horário */}
                        <div className="bg-amber-50 dark:bg-zinc-900/50 p-4 sm:p-6 rounded-2xl sm:rounded-[2rem] border-2 border-yellow-400 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                            <div>
                                <h4 className="text-sm font-black uppercase text-slate-800 dark:text-zinc-100 flex items-center gap-2">
                                  <span>Escopo da Grade Horária</span>
                                </h4>
                                <p className="text-[10px] text-slate-400 font-bold uppercase mt-1">Selecione se o horário adicionado refere-se à Rota Integral ou a uma Seção cadastrada</p>
                            </div>
                            <div className="flex items-center gap-3 w-full md:w-auto flex-wrap">
                                {formData.id && (
                                  <button 
                                    type="button"
                                    onClick={() => {
                                      const baseR = routes.find(r => r.id === formData.id) || (formData as BusRoute);
                                      const currentR = {
                                        ...baseR,
                                        ...formData,
                                        simultaneous_departures: Boolean(formData.simultaneous_departures),
                                        schedule: formData.schedule || baseR.schedule,
                                        schedule_observations: formData.schedule_observations ?? baseR.schedule_observations ?? '',
                                      } as BusRoute;
                                      handleOpenExportModal(currentR);
                                    }}
                                    className="px-4 py-3 bg-[#ff6a00] hover:bg-[#e65f00] text-white rounded-2xl font-black text-xs uppercase flex items-center gap-2 shadow-md transition-all border border-orange-400/40"
                                    title="Exportar Grade em Alta Resolução (PNG)"
                                  >
                                    <Download size={15} /> Exportar Grade (PNG)
                                  </button>
                                )}
                                <label
                                  className={`flex items-center gap-2.5 px-4 py-3 rounded-2xl border-2 cursor-pointer select-none transition-all shadow-sm ${
                                    formData.simultaneous_departures
                                      ? 'bg-amber-400 border-slate-950 text-[#020617] font-black'
                                      : 'bg-white dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:border-amber-400 font-bold'
                                  }`}
                                  title="Ative caso as partidas da Origem e do Destino ocorram nos mesmos horários (será replicado automaticamente na exportação da grade horária)"
                                >
                                  <input
                                    type="checkbox"
                                    checked={!!formData.simultaneous_departures}
                                    onChange={(e) => handleToggleSimultaneousDepartures(e.target.checked)}
                                    className="w-4 h-4 accent-slate-950 rounded cursor-pointer shrink-0"
                                  />
                                  <span className="text-xs uppercase tracking-tight">Paradas Simultâneas</span>
                                </label>
                                <SearchableSelect
                                    value={scheduleEntryMode === 'PASSAGEM' ? '__PASSAGEM__' : selectedScope}
                                    onChange={(val) => {
                                      if (val === '__PASSAGEM__') {
                                        setScheduleEntryMode('PASSAGEM');
                                        if (!passageSectionName && formData.sections && formData.sections.length > 0) {
                                          setPassageSectionName(formData.sections[0].name || '');
                                        }
                                      } else {
                                        setScheduleEntryMode('SAIDA');
                                        setSelectedScope(val);
                                      }
                                    }}
                                    className="flex-1 md:flex-none w-full sm:w-auto sm:min-w-[240px]"
                                    buttonClassName="w-full px-4 sm:px-6 py-3.5 sm:py-4 bg-white dark:bg-zinc-800 border-2 border-yellow-400 rounded-2xl font-black text-xs uppercase text-slate-900 dark:text-white shadow-md outline-none cursor-pointer"
                                    emptyOptionLabel="Rota Integral"
                                    placeholder="Rota Integral"
                                    searchPlaceholder="Pesquisar seção ou passagem..."
                                    options={[
                                      ...(formData.sections || []).map((sec, idx) => ({
                                          value: sec.name,
                                          label: `Seção ${String(idx + 1).padStart(2, '0')}: ${sec.name}`,
                                          sublabel: `${sec.origin || formData.origin || 'Origem'} → ${sec.destination || formData.destination || 'Destino'}`,
                                          searchText: buildSearchText(sec.name, sec.origin, sec.destination)
                                      })),
                                      {
                                          value: '__PASSAGEM__',
                                          label: 'Passagem (Ponto Intermediário)',
                                          sublabel: 'Horários de passagem usando origem ou destino da seção',
                                          searchText: 'passagem ponto intermediario origem destino'
                                      }
                                    ]}
                                />
                                <div className="flex flex-wrap items-center gap-2 max-w-full">
                                    <button 
                                        type="button"
                                        onClick={() => {
                                          setScheduleEntryMode('SAIDA');
                                          setSelectedScope('');
                                        }}
                                        className={`px-4 py-3 rounded-xl font-black text-[9px] uppercase transition-all shrink-0 ${scheduleEntryMode === 'SAIDA' && selectedScope === '' ? 'bg-yellow-400 text-slate-900 border-2 border-slate-950 shadow-md' : 'bg-white dark:bg-zinc-800 text-slate-400 border border-slate-200 dark:border-zinc-700'}`}
                                    >
                                        Rota Integral
                                    </button>
                                    {formData.sections && formData.sections.map((sec, idx) => (
                                        <button 
                                            type="button"
                                            key={`pill-sec-${idx}`}
                                            onClick={() => {
                                              setScheduleEntryMode('SAIDA');
                                              setSelectedScope(sec.name);
                                            }}
                                            className={`px-4 py-3 rounded-xl font-black text-[9px] transition-all shrink-0 truncate max-w-[180px] ${scheduleEntryMode === 'SAIDA' && selectedScope === sec.name ? 'bg-yellow-400 text-slate-900 border-2 border-slate-950 shadow-md' : 'bg-white dark:bg-zinc-800 text-slate-400 border border-slate-200 dark:border-zinc-700'}`}
                                            title={`${sec.name}: ${sec.origin || formData.origin || 'Origem'} → ${sec.destination || formData.destination || 'Destino'}`}
                                        >
                                            Seção {idx + 1}: {sec.name}
                                        </button>
                                    ))}
                                    <button
                                        type="button"
                                        onClick={() => {
                                          setScheduleEntryMode('PASSAGEM');
                                          if (!passageSectionName && formData.sections && formData.sections.length > 0) {
                                            setPassageSectionName(formData.sections[0].name || '');
                                          }
                                        }}
                                        className={`px-4 py-3 rounded-xl font-black text-[9px] uppercase transition-all shrink-0 flex items-center gap-1.5 ${scheduleEntryMode === 'PASSAGEM' ? 'bg-emerald-500 text-white border-2 border-emerald-800 shadow-md' : 'bg-white dark:bg-zinc-800 text-emerald-600 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'}`}
                                    >
                                        <MapPin size={12} />
                                        Passagem{formPassageGroups.length > 0 ? ` (${formPassageGroups.length})` : ''}
                                    </button>
                                </div>
                            </div>
                        </div>

                        {scheduleEntryMode === 'PASSAGEM' ? (() => {
                          const activePassSec = passageSectionName.trim()
                            ? (formData.sections || []).find(s => (s.name || '').trim() === passageSectionName.trim())
                            : undefined;
                          const routeOriginLabel = (formData.origin || 'Ponto de Origem').trim();
                          const routeDestLabel = (formData.destination || 'Ponto de Destino').trim();
                          const refOrigin = (activePassSec?.origin || formData.origin || 'Ponto de Origem').trim();
                          const refDest = (activePassSec?.destination || formData.destination || 'Ponto de Destino').trim();
                          const activePointLabel = passagePoint === 'DESTINATION' ? refDest : refOrigin;

                          return (
                            <div className="p-4 sm:p-5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border-2 border-emerald-400 dark:border-emerald-700 space-y-4">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <MapPin size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  <div>
                                    <h5 className="text-xs font-black uppercase text-emerald-900 dark:text-emerald-200">
                                      Cadastro de Horários de Passagem
                                    </h5>
                                    <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                      Escolha a seção, o sentido (Ida/Volta) e o ponto de referência. Na grade exportada, o texto Ida/Volta não será exibido.
                                    </p>
                                  </div>
                                </div>
                                {formPassageGroups.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {formPassageGroups.map(pg => {
                                      const isCurrent = editingPassageGroupId
                                        ? editingPassageGroupId === pg.id
                                        : (
                                            pg.section_name === passageSectionName.trim() &&
                                            pg.passage_point === passagePoint &&
                                            pg.direction === passageDirection
                                          );
                                      return (
                                        <button
                                          key={pg.id}
                                          type="button"
                                          onClick={() => {
                                            setPassageSectionName(pg.section_name);
                                            setPassagePoint(pg.passage_point);
                                            setPassageDirection(pg.direction);
                                            setPassageLabel(pg.point_name);
                                            setEditingPassageGroupId(pg.id);
                                          }}
                                          title="Clique para editar esta passagem"
                                          className={`px-2.5 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                                            isCurrent
                                              ? 'bg-emerald-600 text-white shadow-sm ring-2 ring-emerald-800/30'
                                              : 'bg-white dark:bg-zinc-800 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-100'
                                          }`}
                                        >
                                          {pg.point_name} ({pg.passage_point === 'DESTINATION' ? 'Destino' : 'Origem'} • {pg.direction})
                                        </button>
                                      );
                                    })}
                                    {editingPassageGroupId && formPassageGroups.some(pg => pg.id === editingPassageGroupId) && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingPassageGroupId(null);
                                          setPassageLabel('');
                                        }}
                                        className="px-2.5 py-1 rounded-lg text-[10px] font-black bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700 hover:bg-amber-200 transition-all cursor-pointer"
                                      >
                                        + Nova Passagem
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                                <div>
                                  <label className="text-[9px] font-black uppercase text-emerald-800 dark:text-emerald-300 ml-1 mb-1 block">
                                    Seção de Referência
                                  </label>
                                  <SearchableSelect
                                    value={passageSectionName}
                                    onChange={(val) => {
                                      setPassageSectionName(val);
                                      setPassageLabel('');
                                      setEditingPassageGroupId(null);
                                    }}
                                    emptyOptionLabel="Rota Integral"
                                    placeholder="Rota Integral"
                                    searchPlaceholder="Pesquisar seção..."
                                    buttonClassName="w-full px-3.5 py-2.5 bg-white dark:bg-zinc-800 border-2 border-emerald-300 dark:border-emerald-700 rounded-xl font-black text-xs text-slate-900 dark:text-white"
                                    options={(formData.sections || []).map((sec, idx) => ({
                                      value: sec.name,
                                      label: `Seção ${String(idx + 1).padStart(2, '0')}: ${sec.name}`,
                                      sublabel: `${sec.origin || formData.origin || 'Origem'} x ${sec.destination || formData.destination || 'Destino'}`,
                                      searchText: buildSearchText(sec.name, sec.origin, sec.destination)
                                    }))}
                                  />
                                </div>

                                <div>
                                  <label className="text-[9px] font-black uppercase text-emerald-800 dark:text-emerald-300 ml-1 mb-1 block">
                                    Sentido (Cadastro)
                                  </label>
                                  <div className="grid grid-cols-2 gap-2">
                                    <button
                                      type="button"
                                      onClick={() => migrateEditingPassageGroup({ direction: 'IDA' })}
                                      title={routeOriginLabel}
                                      className={`px-2.5 py-2.5 rounded-xl border-2 text-center transition-all min-w-0 cursor-pointer ${
                                        passageDirection === 'IDA'
                                          ? 'bg-emerald-600 border-emerald-800 text-white shadow-sm'
                                          : 'bg-white dark:bg-zinc-800 border-emerald-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:border-emerald-400'
                                      }`}
                                    >
                                      <span className="text-[10px] font-black uppercase block">IDA</span>
                                      <span className="text-[8px] font-bold opacity-85 truncate block">{routeOriginLabel}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => migrateEditingPassageGroup({ direction: 'VOLTA' })}
                                      title={routeDestLabel}
                                      className={`px-2.5 py-2.5 rounded-xl border-2 text-center transition-all min-w-0 cursor-pointer ${
                                        passageDirection === 'VOLTA'
                                          ? 'bg-emerald-600 border-emerald-800 text-white shadow-sm'
                                          : 'bg-white dark:bg-zinc-800 border-emerald-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:border-emerald-400'
                                      }`}
                                    >
                                      <span className="text-[10px] font-black uppercase block">VOLTA</span>
                                      <span className="text-[8px] font-bold opacity-85 truncate block">{routeDestLabel}</span>
                                    </button>
                                  </div>
                                </div>

                                <div>
                                  <label className="text-[9px] font-black uppercase text-emerald-800 dark:text-emerald-300 ml-1 mb-1 block">
                                    Ponto Considerado
                                  </label>
                                  <div className="grid grid-cols-2 gap-2">
                                    <button
                                      type="button"
                                      onClick={() => migrateEditingPassageGroup({ passage_point: 'ORIGIN', resetPointName: true })}
                                      className={`px-2.5 py-2.5 rounded-xl border-2 text-left transition-all min-w-0 cursor-pointer ${
                                        passagePoint === 'ORIGIN'
                                          ? 'bg-emerald-600 border-emerald-800 text-white shadow-sm'
                                          : 'bg-white dark:bg-zinc-800 border-emerald-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:border-emerald-400'
                                      }`}
                                    >
                                      <span className="text-[9px] font-black uppercase block opacity-85">Origem</span>
                                      <span className="text-[11px] font-bold truncate block" title={refOrigin}>{refOrigin}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => migrateEditingPassageGroup({ passage_point: 'DESTINATION', resetPointName: true })}
                                      className={`px-2.5 py-2.5 rounded-xl border-2 text-left transition-all min-w-0 cursor-pointer ${
                                        passagePoint === 'DESTINATION'
                                          ? 'bg-emerald-600 border-emerald-800 text-white shadow-sm'
                                          : 'bg-white dark:bg-zinc-800 border-emerald-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:border-emerald-400'
                                      }`}
                                    >
                                      <span className="text-[9px] font-black uppercase block opacity-85">Destino</span>
                                      <span className="text-[11px] font-bold truncate block" title={refDest}>{refDest}</span>
                                    </button>
                                  </div>
                                </div>

                                <div>
                                  <label className="text-[9px] font-black uppercase text-emerald-800 dark:text-emerald-300 ml-1 mb-1 block">
                                    Nome da Área / Local (opcional)
                                  </label>
                                  <input
                                    type="text"
                                    value={passageLabel}
                                    onChange={(e) => setPassageLabel(e.target.value)}
                                    placeholder={activePointLabel}
                                    className="w-full px-3.5 py-2.5 bg-white dark:bg-zinc-800 border-2 border-emerald-300 dark:border-emerald-700 rounded-xl font-bold text-xs text-slate-900 dark:text-white outline-none focus:border-emerald-500"
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })() : selectedScope && (() => {
                          const scopeSec = (formData.sections || []).find(sec => (sec.name || '').trim() === selectedScope.trim());
                          if (!scopeSec) return null;
                          const secOrigin = (scopeSec.origin || formData.origin || 'Ponto de Origem').trim();
                          const secDest = (scopeSec.destination || formData.destination || 'Ponto de Destino').trim();
                          return (
                            <div className="p-3.5 sm:p-4 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 border-2 border-indigo-300 dark:border-indigo-700 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2 min-w-0">
                                <MapPin size={15} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                                <span className="font-black text-indigo-950 dark:text-indigo-100 truncate">
                                  Seção selecionada: {scopeSec.name}
                                </span>
                                <span className="text-indigo-700 dark:text-indigo-300 font-bold truncate">
                                  • {secOrigin} → {secDest}
                                </span>
                              </div>
                            </div>
                          );
                        })()}

                        {/* Organizador da Ordem e Disposição (Saídas e Passagens) na Grade Horária */}
                        <div className="bg-white dark:bg-zinc-900 rounded-2xl border-2 border-slate-200 dark:border-zinc-700 overflow-hidden shadow-sm">
                          <button
                            type="button"
                            onClick={() => setShowLayoutOrganizer(prev => !prev)}
                            className="w-full px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-zinc-800/70 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <SlidersHorizontal size={15} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                              <span className="text-xs font-black uppercase text-slate-800 dark:text-zinc-100">
                                Ordem e Disposição na Grade Horária (Saídas e Passagens)
                              </span>
                              <span className="px-2 py-0.5 rounded-lg bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[10px] font-black uppercase">
                                {formResolvedLayout.layoutMode === 'STACKED'
                                  ? 'Um abaixo do outro'
                                  : formResolvedLayout.layoutMode === 'CUSTOM'
                                    ? 'Personalizado'
                                    : 'Lado a lado'}
                              </span>
                            </div>
                            <span className="text-[10px] font-black uppercase text-slate-500 dark:text-zinc-400 flex items-center gap-1 shrink-0">
                              {formResolvedLayout.blocks.length} bloco{formResolvedLayout.blocks.length !== 1 ? 's' : ''}
                              {showLayoutOrganizer ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            </span>
                          </button>

                          {showLayoutOrganizer && (
                            <div className="p-4 sm:p-5 space-y-4 border-t border-slate-200 dark:border-zinc-700">
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-zinc-400">
                                  Organize a ordem das saídas e passagens e escolha como serão exibidas na grade exportada:
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleSetFormLayoutMode('SIDE_BY_SIDE')}
                                    className={`px-3 py-1.5 rounded-xl border text-[10px] font-black uppercase flex items-center gap-1.5 transition-all cursor-pointer ${
                                      formResolvedLayout.layoutMode === 'SIDE_BY_SIDE'
                                        ? 'bg-indigo-600 border-indigo-700 text-white shadow-sm'
                                        : 'bg-white dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:border-indigo-400'
                                    }`}
                                  >
                                    <Columns2 size={13} />
                                    Lado a lado
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSetFormLayoutMode('STACKED')}
                                    className={`px-3 py-1.5 rounded-xl border text-[10px] font-black uppercase flex items-center gap-1.5 transition-all cursor-pointer ${
                                      formResolvedLayout.layoutMode === 'STACKED'
                                        ? 'bg-indigo-600 border-indigo-700 text-white shadow-sm'
                                        : 'bg-white dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:border-indigo-400'
                                    }`}
                                  >
                                    <Rows3 size={13} />
                                    Um abaixo do outro
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSetFormLayoutMode('CUSTOM')}
                                    className={`px-3 py-1.5 rounded-xl border text-[10px] font-black uppercase flex items-center gap-1.5 transition-all cursor-pointer ${
                                      formResolvedLayout.layoutMode === 'CUSTOM'
                                        ? 'bg-indigo-600 border-indigo-700 text-white shadow-sm'
                                        : 'bg-white dark:bg-zinc-800 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:border-indigo-400'
                                    }`}
                                  >
                                    <SlidersHorizontal size={13} />
                                    Personalizado
                                  </button>
                                </div>
                              </div>

                              <div className="space-y-2">
                                {formResolvedLayout.blocks.map((block, bIdx) => (
                                  <div
                                    key={block.id}
                                    className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border-2 transition-all ${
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
                                          block.kind === 'PASSAGEM'
                                            ? 'bg-emerald-600 text-white'
                                            : 'bg-[#08456c] text-white'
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
                                        onClick={() => handleToggleFormBlockWidth(block.id)}
                                        className={`px-2.5 py-1 rounded-lg border text-[10px] font-black uppercase transition-all cursor-pointer ${
                                          block.effective_width === 'FULL'
                                            ? 'bg-indigo-100 dark:bg-indigo-950/60 border-indigo-400 text-indigo-800 dark:text-indigo-200'
                                            : 'bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:border-indigo-400'
                                        }`}
                                        title="Alternar largura deste bloco (Lado a lado / Linha inteira)"
                                      >
                                        {block.effective_width === 'FULL' ? 'Linha inteira' : 'Lado a lado'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={bIdx === 0}
                                        onClick={() => handleMoveFormLayoutBlock(bIdx, -1)}
                                        className="p-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 disabled:opacity-30 hover:border-indigo-400 cursor-pointer disabled:cursor-not-allowed"
                                        title="Mover para cima"
                                      >
                                        <ArrowUp size={13} />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={bIdx === formResolvedLayout.blocks.length - 1}
                                        onClick={() => handleMoveFormLayoutBlock(bIdx, 1)}
                                        className="p-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 disabled:opacity-30 hover:border-indigo-400 cursor-pointer disabled:cursor-not-allowed"
                                        title="Mover para baixo"
                                      >
                                        <ArrowDown size={13} />
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>

                        {formData.simultaneous_departures && (
                          <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-400/20 border-2 border-amber-500 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2.5">
                              <Sparkles size={16} className="text-amber-600 dark:text-amber-400 shrink-0" />
                              <span className="font-black uppercase text-slate-900 dark:text-amber-200">
                                Modo Paradas Simultâneas ativo — os horários adicionados valem para Origem (Ida) e Destino (Volta) e serão exportados no formato unificado.
                              </span>
                            </div>
                          </div>
                        )}

                        {isLegendAuditActive && (
                          <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-400/15 border-2 border-amber-400 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Tag size={16} className="text-amber-600 dark:text-amber-400 shrink-0" />
                              <div className="min-w-0">
                                <span className="text-xs font-black uppercase text-slate-900 dark:text-yellow-300 block">
                                  Auditoria Visual Ativa: {selectedLegendSymbolFilter ? `[${selectedLegendSymbolFilter}]` : `"${legendSearchQuery}"`}
                                </span>
                                <span className="text-[11px] font-bold text-slate-600 dark:text-zinc-300 block">
                                  Exibindo apenas horários associados ({legendAuditStats.idaCount} Ida • {legendAuditStats.voltaCount} Volta) — horários e rotas sem essa legenda estão ocultos.
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {legendAuditStats.visibleDirScopeCount === 0 && legendAuditStats.totalAllDirs > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (selectedScope) setSelectedScope('');
                                    if (selectedDirection === 'IDA' && legendAuditStats.voltaCount > 0) setSelectedDirection('VOLTA');
                                    else if (selectedDirection === 'VOLTA' && legendAuditStats.idaCount > 0) setSelectedDirection('IDA');
                                  }}
                                  className="px-3 py-1.5 bg-slate-900 text-yellow-400 rounded-xl text-[10px] font-black uppercase hover:bg-black transition"
                                >
                                  Ver horários encontrados ({legendAuditStats.totalAllDirs})
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={clearLegendAudit}
                                className="px-3 py-1.5 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-xl text-[10px] font-black uppercase flex items-center gap-1 shadow-xs"
                              >
                                <X size={12} />
                                <span>Limpar Filtro</span>
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                            Seções por Dia da Semana (clique no título para recolher ou expandir)
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setCollapsedDays({ weekdays: true, saturday: true, sunday: true })}
                              className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-600 dark:text-zinc-300 text-[10px] font-black uppercase flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <ChevronUp size={13} />
                              <span>Recolher Todos</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setCollapsedDays({ weekdays: false, saturday: false, sunday: false })}
                              className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-600 dark:text-zinc-300 text-[10px] font-black uppercase flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <ChevronDown size={13} />
                              <span>Expandir Todos</span>
                            </button>
                          </div>
                        </div>

                        {(['weekdays', 'saturday', 'sunday'] as const).map(dayId => {
                          const isPassageMode = scheduleEntryMode === 'PASSAGEM';
                          const rawDayItems = (formData.schedule?.[dayId] || []).filter(t => {
                            if (isPassageMode) {
                              return (
                                isPassageEntry(t) &&
                                (t.section_name || '').trim() === passageSectionName.trim() &&
                                String(t.passage_point || 'ORIGIN').toUpperCase() === passagePoint &&
                                ((String(t.direction || 'IDA').toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA') === passageDirection)
                              );
                            }
                            return !isPassageEntry(t) && (t.section_name || '') === (selectedScope || '');
                          });

                          const baseDayItems = isPassageMode
                            ? [...rawDayItems].sort((a, b) => a.time.localeCompare(b.time))
                            : formData.simultaneous_departures
                              ? (() => {
                                  const byTime = new Map<string, (typeof rawDayItems)[number]>();
                                  rawDayItems.forEach(item => {
                                    const existing = byTime.get(item.time);
                                    if (!existing || (!existing.legend_symbol && item.legend_symbol)) {
                                      byTime.set(item.time, item);
                                    }
                                  });
                                  return Array.from(byTime.values()).sort((a, b) => a.time.localeCompare(b.time));
                                })()
                              : rawDayItems.filter(t => t.direction === selectedDirection);

                          const visibleDayItems = isLegendAuditActive
                            ? baseDayItems.filter(matchesScheduleItemLegendAudit)
                            : baseDayItems;

                          if (isLegendAuditActive && visibleDayItems.length === 0) {
                            return null;
                          }

                          const isDayCollapsed = collapsedDays[dayId];
                          const dayLabel = dayId === 'weekdays' ? 'Dias Úteis' : dayId === 'saturday' ? 'Sábados' : 'Domingos';

                          return (
                            <div key={dayId} className="bg-slate-50 dark:bg-zinc-900 rounded-2xl sm:rounded-[2.5rem] p-4 sm:p-6 border-2 border-slate-200 dark:border-zinc-800 transition-all">
                                <div className={`flex flex-col lg:flex-row lg:justify-between lg:items-center gap-4 ${isDayCollapsed ? 'mb-0' : 'mb-6'}`}>
                                    <button
                                      type="button"
                                      onClick={() => toggleDayCollapsed(dayId)}
                                      aria-expanded={!isDayCollapsed}
                                      className="flex flex-wrap items-center gap-3 text-left group cursor-pointer rounded-xl py-1 pr-2 transition-colors"
                                      title={isDayCollapsed ? `Expandir horários de ${dayLabel}` : `Esconder horários de ${dayLabel}`}
                                    >
                                        <span className={`w-8 h-8 rounded-xl flex items-center justify-center transition-colors border ${isDayCollapsed ? 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-300 group-hover:border-indigo-400 group-hover:text-indigo-500' : 'bg-indigo-600 border-indigo-600 text-white'}`}>
                                          {isDayCollapsed ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
                                        </span>
                                        <h4 className="text-lg sm:text-xl font-black text-indigo-500 uppercase group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">{dayLabel}</h4>
                                        <span className="px-3 py-1 bg-yellow-400 text-[#020617] border-2 border-slate-950 dark:border-zinc-800 font-extrabold text-[10px] rounded-full uppercase shadow-sm tabular-nums">
                                            {visibleDayItems.length} horário{visibleDayItems.length !== 1 ? 's' : ''}
                                        </span>
                                        {isDayCollapsed && (
                                          <span className="text-[10px] font-bold uppercase text-slate-400 dark:text-zinc-500">
                                            • Oculto (clique para mostrar)
                                          </span>
                                        )}
                                    </button>
                                    <div className="flex flex-wrap items-end gap-2 w-full lg:w-auto justify-end">
                                        {!isDayCollapsed && (
                                          <>
                                            {isPassageMode ? (() => {
                                              const passSec = passageSectionName.trim()
                                                ? (formData.sections || []).find(s => (s.name || '').trim() === passageSectionName.trim())
                                                : undefined;
                                              const refPt = passagePoint === 'DESTINATION'
                                                ? (passSec?.destination || formData.destination || 'Destino')
                                                : (passSec?.origin || formData.origin || 'Origem');
                                              return (
                                                <div className="px-3.5 py-2.5 bg-emerald-100 dark:bg-emerald-950/50 border-2 border-emerald-400 rounded-2xl font-black text-[10px] text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                                                  <MapPin size={13} className="shrink-0" />
                                                  <span className="truncate max-w-[220px]" title={passageLabel.trim() || refPt}>
                                                    Passagem: {passageLabel.trim() || refPt} • {passageDirection}
                                                  </span>
                                                </div>
                                              );
                                            })() : formData.simultaneous_departures ? (
                                              <div className="px-3.5 py-3 bg-amber-100 dark:bg-amber-950/50 border-2 border-amber-400 rounded-2xl font-black text-[10px] uppercase text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                                                <span>★ Paradas Simultâneas (Ida e Volta)</span>
                                              </div>
                                            ) : (() => {
                                              const scopeSec = selectedScope
                                                ? (formData.sections || []).find(s => (s.name || '').trim() === selectedScope.trim())
                                                : undefined;
                                              const dirOrigin = (scopeSec?.origin || formData.origin || 'Ponto de Origem').trim();
                                              const dirDest = (scopeSec?.destination || formData.destination || 'Ponto de Destino').trim();
                                              return (
                                                <div className="flex flex-col min-w-0 flex-1 sm:flex-initial">
                                                    <span className="text-[8px] font-black text-indigo-600 dark:text-indigo-400 truncate max-w-[240px]" title={selectedDirection === 'IDA' ? `Saída: ${dirOrigin} → ${dirDest}` : `Saída: ${dirDest} → ${dirOrigin}`}>
                                                        {selectedDirection === 'IDA' ? `Saída: ${dirOrigin} → ${dirDest}` : `Saída: ${dirDest} → ${dirOrigin}`}
                                                    </span>
                                                    <SearchableSelect
                                                        value={selectedDirection}
                                                        onChange={(val) => setSelectedDirection(val as 'IDA' | 'VOLTA')}
                                                        buttonClassName="w-full sm:w-auto px-3 py-3 bg-white dark:bg-zinc-800 border-2 border-yellow-400 dark:border-zinc-700 rounded-2xl font-black text-[10px] dark:text-white min-w-[230px]"
                                                        searchPlaceholder="Pesquisar sentido..."
                                                        options={[
                                                            { value: 'IDA', label: `IDA (Saída: ${dirOrigin})`, sublabel: `Destino: ${dirDest}` },
                                                            { value: 'VOLTA', label: `VOLTA (Saída: ${dirDest})`, sublabel: `Destino: ${dirOrigin}` }
                                                        ]}
                                                    />
                                                </div>
                                              );
                                            })()}
                                            <input 
                                                type="time" 
                                                className="px-4 sm:px-6 py-3 sm:py-4 bg-white dark:bg-zinc-800 border-2 border-slate-200 dark:border-zinc-700 rounded-2xl font-black text-base sm:text-xl dark:text-white w-32 sm:w-40"
                                                value={newTimes[dayId]}
                                                onChange={e => setNewTimes(prev => ({ ...prev, [dayId]: e.target.value }))}
                                            />
                                            <button type="button" onClick={() => addTime(dayId)} className="p-3 bg-indigo-600 text-white rounded-xl shadow-lg shrink-0" title="Adicionar Horário Único"><Plus size={16}/></button>
                                            <button 
                                                type="button" 
                                                onClick={() => setShowBulk(prev => ({ ...prev, [dayId]: !prev[dayId] }))} 
                                                className={`p-3 rounded-xl shadow-lg transition-all shrink-0 ${showBulk[dayId] ? 'bg-yellow-400 text-[#020617] border-2 border-slate-950' : 'bg-slate-200 hover:bg-slate-300 dark:bg-zinc-700 dark:text-zinc-300 text-slate-700'}`}
                                                title="Importação em Massa"
                                            >
                                                <FileSpreadsheet size={16}/>
                                            </button>
                                            {rawDayItems.length > 0 && (
                                              <button
                                                type="button"
                                                onClick={() => handleClearDayTimes(dayId)}
                                                className="px-3 py-3 bg-red-50 hover:bg-red-600 text-red-600 hover:text-white dark:bg-red-950/40 dark:hover:bg-red-600 dark:text-red-400 dark:hover:text-white border border-red-200 dark:border-red-800/70 rounded-xl shadow-sm transition-all shrink-0 flex items-center gap-1.5 text-[10px] font-black uppercase cursor-pointer"
                                                title={`Apagar todos os horários de ${dayLabel}`}
                                              >
                                                <Trash2 size={14} />
                                                <span>Apagar Todos</span>
                                              </button>
                                            )}
                                          </>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => toggleDayCollapsed(dayId)}
                                          className="px-3.5 py-3 rounded-xl bg-white dark:bg-zinc-800 border-2 border-slate-200 dark:border-zinc-700 hover:border-indigo-400 text-slate-700 dark:text-zinc-200 font-black text-[10px] uppercase flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                                          title={isDayCollapsed ? `Mostrar horários de ${dayLabel}` : `Esconder horários de ${dayLabel}`}
                                        >
                                          {isDayCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                                          <span>{isDayCollapsed ? 'Mostrar' : 'Esconder'}</span>
                                        </button>
                                    </div>
                                </div>

                                {!isDayCollapsed && (
                                  <>
                                    {showBulk[dayId] && (
                                        <div className="mb-6 p-4 sm:p-5 bg-white dark:bg-zinc-800 border-2 border-dashed border-yellow-400 rounded-3xl animate-in fade-in zoom-in-95">
                                            <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
                                                <label className="text-[11px] font-black text-indigo-500 tracking-wider">
                                                  <span className="uppercase">Importação Rápida em Massa</span>{' '}
                                                  ({isPassageMode
                                                    ? `PASSAGEM: ${passageLabel.trim() || (passagePoint === 'DESTINATION' ? 'Destino' : 'Origem')}`
                                                    : selectedScope
                                                      ? `Seção: ${selectedScope}`
                                                      : 'ROTA INTEGRAL'})
                                                </label>
                                                <button 
                                                    type="button" 
                                                    onClick={() => setShowBulk(prev => ({ ...prev, [dayId]: false }))} 
                                                    className="text-[9px] font-black text-red-500 uppercase hover:underline"
                                                >
                                                    Fechar
                                                </button>
                                            </div>
                                            <p className="text-[9px] text-slate-400 dark:text-zinc-500 uppercase font-bold mb-3">Insira horários separados por espaço, vírgula ou quebra de linha. Exemplo: 06:15, 07:30, 08:45, 10:00</p>
                                            <div className="flex flex-col sm:flex-row gap-3">
                                                <textarea 
                                                    rows={2}
                                                    className="flex-1 min-w-0 px-4 py-3 bg-slate-50 dark:bg-zinc-900 border-2 border-slate-200 dark:border-zinc-700 rounded-2xl font-black text-[11px] dark:text-white uppercase placeholder-slate-300 focus:border-yellow-400 outline-none transition-all resize-none"
                                                    placeholder="Ex: 06:00, 08:30, 12:15, 15:45, 20:00"
                                                    value={bulkInput[dayId]}
                                                    onChange={e => setBulkInput(prev => ({ ...prev, [dayId]: e.target.value }))}
                                                />
                                                <button 
                                                    type="button" 
                                                    onClick={() => addBulkTimes(dayId)}
                                                    className="px-6 py-3.5 sm:py-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl font-black uppercase text-[10px] tracking-wider shadow-lg transition-all sm:self-end shrink-0"
                                                >
                                                    Importar
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    <div className="flex flex-wrap gap-3">
                                        {visibleDayItems.map((item, idx) => (
                                            <div key={idx} className={`px-4 py-3 bg-white dark:bg-zinc-800 rounded-2xl border-2 shadow-sm flex flex-col min-w-[140px] justify-between transition-all hover:border-yellow-400 ${isLegendAuditActive ? 'border-yellow-400 ring-2 ring-yellow-400/25' : ''}`}>
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="flex items-center gap-2">
                                                      <span className="text-xl font-black font-mono dark:text-zinc-100">{item.time}</span>
                                                      {/* Prévia visual instantânea do símbolo da legenda */}
                                                      {item.legend_symbol ? (
                                                        <div className="inline-flex items-center gap-1 bg-yellow-400 text-[#020617] rounded-lg p-0.5 border border-yellow-500 shadow-xs">
                                                          <button 
                                                            type="button" 
                                                            onClick={() => {
                                                              setActiveLegendTimeContext({
                                                                day: dayId,
                                                                time: item.time,
                                                                direction: item.direction,
                                                                section_name: item.section_name,
                                                                currentSymbol: item.legend_symbol,
                                                                originalSymbol: item.legend_symbol,
                                                                currentText: item.legend_text || ''
                                                              });
                                                              setLegendModalOpen(true);
                                                            }}
                                                            className="px-1.5 py-0.5 font-black text-xs font-mono inline-flex items-center gap-1 cursor-pointer hover:bg-yellow-500 rounded transition-colors"
                                                            title={`Legenda: ${item.legend_symbol} (${item.legend_text || ''}) - Clique para editar`}
                                                          >
                                                            <span>{item.legend_symbol}</span>
                                                          </button>
                                                          <button 
                                                            type="button" 
                                                            onClick={(e) => {
                                                              e.stopPropagation();
                                                              handleRemoveLegendFromSingleTime(dayId, item.time, item.direction, item.section_name);
                                                            }}
                                                            className="p-0.5 hover:bg-red-600 hover:text-white rounded transition-colors"
                                                            title={`Remover a legenda ${item.legend_symbol} apenas deste horário (${item.time})`}
                                                          >
                                                            <X size={11} className="stroke-[3]" />
                                                          </button>
                                                        </div>
                                                      ) : (
                                                        <button 
                                                          type="button" 
                                                          onClick={() => {
                                                            setActiveLegendTimeContext({
                                                              day: dayId,
                                                              time: item.time,
                                                              direction: item.direction,
                                                              section_name: item.section_name,
                                                              currentSymbol: '',
                                                              originalSymbol: undefined,
                                                              currentText: ''
                                                            });
                                                            setLegendModalOpen(true);
                                                          }}
                                                          className="p-1 text-slate-300 hover:text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-lg transition-colors cursor-pointer"
                                                          title="Adicionar símbolo / legenda a este horário"
                                                        >
                                                          <Tag size={14}/>
                                                        </button>
                                                      )}
                                                    </div>
                                                    <div className="flex items-center gap-0.5">
                                                      {item.legend_symbol && (
                                                        <button 
                                                          type="button" 
                                                          onClick={() => {
                                                            setActiveLegendTimeContext({
                                                              day: dayId,
                                                              time: item.time,
                                                              direction: item.direction,
                                                              section_name: item.section_name,
                                                              currentSymbol: item.legend_symbol,
                                                              originalSymbol: item.legend_symbol,
                                                              currentText: item.legend_text || ''
                                                            });
                                                            setLegendModalOpen(true);
                                                          }}
                                                          className="text-amber-500 hover:text-amber-600 p-1 rounded hover:bg-amber-50 dark:hover:bg-amber-950/30"
                                                          title="Editar horários e detalhes desta legenda"
                                                        >
                                                          <Pencil size={12} />
                                                        </button>
                                                      )}
                                                      <button
                                                        type="button"
                                                        onClick={() => removeTime(
                                                          dayId,
                                                          item.time,
                                                          item.direction,
                                                          item.section_name,
                                                          item.entry_type,
                                                          item.passage_point
                                                        )}
                                                        className="text-red-400 hover:text-red-600 p-1"
                                                        title="Excluir Horário"
                                                      >
                                                        <Trash2 size={14}/>
                                                      </button>
                                                    </div>
                                                </div>

                                                {/* Detalhe da legenda abaixo do horário */}
                                                {item.legend_text && (
                                                  <div className="mt-1 px-2 py-0.5 bg-amber-50 dark:bg-amber-950/40 rounded-lg border border-amber-200/80 dark:border-amber-900/60 flex items-center gap-1 max-w-full">
                                                    <span className="font-mono text-[9px] font-black text-amber-700 dark:text-amber-300 shrink-0">{item.legend_symbol}</span>
                                                    <span className="text-[9px] font-bold text-amber-800 dark:text-amber-200 truncate">{item.legend_text}</span>
                                                  </div>
                                                )}

                                                {isPassageEntry(item) ? (
                                                  <>
                                                    <span className="text-[8px] font-black mt-1 text-emerald-600 dark:text-emerald-400 uppercase">
                                                      Passagem ({item.passage_point === 'DESTINATION' ? 'Destino' : 'Origem'} • {String(item.direction || 'IDA').toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA'})
                                                    </span>
                                                    <span className="text-[7.5px] font-bold text-slate-500 dark:text-zinc-400 truncate max-w-[140px]" title={item.point_name || ''}>
                                                      {item.point_name || '—'}{item.section_name ? ` • ${item.section_name}` : ''}
                                                    </span>
                                                  </>
                                                ) : (
                                                  <>
                                                    <span className={`text-[8px] font-black mt-1 ${item.section_name ? 'text-indigo-500' : 'text-slate-400 uppercase'}`}>
                                                        {item.section_name ? `Seção: ${item.section_name}` : 'Rota Integral'}
                                                    </span>
                                                    {item.section_name && (item.origin || item.destination) && (
                                                      <span className="text-[7.5px] font-bold text-slate-500 dark:text-zinc-400 truncate max-w-[140px]" title={`${item.origin || ''} → ${item.destination || ''}`}>
                                                        {item.origin || '—'} → {item.destination || '—'}
                                                      </span>
                                                    )}
                                                  </>
                                                )}
                                            </div>
                                          ))}
                                        {visibleDayItems.length === 0 && (
                                            <p className="text-[10px] font-black text-slate-400 uppercase italic py-2">
                                              {isPassageMode
                                                ? 'Nenhum horário de passagem cadastrado para este ponto.'
                                                : `Nenhum horário cadastrado para ${selectedScope ? `seção "${selectedScope}"` : 'rota integral'} nesta direção.`}
                                            </p>
                                        )}
                                    </div>
                                  </>
                                )}
                            </div>
                          );
                        })}

                        {isLegendAuditActive && legendAuditStats.visibleDirScopeCount === 0 && (
                          <div className="p-6 bg-slate-50 dark:bg-zinc-900 rounded-2xl border-2 border-dashed border-amber-400 text-center space-y-2.5">
                            <p className="text-xs font-black uppercase text-slate-700 dark:text-zinc-200">
                              Nenhum horário associado à legenda "{selectedLegendSymbolFilter || legendSearchQuery}" em {selectedDirection} ({selectedScope || 'Rota Integral'}).
                            </p>
                            <div className="flex flex-wrap items-center justify-center gap-2">
                              {legendAuditStats.totalAllDirs > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (selectedScope) setSelectedScope('');
                                    if (selectedDirection === 'IDA' && legendAuditStats.voltaCount > 0) setSelectedDirection('VOLTA');
                                    else if (selectedDirection === 'VOLTA' && legendAuditStats.idaCount > 0) setSelectedDirection('IDA');
                                  }}
                                  className="px-4 py-2 bg-slate-900 text-yellow-400 rounded-xl text-[10px] font-black uppercase hover:bg-black transition"
                                >
                                  Alternar para sentido/escopo com horários ({legendAuditStats.totalAllDirs})
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={clearLegendAudit}
                                className="px-4 py-2 bg-yellow-400 text-slate-950 rounded-xl text-[10px] font-black uppercase hover:bg-yellow-300 transition"
                              >
                                Mostrar Todos os Horários
                              </button>
                            </div>
                          </div>
                        )}

                        {/* GERENCIADOR VISUAL DE LEGENDAS DA ROTA */}
                        <div className="schedule-legend-manager bg-slate-900 text-white p-6 md:p-8 rounded-[2.5rem] border-4 border-yellow-400 shadow-xl space-y-4">
                            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-white/10 pb-4">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-2xl bg-yellow-400 text-slate-950 flex items-center justify-center font-black shadow-md">
                                        <Tag size={20} />
                                    </div>
                                    <div>
                                        <h4 className="text-base font-black uppercase tracking-wider text-yellow-400">
                                            Gerenciador Visual de Legendas do Itinerário
                                        </h4>
                                        <p className="text-[10px] text-slate-300 font-bold uppercase">
                                            Símbolos ordenados alfabeticamente pela abreviação • Busque ou filtre para auditoria visual
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setActiveLegendTimeContext({
                                            day: 'weekdays',
                                            time: '',
                                            direction: selectedDirection || 'IDA',
                                            currentSymbol: '',
                                            originalSymbol: undefined,
                                            currentText: ''
                                        });
                                        setLegendModalOpen(true);
                                    }}
                                    className="px-4 py-2.5 bg-yellow-400 hover:bg-yellow-500 text-slate-950 rounded-xl font-black uppercase text-[10px] flex items-center gap-2 shadow-md transition-all active:scale-95 shrink-0 cursor-pointer"
                                >
                                    <Plus size={15} /> Nova Legenda com Seletor Visual
                                </button>
                            </div>

                            {/* Barra de Busca e Filtro Rápido para Auditoria Visual */}
                            {(distinctRouteLegends.length > 0 || isLegendAuditActive) && (
                              <div className="bg-slate-950/60 p-3.5 rounded-2xl border border-white/10 space-y-3">
                                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                                  <div className="relative flex-1 min-w-0">
                                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-yellow-400 pointer-events-none" size={15} />
                                    <input
                                      type="text"
                                      value={legendSearchQuery}
                                      onChange={e => setLegendSearchQuery(e.target.value)}
                                      placeholder="Buscar legenda por sigla, símbolo ou descrição (oculta horários e rotas sem essa legenda)..."
                                      className="w-full pl-10 pr-9 py-2.5 bg-slate-900 border border-white/15 focus:border-yellow-400 rounded-xl text-xs font-bold text-white placeholder-slate-400 outline-none transition-colors"
                                    />
                                    {legendSearchQuery && (
                                      <button
                                        type="button"
                                        onClick={() => setLegendSearchQuery('')}
                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-1"
                                        title="Limpar texto da busca"
                                      >
                                        <X size={14} />
                                      </button>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="text-[10px] font-mono font-bold text-slate-300 bg-white/5 px-2.5 py-2 rounded-xl border border-white/10">
                                      {filteredDistinctLegends.length} de {distinctRouteLegends.length} legenda(s)
                                    </span>
                                    {isLegendAuditActive && (
                                      <button
                                        type="button"
                                        onClick={clearLegendAudit}
                                        className="px-3 py-2 bg-yellow-400 hover:bg-yellow-300 text-slate-950 rounded-xl text-[10px] font-black uppercase flex items-center gap-1 shadow-xs transition cursor-pointer"
                                      >
                                        <X size={12} /> Limpar
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {/* Chips de Filtro Rápido ordenados alfabeticamente pela abreviação/símbolo */}
                                {distinctRouteLegends.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 mr-1">
                                      Filtro Rápido:
                                    </span>
                                    <button
                                      type="button"
                                      onClick={clearLegendAudit}
                                      className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase transition cursor-pointer ${
                                        !isLegendAuditActive
                                          ? 'bg-yellow-400 text-slate-950 shadow-xs'
                                          : 'bg-white/10 text-slate-300 hover:bg-white/20'
                                      }`}
                                    >
                                      Todas ({distinctRouteLegends.length})
                                    </button>
                                    {distinctRouteLegends.map((leg, idx) => {
                                      const isSelectedChip =
                                        selectedLegendSymbolFilter.trim().toLowerCase() === leg.symbol.trim().toLowerCase();
                                      return (
                                        <button
                                          key={`quick-${leg.id || idx}`}
                                          type="button"
                                          onClick={() =>
                                            setSelectedLegendSymbolFilter(prev =>
                                              prev.trim().toLowerCase() === leg.symbol.trim().toLowerCase() ? '' : leg.symbol
                                            )
                                          }
                                          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1.5 transition cursor-pointer border ${
                                            isSelectedChip
                                              ? 'bg-yellow-400 text-slate-950 border-yellow-300 font-black shadow-xs'
                                              : 'bg-white/5 text-slate-200 border-white/10 hover:border-yellow-400/60 hover:bg-white/10'
                                          }`}
                                          title={`Filtrar e auditar legenda [${leg.symbol}] ${leg.text || ''}`}
                                        >
                                          <span className="font-mono font-black">{leg.symbol}</span>
                                          {leg.text && (
                                            <span className="truncate max-w-[110px] opacity-80">{leg.text}</span>
                                          )}
                                          <span className={`px-1 rounded text-[9px] font-mono ${isSelectedChip ? 'bg-slate-950 text-yellow-300' : 'bg-white/10 text-amber-300'}`}>
                                            {leg.timesCount}
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Lista de Legendas já cadastradas (Desduplicada e ordenada pela abreviação/símbolo) */}
                            {distinctRouteLegends.length === 0 ? (
                                <div className="text-center py-6 text-slate-400 text-xs font-bold uppercase italic">
                                    Nenhuma legenda cadastrada nesta rota. Clique no ícone de etiqueta ao lado de qualquer horário ou no botão acima para adicionar.
                                </div>
                            ) : filteredDistinctLegends.length === 0 ? (
                                <div className="text-center py-6 space-y-2">
                                    <p className="text-slate-400 text-xs font-bold uppercase italic">
                                      Nenhuma legenda corresponde ao filtro "{selectedLegendSymbolFilter || legendSearchQuery}".
                                    </p>
                                    <button
                                      type="button"
                                      onClick={clearLegendAudit}
                                      className="px-3.5 py-1.5 bg-yellow-400 text-slate-950 rounded-xl text-[10px] font-black uppercase hover:bg-yellow-300 transition cursor-pointer"
                                    >
                                      Limpar Busca
                                    </button>
                                </div>
                            ) : (
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                                    {filteredDistinctLegends.map((leg, idx) => {
                                      const isAuditingThis =
                                        selectedLegendSymbolFilter.trim().toLowerCase() === leg.symbol.trim().toLowerCase();
                                      return (
                                        <div 
                                            key={leg.id || idx}
                                            onClick={() =>
                                              setSelectedLegendSymbolFilter(prev =>
                                                prev.trim().toLowerCase() === leg.symbol.trim().toLowerCase() ? '' : leg.symbol
                                              )
                                            }
                                            className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 transition-all cursor-pointer ${
                                              isAuditingThis
                                                ? 'bg-yellow-400/15 border-yellow-400 shadow-md'
                                                : 'bg-white/5 hover:bg-white/10 border-white/10'
                                            }`}
                                            title="Clique para filtrar os horários desta legenda (auditoria visual)"
                                        >
                                            <div className="flex items-center gap-2.5 min-w-0">
                                                <span className="px-2.5 py-1 bg-yellow-400 text-slate-950 font-black text-xs font-mono rounded-lg shrink-0 shadow-xs">
                                                    {leg.symbol}
                                                </span>
                                                <div className="min-w-0 flex-1">
                                                  <p className="text-xs font-black text-white uppercase truncate" title={leg.text}>
                                                      {leg.text || 'Sem descrição'}
                                                  </p>
                                                  <span className="text-[9px] font-bold text-amber-300 uppercase block">
                                                    {leg.timesCount} horário{leg.timesCount === 1 ? '' : 's'} vinculado{leg.timesCount === 1 ? '' : 's'}
                                                  </span>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-1 shrink-0">
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setActiveLegendTimeContext({
                                                            day: 'weekdays',
                                                            time: '',
                                                            direction: 'IDA',
                                                            currentSymbol: leg.symbol,
                                                            originalSymbol: leg.symbol,
                                                            currentText: leg.text
                                                        });
                                                        setLegendModalOpen(true);
                                                    }}
                                                    className="p-1.5 text-yellow-400 hover:bg-yellow-400/20 rounded-lg transition-colors cursor-pointer"
                                                    title="Editar horários e descrição desta legenda"
                                                >
                                                    <Pencil size={13} />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleRemoveLegendFromMultiTimes(leg.symbol);
                                                    }}
                                                    className="p-1.5 text-red-400 hover:bg-red-400/20 rounded-lg transition-colors cursor-pointer"
                                                    title="Excluir esta legenda de todos os horários da rota"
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

                        {/* OBSERVAÇÕES GERAIS DA GRADE HORÁRIA PARA EXPORTAÇÃO */}
                        <div className="bg-slate-50 dark:bg-zinc-900 p-6 md:p-8 rounded-[2.5rem] border-2 border-amber-400/80 dark:border-amber-500/40 shadow-sm space-y-4">
                            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center font-black shadow-sm shrink-0">
                                        <FileText size={20} />
                                    </div>
                                    <div>
                                        <h4 className="text-base font-black uppercase tracking-wider text-slate-900 dark:text-zinc-100">
                                            Observações da Grade Horária
                                        </h4>
                                        <p className="text-[10px] text-slate-500 dark:text-zinc-400 font-bold uppercase">
                                            O texto inserido aqui será exibido e exportado junto à grade horária (PNG, PDF e Lote ZIP)
                                        </p>
                                    </div>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                  <button
                                      type="button"
                                      onClick={() => {
                                        setBatchObsInitialText(formData.schedule_observations || '');
                                        setBatchObsInitialIds(editingId ? [editingId] : []);
                                        setIsBatchObsOpen(true);
                                      }}
                                      className="px-3.5 py-2 bg-blue-50 hover:bg-blue-600 text-[#08456c] hover:text-white dark:bg-blue-950/40 dark:hover:bg-blue-600 dark:text-blue-300 dark:hover:text-white border border-blue-200 dark:border-blue-800/70 rounded-xl text-[10px] font-black uppercase flex items-center gap-1.5 transition-all cursor-pointer shrink-0"
                                      title="Aplicar esta observação também em outras rotas"
                                  >
                                      <FileText size={13} /> Aplicar em outras rotas...
                                  </button>
                                  {(formData.schedule_observations || '').trim().length > 0 && (
                                      <button
                                          type="button"
                                          onClick={() => setFormData(prev => ({ ...prev, schedule_observations: '' }))}
                                          className="px-3.5 py-2 bg-red-50 hover:bg-red-600 text-red-600 hover:text-white dark:bg-red-950/40 dark:hover:bg-red-600 dark:text-red-400 dark:hover:text-white border border-red-200 dark:border-red-800/70 rounded-xl text-[10px] font-black uppercase flex items-center gap-1.5 transition-all cursor-pointer shrink-0"
                                      >
                                          <Trash2 size={13} /> Limpar Observações
                                      </button>
                                  )}
                                </div>
                            </div>

                            <textarea
                                rows={3}
                                value={formData.schedule_observations || ''}
                                onChange={e => setFormData(prev => ({ ...prev, schedule_observations: e.target.value }))}
                                placeholder="Ex: Horários sujeitos a alteração em feriados • Aos domingos o embarque ocorre na Plataforma 02 • Recomenda-se chegar com 15 minutos de antecedência."
                                className="w-full px-5 py-4 bg-white dark:bg-zinc-950 border-2 border-slate-200 dark:border-zinc-800 focus:border-amber-400 rounded-2xl font-bold text-xs text-slate-900 dark:text-zinc-100 placeholder-slate-400 outline-none transition-colors resize-y min-h-[88px]"
                            />
                        </div>
                    </div>
                )}
                
                {activeTab === 'secoes' && (
                    <div className="space-y-6 animate-in fade-in">
                        <div className="bg-slate-50 dark:bg-zinc-900 p-8 rounded-[2.5rem] border-2 border-slate-200 dark:border-zinc-800">
                            <h4 className="text-xl font-black text-indigo-500 uppercase mb-6 flex items-center gap-2"><Plus size={20}/> Nova Seção</h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                                <div className="lg:col-span-2">
                                    <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Nome da Seção</label>
                                    <div className="flex gap-2">
                                        <input 
                                            id="new-section-name"
                                            className="flex-1 px-5 py-4 border-2 border-yellow-400 rounded-2xl font-bold bg-white dark:bg-zinc-800 dark:text-zinc-100 placeholder:text-slate-300" 
                                            placeholder="EX: SEÇÃO CENTRO"
                                            onKeyPress={e => {
                                                if (e.key === 'Enter') {
                                                    handleAddSection();
                                                }
                                            }}
                                        />
                                        <button 
                                            onClick={() => handleAddSection()}
                                            className="px-6 py-4 bg-yellow-400 text-slate-900 rounded-2xl font-black uppercase text-[10px] border-2 border-slate-900"
                                        >
                                            Adicionar
                                        </button>
                                    </div>
                                    <p className="mt-2 text-[8px] font-black text-slate-400 uppercase ml-2 italic">Preencha o nome e clique em Adicionar ou pressione ENTER</p>
                                </div>
                                <div>
                                    <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Origem</label>
                                    <input className="w-full px-5 py-4 border-2 border-slate-200 dark:border-zinc-800 rounded-2xl font-bold dark:text-white" defaultValue={formData.origin || ''} id="sec-origin" />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Destino</label>
                                    <input className="w-full px-5 py-4 border-2 border-slate-200 dark:border-zinc-800 rounded-2xl font-bold dark:text-white" defaultValue={formData.destination || ''} id="sec-dest" />
                                </div>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 gap-4">
                            {(formData.sections || []).length === 0 ? (
                                <div className="text-center py-12 border-4 border-dashed border-slate-100 dark:border-zinc-900 rounded-[3rem]">
                                    <ListChecks size={48} className="mx-auto text-slate-200 mb-4" />
                                    <p className="text-sm font-black text-slate-300 uppercase">Nenhuma seção cadastrada</p>
                                </div>
                            ) : (
                                (formData.sections || []).map((section, idx) => {
                                    const isEditingSection = editingSectionIdx === idx;
                                    if (isEditingSection) {
                                        return (
                                            <div key={idx} className="bg-amber-50/60 dark:bg-zinc-900 p-5 sm:p-6 rounded-3xl border-2 border-yellow-400 space-y-4 shadow-md">
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="flex items-center gap-3">
                                                        <div className="w-9 h-9 bg-yellow-400 text-slate-900 rounded-full flex items-center justify-center font-black shrink-0">{idx + 1}</div>
                                                        <h5 className="font-black text-xs sm:text-sm uppercase text-slate-800 dark:text-zinc-100">Editar Seção</h5>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={handleCancelEditSection}
                                                        className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-xl transition-colors"
                                                        title="Cancelar edição"
                                                    >
                                                        <X size={16} />
                                                    </button>
                                                </div>
                                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                                                    <div>
                                                        <label className="block text-[10px] font-black text-slate-500 dark:text-zinc-400 uppercase mb-1 ml-1">Nome da Seção</label>
                                                        <input
                                                            type="text"
                                                            value={sectionDraft.name}
                                                            onChange={e => setSectionDraft(prev => ({ ...prev, name: e.target.value }))}
                                                            onKeyDown={e => {
                                                                if (e.key === 'Enter') handleSaveEditSection();
                                                                if (e.key === 'Escape') handleCancelEditSection();
                                                            }}
                                                            className="w-full px-4 py-3 border-2 border-yellow-400 rounded-2xl font-bold text-sm bg-white dark:bg-zinc-800 dark:text-zinc-100 outline-none"
                                                            placeholder="Ex: Seção Centro"
                                                            autoFocus
                                                        />
                                                    </div>
                                                    <div>
                                                        <label className="block text-[10px] font-black text-slate-500 dark:text-zinc-400 uppercase mb-1 ml-1">Origem</label>
                                                        <input
                                                            type="text"
                                                            value={sectionDraft.origin}
                                                            onChange={e => setSectionDraft(prev => ({ ...prev, origin: e.target.value }))}
                                                            onKeyDown={e => {
                                                                if (e.key === 'Enter') handleSaveEditSection();
                                                                if (e.key === 'Escape') handleCancelEditSection();
                                                            }}
                                                            className="w-full px-4 py-3 border-2 border-slate-200 dark:border-zinc-700 focus:border-yellow-400 rounded-2xl font-bold text-sm bg-white dark:bg-zinc-800 dark:text-zinc-100 outline-none"
                                                        />
                                                    </div>
                                                    <div>
                                                        <label className="block text-[10px] font-black text-slate-500 dark:text-zinc-400 uppercase mb-1 ml-1">Destino</label>
                                                        <input
                                                            type="text"
                                                            value={sectionDraft.destination}
                                                            onChange={e => setSectionDraft(prev => ({ ...prev, destination: e.target.value }))}
                                                            onKeyDown={e => {
                                                                if (e.key === 'Enter') handleSaveEditSection();
                                                                if (e.key === 'Escape') handleCancelEditSection();
                                                            }}
                                                            className="w-full px-4 py-3 border-2 border-slate-200 dark:border-zinc-700 focus:border-yellow-400 rounded-2xl font-bold text-sm bg-white dark:bg-zinc-800 dark:text-zinc-100 outline-none"
                                                        />
                                                    </div>
                                                    <div>
                                                        <label className="block text-[10px] font-black text-slate-500 dark:text-zinc-400 uppercase mb-1 ml-1">Preço Final Seção</label>
                                                        <input
                                                            type="text"
                                                            inputMode="numeric"
                                                            value={formatCurrencyValue(sectionDraft.price)}
                                                            onChange={e => {
                                                                const numericValue = e.target.value.replace(/\D/g, '');
                                                                const floatValue = (parseFloat(numericValue) || 0) / 100;
                                                                setSectionDraft(prev => ({ ...prev, price: floatValue }));
                                                            }}
                                                            onKeyDown={e => {
                                                                if (e.key === 'Enter') handleSaveEditSection();
                                                                if (e.key === 'Escape') handleCancelEditSection();
                                                            }}
                                                            className="w-full px-4 py-3 text-right font-black text-base text-emerald-600 dark:text-emerald-400 bg-white dark:bg-zinc-800 border-2 border-emerald-400 dark:border-emerald-600 rounded-2xl outline-none focus:ring-2 focus:ring-emerald-500"
                                                        />
                                                    </div>
                                                </div>
                                                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                                                    <button
                                                        type="button"
                                                        onClick={handleCancelEditSection}
                                                        className="px-4 py-2.5 bg-slate-200 dark:bg-zinc-800 hover:bg-slate-300 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 rounded-xl font-black uppercase text-[10px] flex items-center gap-1.5 transition-all"
                                                    >
                                                        <X size={14} />
                                                        <span>Cancelar</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={handleSaveEditSection}
                                                        className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl font-black uppercase text-[10px] flex items-center gap-1.5 shadow-sm transition-all"
                                                    >
                                                        <Save size={14} />
                                                        <span>Salvar Alterações</span>
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    }

                                    return (
                                    <div key={idx} className="bg-white dark:bg-zinc-900 p-6 rounded-3xl border-2 border-slate-100 dark:border-zinc-800 flex flex-col sm:flex-row justify-between sm:items-center gap-4 group hover:border-yellow-400 transition-all">
                                        <div className="flex items-center gap-4 sm:gap-6 min-w-0">
                                            <div className="w-10 h-10 bg-slate-900 text-yellow-400 rounded-full flex items-center justify-center font-black shrink-0">{idx + 1}</div>
                                            <div className="min-w-0">
                                                <h5 className="font-black text-sm italic dark:text-white truncate">{section.name}</h5>
                                                <p className="text-[10px] font-black text-slate-400 truncate">{section.origin} <ArrowRight size={10} className="inline mx-1"/> {section.destination}</p>
                                                <div className="mt-1 flex flex-wrap gap-2">
                                                    <span className="text-[7px] font-black text-slate-400 uppercase bg-slate-100 dark:bg-zinc-800 px-2 rounded">Pedágio: R$ {formatFixed(formData.toll)}</span>
                                                    <span className="text-[7px] font-black text-slate-400 uppercase bg-slate-100 dark:bg-zinc-800 px-2 rounded">Taxas: R$ {formatFixed(toNum(formData.boarding_fee) + toNum(formData.fees))}</span>
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex items-center justify-end gap-3 sm:gap-4 shrink-0">
                                            <div className="text-right">
                                                <p className="text-[9px] font-black text-slate-400 uppercase tracking-wider">Preço Final Seção</p>
                                                <div className="flex items-center justify-end gap-2 mt-1.5">
                                                    <input 
                                                        type="text"
                                                        inputMode="numeric"
                                                        value={formatCurrencyValue(section.price)}
                                                        onChange={e => {
                                                            const numericValue = e.target.value.replace(/\D/g, '');
                                                            const floatValue = (parseFloat(numericValue) || 0) / 100;
                                                            const newSections = [...(formData.sections || [])];
                                                            newSections[idx] = { ...section, price: floatValue };
                                                            setFormData({ ...formData, sections: newSections });
                                                        }}
                                                        className="w-36 px-4 py-2 text-right font-black text-lg text-emerald-600 dark:text-emerald-400 bg-slate-50 dark:bg-zinc-850 border-2 border-emerald-400 dark:border-emerald-600 hover:border-emerald-500 rounded-2xl outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm transition-all"
                                                    />
                                                </div>
                                                <p className="text-[7px] font-black text-indigo-500 uppercase mt-1">
                                                    Equiv. Base: R$ {formatFixed(Math.max(0, toNum(section.price) - toNum(formData.toll) - toNum(formData.boarding_fee) - toNum(formData.fees)))}
                                                </p>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => handleStartEditSection(idx)}
                                                    className="p-3 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 rounded-xl transition-all hover:bg-amber-500 hover:text-white"
                                                    title="Editar Seção"
                                                >
                                                    <Pencil size={16}/>
                                                </button>
                                                <button 
                                                    type="button"
                                                    onClick={() => {
                                                        const newSections = [...(formData.sections || [])];
                                                        newSections.splice(idx, 1);
                                                        setFormData({ ...formData, sections: newSections });
                                                        setEditingSectionIdx(prev => (prev === null ? null : prev === idx ? null : prev > idx ? prev - 1 : prev));
                                                    }}
                                                    className="p-3 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 rounded-xl transition-all hover:bg-red-600 hover:text-white"
                                                    title="Excluir Seção"
                                                >
                                                    <Trash2 size={16}/>
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                )}

                {activeTab === 'letreiro' && (
                    <div className="space-y-8 animate-in fade-in">
                        {/* Seletor de Cor do Painel Digital (LED / Letreiro) */}
                        <div className="bg-slate-900 border-2 border-slate-800 p-6 rounded-[2.5rem] shadow-xl text-white space-y-4">
                            <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 border-b border-slate-800 pb-4">
                                <div>
                                    <div className="flex items-center gap-2">
                                        <Palette size={18} className="text-yellow-400" />
                                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-100">
                                            Cor do Painel Digital (Preview LED)
                                        </h4>
                                        <span className="text-[9px] font-bold px-2.5 py-0.5 rounded-full bg-yellow-400/20 text-yellow-300 border border-yellow-400/40 uppercase">
                                            Independente do Sistema
                                        </span>
                                    </div>
                                    <p className="text-[10px] text-slate-400 mt-1 uppercase font-semibold">
                                        A cor do letreiro é personalizada diretamente nesta área e não segue o tema do sistema. Escolha qualquer cor para o preview.
                                    </p>
                                </div>

                                {/* Custom Color Picker & Hex Input */}
                                <div className="flex items-center gap-3">
                                    <div className="flex items-center gap-2 bg-slate-950 px-3.5 py-2 rounded-2xl border border-slate-800 shadow-inner">
                                        <input
                                            type="color"
                                            value={panelLedColor}
                                            onChange={(e) => handleUpdateLedColor(e.target.value)}
                                            className="w-8 h-8 rounded-xl cursor-pointer border-0 bg-transparent p-0 overflow-hidden"
                                            title="Clique para escolher qualquer cor para o preview do letreiro"
                                        />
                                        <input
                                            type="text"
                                            value={panelLedColor.toUpperCase()}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                if (/^#[0-9A-Fa-f]{0,6}$/.test(val)) {
                                                    handleUpdateLedColor(val);
                                                }
                                            }}
                                            maxLength={7}
                                            placeholder="#FFAA00"
                                            className="w-20 bg-transparent text-xs font-mono font-black text-slate-100 uppercase outline-none"
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Presets Rápidos de Cores LED */}
                            <div>
                                <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-2">
                                    Tonalidades Rápidas de LED:
                                </label>
                                <div className="flex flex-wrap gap-2">
                                    {[
                                        { name: 'Âmbar Clássico', color: '#ffaa00' },
                                        { name: 'Amarelo Canário', color: '#facc15' },
                                        { name: 'Branco Cristal', color: '#ffffff' },
                                        { name: 'Verde Esmeralda', color: '#00ff66' },
                                        { name: 'Ciano Neon', color: '#00e5ff' },
                                        { name: 'Azul Elétrico', color: '#3b82f6' },
                                        { name: 'Laranja Forte', color: '#ff6600' },
                                        { name: 'Vermelho Alerta', color: '#ff3333' },
                                        { name: 'Rosa Magenta', color: '#ec4899' },
                                        { name: 'Roxo Cyber', color: '#a855f7' }
                                    ].map(preset => {
                                        const isSelected = panelLedColor.toLowerCase() === preset.color.toLowerCase();
                                        return (
                                            <button
                                                key={preset.color}
                                                type="button"
                                                onClick={() => handleUpdateLedColor(preset.color)}
                                                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase transition-all border ${
                                                    isSelected 
                                                        ? 'bg-slate-800 text-white border-white shadow-[0_0_12px_rgba(255,255,255,0.3)] scale-105' 
                                                        : 'bg-slate-950/80 text-slate-300 border-slate-800 hover:border-slate-700 hover:text-white'
                                                }`}
                                            >
                                                <span 
                                                    className="w-3 h-3 rounded-full shadow-sm" 
                                                    style={{ 
                                                        backgroundColor: preset.color, 
                                                        boxShadow: `0 0 8px ${preset.color}` 
                                                    }} 
                                                />
                                                {preset.name}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>

                        {/* Digital Sign Preview */}
                        <div 
                            className="bg-slate-950 p-6 md:p-8 rounded-[3.5rem] border-8 border-slate-800 shadow-2xl relative overflow-hidden group"
                            style={{ boxShadow: `0 20px 50px -10px ${panelLedColor}22` }}
                        >
                           <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(0,0,0,0)_0%,rgba(0,0,0,0.4)_100%)] pointer-events-none"></div>
                           
                           {/* Style tag for marquee animation */}
                           <style dangerouslySetInnerHTML={{__html: `
                             @keyframes letreiro-marquee {
                               0% { transform: translateX(100%); }
                               100% { transform: translateX(-100%); }
                             }
                             .letreiro-rolante {
                               display: inline-block;
                               white-space: nowrap;
                               animation: letreiro-marquee 10s linear infinite;
                             }
                           `}} />

                           <div className="relative z-10 flex flex-row items-center min-h-[140px] w-full font-pixel gap-4">
                               {/* Cód. Linha Block on the left side */}
                               {formData.exibir_codigo_letreiro && formData.prefixo_linha && (
                                   <div className="flex-shrink-0 flex items-center justify-center px-4 py-4 md:px-6 md:py-6 border-r-4 border-dashed border-slate-800 max-h-[120px] bg-slate-900 rounded-2xl select-none">
                                       <span 
                                           className="text-5xl md:text-6xl font-normal tracking-wider font-pixel"
                                           style={{ 
                                               color: panelLedColor,
                                               textShadow: `0 0 16px ${panelLedColor}, 0 0 24px ${panelLedColor}88` 
                                           }}
                                       >
                                           {formData.prefixo_linha}
                                       </span>
                                   </div>
                               )}
                               
                               {/* Rest of space for Destination slides */}
                               <div className="flex-1 overflow-hidden relative flex items-center justify-start min-h-[120px] w-full">
                                   <AnimatePresence mode="wait">
                                       <div 
                                          key={currentSignIdx}
                                          className="w-full flex items-center justify-start font-pixel"
                                          style={{ color: panelLedColor }}
                                       >
                                          {activeSigns[currentSignIdx % activeSigns.length].modo === 'ROLANTE' ? (
                                              <div className="w-full overflow-hidden text-left py-2">
                                                  <span 
                                                     className="letreiro-rolante text-6xl sm:text-7xl md:text-8xl font-bold uppercase tracking-wider font-pixel"
                                                     style={{ 
                                                         color: panelLedColor,
                                                         textShadow: `0 0 20px ${panelLedColor}, 0 0 32px ${panelLedColor}88` 
                                                     }}
                                                  >
                                                      {activeSigns[currentSignIdx % activeSigns.length].text}
                                                  </span>
                                              </div>
                                          ) : (
                                              <span 
                                                 className="text-5xl sm:text-6xl md:text-7xl lg:text-8xl font-bold uppercase tracking-wider font-pixel text-left text-ellipsis overflow-hidden px-2"
                                                 style={{ 
                                                     color: panelLedColor,
                                                     textShadow: `0 0 20px ${panelLedColor}, 0 0 32px ${panelLedColor}88` 
                                                 }}
                                              >
                                                  {activeSigns[currentSignIdx % activeSigns.length].text}
                                              </span>
                                          )}
                                       </div>
                                   </AnimatePresence>
                               </div>
                           </div>
                           
                           <div className="mt-2 flex gap-2 justify-center">
                               {activeSigns.map((_, i) => (
                                   <div 
                                       key={i} 
                                       className={`h-1.5 rounded-full transition-all duration-300 ${i === (currentSignIdx % activeSigns.length) ? 'w-8 shadow-sm' : 'w-2 bg-slate-800'}`}
                                       style={i === (currentSignIdx % activeSigns.length) ? { backgroundColor: panelLedColor, boxShadow: `0 0 10px ${panelLedColor}` } : {}}
                                   ></div>
                               ))}
                           </div>
                           
                           <div className="absolute bottom-4 right-8 text-[8px] font-black text-slate-700 uppercase tracking-widest flex items-center gap-2">
                               <Zap size={10} /> Digital Signage Pro
                           </div>
                        </div>

                        {/* Controles do Preview do Painel */}
                        <div className="bg-slate-50 dark:bg-zinc-900 border-2 border-slate-100 dark:border-zinc-800 p-6 rounded-[2.5rem] flex flex-col md:flex-row justify-between items-center gap-6">
                            <div className="flex flex-col justify-center">
                                <label className="text-xs font-black uppercase dark:text-white">Exibir Cód. Linha no Letreiro</label>
                                <p className="text-[10px] text-slate-400 mt-1 uppercase font-bold">Insere o código '{formData.prefixo_linha || 'N/A'}' no letreiro digital da rota</p>
                            </div>
                            <div className="mt-3 md:mt-0 flex gap-2">
                                <button 
                                    type="button"
                                    onClick={() => setFormData({...formData, exibir_codigo_letreiro: true})}
                                    className={`px-6 py-3 rounded-xl font-black text-[10px] uppercase transition-all ${formData.exibir_codigo_letreiro ? 'bg-yellow-400 text-slate-900 shadow-md border-2 border-slate-900' : 'bg-white dark:bg-zinc-800 text-slate-400 border border-slate-200'}`}
                                >
                                    Exibir Código
                                </button>
                                <button 
                                    type="button"
                                    onClick={() => setFormData({...formData, exibir_codigo_letreiro: false})}
                                    className={`px-6 py-3 rounded-xl font-black text-[10px] uppercase transition-all ${!formData.exibir_codigo_letreiro ? 'bg-yellow-400 text-slate-900 shadow-md border-2 border-slate-900' : 'bg-white dark:bg-zinc-800 text-slate-400 border border-slate-200'}`}
                                >
                                    Não Exibir
                                </button>
                            </div>
                        </div>

                        {/* Sign Configuration */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="col-span-full bg-slate-50 dark:bg-zinc-900 p-8 rounded-[2.5rem] border-2 border-yellow-400">
                                <h4 className="text-sm font-black uppercase italic mb-6 flex items-center gap-2 text-slate-900 dark:text-white">
                                   <Type size={18} className="text-yellow-500" /> Letreiro Principal
                                </h4>
                                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                                    <div className="lg:col-span-9">
                                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Mensagem Principal</label>
                                        <input 
                                            className="w-full px-5 py-4 border-2 border-yellow-400 rounded-2xl font-bold bg-white dark:bg-zinc-800 dark:text-zinc-100" 
                                            value={formData.letreiro_principal || ''} 
                                            onChange={e => setFormData({...formData, letreiro_principal: e.target.value.toUpperCase()})}
                                            placeholder="DESTINO FINAL"
                                        />
                                    </div>
                                    <div className="lg:col-span-3">
                                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Efeito</label>
                                        <SearchableSelect
                                            value={formData.letreiro_principal_modo || 'FIXO'}
                                            onChange={(val) => setFormData({ ...formData, letreiro_principal_modo: val as any })}
                                            buttonClassName="w-full px-5 py-4 border-2 border-yellow-400 dark:border-zinc-700 rounded-2xl font-bold bg-white dark:bg-zinc-800 dark:text-zinc-100"
                                            searchPlaceholder="Pesquisar efeito..."
                                            options={[
                                                { value: 'FIXO', label: 'FIXO' },
                                                { value: 'ROLANTE', label: 'ROLANTE' }
                                            ]}
                                        />
                                    </div>
                                </div>
                            </div>

                            {[1, 2, 3].map(i => (
                                <div key={i} className="bg-slate-50 dark:bg-zinc-900 p-6 rounded-[2.5rem] border-2 border-slate-100 dark:border-zinc-800">
                                    <h4 className="text-[10px] font-black uppercase text-slate-400 mb-4 flex items-center gap-2">
                                       <Binary size={14} /> Via Alternativa {i}
                                    </h4>
                                    <div className="space-y-4">
                                        <input 
                                            className="w-full px-5 py-4 border-2 border-slate-200 dark:border-zinc-700 rounded-2xl font-bold bg-white dark:bg-zinc-800 dark:text-zinc-100" 
                                            value={(formData as any)[`via${i}`] || ''} 
                                            onChange={e => setFormData({...formData, [`via${i}`]: e.target.value.toUpperCase()})}
                                            placeholder={`FRASE VIA ${i}`}
                                        />
                                        <div className="flex flex-col gap-2">
                                            <SearchableSelect
                                                value={(formData as any)[`via${i}_modo`] || 'FIXO'}
                                                onChange={(val) => setFormData({ ...formData, [`via${i}_modo`]: val })}
                                                buttonClassName="w-full px-5 py-3 border-2 border-yellow-400 dark:border-zinc-700 rounded-xl font-bold bg-white dark:bg-zinc-800 dark:text-zinc-100 text-[10px]"
                                                searchPlaceholder="Pesquisar efeito..."
                                                options={[
                                                    { value: 'FIXO', label: 'FIXO' },
                                                    { value: 'ROLANTE', label: 'ROLANTE' }
                                                ]}
                                            />
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            <div className="p-4 sm:p-8 border-t-2 border-yellow-400 bg-slate-50 dark:bg-zinc-900 flex flex-wrap gap-3 sm:gap-4 shrink-0">
                <button onClick={() => setIsModalOpen(false)} className="flex-1 min-w-[110px] py-3.5 sm:py-4 text-slate-400 font-black uppercase text-[10px]">Cancelar</button>
                <button onClick={handleSave} className="flex-[2] min-w-[180px] py-3.5 sm:py-4 bg-yellow-400 text-slate-900 rounded-2xl sm:rounded-[2rem] font-black uppercase text-xs shadow-xl border-2 border-slate-900 flex items-center justify-center gap-2"><Save size={18}/> Gravar Itinerário</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Exportação do Quadro de Horários (PNG 3x) */}
      {exportModalRoute && (() => {
        const autuanteFilterCompany = selectedAutuanteFilter
          ? companies.find(
              c =>
                c.id === selectedAutuanteFilter ||
                (c.nome_fantasia && c.nome_fantasia.toLowerCase() === selectedAutuanteFilter.toLowerCase()) ||
                (c.name && c.name.toLowerCase() === selectedAutuanteFilter.toLowerCase()) ||
                (c.razao_social && c.razao_social.toLowerCase() === selectedAutuanteFilter.toLowerCase())
            )
          : undefined;

        const routeMatchedCompany =
          (exportModalRoute.empresa_autuante_id &&
            companies.find(c => c.id === exportModalRoute.empresa_autuante_id)) ||
          companies.find(c => c.id === exportModalRoute.company_id) ||
          companies.find(c =>
            (c.nome_fantasia && exportModalRoute.empresa_autuante && c.nome_fantasia.toLowerCase() === exportModalRoute.empresa_autuante.toLowerCase()) ||
            (c.name && exportModalRoute.empresa_autuante && c.name.toLowerCase() === exportModalRoute.empresa_autuante.toLowerCase()) ||
            (c.razao_social && exportModalRoute.empresa_autuante && c.razao_social.toLowerCase() === exportModalRoute.empresa_autuante.toLowerCase())
          );

        const resolvedCompany = autuanteFilterCompany || routeMatchedCompany || companies[0];
        const resolvedActingName = (
          (selectedAutuanteFilter
            ? autuanteFilterCompany?.nome_fantasia ||
              autuanteFilterCompany?.name ||
              autuanteFilterCompany?.razao_social ||
              distinctAutuanteCompanies.find(a => a.value === selectedAutuanteFilter)?.label ||
              selectedAutuanteFilter
            : '') ||
          routeMatchedCompany?.nome_fantasia ||
          routeMatchedCompany?.name ||
          routeMatchedCompany?.razao_social ||
          exportModalRoute.empresa_autuante ||
          resolvedCompany?.nome_fantasia ||
          resolvedCompany?.name ||
          resolvedCompany?.razao_social ||
          systemSettings?.company_name ||
          'ViaLivre'
        ).trim();

        return (
          <TimetableExportModal
            isOpen={!!exportModalRoute}
            onClose={() => setExportModalRoute(null)}
            route={exportModalRoute}
            company={resolvedCompany}
            actingCompanyName={resolvedActingName}
            systemSettings={systemSettings}
            initialTimes={exportModalTimes}
            initialLegends={exportModalLegends}
            initialObservations={exportModalRoute.schedule_observations || ''}
            onSyncLegendsWithRoute={handleSyncLegendsWithRoute}
            onSyncObservationsWithRoute={handleSyncObservationsWithRoute}
            onSyncLayoutConfigWithRoute={handleSyncLayoutConfigWithRoute}
            onAdjustSchedule={(targetRoute) => {
              const latestRoute = routes.find(r => r.id === targetRoute.id) || targetRoute;
              setExportModalRoute(null);
              handleOpenModal(latestRoute, 'horario');
            }}
            addToast={addToast}
          />
        );
      })()}

      {/* Modal de Exportação em Lote (ZIP contendo PNGs de várias rotas) */}
      {isBatchExportOpen && (
        <BatchTimetableExportModal
          isOpen={isBatchExportOpen}
          onClose={() => setIsBatchExportOpen(false)}
          routes={routes}
          companies={companies}
          initialSelectedCompanyId={
            selectedAutuanteFilter
              ? companies.find(
                  c =>
                    c.id === selectedAutuanteFilter ||
                    (c.nome_fantasia && c.nome_fantasia.toLowerCase() === selectedAutuanteFilter.toLowerCase()) ||
                    (c.name && c.name.toLowerCase() === selectedAutuanteFilter.toLowerCase())
                )?.id
              : undefined
          }
          initialAutuanteFilter={selectedAutuanteFilter || undefined}
          initialSearchTerm={searchTerm || undefined}
          systemSettings={systemSettings}
          trips={trips}
          onApplyObservationsToRoutes={handleApplyBatchObservations}
          addToast={addToast}
        />
      )}

      {/* Modal de Observações Compartilhadas em Lote */}
      <BatchObservationsModal
        isOpen={isBatchObsOpen}
        onClose={() => setIsBatchObsOpen(false)}
        routes={routes}
        companies={companies}
        initialObservation={batchObsInitialText}
        initialSelectedRouteIds={batchObsInitialIds}
        initialAutuanteFilter={selectedAutuanteFilter}
        onApplyObservations={handleApplyBatchObservations}
        addToast={addToast}
      />

      {/* Seletor Visual de Legendas para Cadastro de Horários */}
      {legendModalOpen && activeLegendTimeContext && (
        <LegendSymbolSelectorModal
          isOpen={legendModalOpen}
          onClose={() => {
            setLegendModalOpen(false);
            setActiveLegendTimeContext(null);
          }}
          targetTime={activeLegendTimeContext.time}
          targetDay={activeLegendTimeContext.day}
          targetDirection={activeLegendTimeContext.direction}
          originLabel={formData.origin || 'Origem'}
          destinationLabel={formData.destination || 'Destino'}
          initialSymbol={activeLegendTimeContext.currentSymbol || '*'}
          originalSymbol={activeLegendTimeContext.originalSymbol || (activeLegendTimeContext.currentSymbol !== '*' ? activeLegendTimeContext.currentSymbol : undefined)}
          initialText={activeLegendTimeContext.currentText || ''}
          existingLegends={distinctRouteLegends}
          symbolTimesMap={symbolTimesMap}
          symbolTimesDirMap={symbolTimesDirMap}
          availableTimesByDay={{
            weekdays: Array.from(new Set((formData.schedule?.weekdays || []).map(i => i.time))).sort(),
            saturday: Array.from(new Set((formData.schedule?.saturday || []).map(i => i.time))).sort(),
            sunday: Array.from(new Set((formData.schedule?.sunday || []).map(i => i.time))).sort()
          }}
          availableTimesByDayDir={{
            weekdays: {
              ida: Array.from(new Set((formData.schedule?.weekdays || []).filter(i => i.direction !== 'VOLTA').map(i => i.time))).sort(),
              volta: Array.from(new Set((formData.schedule?.weekdays || []).filter(i => i.direction === 'VOLTA').map(i => i.time))).sort(),
            },
            saturday: {
              ida: Array.from(new Set((formData.schedule?.saturday || []).filter(i => i.direction !== 'VOLTA').map(i => i.time))).sort(),
              volta: Array.from(new Set((formData.schedule?.saturday || []).filter(i => i.direction === 'VOLTA').map(i => i.time))).sort(),
            },
            sunday: {
              ida: Array.from(new Set((formData.schedule?.sunday || []).filter(i => i.direction !== 'VOLTA').map(i => i.time))).sort(),
              volta: Array.from(new Set((formData.schedule?.sunday || []).filter(i => i.direction === 'VOLTA').map(i => i.time))).sort(),
            },
          }}
          initialSelectedTimesByDayDir={(() => {
            const sym = activeLegendTimeContext.originalSymbol || activeLegendTimeContext.currentSymbol;
            if (sym && sym !== '*') {
              const symKey = sym.trim().toLowerCase();
              if (symbolTimesDirMap[symKey]) {
                return symbolTimesDirMap[symKey];
              }
            }
            const empty = createEmptyDirectionalDayTimes();
            if (activeLegendTimeContext.time) {
              const dirKey = activeLegendTimeContext.direction === 'VOLTA' ? 'volta' : 'ida';
              empty[activeLegendTimeContext.day][dirKey] = [activeLegendTimeContext.time];
            }
            return empty;
          })()}
          onDeleteFromTargetTime={activeLegendTimeContext.time ? () => {
            handleRemoveLegendFromSingleTime(
              activeLegendTimeContext.day,
              activeLegendTimeContext.time,
              activeLegendTimeContext.direction,
              activeLegendTimeContext.section_name
            );
          } : undefined}
          onSave={(res) => {
            handleSaveLegendForMultiTimes(
              res.symbol,
              res.text,
              res.selectedTimesByDay,
              res.originalSymbol || activeLegendTimeContext.originalSymbol || activeLegendTimeContext.currentSymbol,
              res.selectedTimesByDayDir
            );
          }}
          onDelete={() => {
            handleRemoveLegendFromMultiTimes(
              activeLegendTimeContext.currentSymbol || activeLegendTimeContext.originalSymbol || '*'
            );
          }}
        />
      )}
    </div>
  );
};

export default RouteManager;
